import { describe, it } from "node:test";
import assert from "node:assert";
import {
  VALID_HEAD_ELEMENTS,
  PRELOAD_SELECTOR,
  isValidElement,
  hasValidationWarning,
  getValidationWarnings,
  getCustomValidations,
} from "../../src/lib/validation.js";
import { BrowserAdapter } from "../../src/adapters/browser.js";
import { createElement, createDocument } from "../setup.js";
import dedent from "dedent";

// Create adapter instance for all tests
const adapter = new BrowserAdapter();

describe("validation.js", () => {
  describe("VALID_HEAD_ELEMENTS", () => {
    it("should contain all valid head elements", () => {
      const expected = ["base", "link", "meta", "noscript", "script", "style", "template", "title"];
      expected.forEach((tag) => {
        assert.ok(VALID_HEAD_ELEMENTS.has(tag), `Should contain ${tag}`);
      });
    });

    it("should have correct size", () => {
      assert.strictEqual(VALID_HEAD_ELEMENTS.size, 8);
    });
  });

  describe("isValidElement", () => {
    it("should validate known head elements", () => {
      const validTags = ["base", "link", "meta", "script", "style", "title", "noscript", "template"];
      validTags.forEach((tag) => {
        const html = tag === "base" ? `<${tag} href="/">` : `<${tag}></${tag}>`;
        const element = createElement(html);
        assert.strictEqual(isValidElement(element, adapter), true, `${tag} should be valid`);
      });
    });

    it("should reject invalid elements", () => {
      const invalidTags = ["div", "span", "p", "h1", "article"];
      invalidTags.forEach((tag) => {
        const element = createElement(`<${tag}></${tag}>`);
        if (element) {
          assert.strictEqual(isValidElement(element, adapter), false, `${tag} should be invalid`);
        }
      });
    });

    it("should be case insensitive", () => {
      const element = createElement('<META charset="utf-8">');
      assert.strictEqual(isValidElement(element, adapter), true);
    });
  });

  describe("hasValidationWarning", () => {
    it("should detect invalid elements", () => {
      // Note: createElement may not work for invalid head elements in jsdom
      // We'll test this through getValidationWarnings instead
      const { head } = createDocument("<div>Invalid</div>");
      const divElement = head.querySelector("div");
      if (divElement) {
        assert.strictEqual(hasValidationWarning(divElement, adapter), true);
      }
    });

    it("should detect CSP meta tags", () => {
      const element = createElement('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">');
      assert.strictEqual(hasValidationWarning(element, adapter), true);
    });

    it("should NOT warn on valid meta charset", () => {
      const element = createElement('<meta charset="utf-8">');
      assert.strictEqual(hasValidationWarning(element, adapter), false);
    });

    it("should NOT warn on valid title", () => {
      const element = createElement("<title>Test Page</title>");
      assert.strictEqual(hasValidationWarning(element, adapter), false);
    });

    it("should NOT warn on valid link", () => {
      const element = createElement('<link rel="stylesheet" href="styles.css">');
      assert.strictEqual(hasValidationWarning(element, adapter), false);
    });

    it("should warn on font preload missing crossorigin", () => {
      const element = createElement('<link rel="preload" as="font" href="font.woff2">');
      assert.strictEqual(hasValidationWarning(element, adapter), true);
    });
  });

  describe("getValidationWarnings", () => {
    it("should detect missing title", () => {
      const { head } = createDocument('<meta charset="utf-8">');
      const warnings = getValidationWarnings(head, adapter);
      const titleWarning = warnings.find((w) => w.warning.includes("<title>"));
      assert.ok(titleWarning, "Should warn about missing title");
      assert.ok(titleWarning.warning.includes("Expected exactly 1"));
    });

    it("should detect multiple titles", () => {
      const { head } = createDocument(dedent`
        <title>First</title>
        <title>Second</title>
      `);
      const warnings = getValidationWarnings(head, adapter);
      const titleWarning = warnings.find((w) => w.warning.includes("Expected exactly 1 <title>"));
      assert.ok(titleWarning);
      assert.strictEqual(titleWarning.elements?.length, 2);
    });

    it("should NOT warn on optimal head", () => {
      const { head } = createDocument(dedent`
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width">
        <title>Test Page</title>
      `);
      const warnings = getValidationWarnings(head, adapter);
      assert.strictEqual(warnings.length, 0, "Should have no warnings");
    });

    it("should detect multiple viewports", () => {
      const { head } = createDocument(dedent`
        <meta name="viewport" content="width=device-width">
        <meta name="viewport" content="width=320">
      `);
      const warnings = getValidationWarnings(head, adapter);
      const viewportWarning = warnings.find((w) => w.warning.includes("viewport"));
      assert.ok(viewportWarning);
    });

    it("should detect multiple text-scale elements", () => {
      const { head } = createDocument(dedent`
        <meta name="text-scale" content="scale">
        <meta name="text-scale" content="legacy">
      `);
      const warnings = getValidationWarnings(head, adapter);
      const textScaleWarning = warnings.find((w) => w.warning.includes("text-scale"));
      assert.ok(textScaleWarning);
      assert.strictEqual(textScaleWarning.ruleId, "valid-meta-text-scale");
    });

    it("should detect multiple base elements", () => {
      const { head } = createDocument(dedent`
        <base href="/">
        <base href="/app/">
      `);
      const warnings = getValidationWarnings(head, adapter);
      const baseWarning = warnings.find((w) => w.warning.includes("<base>"));
      assert.ok(baseWarning);
      assert.strictEqual(baseWarning.elements?.length, 2);
    });

    it("should detect CSP meta tag", () => {
      const { head } = createDocument(dedent`
        <meta charset="utf-8">
        <title>Test</title>
        <meta name="viewport" content="width=device-width">
        <meta http-equiv="Content-Security-Policy" content="default-src 'self'">
      `);
      const cspMeta = head.querySelector('meta[http-equiv="Content-Security-Policy"]');
      const { warnings } = getCustomValidations(cspMeta, adapter);
      assert.ok(warnings?.some((w) => w.includes("meta CSP discouraged")));
    });

    it("should return warnings array", () => {
      // Note: jsdom doesn't allow invalid elements in <head>, so we skip this test
      // In a real browser, invalid elements would be caught
      const { head } = createDocument(dedent`
        <meta charset="utf-8">
        <title>Test</title>
        <meta name="viewport" content="width=device-width">
      `);
      const warnings = getValidationWarnings(head, adapter);
      assert.ok(Array.isArray(warnings));
    });
  });

  describe("validateCSP", () => {
    it("should warn when no content attribute", () => {
      const element = createElement('<meta http-equiv="Content-Security-Policy">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("content attribute must be set")));
    });

    it("should warn about report-uri directive", () => {
      const element = createElement(
        '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; report-uri /csp-report">',
      );
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("report-uri directive is not supported")));
    });

    it("should warn about frame-ancestors directive", () => {
      const element = createElement('<meta http-equiv="Content-Security-Policy" content="frame-ancestors \'none\'">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("frame-ancestors directive is not supported")));
    });

    it("should warn about sandbox directive", () => {
      const element = createElement('<meta http-equiv="Content-Security-Policy" content="sandbox allow-scripts">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("sandbox directive is not supported")));
    });

    it("should accept valid CSP directives", () => {
      const element = createElement(
        "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'\">",
      );
      const { warnings = [] } = getCustomValidations(element, adapter);
      // Should have meta CSP warning but not directive warnings
      const hasDirectiveWarnings = warnings.some(
        (w) => w.includes("report-uri") || w.includes("frame-ancestors") || w.includes("sandbox"),
      );
      assert.strictEqual(hasDirectiveWarnings, false);
    });
  });

  describe("validateHttpEquiv", () => {
    it("should warn about deprecated X-UA-Compatible", () => {
      const element = createElement('<meta http-equiv="X-UA-Compatible" content="IE=edge">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Internet Explorer") && w.includes("deprecated")));
    });

    it("should warn about cache-control", () => {
      const element = createElement('<meta http-equiv="cache-control" content="no-cache">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Use HTTP headers")));
    });

    it("should warn about pragma", () => {
      const element = createElement('<meta http-equiv="pragma" content="no-cache">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Use HTTP headers")));
    });

    it("should warn about expires", () => {
      const element = createElement('<meta http-equiv="expires" content="0">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Use HTTP headers")));
    });

    it("should warn about x-frame-options", () => {
      const element = createElement('<meta http-equiv="x-frame-options" content="DENY">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("CSP HTTP header") && w.includes("frame-ancestors")));
    });

    it("should warn about refresh with redirect", () => {
      const element = createElement('<meta http-equiv="refresh" content="0; url=https://example.com">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("auto-redirects") && w.includes("discouraged")));
    });

    it("should warn about refresh without URL", () => {
      const element = createElement('<meta http-equiv="refresh" content="30">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("auto-refreshes") && w.includes("discouraged")));
    });

    it("should warn about misused name as http-equiv (description)", () => {
      const element = createElement('<meta http-equiv="description" content="My page">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Did you mean") && w.includes("meta[name=")));
    });

    it("should warn about misused name as http-equiv (keywords)", () => {
      const element = createElement('<meta http-equiv="keywords" content="html, meta">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Did you mean") && w.includes("meta[name=")));
    });

    it("should warn about misused name as http-equiv (viewport)", () => {
      const element = createElement('<meta http-equiv="viewport" content="width=device-width">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Did you mean") && w.includes("meta[name=")));
    });

    it("should warn about misused name as http-equiv (text-scale)", () => {
      const element = createElement('<meta http-equiv="text-scale" content="scale">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Did you mean") && w.includes("meta[name=")));
    });

    it("should warn about set-cookie", () => {
      const element = createElement('<meta http-equiv="set-cookie" content="name=value">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Set-Cookie HTTP header")));
    });

    it("should warn about content-language", () => {
      const element = createElement('<meta http-equiv="content-language" content="en">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("html[lang] attribute")));
    });

    it("should warn about imagetoolbar", () => {
      const element = createElement('<meta http-equiv="imagetoolbar" content="no">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Internet Explorer") && w.includes("deprecated")));
    });

    it('should warn about x-dns-prefetch-control with "on"', () => {
      const element = createElement('<meta http-equiv="x-dns-prefetch-control" content="on">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("enabled by default")));
    });

    it('should warn about x-dns-prefetch-control with "off"', () => {
      const element = createElement('<meta http-equiv="x-dns-prefetch-control" content="off">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("non-standard")));
    });
  });

  describe("validateMetaViewport", () => {
    it("should warn when no content attribute", () => {
      const element = createElement('<meta name="viewport">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("content attribute must be set")));
    });

    it("should warn about user-scalable=no", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, user-scalable=no">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Disabling zooming") && w.includes("user-scalable=no")));
    });

    it("should warn about user-scalable=0", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, user-scalable=0">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Disabling zooming") && w.includes("user-scalable=0")));
    });

    it("should warn about maximum-scale=1", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, maximum-scale=1">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("zoom levels under 2x") && w.includes("maximum-scale=1")));
    });

    it("should warn about maximum-scale=1.5", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, maximum-scale=1.5">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("zoom levels under 2x") && w.includes("maximum-scale=1.5")));
    });

    it("should accept valid numeric width and height", () => {
      const widthEl = createElement('<meta name="viewport" content="width=500">');
      assert.strictEqual(getCustomValidations(widthEl, adapter).warnings?.length ?? 0, 0);

      const heightEl = createElement('<meta name="viewport" content="height=200">');
      assert.strictEqual(getCustomValidations(heightEl, adapter).warnings?.length ?? 0, 0);
    });

    it("should warn about invalid width", () => {
      const outOfRange = createElement('<meta name="viewport" content="width=20000">');
      assert.ok((getCustomValidations(outOfRange, adapter).warnings || []).some((w) => w.includes("Invalid width")));

      const nonNumeric = createElement('<meta name="viewport" content="width=abc">');
      assert.ok((getCustomValidations(nonNumeric, adapter).warnings || []).some((w) => w.includes("Invalid width")));
    });

    it("should warn about invalid height", () => {
      const outOfRange = createElement('<meta name="viewport" content="height=0">');
      assert.ok((getCustomValidations(outOfRange, adapter).warnings || []).some((w) => w.includes("Invalid height")));

      const nonNumeric = createElement('<meta name="viewport" content="height=xyz">');
      assert.ok((getCustomValidations(nonNumeric, adapter).warnings || []).some((w) => w.includes("Invalid height")));
    });

    it("should ignore trailing commas and reject empty numeric scales", () => {
      const trailing = createElement('<meta name="viewport" content="width=device-width, initial-scale=1,">');
      assert.strictEqual(getCustomValidations(trailing, adapter).warnings?.length ?? 0, 0);

      const emptyScale = createElement('<meta name="viewport" content="initial-scale=">');
      const { warnings = [] } = getCustomValidations(emptyScale, adapter);
      assert.ok(warnings.some((w) => w.includes("Values must be numeric")));
      assert.ok(!warnings.some((w) => w.includes("between 0.1 and 10")));

      const whitespaceOnly = createElement('<meta name="viewport" content="   ">');
      assert.ok(
        (getCustomValidations(whitespaceOnly, adapter).warnings || []).some((w) =>
          w.includes("content attribute must be set"),
        ),
      );

      const commasOnly = createElement('<meta name="viewport" content=" , , ">');
      assert.ok(
        (getCustomValidations(commasOnly, adapter).warnings || []).some((w) =>
          w.includes("content attribute must be set"),
        ),
      );

      const hexWidth = createElement('<meta name="viewport" content="width=0x100, initial-scale=0b1">');
      const hexWarnings = getCustomValidations(hexWidth, adapter).warnings || [];
      assert.ok(hexWarnings.some((w) => w.includes("Invalid width")));
      assert.ok(hexWarnings.some((w) => w.includes("Values must be numeric")));
    });

    it("should only flag duplicate viewport on the second element", () => {
      const { head } = createDocument(`
        <meta name="viewport" content="width=device-width">
        <meta name="viewport" content="width=device-width">
      `);
      const viewports = head.querySelectorAll('meta[name="viewport"]');
      assert.strictEqual(getCustomValidations(viewports[0], adapter).warnings?.length ?? 0, 0);
      const second = getCustomValidations(viewports[1], adapter);
      assert.ok((second.warnings || []).some((w) => w.includes("already been declared")));
      assert.strictEqual(second.payload?.firstMetaViewport, viewports[0]);
    });

    it("should warn about minimum-scale out of range", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, minimum-scale=0.05">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("minimum zoom level")));
    });

    it("should warn about maximum-scale out of range", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, maximum-scale=15">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("maximum zoom level")));
    });

    it("should warn about initial-scale out of range", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, initial-scale=0.05">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("initial zoom level")));
    });

    it("should warn about shrink-to-fit", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, shrink-to-fit=no">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("shrink-to-fit") && w.includes("obsolete")));
    });

    it("should warn about invalid directives", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, foo=bar">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Invalid viewport directive")));
    });

    it("should warn about invalid viewport-fit value", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, viewport-fit=invalid">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      // viewport-fit warnings say "Unsupported value"
      assert.ok(warnings.some((w) => w.includes("Unsupported value") && w.includes("invalid")));
    });

    it("should warn about invalid interactive-widget value", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, interactive-widget=invalid">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Unsupported value") && w.includes("invalid")));
    });

    it("should accept valid viewport", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, initial-scale=1">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(warnings.length, 0);
    });

    it("should accept viewport with maximum-scale=2", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, maximum-scale=2">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      // Should not have accessibility warnings
      const hasAccessibilityWarning = warnings.some((w) => w.includes("accessibility"));
      assert.strictEqual(hasAccessibilityWarning, false);
    });

    it("should accept valid viewport-fit value", () => {
      const element = createElement('<meta name="viewport" content="width=device-width, viewport-fit=cover">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(warnings.length, 0);
    });
  });

  describe("validateMetaTextScale", () => {
    it("should warn when no content attribute", () => {
      const element = createElement('<meta name="text-scale">');
      const { ruleId, warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(ruleId, "valid-meta-text-scale");
      assert.ok(warnings.some((w) => w.includes("content attribute must be set")));
      assert.strictEqual(hasValidationWarning(element, adapter), true);
    });

    it("should warn when content attribute is empty", () => {
      const element = createElement('<meta name="text-scale" content="   ">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("content attribute must be set")));
    });

    it("should warn about unsupported value", () => {
      const element = createElement('<meta name="text-scale" content="auto">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("Unsupported value") && w.includes("auto")));
    });

    it('should accept valid "legacy" value', () => {
      const element = createElement('<meta name="text-scale" content="legacy">');
      const { ruleId, warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(ruleId, "valid-meta-text-scale");
      assert.strictEqual(warnings.length, 0);
      assert.strictEqual(hasValidationWarning(element, adapter), false);
    });

    it('should accept valid "scale" value', () => {
      const element = createElement('<meta name="text-scale" content="scale">');
      const { ruleId, warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(ruleId, "valid-meta-text-scale");
      assert.strictEqual(warnings.length, 0);
      assert.strictEqual(hasValidationWarning(element, adapter), false);
    });

    it("should accept case-insensitive and whitespace-padded value", () => {
      const element = createElement('<meta name="TEXT-SCALE" content=" SCALE ">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(warnings.length, 0);
    });

    it("should warn on duplicate text-scale element", () => {
      const { head } = createDocument(dedent`
        <meta name="text-scale" content="scale">
        <meta name="text-scale" content="scale">
      `);
      const elements = adapter.getChildren(head);
      const first = getCustomValidations(elements[0], adapter);
      const second = getCustomValidations(elements[1], adapter);
      assert.strictEqual(first.warnings?.length, 0);
      assert.ok(second.warnings?.some((w) => w.includes("Another meta text-scale element")));
      assert.strictEqual(second.payload?.firstMetaTextScale, elements[0]);
    });
  });

  describe("validateOriginTrial", () => {
    /** @param {Record<string, any>} payload */
    function createTestToken(payload) {
      const jsonStr = JSON.stringify(payload);
      const jsonBuf = new TextEncoder().encode(jsonStr);
      const fullBuf = new Uint8Array(69 + jsonBuf.length);
      const view = new DataView(fullBuf.buffer);
      view.setUint32(65, jsonBuf.length, false);
      fullBuf.set(jsonBuf, 69);
      return btoa(String.fromCharCode(...fullBuf));
    }

    it("should validate token origin against pageOrigin when specified", () => {
      const token = createTestToken({
        origin: "https://rviscomi.dev:443",
        isSubdomain: false,
        isThirdParty: false,
        expiry: 2000000000,
      });
      const element = createElement(`<meta http-equiv="origin-trial" content="${token}">`);

      // When pageOrigin matches token origin, no origin warnings
      const validRes = getCustomValidations(element, adapter, null, "https://rviscomi.dev");
      assert.strictEqual(validRes.warnings?.length || 0, 0);

      // When pageOrigin differs from token origin, warning is emitted
      const invalidRes = getCustomValidations(element, adapter, null, "https://rviscomi.github.io");
      assert.ok(invalidRes.warnings?.some((w) => w.includes("invalid third-party origin")));
    });

    it("should allow subdomain origin trial token when isSubdomain is true and page is a subdomain", () => {
      const ytToken = createTestToken({
        origin: "https://youtube.com:443",
        isSubdomain: true,
        isThirdParty: false,
        expiry: 2000000000,
      });
      const element = createElement(`<meta http-equiv="origin-trial" content="${ytToken}">`);
      const validRes = getCustomValidations(element, adapter, null, "https://www.youtube.com");
      assert.strictEqual(validRes.warnings?.length || 0, 0);
    });

    it("should NOT allow subdomain token if page is parent domain instead of subdomain", () => {
      const token = createTestToken({
        origin: "https://sub.example.com:443",
        isSubdomain: true,
        isThirdParty: false,
        expiry: 2000000000,
      });
      const element = createElement(`<meta http-equiv="origin-trial" content="${token}">`);
      const res = getCustomValidations(element, adapter, null, "https://example.com");
      assert.ok(res.warnings?.some((w) => w.includes("invalid third-party origin")));
    });

    it("should still warn for expired tokens even when pageOrigin matches", () => {
      const expiredToken = createTestToken({
        origin: "https://rviscomi.dev:443",
        isSubdomain: false,
        isThirdParty: false,
        expiry: 1000000000,
      });
      const element = createElement(`<meta http-equiv="origin-trial" content="${expiredToken}">`);
      const res = getCustomValidations(element, adapter, null, "https://rviscomi.dev");
      assert.ok(res.warnings?.some((w) => w.includes("expired")));
    });
  });

  describe("validateContentType", () => {
    it("should warn about duplicate charset declarations", () => {
      const { head } = createDocument(dedent`
        <meta charset="utf-8">
        <meta http-equiv="content-type" content="text/html; charset=utf-8">
      `);
      const httpEquiv = head.querySelector("meta[http-equiv]");
      const { warnings = [] } = getCustomValidations(httpEquiv, adapter);
      assert.ok(warnings.some((w) => w.includes("There can only be one")));
    });

    it("should warn about non-UTF-8 charset", () => {
      const element = createElement('<meta charset="iso-8859-1">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("UTF-8 encoding") && w.includes("iso-8859-1")));
    });

    it("should warn about non-UTF-8 in http-equiv content-type", () => {
      const element = createElement('<meta http-equiv="content-type" content="text/html; charset=iso-8859-1">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("UTF-8 encoding")));
    });

    it("should accept UTF-8 charset", () => {
      const element = createElement('<meta charset="utf-8">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(warnings.length, 0);
    });

    it("should accept UTF-8 in http-equiv content-type", () => {
      const element = createElement('<meta http-equiv="content-type" content="text/html; charset=utf-8">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      // Should have CSP-related warning but not charset warning
      const hasCharsetWarning = warnings.some((w) => w.includes("charset") || w.includes("UTF-8"));
      assert.strictEqual(hasCharsetWarning, false);
    });
  });

  describe("validateDefaultStyle", () => {
    it("should warn when no content attribute", () => {
      const element = createElement('<meta http-equiv="default-style">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("content attribute must be set")));
    });

    it("should warn when no matching alternate stylesheet", () => {
      const { head } = createDocument(dedent`
        <meta http-equiv="default-style" content="MyTheme">
      `);
      const meta = head.querySelector("meta");
      const { warnings = [] } = getCustomValidations(meta, adapter);
      assert.ok(warnings.some((w) => w.includes("No alternate stylesheet found")));
    });

    it("should always warn about FOUC", () => {
      const { head } = createDocument(dedent`
        <meta http-equiv="default-style" content="MyTheme">
        <link rel="alternate stylesheet" title="MyTheme" href="theme.css">
      `);
      const meta = head.querySelector("meta");
      const { warnings = [] } = getCustomValidations(meta, adapter);
      assert.ok(warnings.some((w) => w.includes("flash of unstyled content")));
    });
  });

  describe("validateInvalidFontPreload", () => {
    it("should warn when crossorigin is missing", () => {
      const element = createElement('<link rel="preload" as="font" href="font.woff2">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.ok(warnings.some((w) => w.includes("crossorigin attribute")));
    });

    it("should not warn when crossorigin is present", () => {
      const element = createElement('<link rel="preload" as="font" href="font.woff2" crossorigin>');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(warnings.length, 0);
    });

    it("should not warn when crossorigin is present with value", () => {
      const element = createElement('<link rel="preload" as="font" href="font.woff2" crossorigin="anonymous">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      assert.strictEqual(warnings.length, 0);
    });

    it("should not warn for non-font preload", () => {
      const element = createElement('<link rel="preload" as="script" href="script.js">');
      const { warnings = [] } = getCustomValidations(element, adapter);
      // May have other warnings (like unnecessary preload), but not font-specific ones
      const hasFontWarning = warnings.some((w) => w.includes("crossorigin attribute"));
      assert.strictEqual(hasFontWarning, false);
    });
  });

  // Note: Preload validation tests are skipped because isUnnecessaryPreload
  // requires document.baseURI which isn't available in the Node.js test environment.
  // These validations work correctly in browser contexts where document is global.
  // This functionality is indirectly tested through integration tests.

  describe("invalid elements", () => {
    it("should detect div in head", () => {
      const { head } = createDocument("<div>Invalid</div>");
      const div = head.querySelector("div");
      if (div) {
        assert.strictEqual(isValidElement(div, adapter), false);
        assert.strictEqual(hasValidationWarning(div, adapter), true);
      }
    });

    it("should detect span in head", () => {
      const { head } = createDocument("<span>Invalid</span>");
      const span = head.querySelector("span");
      if (span) {
        assert.strictEqual(isValidElement(span, adapter), false);
        assert.strictEqual(hasValidationWarning(span, adapter), true);
      }
    });

    it("should detect p in head", () => {
      const { head } = createDocument("<p>Invalid</p>");
      const p = head.querySelector("p");
      if (p) {
        assert.strictEqual(isValidElement(p, adapter), false);
        assert.strictEqual(hasValidationWarning(p, adapter), true);
      }
    });

    it("should detect img inside noscript in head", () => {
      const { head } = createDocument('<noscript><img src="pixel.gif"></noscript>');
      const noscript = head.querySelector("noscript");
      assert.ok(noscript);
      assert.strictEqual(isValidElement(noscript, adapter), true);
      assert.strictEqual(hasValidationWarning(noscript, adapter), true);
      const warnings = getValidationWarnings(head, adapter);
      assert.ok(warnings.some((w) => w.warning.toLowerCase().includes("img elements are not allowed")));
    });

    it("should allow arbitrary elements inside template in head (including AST-like adapters)", () => {
      const astAdapter = /** @type {any} */ ({
        getTagName: (/** @type {any} */ n) => n?.tag || "",
        getAttribute: () => null,
        hasAttribute: () => false,
        getAttributeNames: () => [],
        getTextContent: () => "",
        getChildren: (/** @type {any} */ n) => n?.children || [],
        getParent: (/** @type {any} */ n) => n?.parent || null,
        getSiblings: () => [],
        isElement: () => true,
        stringify: (/** @type {any} */ n) => `<${n?.tag}>`,
      });
      const divChild = { tag: "div", children: [] };
      const templateNode = { tag: "template", children: [divChild] };
      const titleNode = { tag: "title", children: [] };
      const headNode = { tag: "head", children: [titleNode, templateNode] };
      assert.strictEqual(hasValidationWarning(templateNode, astAdapter), false);
      const warnings = getValidationWarnings(headNode, astAdapter);
      assert.strictEqual(
        warnings.some((w) => w.ruleId === "no-invalid-head-elements"),
        false,
      );
    });

    it("should disallow non-link/meta/style head elements inside noscript", () => {
      const { head } = createDocument("<noscript><title>Bad</title><script>1</script></noscript>");
      const noscript = head.querySelector("noscript");
      assert.ok(noscript);
      assert.strictEqual(hasValidationWarning(noscript, adapter), true);
      const warnings = getValidationWarnings(head, adapter);
      assert.ok(
        warnings.some((w) => w.warning.toLowerCase().includes("title elements are not allowed inside <noscript>")),
      );
      assert.ok(
        warnings.some((w) => w.warning.toLowerCase().includes("script elements are not allowed inside <noscript>")),
      );
    });

    it("should only flag second base element as duplicate", () => {
      const { head } = createDocument('<base href="/a/"><base href="/b/">');
      const bases = head.querySelectorAll("base");
      assert.strictEqual(hasValidationWarning(bases[0], adapter), false);
      assert.strictEqual(hasValidationWarning(bases[1], adapter), true);
    });
  });

  describe("edge case regressions", () => {
    it("should detect case-insensitive and multiline CSP directives", () => {
      const el = createElement(
        '<meta http-equiv="Content-Security-Policy" content="\n  Frame-Ancestors \'none\';\n  Report-Uri\t/csp;\n  SANDBOX allow-scripts;">',
      );
      const { warnings = [] } = getCustomValidations(el, adapter);
      assert.ok(warnings.some((w) => w.includes("frame-ancestors")));
      assert.ok(warnings.some((w) => w.includes("report-uri")));
      assert.ok(warnings.some((w) => w.includes("sandbox")));
    });

    it("should not throw on origin trial token with invalid origin or missing expiry and enforce scheme", () => {
      /** @param {Record<string, any>} obj */
      function encodeToken(obj) {
        const json = new TextEncoder().encode(JSON.stringify(obj));
        const buf = new Uint8Array(69 + json.length);
        new DataView(buf.buffer).setUint32(65, json.length, false);
        buf.set(json, 69);
        return btoa(String.fromCharCode(...buf));
      }

      const badOriginEl = createElement(
        `<meta http-equiv="origin-trial" content="${encodeToken({ origin: "not-a-url", expiry: 9999999999 })}">`,
      );
      const badOriginRes = getCustomValidations(badOriginEl, adapter, null, "https://example.com");
      assert.ok((badOriginRes.warnings || []).some((w) => w.includes("invalid origin")));

      // Even when pageOrigin is null/omitted, malformed token origins must be flagged
      const badOriginNullPageRes = getCustomValidations(badOriginEl, adapter, null, null);
      assert.ok((badOriginNullPageRes.warnings || []).some((w) => w.includes("invalid origin")));

      // A malformed pageOrigin should not blame a valid token
      const validOriginEl = createElement(
        `<meta http-equiv="origin-trial" content="${encodeToken({ origin: "https://example.com", expiry: 9999999999 })}">`,
      );
      const badTargetRes = getCustomValidations(validOriginEl, adapter, null, "not-a-valid-page-origin");
      assert.strictEqual(badTargetRes.warnings?.length ?? 0, 0);

      const missingExpiryEl = createElement(
        `<meta http-equiv="origin-trial" content="${encodeToken({ origin: "https://example.com" })}">`,
      );
      const missingExpiryRes = getCustomValidations(missingExpiryEl, adapter, null, "https://example.com");
      assert.ok((missingExpiryRes.warnings || []).some((w) => w.includes("invalid expiry")));

      const schemeMismatchEl = createElement(
        `<meta http-equiv="origin-trial" content="${encodeToken({ origin: "https://example.com", expiry: 9999999999, isSubdomain: true })}">`,
      );
      const schemeRes = getCustomValidations(schemeMismatchEl, adapter, null, "http://sub.example.com");
      assert.ok((schemeRes.warnings || []).some((w) => w.includes("invalid third-party origin")));
    });

    it("should accept quoted charset and trailing semicolon in http-equiv content-type and reject unclosed/mismatched quotes", () => {
      const quoted = createElement('<meta http-equiv="content-type" content=\'text/html; charset="utf-8";\'>');
      assert.strictEqual(getCustomValidations(quoted, adapter).warnings?.length ?? 0, 0);

      const unclosed = createElement('<meta http-equiv="content-type" content=\'text/html; charset="utf-8\'>');
      assert.ok((getCustomValidations(unclosed, adapter).warnings || []).some((w) => w.includes("UTF-8 encoding")));

      const mismatched = createElement('<meta http-equiv="content-type" content="text/html; charset=\'utf-8&quot;">');
      assert.ok((getCustomValidations(mismatched, adapter).warnings || []).some((w) => w.includes("UTF-8 encoding")));

      const trailingGarbage = createElement(
        '<meta http-equiv="content-type" content="text/html; charset=utf-8 bogus">',
      );
      assert.ok(
        (getCustomValidations(trailingGarbage, adapter).warnings || []).some((w) => w.includes("UTF-8 encoding")),
      );
    });

    it("should give an accurate message when http-equiv content-type has missing, empty, or malformed content", () => {
      const missingContent = createElement('<meta http-equiv="content-type">');
      const missingRes = getCustomValidations(missingContent, adapter);
      assert.ok(missingRes.warnings?.some((w) => w.includes('expected content="text/html; charset=utf-8"')));
      assert.ok(missingRes.warnings?.every((w) => !w.includes("undefined")));
      assert.strictEqual(missingRes.payload?.charset, null);

      const malformedContent = createElement('<meta http-equiv="content-type" content="charset=utf-8">');
      const malformedRes = getCustomValidations(malformedContent, adapter);
      assert.ok(malformedRes.warnings?.some((w) => w.includes('expected content="text/html; charset=utf-8"')));
      assert.ok(malformedRes.warnings?.every((w) => !w.includes("undefined")));
      assert.strictEqual(malformedRes.payload?.charset, null);

      const emptyQuoted = createElement('<meta http-equiv="content-type" content=\'text/html; charset=""\'>');
      const emptyQuotedRes = getCustomValidations(emptyQuoted, adapter);
      assert.ok(emptyQuotedRes.warnings?.some((w) => w.includes('expected content="text/html; charset=utf-8"')));
      assert.strictEqual(emptyQuotedRes.payload?.charset, null);

      const emptyAttr = createElement('<meta charset="">');
      const emptyAttrRes = getCustomValidations(emptyAttr, adapter);
      assert.ok(emptyAttrRes.warnings?.some((w) => w.includes("Documents are required to use UTF-8 encoding.")));
      assert.strictEqual(emptyAttrRes.payload?.charset, null);
    });

    it("should pick ruleId from failing validator when multiple validators match", () => {
      const el = createElement('<meta charset="utf-8" http-equiv="x-ua-compatible" content="IE=edge">');
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "no-invalid-http-equiv");
    });

    it("should not flag preload as unnecessary when matched only by icon, print stylesheet, or non-JS script", () => {
      const { head } = createDocument(`
        <link rel="preload" as="image" href="/icon.png">
        <link rel="icon" href="/icon.png">
        <link rel="preload" as="style" href="/print.css">
        <link rel="stylesheet" media="print" href="/print.css">
        <link rel="preload" as="fetch" href="/data.txt" crossorigin>
        <script type="text/plain" src="/data.txt"></script>
        <link rel="preload noop" as="style" href="/main.css">
        <link rel="stylesheet" href="/main.css">
      `);
      const preloads = head.querySelectorAll(PRELOAD_SELECTOR);
      assert.strictEqual(preloads.length, 4);
      assert.strictEqual(getCustomValidations(preloads[0], adapter, head).warnings?.length ?? 0, 0);
      assert.strictEqual(getCustomValidations(preloads[1], adapter, head).warnings?.length ?? 0, 0);
      assert.strictEqual(getCustomValidations(preloads[2], adapter, head).warnings?.length ?? 0, 0);
      assert.ok(
        (getCustomValidations(preloads[3], adapter, head).warnings || []).some((w) =>
          w.includes("little to no effect"),
        ),
      );
    });

    it("should ignore disabled stylesheets and nomodule scripts in no-unnecessary-preload, flag 2nd+ duplicate preloads, and allow art-directed media preloads", () => {
      const { head } = createDocument(`
        <link rel="preload" as="style" href="/dark-theme.css">
        <link rel="stylesheet" href="/dark-theme.css" disabled>
        <link rel="preload" as="script" href="/legacy.js">
        <script src="/legacy.js" nomodule></script>
        <link rel="preload" as="font" type="font/woff2" href="/font.woff2" crossorigin>
        <link rel="preload" as="font" type="font/woff2" href="/font.woff2" crossorigin>
        <link rel="preload" as="image" media="(width < 480px)" href="/hero.png" imagesrcset="/hero-sm.png 480w" imagesizes="100vw">
        <link rel="preload" as="image" media="(width >= 480px)" href="/hero.png" imagesrcset="/hero-lg.png 1200w" imagesizes="100vw">
        <link rel="preload" as="image" imagesrcset="/glow.webp 1x, /glow@2x.webp 2x">
        <link rel="preload" as="image" imagesrcset="/glow.webp 1x, /glow@2x.webp 2x">
      `);
      const preloads = head.querySelectorAll(PRELOAD_SELECTOR);
      assert.strictEqual(preloads.length, 8);
      // Disabled stylesheet & nomodule script do not make preloads redundant
      assert.strictEqual(hasValidationWarning(preloads[0], adapter), false);
      assert.strictEqual(hasValidationWarning(preloads[1], adapter), false);
      // Duplicate font preload: first is valid, second is flagged
      assert.strictEqual(hasValidationWarning(preloads[2], adapter), false);
      assert.strictEqual(hasValidationWarning(preloads[3], adapter), true);
      // Responsive image preloads with distinct media/imagesrcset sharing fallback href are both valid
      assert.strictEqual(hasValidationWarning(preloads[4], adapter), false);
      assert.strictEqual(hasValidationWarning(preloads[5], adapter), false);
      // Duplicate imagesrcset-only preloads: first is valid, second is flagged
      assert.strictEqual(hasValidationWarning(preloads[6], adapter), false);
      assert.strictEqual(hasValidationWarning(preloads[7], adapter), true);

      // Preloads differing in crossorigin CORS mode or type are not duplicates
      const { head: corsTypeHead } = createDocument(`
        <link rel="preload" as="font" href="/f.woff2">
        <link rel="preload" as="font" href="/f.woff2" crossorigin>
        <link rel="preload" as="image" href="/hero" type="image/avif">
        <link rel="preload" as="image" href="/hero" type="image/webp">
      `);
      const corsTypePreloads = corsTypeHead.querySelectorAll(PRELOAD_SELECTOR);
      assert.strictEqual(hasValidationWarning(corsTypePreloads[0], adapter), true); // missing crossorigin on font
      assert.strictEqual(hasValidationWarning(corsTypePreloads[1], adapter), false); // valid crossorigin font
      assert.strictEqual(hasValidationWarning(corsTypePreloads[2], adapter), false);
      assert.strictEqual(hasValidationWarning(corsTypePreloads[3], adapter), false);

      // Whitespace-only href preloads should not trigger no-unnecessary-preload warnings
      const { head: blankHead } = createDocument(`
        <link rel="preload" as="script" href="   ">
        <link rel="preload" as="script" href="   ">
        <link rel="stylesheet" href="   ">
      `);
      const blankPreloads = blankHead.querySelectorAll(PRELOAD_SELECTOR);
      for (const blankPreload of blankPreloads) {
        const res = getCustomValidations(blankPreload, adapter, blankHead);
        assert.strictEqual(
          (res.warnings || []).some((w) => w.includes("already discoverable")),
          false,
        );
      }
    });
  });
});
