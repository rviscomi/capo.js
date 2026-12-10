import { describe, it } from "node:test";
import assert from "node:assert";
import {
  ElementWeights,
  META_HTTP_EQUIV_KEYWORDS,
  isMeta,
  isTitle,
  isPreconnect,
  isHighPriorityPreload,
  hasBlockingRender,
  isAsyncScript,
  isImportStyles,
  isSyncScript,
  isSyncStyles,
  isPreload,
  isDeferScript,
  isPrefetchPrerender,
  isOriginTrial,
  isMetaCSP,
  getWeight,
  getHeadWeights,
} from "../../src/lib/rules.js";
import { BrowserAdapter } from "../../src/adapters/browser.js";
import { createElement, createDocument } from "../setup.js";

// Create adapter instance for all tests
const adapter = new BrowserAdapter();

describe("rules.js", () => {
  describe("ElementWeights", () => {
    it("should have correct weight hierarchy", () => {
      assert.ok(ElementWeights.META > ElementWeights.TITLE);
      assert.ok(ElementWeights.TITLE > ElementWeights.PRECONNECT);
      assert.ok(ElementWeights.PRECONNECT > ElementWeights.ASYNC_SCRIPT);
      assert.ok(ElementWeights.ASYNC_SCRIPT > ElementWeights.IMPORT_STYLES);
      assert.ok(ElementWeights.IMPORT_STYLES > ElementWeights.SYNC_SCRIPT);
      assert.ok(ElementWeights.SYNC_SCRIPT > ElementWeights.SYNC_STYLES);
      assert.ok(ElementWeights.SYNC_STYLES > ElementWeights.PRELOAD);
      assert.ok(ElementWeights.PRELOAD > ElementWeights.DEFER_SCRIPT);
      assert.ok(ElementWeights.DEFER_SCRIPT > ElementWeights.PREFETCH_PRERENDER);
      assert.ok(ElementWeights.PREFETCH_PRERENDER > ElementWeights.OTHER);
    });

    it("should have expected weight values", () => {
      assert.strictEqual(ElementWeights.META, 10);
      assert.strictEqual(ElementWeights.TITLE, 9);
      assert.strictEqual(ElementWeights.PRECONNECT, 8);
      assert.strictEqual(ElementWeights.ASYNC_SCRIPT, 7);
      assert.strictEqual(ElementWeights.IMPORT_STYLES, 6);
      assert.strictEqual(ElementWeights.SYNC_SCRIPT, 5);
      assert.strictEqual(ElementWeights.SYNC_STYLES, 4);
      assert.strictEqual(ElementWeights.PRELOAD, 3);
      assert.strictEqual(ElementWeights.DEFER_SCRIPT, 2);
      assert.strictEqual(ElementWeights.PREFETCH_PRERENDER, 1);
      assert.strictEqual(ElementWeights.OTHER, 0);
    });
  });

  describe("isMeta", () => {
    it("should detect base elements", () => {
      const element = createElement('<base href="/">');
      assert.strictEqual(isMeta(element, adapter), true);
    });

    it("should detect meta charset", () => {
      const element = createElement('<meta charset="utf-8">');
      assert.strictEqual(isMeta(element, adapter), true);
    });

    it("should detect meta viewport", () => {
      const element = createElement('<meta name="viewport" content="width=device-width">');
      assert.strictEqual(isMeta(element, adapter), true);
    });

    it("should detect meta text-scale", () => {
      const scaleElement = createElement('<meta name="text-scale" content="scale">');
      assert.strictEqual(isMeta(scaleElement, adapter), true);

      const legacyElement = createElement('<meta name="text-scale" content="legacy">');
      assert.strictEqual(isMeta(legacyElement, adapter), true);

      const uppercaseElement = createElement('<meta name="TEXT-SCALE" content="scale">');
      assert.strictEqual(isMeta(uppercaseElement, adapter), true);
    });

    it("should detect meta referrer", () => {
      const element = createElement('<meta name="referrer" content="no-referrer">');
      assert.strictEqual(isMeta(element, adapter), true);

      const uppercaseElement = createElement('<meta name="REFERRER" content="origin">');
      assert.strictEqual(isMeta(uppercaseElement, adapter), true);
    });

    it("should detect meta color-scheme", () => {
      const element = createElement('<meta name="color-scheme" content="dark light">');
      assert.strictEqual(isMeta(element, adapter), true);

      const mixedCaseElement = createElement('<meta name="Color-Scheme" content="light">');
      assert.strictEqual(isMeta(mixedCaseElement, adapter), true);
    });

    it("should detect high-priority http-equiv values", () => {
      META_HTTP_EQUIV_KEYWORDS.forEach((keyword) => {
        const element = createElement(`<meta http-equiv="${keyword}" content="test">`);
        assert.strictEqual(isMeta(element, adapter), true, `Should detect http-equiv="${keyword}"`);
      });
    });

    it("should NOT detect regular meta tags", () => {
      const element = createElement('<meta name="description" content="test">');
      assert.strictEqual(isMeta(element, adapter), false);
    });

    it("should NOT detect other elements", () => {
      const element = createElement("<title>Test</title>");
      assert.strictEqual(isMeta(element, adapter), false);
    });
  });

  describe("isTitle", () => {
    it("should detect title elements", () => {
      const element = createElement("<title>Test Page</title>");
      assert.strictEqual(isTitle(element, adapter), true);
    });

    it("should NOT detect other elements", () => {
      const element = createElement('<meta charset="utf-8">');
      assert.strictEqual(isTitle(element, adapter), false);
    });
  });

  describe("isPreconnect", () => {
    it("should detect preconnect links", () => {
      const element = createElement('<link rel="preconnect" href="https://fonts.googleapis.com">');
      assert.strictEqual(isPreconnect(element, adapter), true);
    });

    it("should NOT detect other link types", () => {
      const element = createElement('<link rel="stylesheet" href="styles.css">');
      assert.strictEqual(isPreconnect(element, adapter), false);
    });

    it("should NOT detect other elements", () => {
      const element = createElement('<meta charset="utf-8">');
      assert.strictEqual(isPreconnect(element, adapter), false);
    });
  });

  describe("isHighPriorityPreload", () => {
    it("should detect high-priority preload links", () => {
      const element = createElement('<link rel="preload" href="hero.webp" as="image" fetchpriority="high">');
      assert.strictEqual(isHighPriorityPreload(element, adapter), true);
    });

    it("should detect high-priority modulepreload links", () => {
      const element = createElement('<link rel="modulepreload" href="app.js" fetchpriority="high">');
      assert.strictEqual(isHighPriorityPreload(element, adapter), true);
    });

    it("should detect high-priority preload with case variations", () => {
      const element = createElement('<LINK REL="PRELOAD" HREF="hero.webp" AS="IMAGE" FETCHPRIORITY="HIGH">');
      assert.strictEqual(isHighPriorityPreload(element, adapter), true);
    });

    it("should NOT detect preload links without fetchpriority", () => {
      const element = createElement('<link rel="preload" href="font.woff2" as="font">');
      assert.strictEqual(isHighPriorityPreload(element, adapter), false);
    });

    it("should NOT detect preload links with low or auto fetchpriority", () => {
      const low = createElement('<link rel="preload" href="font.woff2" as="font" fetchpriority="low">');
      const auto = createElement('<link rel="preload" href="font.woff2" as="font" fetchpriority="auto">');
      assert.strictEqual(isHighPriorityPreload(low, adapter), false);
      assert.strictEqual(isHighPriorityPreload(auto, adapter), false);
    });

    it("should NOT detect non-preload links even with fetchpriority=high", () => {
      const stylesheet = createElement('<link rel="stylesheet" href="style.css" fetchpriority="high">');
      assert.strictEqual(isHighPriorityPreload(stylesheet, adapter), false);
    });

    it("should NOT detect non-link elements even with fetchpriority=high", () => {
      const script = createElement('<script src="app.js" fetchpriority="high"></script>');
      assert.strictEqual(isHighPriorityPreload(script, adapter), false);
    });
  });

  describe("isAsyncScript", () => {
    it("should detect async scripts with src", () => {
      const element = createElement('<script src="analytics.js" async></script>');
      assert.strictEqual(isAsyncScript(element, adapter), true);
    });

    it("should NOT detect sync scripts", () => {
      const element = createElement('<script src="app.js"></script>');
      assert.strictEqual(isAsyncScript(element, adapter), false);
    });

    it("should NOT detect inline async scripts (no src)", () => {
      const element = createElement('<script async>console.log("test")</script>');
      assert.strictEqual(isAsyncScript(element, adapter), false);
    });

    it("should NOT detect defer scripts", () => {
      const element = createElement('<script src="app.js" defer></script>');
      assert.strictEqual(isAsyncScript(element, adapter), false);
    });

    it('should NOT detect async scripts with blocking="render"', () => {
      assert.strictEqual(
        isAsyncScript(createElement('<script src="analytics.js" async blocking="render"></script>'), adapter),
        false,
      );
      assert.strictEqual(
        isAsyncScript(createElement('<script type="module" async blocking="render">console.log(1)</script>'), adapter),
        false,
      );
    });
  });

  describe("hasBlockingRender", () => {
    it('should detect blocking="render"', () => {
      assert.strictEqual(
        hasBlockingRender(createElement('<script src="a.js" blocking="render"></script>'), adapter),
        true,
      );
      assert.strictEqual(
        hasBlockingRender(createElement('<link rel="expect" href="#a" blocking="RENDER">'), adapter),
        true,
      );
      assert.strictEqual(
        hasBlockingRender(createElement('<script src="a.js" blocking="  foo  render  bar "></script>'), adapter),
        true,
      );
    });

    it("should NOT detect absent, empty, or non-matching blocking tokens", () => {
      assert.strictEqual(hasBlockingRender(createElement('<script src="a.js"></script>'), adapter), false);
      assert.strictEqual(hasBlockingRender(createElement('<script src="a.js" blocking=""></script>'), adapter), false);
      assert.strictEqual(
        hasBlockingRender(createElement('<script src="a.js" blocking="   "></script>'), adapter),
        false,
      );
      assert.strictEqual(
        hasBlockingRender(createElement('<script src="a.js" blocking="render-only"></script>'), adapter),
        false,
      );
    });
  });

  describe("isImportStyles", () => {
    it("should detect style with @import", () => {
      const element = createElement('<style>@import url("fonts.css");</style>');
      assert.strictEqual(isImportStyles(element, adapter), true);
    });

    it("should detect style with @import in middle of content", () => {
      const element = createElement('<style>body { margin: 0; } @import url("fonts.css"); p { color: red; }</style>');
      assert.strictEqual(isImportStyles(element, adapter), true);
    });

    it("should NOT detect regular styles", () => {
      const element = createElement("<style>body { margin: 0; }</style>");
      assert.strictEqual(isImportStyles(element, adapter), false);
    });

    it("should NOT detect empty styles", () => {
      const element = createElement("<style></style>");
      assert.strictEqual(isImportStyles(element, adapter), false);
    });

    it("should NOT detect link stylesheets", () => {
      const element = createElement('<link rel="stylesheet" href="styles.css">');
      assert.strictEqual(isImportStyles(element, adapter), false);
    });

    it('should NOT detect style with @import and media="print"', () => {
      const element = createElement('<style media="print">@import url("fonts.css");</style>');
      assert.strictEqual(isImportStyles(element, adapter), false);
    });
  });

  describe("isSyncScript", () => {
    it("should detect synchronous script tags", () => {
      const element = createElement('<script src="app.js"></script>');
      assert.strictEqual(isSyncScript(element, adapter), true);
    });

    it("should detect inline scripts", () => {
      const element = createElement('<script>console.log("test")</script>');
      assert.strictEqual(isSyncScript(element, adapter), true);
    });

    it("should NOT detect async scripts", () => {
      const element = createElement('<script src="app.js" async></script>');
      assert.strictEqual(isSyncScript(element, adapter), false);
    });

    it("should NOT detect defer scripts", () => {
      const element = createElement('<script src="app.js" defer></script>');
      assert.strictEqual(isSyncScript(element, adapter), false);
    });

    it("should NOT detect module scripts", () => {
      const element = createElement('<script src="app.js" type="module"></script>');
      assert.strictEqual(isSyncScript(element, adapter), false);
    });

    it("should NOT detect JSON scripts", () => {
      const element = createElement('<script type="application/json">{"key": "value"}</script>');
      assert.strictEqual(isSyncScript(element, adapter), false);
    });

    it("should NOT detect speculationrules scripts", () => {
      const element = createElement('<script type="speculationrules">{"prefetch": []}</script>');
      assert.strictEqual(isSyncScript(element, adapter), false);
    });

    it('should detect classic and module scripts with blocking="render"', () => {
      assert.strictEqual(
        isSyncScript(createElement('<script src="app.js" blocking="render"></script>'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncScript(createElement('<script src="app.js" async blocking="render"></script>'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncScript(createElement('<script src="app.js" defer blocking="render"></script>'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncScript(createElement('<script src="module.js" type="module" blocking="render"></script>'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncScript(createElement('<script src="module.js" type="module" async blocking="render"></script>'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncScript(createElement('<script type="module" blocking="render">console.log(1)</script>'), adapter),
        true,
      );
    });

    it('should NOT detect non-JS scripts even with blocking="render"', () => {
      assert.strictEqual(
        isSyncScript(createElement('<script type="application/json" blocking="render">{}</script>'), adapter),
        false,
      );
    });
  });

  describe("isSyncStyles", () => {
    it("should detect link stylesheets", () => {
      const element = createElement('<link rel="stylesheet" href="styles.css">');
      assert.strictEqual(isSyncStyles(element, adapter), true);
    });

    it("should detect inline styles", () => {
      const element = createElement("<style>body { margin: 0; }</style>");
      assert.strictEqual(isSyncStyles(element, adapter), true);
    });

    it("should detect styles with @import", () => {
      const element = createElement('<style>@import url("fonts.css");</style>');
      assert.strictEqual(isSyncStyles(element, adapter), true);
    });

    it("should NOT detect preload links", () => {
      const element = createElement('<link rel="preload" href="font.woff2" as="font">');
      assert.strictEqual(isSyncStyles(element, adapter), false);
    });

    it('should NOT detect link stylesheets with media="print"', () => {
      const element = createElement('<link rel="stylesheet" href="styles.css" media="print">');
      assert.strictEqual(isSyncStyles(element, adapter), false);
    });

    it('should NOT detect inline styles with media="print"', () => {
      const element = createElement('<style media="print">body { margin: 0; }</style>');
      assert.strictEqual(isSyncStyles(element, adapter), false);
    });

    it('should NOT detect styles with @import and media="print"', () => {
      const element = createElement('<style media="print">@import url("fonts.css");</style>');
      assert.strictEqual(isSyncStyles(element, adapter), false);
    });

    it('should detect link rel="expect" with blocking="render"', () => {
      assert.strictEqual(
        isSyncStyles(createElement('<link rel="expect" href="#hero" blocking="render">'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncStyles(createElement('<link rel="expect" href="#hero" blocking="RENDER">'), adapter),
        true,
      );
      assert.strictEqual(
        isSyncStyles(createElement('<link rel="alternate expect" href="#hero" blocking="other render">'), adapter),
        true,
      );
    });

    it('should NOT detect link rel="expect" without blocking="render" or with media="print"', () => {
      assert.strictEqual(isSyncStyles(createElement('<link rel="expect" href="#hero">'), adapter), false);
      assert.strictEqual(
        isSyncStyles(createElement('<link rel="expect" href="#hero" media="print" blocking="render">'), adapter),
        false,
      );
    });

    it("should NOT detect disabled link stylesheets", () => {
      assert.strictEqual(
        isSyncStyles(createElement('<link rel="stylesheet" href="styles.css" disabled>'), adapter),
        false,
      );
    });
  });

  describe("isPreload", () => {
    it("should detect preload links", () => {
      const element = createElement('<link rel="preload" href="font.woff2" as="font">');
      assert.strictEqual(isPreload(element, adapter), true);
    });

    it("should detect modulepreload links", () => {
      const element = createElement('<link rel="modulepreload" href="module.js">');
      assert.strictEqual(isPreload(element, adapter), true);
    });

    it("should NOT detect stylesheet links", () => {
      const element = createElement('<link rel="stylesheet" href="styles.css">');
      assert.strictEqual(isPreload(element, adapter), false);
    });

    it("should NOT detect preconnect links", () => {
      const element = createElement('<link rel="preconnect" href="https://fonts.googleapis.com">');
      assert.strictEqual(isPreload(element, adapter), false);
    });
  });

  describe("isDeferScript", () => {
    it("should detect defer scripts", () => {
      const element = createElement('<script src="app.js" defer></script>');
      assert.strictEqual(isDeferScript(element, adapter), true);
    });

    it("should detect module scripts (non-async)", () => {
      const element = createElement('<script src="module.js" type="module"></script>');
      assert.strictEqual(isDeferScript(element, adapter), true);
    });

    it("should NOT detect async module scripts", () => {
      const element = createElement('<script src="module.js" type="module" async></script>');
      assert.strictEqual(isDeferScript(element, adapter), false);
    });

    it("should NOT detect sync scripts", () => {
      const element = createElement('<script src="app.js"></script>');
      assert.strictEqual(isDeferScript(element, adapter), false);
    });

    it("should NOT detect inline scripts", () => {
      const element = createElement('<script>console.log("test")</script>');
      assert.strictEqual(isDeferScript(element, adapter), false);
    });

    it('should NOT detect defer or module scripts with blocking="render"', () => {
      assert.strictEqual(
        isDeferScript(createElement('<script src="app.js" defer blocking="render"></script>'), adapter),
        false,
      );
      assert.strictEqual(
        isDeferScript(createElement('<script src="module.js" type="module" blocking="render"></script>'), adapter),
        false,
      );
      assert.strictEqual(
        isDeferScript(createElement('<script type="module" blocking="render">console.log(1)</script>'), adapter),
        false,
      );
    });
  });

  describe("isPrefetchPrerender", () => {
    it("should detect prefetch links", () => {
      const element = createElement('<link rel="prefetch" href="next.html">');
      assert.strictEqual(isPrefetchPrerender(element, adapter), true);
    });

    it("should detect dns-prefetch links", () => {
      const element = createElement('<link rel="dns-prefetch" href="https://api.example.com">');
      assert.strictEqual(isPrefetchPrerender(element, adapter), true);
    });

    it("should detect prerender links", () => {
      const element = createElement('<link rel="prerender" href="next.html">');
      assert.strictEqual(isPrefetchPrerender(element, adapter), true);
    });

    it("should detect speculationrules scripts", () => {
      const element = createElement('<script type="speculationrules">{"prefetch": []}</script>');
      assert.strictEqual(isPrefetchPrerender(element, adapter), true);
    });

    it("should NOT detect preconnect links", () => {
      const element = createElement('<link rel="preconnect" href="https://fonts.googleapis.com">');
      assert.strictEqual(isPrefetchPrerender(element, adapter), false);
    });

    it("should NOT detect preload links", () => {
      const element = createElement('<link rel="preload" href="font.woff2" as="font">');
      assert.strictEqual(isPrefetchPrerender(element, adapter), false);
    });
  });

  describe("isOriginTrial", () => {
    it("should detect origin trial meta tags", () => {
      const element = createElement('<meta http-equiv="origin-trial" content="token">');
      assert.strictEqual(isOriginTrial(element, adapter), true);
    });

    it("should detect origin trial with case variations", () => {
      const element = createElement('<meta http-equiv="Origin-Trial" content="token">');
      assert.strictEqual(isOriginTrial(element, adapter), true);
    });

    it("should NOT detect other http-equiv values", () => {
      const element = createElement('<meta http-equiv="content-type" content="text/html">');
      assert.strictEqual(isOriginTrial(element, adapter), false);
    });
  });

  describe("isMetaCSP", () => {
    it("should detect CSP meta tags", () => {
      const element = createElement('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">');
      assert.strictEqual(isMetaCSP(element, adapter), true);
    });

    it("should detect CSP report-only meta tags", () => {
      const element = createElement(
        '<meta http-equiv="Content-Security-Policy-Report-Only" content="default-src \'self\'">',
      );
      assert.strictEqual(isMetaCSP(element, adapter), true);
    });

    it("should detect CSP with case variations", () => {
      const element = createElement('<meta http-equiv="content-security-policy" content="default-src \'self\'">');
      assert.strictEqual(isMetaCSP(element, adapter), true);
    });

    it("should NOT detect other meta tags", () => {
      const element = createElement('<meta charset="utf-8">');
      assert.strictEqual(isMetaCSP(element, adapter), false);
    });
  });

  describe("getWeight", () => {
    const testCases = [
      { html: '<meta charset="utf-8">', expected: ElementWeights.META, type: "META" },
      { html: '<base href="/">', expected: ElementWeights.META, type: "META (base)" },
      {
        html: '<meta name="viewport" content="width=device-width">',
        expected: ElementWeights.META,
        type: "META (viewport)",
      },
      {
        html: '<meta name="text-scale" content="scale">',
        expected: ElementWeights.META,
        type: "META (text-scale)",
      },
      {
        html: '<meta name="referrer" content="no-referrer">',
        expected: ElementWeights.META,
        type: "META (referrer)",
      },
      {
        html: '<meta name="color-scheme" content="dark light">',
        expected: ElementWeights.META,
        type: "META (color-scheme)",
      },
      { html: "<title>Test</title>", expected: ElementWeights.TITLE, type: "TITLE" },
      {
        html: '<link rel="preconnect" href="https://example.com">',
        expected: ElementWeights.PRECONNECT,
        type: "PRECONNECT",
      },
      {
        html: '<link rel="preload" href="hero.webp" as="image" fetchpriority="high">',
        expected: ElementWeights.PRECONNECT,
        type: "PRECONNECT (high priority preload)",
      },
      {
        html: '<link rel="modulepreload" href="app.js" fetchpriority="high">',
        expected: ElementWeights.PRECONNECT,
        type: "PRECONNECT (high priority modulepreload)",
      },
      {
        html: '<script src="analytics.js" async></script>',
        expected: ElementWeights.ASYNC_SCRIPT,
        type: "ASYNC_SCRIPT",
      },
      {
        html: '<style>@import url("fonts.css");</style>',
        expected: ElementWeights.IMPORT_STYLES,
        type: "IMPORT_STYLES",
      },
      { html: '<script src="app.js"></script>', expected: ElementWeights.SYNC_SCRIPT, type: "SYNC_SCRIPT" },
      {
        html: '<script src="app.js" async blocking="render"></script>',
        expected: ElementWeights.SYNC_SCRIPT,
        type: "SYNC_SCRIPT (async blocking=render)",
      },
      {
        html: '<script src="app.js" defer blocking="render"></script>',
        expected: ElementWeights.SYNC_SCRIPT,
        type: "SYNC_SCRIPT (defer blocking=render)",
      },
      {
        html: '<script src="module.js" type="module" blocking="render"></script>',
        expected: ElementWeights.SYNC_SCRIPT,
        type: "SYNC_SCRIPT (module blocking=render)",
      },
      {
        html: '<script src="module.js" type="module" async blocking="render"></script>',
        expected: ElementWeights.SYNC_SCRIPT,
        type: "SYNC_SCRIPT (async module blocking=render)",
      },
      { html: '<link rel="stylesheet" href="styles.css">', expected: ElementWeights.SYNC_STYLES, type: "SYNC_STYLES" },
      {
        html: '<link rel="expect" href="#hero" blocking="render">',
        expected: ElementWeights.SYNC_STYLES,
        type: "SYNC_STYLES (expect blocking=render)",
      },
      {
        html: "<style>body { margin: 0; }</style>",
        expected: ElementWeights.SYNC_STYLES,
        type: "SYNC_STYLES (inline)",
      },
      { html: '<link rel="preload" href="font.woff2" as="font">', expected: ElementWeights.PRELOAD, type: "PRELOAD" },
      {
        html: '<link rel="preload" href="font.woff2" as="font" fetchpriority="low">',
        expected: ElementWeights.PRELOAD,
        type: "PRELOAD (low priority)",
      },
      {
        html: '<link rel="preload" href="font.woff2" as="font" fetchpriority="auto">',
        expected: ElementWeights.PRELOAD,
        type: "PRELOAD (auto priority)",
      },
      { html: '<script src="app.js" defer></script>', expected: ElementWeights.DEFER_SCRIPT, type: "DEFER_SCRIPT" },
      {
        html: '<script src="module.js" type="module"></script>',
        expected: ElementWeights.DEFER_SCRIPT,
        type: "DEFER_SCRIPT (module)",
      },
      {
        html: '<link rel="prefetch" href="next.html">',
        expected: ElementWeights.PREFETCH_PRERENDER,
        type: "PREFETCH_PRERENDER",
      },
      {
        html: '<script type="speculationrules">{"prefetch": []}</script>',
        expected: ElementWeights.PREFETCH_PRERENDER,
        type: "PREFETCH_PRERENDER (speculationrules)",
      },
      { html: '<meta name="description" content="test">', expected: ElementWeights.OTHER, type: "OTHER" },
      { html: '<link rel="icon" href="favicon.ico">', expected: ElementWeights.OTHER, type: "OTHER (icon)" },
      {
        html: '<link rel="expect" href="#hero">',
        expected: ElementWeights.OTHER,
        type: "OTHER (expect without blocking=render)",
      },
    ];

    testCases.forEach(({ html, expected, type }) => {
      it(`should return ${expected} (${type}) for ${html}`, () => {
        const element = createElement(html);
        assert.strictEqual(getWeight(element, adapter), expected);
      });
    });
  });

  describe("getHeadWeights", () => {
    it("should return weights for all children", () => {
      const { head } = createDocument(`
        <meta charset="utf-8">
        <title>Test</title>
        <script src="app.js"></script>
      `);

      const weights = getHeadWeights(head, adapter);

      assert.strictEqual(weights.length, 3);
      assert.strictEqual(weights[0].weight, ElementWeights.META);
      assert.strictEqual(weights[1].weight, ElementWeights.TITLE);
      assert.strictEqual(weights[2].weight, ElementWeights.SYNC_SCRIPT);
    });

    it("should return empty array for empty head", () => {
      const { head } = createDocument("");
      const weights = getHeadWeights(head, adapter);
      assert.strictEqual(weights.length, 0);
    });

    it("should include element references", () => {
      const { head } = createDocument('<meta charset="utf-8">');
      const weights = getHeadWeights(head, adapter);

      assert.strictEqual(weights.length, 1);
      assert.ok(weights[0].element);
      assert.strictEqual(weights[0].element.tagName.toLowerCase(), "meta");
    });
  });

  describe("HTML spec edge cases", () => {
    it("should tokenize space-separated link rel values", () => {
      assert.strictEqual(
        getWeight(createElement('<link rel="preconnect dns-prefetch" href="https://example.com">'), adapter),
        ElementWeights.PRECONNECT,
      );
      assert.strictEqual(
        getWeight(createElement('<link rel="preload " href="/a.js" as="script">'), adapter),
        ElementWeights.PRELOAD,
      );
      assert.strictEqual(
        getWeight(createElement('<link rel="alternate stylesheet" href="/alt.css">'), adapter),
        ElementWeights.OTHER,
      );
    });

    it("should classify inline module scripts and non-JS data scripts accurately", () => {
      assert.strictEqual(
        getWeight(createElement('<script type="module">console.log(1)</script>'), adapter),
        ElementWeights.DEFER_SCRIPT,
      );
      assert.strictEqual(
        getWeight(createElement('<script type="module" async>console.log(1)</script>'), adapter),
        ElementWeights.ASYNC_SCRIPT,
      );
      assert.strictEqual(
        getWeight(createElement('<script type="text/template"><div>hi</div></script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script src="x" type="text/plain" async></script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script type=";foo">console.log(1)</script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script type="   ">console.log(1)</script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script src="a.js" type="   " defer></script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(
          createElement('<meta http-equiv="content-security-policy-report-only" content="default-src \'self\'">'),
          adapter,
        ),
        ElementWeights.OTHER,
      );
      // Unicode whitespace (NBSP \u00a0, VT \u000b) is not WHATWG ASCII whitespace
      assert.strictEqual(
        getWeight(createElement('<script type="\u00a0module">console.log(1)</script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script type="text/javascript\u000b">console.log(1)</script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<link rel="\u00a0preconnect" href="https://example.com">'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<link rel="stylesheet\u000b" href="/a.css">'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script type="module; charset=utf-8">console.log(1)</script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script type="importmap">{"imports":{"a":"/a.js"}}</script>'), adapter),
        ElementWeights.META,
      );
      assert.strictEqual(isDeferScript(createElement('<script src="a.js" async defer></script>'), adapter), false);
    });

    it("should detect case-insensitive @IMPORT in style tags", () => {
      assert.strictEqual(
        getWeight(createElement('<style>@IMPORT url("a.css");</style>'), adapter),
        ElementWeights.IMPORT_STYLES,
      );
    });

    it("should weight inert <link> elements without href/imagesrcset or valid preload `as` as OTHER", () => {
      for (const html of [
        '<link rel="stylesheet" data-href="https://example.com/theme.css">',
        '<link rel="stylesheet" href="">',
        '<link rel="preconnect">',
        '<link rel="preconnect" href="">',
        '<link rel="preload" as="script">',
        '<link rel="preload" href="/a.js">',
        '<link rel="preload" href="/a.js" as="">',
        '<link rel="preload" href="/a.js" as=" script ">',
        '<link rel="preload" href="/a.css" as="stylesheet" fetchpriority="high">',
        '<link rel="modulepreload">',
        '<link rel="modulepreload" href="/hero.png" as="image">',
        '<link rel="modulepreload" href="/font.woff2" as="font">',
        '<link rel="prefetch">',
        '<link rel="dns-prefetch">',
        '<link rel="prerender" href="">',
        '<link rel="expect" blocking="render">',
      ]) {
        assert.strictEqual(getWeight(createElement(html), adapter), ElementWeights.OTHER, `Expected OTHER for ${html}`);
      }

      // Whitespace-only href resolves to the document URL and still fetches per HTML spec
      assert.strictEqual(
        getWeight(createElement('<link rel="stylesheet" href=" ">'), adapter),
        ElementWeights.SYNC_STYLES,
      );

      // WHATWG modulepreload destinations ("style", "json", "text", and script-like) remain weighted,
      // and unknown keywords ("no state") default to "script" per §4.6.8.12
      for (const asDest of ["style", "json", "text", "worker", "", "bogus"]) {
        assert.strictEqual(
          getWeight(createElement(`<link rel="modulepreload" href="/mod.${asDest || "js"}" as="${asDest}">`), adapter),
          ElementWeights.PRELOAD,
          `Expected PRELOAD for modulepreload as="${asDest}"`,
        );
      }

      // Combined rel="preload modulepreload" still initiates preload when `as` is valid for preload
      assert.strictEqual(
        getWeight(createElement('<link rel="preload modulepreload" as="image" href="/hero.png">'), adapter),
        ElementWeights.PRELOAD,
      );

      // Valid imagesrcset-only image preload should still be weighted as PRELOAD / PRECONNECT (high priority)
      assert.strictEqual(
        getWeight(
          createElement('<link rel="preload" as="image" imagesrcset="/hero-1x.webp 1x, /hero-2x.webp 2x">'),
          adapter,
        ),
        ElementWeights.PRELOAD,
      );
      assert.strictEqual(
        getWeight(
          createElement('<link rel="preload" as="image" imagesrcset="/hero-1x.webp 1x" fetchpriority="high">'),
          adapter,
        ),
        ElementWeights.PRECONNECT,
      );
    });

    it("should weight classic <script nomodule> as OTHER while keeping module scripts weighted", () => {
      assert.strictEqual(
        getWeight(createElement('<script src="/polyfills.js" nomodule></script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script src="/polyfills.js" defer nomodule></script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement('<script src="/polyfills.js" async nomodule></script>'), adapter),
        ElementWeights.OTHER,
      );
      assert.strictEqual(
        getWeight(createElement("<script nomodule>console.log('legacy')</script>"), adapter),
        ElementWeights.OTHER,
      );
      // Browsers ignore nomodule on type="module" and still fetch/execute it
      assert.strictEqual(
        getWeight(createElement('<script type="module" src="/app.js" nomodule></script>'), adapter),
        ElementWeights.DEFER_SCRIPT,
      );
    });
  });
});
