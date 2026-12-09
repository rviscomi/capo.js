import { describe, it } from "node:test";
import assert from "node:assert";
import { JSDOM } from "jsdom";
import { BrowserAdapter } from "../../src/adapters/browser.js";
import { analyzeHead } from "../../src/analyzer.js";
import { validateHeaders } from "../../src/lib/validations/http-headers.js";

/**
 * Create a synthetic Origin Trial token matching Chromium's binary v3 format.
 *
 * @param {object} payload
 * @returns {string}
 */
function createOriginTrialToken(payload) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const buffer = new Uint8Array(69 + jsonBytes.length);
  const view = new DataView(buffer.buffer);
  view.setUint32(65, jsonBytes.length, false);
  buffer.set(jsonBytes, 69);
  return Buffer.from(buffer).toString("base64");
}

/**
 * Helper to create a head element from HTML string.
 *
 * @param {string} headHtml
 */
function createHead(headHtml) {
  const dom = new JSDOM(`<!doctype html><html><head>${headHtml}</head><body></body></html>`);
  return { head: dom.window.document.head, adapter: new BrowserAdapter() };
}

describe("HTTP response header validations", () => {
  describe("Category 1: Shared <head> + HTTP header validations", () => {
    it("should validate Content-Security-Policy duplicate directives and deprecated report-uri", () => {
      const { headerValidations } = validateHeaders({
        "Content-Security-Policy": "default-src 'self'; default-src https:; report-uri /csp",
      });
      assert.strictEqual(headerValidations.length, 1);
      assert.ok(headerValidations[0].warnings.some((w) => w.includes('Duplicate CSP directive "default-src"')));
      assert.ok(headerValidations[0].warnings.some((w) => w.includes("report-uri")));
    });

    it("should not warn on report-uri when paired with report-to", () => {
      const { headerValidations } = validateHeaders({
        "Content-Security-Policy": "default-src 'self'; report-uri /csp; report-to csp-endpoint",
      });
      assert.strictEqual(headerValidations.length, 0);
    });

    it("should decode and validate RFC 8941 double-quoted Origin-Trial header tokens", () => {
      const future = Math.floor(Date.now() / 1000) + 86400;
      const past = Math.floor(Date.now() / 1000) - 86400;
      const validToken = createOriginTrialToken({
        origin: "https://example.com:443",
        feature: "TestFeature",
        expiry: future,
      });
      const expiredToken = createOriginTrialToken({
        origin: "https://example.com:443",
        feature: "ExpiredFeature",
        expiry: past,
      });

      const { headerValidations } = validateHeaders(
        {
          "Origin-Trial": `"${validToken}", "${expiredToken}"`,
        },
        null,
        null,
        { pageUrl: "https://example.com/page" },
      );

      assert.strictEqual(headerValidations.length, 1);
      assert.strictEqual(headerValidations[0].header, "Origin-Trial");
      assert.ok(headerValidations[0].warnings.some((w) => w.includes("expired")));
    });

    it("should validate Content-Type charset, XHTML, Fetch comma-joined duplicates, and missing charset in both header and <head>", () => {
      const { head: emptyHead, adapter } = createHead("<title>No charset</title>");
      const missingBoth = validateHeaders({ "Content-Type": "text/html" }, emptyHead, adapter);
      assert.strictEqual(missingBoth.headerValidations.length, 1);
      assert.ok(missingBoth.headerValidations[0].warnings[0].includes("omits a charset"));

      const { head: utf8Head } = createHead('<meta charset="utf-8"><title>OK</title>');
      const headerOmittedMetaPresent = validateHeaders({ "Content-Type": "text/html" }, utf8Head, adapter);
      assert.strictEqual(headerOmittedMetaPresent.headerValidations.length, 0);

      const xhtmlWithoutCharset = validateHeaders({ "Content-Type": "application/xhtml+xml" }, emptyHead, adapter);
      assert.strictEqual(xhtmlWithoutCharset.headerValidations.length, 0);

      const nonUtf8 = validateHeaders({ "Content-Type": "text/html; charset=iso-8859-1" }, emptyHead, adapter);
      assert.strictEqual(nonUtf8.headerValidations.length, 1);
      assert.ok(nonUtf8.headerValidations[0].warnings[0].includes("UTF-8"));

      // Fetch Headers joins repeated Content-Type headers with ", "
      const fetchHeaders = new Headers();
      fetchHeaders.append("Content-Type", "text/html");
      fetchHeaders.append("Content-Type", "text/html; charset=utf-8");
      const joinedDup = validateHeaders(fetchHeaders, emptyHead, adapter);
      assert.strictEqual(joinedDup.headerValidations.length, 1);
      assert.ok(
        joinedDup.headerValidations[0].warnings.some((w) => w.includes("Multiple Content-Type headers found (2)")),
      );
      assert.ok(!joinedDup.headerValidations[0].warnings.some((w) => w.includes("Invalid Content-Type")));
    });

    it("should validate Link preload as, unsupported Chromium as destinations, font crossorigin, nopush, and fetchpriority without flagging Early Hints-eligible preloads", () => {
      const { head, adapter } = createHead('<link rel="stylesheet" href="/app/styles.css">');
      const { headerValidations } = validateHeaders(
        {
          Link: [
            "<styles.css>; rel=preload; as=style; nopush",
            "</early.css>; rel=preload; as=style",
            "</font.woff2>; rel=preload; as=font",
            "</script.js>; rel=preload; fetchpriority=urgent",
            "</embed.html>; rel=preload; as=document",
          ].join(", "),
        },
        head,
        adapter,
        { pageUrl: "https://example.com/app/index.html" },
      );

      // </early.css> and <styles.css> (without nopush) are not flagged as "already discoverable"
      assert.strictEqual(headerValidations.length, 4);
      assert.ok(headerValidations[0].warnings.some((w) => w.includes("nopush")));
      assert.ok(!headerValidations[0].warnings.some((w) => w.includes("already discoverable")));
      assert.ok(headerValidations[1].warnings.some((w) => w.includes("crossorigin")));
      assert.ok(headerValidations[2].warnings.some((w) => w.includes('"as" parameter')));
      assert.ok(headerValidations[2].warnings.some((w) => w.includes("fetchpriority")));
      assert.ok(headerValidations[3].warnings.some((w) => w.includes('as="document"')));
    });

    it("should validate Refresh, Default-Style, and X-UA-Compatible headers", () => {
      const { head, adapter } = createHead('<link rel="alternate stylesheet" title="Dark" href="/dark.css">');
      const { headerValidations } = validateHeaders(
        {
          Refresh: "5; url=https://example.com/next",
          "Default-Style": "Missing",
          "X-UA-Compatible": "IE=edge",
        },
        head,
        adapter,
      );

      assert.strictEqual(headerValidations.length, 3);
      assert.ok(headerValidations[0].warnings.some((w) => w.includes("HTTP 3XX")));
      assert.ok(headerValidations[1].warnings.some((w) => w.includes('title="Missing"')));
      assert.ok(headerValidations[2].warnings.some((w) => w.includes("Internet Explorer")));
    });
  });

  describe("Category 2: HTTP-header-only validations", () => {
    it("should flag Content-Security-Policy-Report-Only without reporting directives", () => {
      const missingReport = validateHeaders({
        "Content-Security-Policy-Report-Only": "default-src 'self'",
      });
      assert.strictEqual(missingReport.headerValidations.length, 1);
      assert.ok(missingReport.headerValidations[0].warnings[0].includes("no effect"));

      const withReportTo = validateHeaders({
        "Content-Security-Policy-Report-Only": "default-src 'self'; report-to csp",
      });
      assert.strictEqual(withReportTo.headerValidations.length, 0);
    });

    it("should validate Speculation-Rules RFC 8941 double-quoted string syntax", () => {
      const valid = validateHeaders({ "Speculation-Rules": '"/rules.json"' }, null, null, {
        pageUrl: "https://example.com/",
      });
      assert.strictEqual(valid.headerValidations.length, 0);

      const unquoted = validateHeaders({ "Speculation-Rules": "/rules.json" }, null, null, {
        pageUrl: "https://example.com/",
      });
      assert.strictEqual(unquoted.headerValidations.length, 1);
      assert.ok(unquoted.headerValidations[0].warnings[0].includes("double-quoted"));
    });

    it("should validate X-DNS-Prefetch-Control", () => {
      const { headerValidations } = validateHeaders({ "X-DNS-Prefetch-Control": "on" });
      assert.strictEqual(headerValidations.length, 1);
      assert.ok(headerValidations[0].warnings[0].includes("enabled by default"));
    });

    it("should validate Accept-CH and Critical-CH RFC 8941 tokens, subset rule, HTTPS, and deprecated hints", () => {
      const { headerValidations } = validateHeaders(
        {
          "Accept-CH": 'DPR, "Sec-CH-UA"',
          "Critical-CH": "Sec-CH-UA-Platform",
        },
        null,
        null,
        { pageUrl: "http://example.com/" },
      );

      assert.strictEqual(headerValidations.length, 2);
      const acceptWarnings = headerValidations[0].warnings;
      const criticalWarnings = headerValidations[1].warnings;
      assert.ok(acceptWarnings.some((w) => w.includes("insecure")));
      assert.ok(acceptWarnings.some((w) => w.includes("deprecated")));
      assert.ok(acceptWarnings.some((w) => w.includes("unquoted")));
      assert.ok(criticalWarnings.some((w) => w.includes("must also be listed in the Accept-CH")));
    });
  });

  describe("Category 3: Cross-boundary (<head> <-> HTTP header) intersections", () => {
    it("should ignore agreeing UTF-8 charset and warn on charset mismatch", () => {
      const { head: utf8Head, adapter } = createHead('<meta charset="utf-8">');
      const agreeing = analyzeHead(utf8Head, adapter, {
        headers: { "Content-Type": 'text/html; charset="UTF-8"' },
      });
      assert.strictEqual(agreeing.headerValidations.length, 0);
      assert.strictEqual(agreeing.customValidations.length, 0);

      const { head: latinHead } = createHead('<meta charset="iso-8859-1">');
      const mismatch = analyzeHead(latinHead, adapter, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
      assert.strictEqual(mismatch.customValidations.length, 1);
      assert.ok(mismatch.customValidations[0].warnings.some((w) => w.includes("Charset mismatch")));
    });

    it("should warn when enforcing CSP header and <meta> CSP coexist, but not for CSP-Report-Only", () => {
      const { head, adapter } = createHead(
        '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">',
      );

      const enforcing = analyzeHead(head, adapter, {
        headers: { "Content-Security-Policy": "default-src 'self'" },
      });
      assert.strictEqual(enforcing.customValidations.length, 1);
      // Merged into the existing <meta> CSP customValidation while preserving both ruleIds
      assert.ok(enforcing.customValidations[0].warnings.some((w) => w.includes("meta CSP discouraged")));
      assert.ok(enforcing.customValidations[0].warnings.some((w) => w.includes("intersection")));
      assert.deepStrictEqual(enforcing.customValidations[0].ruleIds, ["no-meta-csp", "header-meta-csp-conflict"]);

      const reportOnly = analyzeHead(head, adapter, {
        headers: { "Content-Security-Policy-Report-Only": "default-src 'self'; report-to csp" },
      });
      assert.strictEqual(reportOnly.customValidations.length, 1);
      assert.ok(!reportOnly.customValidations[0].warnings.some((w) => w.includes("intersection")));
    });

    it("should detect duplicate Link hints respecting <base href> on <head> and ignoring it on HTTP Link", () => {
      const { head, adapter } = createHead(`
        <base href="https://example.com/assets/">
        <link rel="preload" href="app.js" as="script" crossorigin>
        <link rel="preconnect" href="https://cdn.example.com/foo">
      `);

      const result = analyzeHead(head, adapter, {
        pageUrl: "https://example.com/page/index.html",
        headers: {
          Link: ["</assets/app.js>; rel=preload; as=style", "<https://cdn.example.com>; rel=preconnect"].join(", "),
        },
      });

      const preloadWarn = result.customValidations.find((v) => v.warnings.some((w) => w.includes("Duplicate preload")));
      assert.ok(preloadWarn, "Should detect duplicate preload across <base href>");
      assert.ok(preloadWarn.warnings.some((w) => w.includes('Conflicting preload "as"')));
      assert.ok(preloadWarn.warnings.some((w) => w.includes('Conflicting preload "crossorigin"')));

      const preconnectWarn = result.customValidations.find((v) =>
        v.warnings.some((w) => w.includes("Duplicate preconnect")),
      );
      assert.ok(preconnectWarn, "Should detect duplicate preconnect by origin");
    });

    it("should detect duplicate Origin-Trial token across quoted header and unquoted <meta>", () => {
      const future = Math.floor(Date.now() / 1000) + 86400;
      const token = createOriginTrialToken({
        origin: "https://example.com:443",
        feature: "TestFeature",
        expiry: future,
      });
      const { head, adapter } = createHead(`<meta http-equiv="origin-trial" content="${token}">`);

      const result = analyzeHead(head, adapter, {
        pageUrl: "https://example.com/",
        headers: { "Origin-Trial": `"${token}"` },
      });

      assert.strictEqual(result.customValidations.length, 1);
      assert.ok(result.customValidations[0].warnings.some((w) => w.includes("Duplicate Origin-Trial")));
    });

    it("should skip header validations when includeValidation is false", () => {
      const { head, adapter } = createHead('<meta charset="utf-8">');
      const result = analyzeHead(head, adapter, {
        includeValidation: false,
        headers: { "X-UA-Compatible": "IE=edge" },
      });
      assert.deepStrictEqual(result.headerValidations, []);
    });

    it("should propagate pageUrl to <head> Origin-Trial validation and preserve pageOrigin when pageUrl is null", () => {
      const future = Math.floor(Date.now() / 1000) + 86400;
      const token = createOriginTrialToken({
        origin: "https://example.com:443",
        feature: "TestFeature",
        expiry: future,
      });
      const { head, adapter } = createHead(`<meta http-equiv="origin-trial" content="${token}">`);

      const wrongUrlResult = analyzeHead(head, adapter, {
        pageUrl: "https://other.example.org/page",
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
      assert.strictEqual(wrongUrlResult.customValidations.length, 1);
      assert.ok(wrongUrlResult.customValidations[0].warnings.some((w) => w.includes("third-party origin")));

      const fallbackToOrigin = validateHeaders({ "Origin-Trial": `"${token}"` }, null, null, {
        pageOrigin: "https://other.example.org",
        pageUrl: null,
      });
      assert.strictEqual(fallbackToOrigin.headerValidations.length, 1);
      assert.ok(fallbackToOrigin.headerValidations[0].warnings.some((w) => w.includes("third-party origin")));
    });

    it("should validate missing/invalid as on <head> <link rel=preload>, expanded VALID_PRELOAD_AS, modulepreload default CORS, and <base href> ordering", () => {
      const { head, adapter } = createHead(`
        <link rel="preload" href="before-base.js" as="script">
        <base href="https://example.com/assets/">
        <link rel="preload" href="/no-as.js">
        <link rel="preload" href="/manifest.webmanifest" as="manifest">
        <link rel="modulepreload" href="mod.mjs">
        <link rel="preconnect dns-prefetch" href="https://cdn.example.com">
      `);

      const result = analyzeHead(head, adapter, {
        pageUrl: "https://example.com/page/index.html",
        headers: {
          Link: [
            "</assets/before-base.js>; rel=preload; as=script",
            "</manifest.webmanifest>; rel=preload; as=manifest",
            "</assets/mod.mjs>; rel=modulepreload; crossorigin=anonymous",
            '<https://cdn.example.com>; rel="preconnect dns-prefetch"',
          ].join(", "),
        },
      });

      // 1. before-base.js resolved against /page/index.html (/page/before-base.js), NOT /assets/before-base.js
      const beforeBaseEl = head.children[0];
      assert.ok(!result.customValidations.some((v) => v.element === beforeBaseEl));

      // 2. <link rel="preload" href="/no-as.js"> flagged once for missing "as" via valid-link (no duplicate warning)
      const noAsEl = head.children[2];
      const noAsWarn = result.customValidations.find((v) => v.element === noAsEl);
      assert.strictEqual(noAsWarn?.ruleId, "valid-link");
      assert.strictEqual(noAsWarn?.warnings.length, 1);
      assert.ok(noAsWarn?.warnings.some((w) => w.includes("must have an as attribute")));

      // 3. as="manifest" accepted in both HTTP Link and <head> (only flagged as duplicate preload, zero invalid-as warnings)
      assert.strictEqual(result.headerValidations.length, 0);

      // 4. modulepreload without crossorigin matches crossorigin=anonymous without false-positive CORS conflict
      const modEl = head.children[4];
      const modWarn = result.customValidations.find((v) => v.element === modEl);
      assert.ok(modWarn?.warnings.some((w) => w.includes("Duplicate preload")));
      assert.ok(!modWarn?.warnings.some((w) => w.includes("crossorigin")));

      // 5. <link rel="preconnect dns-prefetch"> deduplicated into a single CustomValidation entry
      const comboEl = head.children[5];
      const standalone = validateHeaders(
        { Link: '<https://cdn.example.com>; rel="preconnect dns-prefetch"' },
        head,
        adapter,
        { pageUrl: "https://example.com/" },
      );
      assert.strictEqual(standalone.crossValidations.filter((v) => v.element === comboEl).length, 1);
    });

    it("should validate CSP unquoted keywords (including inline-speculation-rules), deprecated and unknown directives, sandbox in Report-Only, loopback Accept-CH, and Refresh variants", () => {
      const { headerValidations } = validateHeaders(
        {
          "Content-Security-Policy":
            "default-src self; script-src inline-speculation-rules; block-all-mixed-content; prefetch-src 'self'; bogus-dir https:; report-uri /csp",
          "Content-Security-Policy-Report-Only": "default-src 'self'; sandbox; report-to csp",
          "Accept-CH": "Sec-CH-UA",
          Refresh: "5; https://example.com/next",
        },
        null,
        null,
        { pageUrl: "http://[::1]:4321/" },
      );

      const cspWarn = headerValidations.find((h) => h.header === "Content-Security-Policy");
      assert.ok(cspWarn?.warnings.some((w) => w.includes("('self')")));
      assert.ok(cspWarn?.warnings.some((w) => w.includes("('inline-speculation-rules')")));
      assert.ok(cspWarn?.warnings.some((w) => w.includes('"block-all-mixed-content" CSP directive is obsolete')));
      assert.ok(cspWarn?.warnings.some((w) => w.includes('"prefetch-src" CSP directive is deprecated')));
      assert.ok(cspWarn?.warnings.some((w) => w.includes('Unrecognized CSP directive "bogus-dir"')));
      assert.ok(cspWarn?.warnings.some((w) => w.includes('adding "report-to" alongside "report-uri"')));
      assert.ok(!cspWarn?.warnings.some((w) => w.includes("instead of")));

      const csproWarn = headerValidations.find((h) => h.header === "Content-Security-Policy-Report-Only");
      assert.ok(csproWarn?.warnings.some((w) => w.includes('"sandbox" directive is ignored')));

      // http://[::1]:4321/ is potentially trustworthy, so valid Accept-CH has 0 warnings
      assert.ok(!headerValidations.some((h) => h.header === "Accept-CH"));

      const refreshWarn = headerValidations.find((h) => h.header === "Refresh");
      assert.ok(refreshWarn?.warnings.some((w) => w.includes("HTTP 3XX")));
    });

    it("should allow empty Accept-CH (RFC 8942 opt-out) and treat WHATWG encoding aliases as matching in Category 3", () => {
      const emptyAcceptCh = validateHeaders({ "Accept-CH": "" }, null, null, {
        pageUrl: "https://en.wikipedia.org/",
      });
      assert.strictEqual(emptyAcceptCh.headerValidations.length, 0);

      const { head, adapter } = createHead('<meta charset="Shift_JIS">');
      const aliasResult = analyzeHead(head, adapter, {
        headers: { "Content-Type": "text/html; charset=Windows-31J" },
      });
      // Both warn for non-UTF-8, but NOT for a Category 3 charset mismatch since Windows-31J and Shift_JIS resolve to the same WHATWG encoding
      assert.strictEqual(aliasResult.headerValidations.length, 1);
      assert.ok(aliasResult.headerValidations[0].warnings[0].includes("UTF-8"));
      assert.ok(!aliasResult.customValidations.some((v) => v.warnings.some((w) => w.includes("Charset mismatch"))));
    });
  });
});
