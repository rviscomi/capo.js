import { describe, it } from "node:test";
import assert from "node:assert";
import dedent from "dedent";
import { hasValidationWarning, getValidationWarnings, getCustomValidations } from "../../src/lib/validation.js";
import { analyzeHead } from "../../src/analyzer.js";
import { BrowserAdapter } from "../../src/adapters/browser.js";
import { createElement, createDocument } from "../setup.js";

const adapter = new BrowserAdapter();

describe("HTML spec validation rules", () => {
  describe("<title> (valid-title)", () => {
    it("should warn on empty <title> once via customValidations without duplicating in validationWarnings", () => {
      const { head } = createDocument('<meta name="viewport" content="width=device-width"><title></title>');
      const title = head.querySelector("title");
      assert.strictEqual(hasValidationWarning(title, adapter), true);
      const custom = getCustomValidations(title, adapter, head);
      assert.strictEqual(custom.ruleId, "valid-title");
      assert.ok((custom.warnings || []).some((w) => w.includes("empty or whitespace-only")));

      const analysis = analyzeHead(head, adapter);
      assert.strictEqual(
        analysis.validationWarnings.some((w) => w.ruleId === "valid-title"),
        false,
      );
      assert.strictEqual(analysis.customValidations.filter((v) => v.ruleId === "valid-title").length, 1);
    });

    it("should warn on whitespace-only <title>", () => {
      const { head } = createDocument("<title>   \n\t  </title>");
      const title = head.querySelector("title");
      assert.strictEqual(hasValidationWarning(title, adapter), true);
      const custom = getCustomValidations(title, adapter, head);
      assert.strictEqual(custom.ruleId, "valid-title");
    });

    it("should NOT warn on non-empty <title>", () => {
      const { head } = createDocument('<meta name="viewport" content="width=device-width"><title>Valid Title</title>');
      const title = head.querySelector("title");
      assert.strictEqual(hasValidationWarning(title, adapter), false);
      assert.strictEqual(getCustomValidations(title, adapter, head).warnings?.length ?? 0, 0);
    });
  });

  describe("<base> (valid-base)", () => {
    it("should warn when <base> has neither href nor target", () => {
      const el = createElement("<base>");
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-base");
      assert.ok((res.warnings || []).some((w) => w.includes("href") && w.includes("target")));
    });

    it("should accept <base> with href, target, or both when ordered properly", () => {
      const hrefOnly = createElement('<base href="/">');
      assert.strictEqual(hasValidationWarning(hrefOnly, adapter), false);

      const targetOnly = createElement('<base target="_blank">');
      assert.strictEqual(hasValidationWarning(targetOnly, adapter), false);

      const both = createElement('<base href="/" target="_blank">');
      assert.strictEqual(hasValidationWarning(both, adapter), false);
    });

    it("should warn when <base href> comes after link[href]", () => {
      const { head } = createDocument(dedent`
        <link rel="stylesheet" href="/styles.css">
        <base href="/">
      `);
      const base = head.querySelector("base");
      assert.strictEqual(hasValidationWarning(base, adapter), true);
      const res = getCustomValidations(base, adapter, head);
      assert.strictEqual(res.ruleId, "valid-base");
      assert.ok((res.warnings || []).some((w) => w.includes("URL-taking attributes")));
    });

    it("should warn when <base href> comes after link[imagesrcset]", () => {
      const { head } = createDocument(dedent`
        <link rel="preload" as="image" imagesrcset="a.jpg 1x, b.jpg 2x">
        <base href="/">
      `);
      const base = head.querySelector("base");
      assert.strictEqual(hasValidationWarning(base, adapter), true);
      const res = getCustomValidations(base, adapter, head);
      assert.strictEqual(res.ruleId, "valid-base");
      assert.ok((res.warnings || []).some((w) => w.includes("URL-taking attributes")));
    });

    it("should warn when <base href> comes after script[src]", () => {
      const { head } = createDocument(dedent`
        <script src="/app.js"></script>
        <base href="/">
      `);
      const base = head.querySelector("base");
      assert.strictEqual(hasValidationWarning(base, adapter), true);
    });

    it("should warn when <base href> comes after meta[http-equiv=refresh] with url=", () => {
      const { head } = createDocument(dedent`
        <meta http-equiv="refresh" content="0; url=https://example.com">
        <base href="/">
      `);
      const base = head.querySelector("base");
      assert.strictEqual(hasValidationWarning(base, adapter), true);
    });

    it("should NOT warn when <base target> (no href) comes after link[href]", () => {
      const { head } = createDocument(dedent`
        <link rel="stylesheet" href="/styles.css">
        <base target="_blank">
      `);
      const base = head.querySelector("base");
      assert.strictEqual(hasValidationWarning(base, adapter), false);
    });

    it("should NOT warn when <base href> comes after meta[charset], title, or refresh without url=", () => {
      const { head } = createDocument(dedent`
        <meta charset="utf-8">
        <title>Test</title>
        <meta http-equiv="refresh" content="30">
        <style>body { color: red; }</style>
        <script type="module">console.log(1)</script>
        <base href="/">
      `);
      const base = head.querySelector("base");
      assert.strictEqual(hasValidationWarning(base, adapter), false);
    });

    it("should warn when <base href> comes after importmap, inline module import, @import style, or noscript link", () => {
      for (const snippet of [
        '<script type="importmap">{"imports":{"a":"./a.js"}}</script>',
        '<script type="module">import "./app.js";</script>',
        '<style>@import "theme.css";</style>',
        '<noscript><link rel="stylesheet" href="fallback.css"></noscript>',
      ]) {
        const { head } = createDocument(`${snippet}\n<base href="/app/">`);
        const base = head.querySelector("base");
        assert.strictEqual(hasValidationWarning(base, adapter), true, `Should warn after ${snippet}`);
      }
    });
  });

  describe("<meta> (valid-meta, valid-meta-color-scheme)", () => {
    it("should warn when none of name, http-equiv, charset, itemprop, or property is present", () => {
      const el = createElement('<meta content="foo">');
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-meta");
      assert.ok((res.warnings || []).some((w) => w.includes("one of")));
    });

    it("should allow Open Graph / RDFa property attribute (alone or paired with name/itemprop) and require content", () => {
      const ogOnly = createElement('<meta property="og:title" content="My Blog Post">');
      assert.strictEqual(hasValidationWarning(ogOnly, adapter), false);

      const nameAndProperty = createElement('<meta name="description" property="og:description" content="Summary">');
      assert.strictEqual(hasValidationWarning(nameAndProperty, adapter), false);

      const itempropAndProperty = createElement(
        '<meta itemprop="description" property="og:description" content="Summary">',
      );
      assert.strictEqual(hasValidationWarning(itempropAndProperty, adapter), false);

      const missingContent = createElement('<meta property="og:title">');
      assert.strictEqual(hasValidationWarning(missingContent, adapter), true);
      assert.ok((getCustomValidations(missingContent, adapter).warnings || []).some((w) => w.includes("content")));

      const charsetAndProperty = createElement('<meta charset="utf-8" property="og:title">');
      assert.strictEqual(hasValidationWarning(charsetAndProperty, adapter), true);

      const httpEquivAndProperty = createElement('<meta http-equiv="refresh" property="og:url" content="0; url=/">');
      assert.strictEqual(hasValidationWarning(httpEquivAndProperty, adapter), true);
    });

    it("should warn when multiple of name, http-equiv, charset, itemprop are present", () => {
      const el = createElement('<meta name="foo" itemprop="bar" content="baz">');
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-meta");
      assert.ok((res.warnings || []).some((w) => w.includes("only one of")));
    });

    it("should warn when content is specified on meta[charset]", () => {
      const el = createElement('<meta charset="utf-8" content="utf-8">');
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-meta");
      assert.ok((res.warnings || []).some((w) => w.includes("must not be specified")));
    });

    it("should warn when content is missing on meta[name] or meta[itemprop]", () => {
      const nameEl = createElement('<meta name="description">');
      assert.strictEqual(hasValidationWarning(nameEl, adapter), true);
      assert.strictEqual(getCustomValidations(nameEl, adapter).ruleId, "valid-meta");

      const itempropEl = createElement('<meta itemprop="name">');
      assert.strictEqual(hasValidationWarning(itempropEl, adapter), true);
      assert.strictEqual(getCustomValidations(itempropEl, adapter).ruleId, "valid-meta");
    });

    it("should not duplicate missing-content warnings from content-type.js or http-equiv.js", () => {
      const ctEl = createElement('<meta http-equiv="content-type">');
      const ctRes = getCustomValidations(ctEl, adapter);
      assert.strictEqual(ctRes.warnings?.length, 1);

      const refreshEl = createElement('<meta http-equiv="refresh">');
      const refreshRes = getCustomValidations(refreshEl, adapter);
      assert.strictEqual(refreshRes.warnings?.length, 1);
    });

    it("should warn when media is used on non-theme-color meta", () => {
      const el = createElement('<meta name="description" content="hi" media="screen">');
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-meta");
      assert.ok((res.warnings || []).some((w) => w.includes("media attribute")));
    });

    it("should allow unique media on meta[name=theme-color] (case-insensitive)", () => {
      const { head } = createDocument(dedent`
        <meta name="THEME-COLOR" content="#ffffff" media="(prefers-color-scheme: light)">
        <meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
      `);
      const metas = head.querySelectorAll("meta");
      assert.strictEqual(hasValidationWarning(metas[0], adapter), false);
      assert.strictEqual(hasValidationWarning(metas[1], adapter), false);
    });

    it("should warn on duplicate media (or multiple without media) on meta[name=theme-color]", () => {
      const { head } = createDocument(dedent`
        <meta name="theme-color" content="#ffffff">
        <meta name="theme-color" content="#000000">
        <meta name="theme-color" content="#111111" media="(prefers-color-scheme: dark)">
        <meta name="theme-color" content="#222222" media="(prefers-color-scheme: dark)">
      `);
      const metas = head.querySelectorAll("meta");
      assert.strictEqual(hasValidationWarning(metas[0], adapter), false);
      assert.strictEqual(hasValidationWarning(metas[1], adapter), true);
      assert.strictEqual(hasValidationWarning(metas[2], adapter), false);
      assert.strictEqual(hasValidationWarning(metas[3], adapter), true);
    });

    it("should warn on duplicate meta[name=color-scheme] at both element and head levels", () => {
      const { head } = createDocument(dedent`
        <meta name="color-scheme" content="light dark">
        <meta name="color-scheme" content="dark">
      `);
      const metas = head.querySelectorAll("meta");
      assert.strictEqual(hasValidationWarning(metas[0], adapter), false);
      assert.strictEqual(hasValidationWarning(metas[1], adapter), true);
      const res = getCustomValidations(metas[1], adapter, head);
      assert.strictEqual(res.ruleId, "valid-meta-color-scheme");

      const docWarnings = getValidationWarnings(head, adapter);
      const csWarning = docWarnings.find((w) => w.ruleId === "valid-meta-color-scheme");
      assert.ok(csWarning);
      assert.strictEqual(csWarning.elements?.length, 2);
    });

    it("should warn when meta[name=referrer] comes after link[href], link[imagesrcset], or script[src]", () => {
      const afterLink = createDocument(dedent`
        <link rel="stylesheet" href="/styles.css">
        <meta name="REFERRER" content="no-referrer">
      `);
      const metaAfterLink = afterLink.head.querySelector("meta");
      assert.strictEqual(hasValidationWarning(metaAfterLink, adapter), true);
      const linkRes = getCustomValidations(metaAfterLink, adapter, afterLink.head);
      assert.strictEqual(linkRes.ruleId, "valid-meta");
      assert.ok((linkRes.warnings || []).some((w) => w.includes("subresource fetches")));

      const afterSrcset = createDocument(dedent`
        <link rel="preload" as="image" imagesrcset="a.jpg 1x">
        <meta name="referrer" content="no-referrer">
      `);
      const metaAfterSrcset = afterSrcset.head.querySelector("meta");
      assert.strictEqual(hasValidationWarning(metaAfterSrcset, adapter), true);

      const afterScript = createDocument(dedent`
        <script src="/app.js"></script>
        <meta name="referrer" content="origin">
      `);
      const metaAfterScript = afterScript.head.querySelector("meta");
      assert.strictEqual(hasValidationWarning(metaAfterScript, adapter), true);

      const beforeFetches = createDocument(dedent`
        <meta name="referrer" content="no-referrer">
        <link rel="stylesheet" href="/styles.css">
        <script src="/app.js"></script>
      `);
      const metaBefore = beforeFetches.head.querySelector("meta");
      assert.strictEqual(hasValidationWarning(metaBefore, adapter), false);

      const afterNonFetchingLinks = createDocument(dedent`
        <link rel="canonical" href="https://example.com/">
        <link rel="alternate" hreflang="es" href="https://example.com/es">
        <link rel="expect" href="#hero" blocking="render">
        <link rel="preconnect" href="https://cdn.example.com">
        <link rel="dns-prefetch" href="https://cdn.example.com">
        <link rel="stylesheet" href="/disabled.css" disabled>
        <meta name="referrer" content="strict-origin-when-cross-origin">
      `);
      const metaAfterNonFetching = afterNonFetchingLinks.head.querySelector("meta");
      assert.strictEqual(hasValidationWarning(metaAfterNonFetching, adapter), false);

      for (const snippet of [
        '<style>@import "/theme.css";</style>',
        '<script type="module">import "/app.js";</script>',
        '<noscript><link rel="stylesheet" href="/fallback.css"></noscript>',
      ]) {
        const { head } = createDocument(`${snippet}\n<meta name="referrer" content="no-referrer">`);
        const meta = head.querySelector("meta");
        assert.strictEqual(hasValidationWarning(meta, adapter), true, `Should warn after ${snippet}`);
      }

      const afterInertOrNomodule = createDocument(dedent`
        <link rel="stylesheet" data-href="/theme.css">
        <link rel="stylesheet" href="">
        <link rel="preload" href="/missing-as.js">
        <link rel="stylesheet" imagesrcset="/invalid-stylesheet-srcset.png 1x">
        <script src="/polyfills.js" nomodule></script>
        <meta name="referrer" content="strict-origin-when-cross-origin">
      `);
      const metaAfterInert = afterInertOrNomodule.head.querySelector("meta");
      assert.strictEqual(hasValidationWarning(metaAfterInert, adapter), false);
    });

    it("should warn on duplicate meta[name=referrer], legacy/invalid referrer policies, and obsolete scheme", () => {
      const { head } = createDocument(dedent`
        <meta name="referrer" content="origin">
        <meta name="referrer" content="origin-when-cross-origin">
      `);
      const metas = head.querySelectorAll("meta");
      assert.strictEqual(hasValidationWarning(metas[0], adapter), false);
      assert.strictEqual(hasValidationWarning(metas[1], adapter), true);
      const dupRes = getCustomValidations(metas[1], adapter, head);
      assert.ok((dupRes.warnings || []).some((w) => w.includes('Multiple <meta name="referrer">')));
      assert.strictEqual(dupRes.payload?.firstMetaReferrer, metas[0]);

      const legacyEl = createElement('<meta name="referrer" content="never">');
      assert.strictEqual(hasValidationWarning(legacyEl, adapter), true);
      assert.ok((getCustomValidations(legacyEl, adapter).warnings || []).some((w) => w.includes("no-referrer")));

      const legacyDefaultEl = createElement('<meta name="referrer" content="default">');
      assert.strictEqual(hasValidationWarning(legacyDefaultEl, adapter), true);
      assert.ok(
        (getCustomValidations(legacyDefaultEl, adapter).warnings || []).some((w) =>
          w.includes("strict-origin-when-cross-origin"),
        ),
      );

      const paddedEl = createElement('<meta name="referrer" content=" origin ">');
      assert.strictEqual(hasValidationWarning(paddedEl, adapter), true);
      assert.ok(
        (getCustomValidations(paddedEl, adapter).warnings || []).some((w) => w.includes("Unsupported referrer")),
      );

      const invalidEl = createElement('<meta name="referrer" content="bogus-policy">');
      assert.strictEqual(hasValidationWarning(invalidEl, adapter), true);
      assert.ok(
        (getCustomValidations(invalidEl, adapter).warnings || []).some((w) => w.includes("Unsupported referrer")),
      );

      const schemeEl = createElement('<meta name="identifier" content="123" scheme="ISBN">');
      assert.strictEqual(hasValidationWarning(schemeEl, adapter), true);
      assert.ok((getCustomValidations(schemeEl, adapter).warnings || []).some((w) => w.includes("scheme")));
    });
  });

  describe("<link> (valid-link)", () => {
    it("should require rel, itemprop, or property, disallow rel+itemprop, and require href or imagesrcset", () => {
      const neither = createElement('<link href="/a.css">');
      assert.strictEqual(hasValidationWarning(neither, adapter), true);
      assert.strictEqual(getCustomValidations(neither, adapter).ruleId, "valid-link");

      const both = createElement('<link rel="stylesheet" itemprop="url" href="/a.css">');
      assert.strictEqual(hasValidationWarning(both, adapter), true);

      const itempropOnly = createElement('<link itemprop="url" href="/a">');
      assert.strictEqual(hasValidationWarning(itempropOnly, adapter), false);

      const propertyOnly = createElement('<link property="og:image" href="https://example.com/og.png">');
      assert.strictEqual(hasValidationWarning(propertyOnly, adapter), false);

      const relAndProperty = createElement('<link rel="canonical" property="og:url" href="https://example.com/">');
      assert.strictEqual(hasValidationWarning(relAndProperty, adapter), false);

      const missingHrefAndSrcset = createElement('<link rel="stylesheet">');
      assert.strictEqual(hasValidationWarning(missingHrefAndSrcset, adapter), true);
      assert.ok((getCustomValidations(missingHrefAndSrcset, adapter).warnings || []).some((w) => w.includes("href")));
    });

    it("should enforce as attribute rules for preload, modulepreload, and other links", () => {
      const preloadNoAs = createElement('<link rel="preload" href="/a.js">');
      assert.strictEqual(hasValidationWarning(preloadNoAs, adapter), true);
      assert.strictEqual((getCustomValidations(preloadNoAs, adapter).warnings || []).length, 1);

      const preloadBogusAs = createElement('<link rel="preload" as="bogus" href="/a.js">');
      assert.strictEqual(hasValidationWarning(preloadBogusAs, adapter), true);
      assert.ok(
        (getCustomValidations(preloadBogusAs, adapter).warnings || []).some((w) =>
          w.includes("not a valid destination"),
        ),
      );

      const preloadUnsupportedAs = createElement('<link rel="preload" as="iframe" href="/frame.html">');
      assert.strictEqual(hasValidationWarning(preloadUnsupportedAs, adapter), true);
      assert.ok(
        (getCustomValidations(preloadUnsupportedAs, adapter).warnings || []).some((w) =>
          w.includes("not supported by Chromium"),
        ),
      );

      const modulepreloadNoAs = createElement('<link rel="modulepreload" href="/a.js">');
      assert.strictEqual(hasValidationWarning(modulepreloadNoAs, adapter), false);

      const modulepreloadWithAs = createElement('<link rel="modulepreload" as="script" href="/a.js">');
      assert.strictEqual(hasValidationWarning(modulepreloadWithAs, adapter), false);

      const stylesheetWithAs = createElement('<link rel="stylesheet" as="style" href="/a.css">');
      assert.strictEqual(hasValidationWarning(stylesheetWithAs, adapter), true);

      const preloadEmptyAs = createElement('<link rel="preload" as="" href="/a.js">');
      assert.strictEqual(hasValidationWarning(preloadEmptyAs, adapter), true);
      assert.ok(
        (getCustomValidations(preloadEmptyAs, adapter).warnings || []).some((w) =>
          w.includes("not a valid destination"),
        ),
      );

      const preloadInvalidAs = createElement('<link rel="preload" as="stylesheet" href="/a.css">');
      assert.strictEqual(hasValidationWarning(preloadInvalidAs, adapter), true);

      const preloadPaddedAs = createElement('<link rel="preload" as=" script " href="/a.js">');
      assert.strictEqual(hasValidationWarning(preloadPaddedAs, adapter), true);

      const preloadFetchAs = createElement('<link rel="preload" as="fetch" href="/api/data" crossorigin>');
      assert.strictEqual(hasValidationWarning(preloadFetchAs, adapter), false);

      const combinedPreloadModuleBadAs = createElement(
        '<link rel="preload modulepreload" as="image" href="/hero.png">',
      );
      assert.strictEqual(hasValidationWarning(combinedPreloadModuleBadAs, adapter), true);
      assert.ok(
        (getCustomValidations(combinedPreloadModuleBadAs, adapter).warnings || []).some((w) =>
          w.includes("not a valid module preload destination"),
        ),
      );

      const modulepreloadBadAs = createElement('<link rel="modulepreload" as="image" href="/hero.png">');
      assert.strictEqual(hasValidationWarning(modulepreloadBadAs, adapter), true);
      assert.ok(
        (getCustomValidations(modulepreloadBadAs, adapter).warnings || []).some((w) =>
          w.includes("not a valid module preload destination"),
        ),
      );

      const modulepreloadEmptyAs = createElement('<link rel="modulepreload" as="" href="/a.js">');
      assert.strictEqual(hasValidationWarning(modulepreloadEmptyAs, adapter), true);
      assert.ok(
        (getCustomValidations(modulepreloadEmptyAs, adapter).warnings || []).some((w) =>
          w.includes("not a valid module preload destination"),
        ),
      );

      for (const validModuleAs of ["worker", "style", "json", "text"]) {
        const el = createElement(`<link rel="modulepreload" as="${validModuleAs}" href="/m">`);
        assert.strictEqual(
          hasValidationWarning(el, adapter),
          false,
          `Expected modulepreload as="${validModuleAs}" to be valid`,
        );
      }
    });

    it("should enforce imagesrcset and imagesizes rules", () => {
      const badRel = createElement('<link rel="stylesheet" href="/a.css" imagesrcset="a.jpg 1x">');
      assert.strictEqual(hasValidationWarning(badRel, adapter), true);

      const badAs = createElement('<link rel="preload" as="script" href="/a.js" imagesizes="100vw">');
      assert.strictEqual(hasValidationWarning(badAs, adapter), true);

      const densityOnly = createElement('<link rel="preload" as="image" imagesrcset="a.jpg 1x, b.jpg 2x">');
      assert.strictEqual(hasValidationWarning(densityOnly, adapter), false);

      const widthNoSizes = createElement('<link rel="preload" as="image" imagesrcset="a.jpg 400w, b.jpg 800w">');
      assert.strictEqual(hasValidationWarning(widthNoSizes, adapter), true);

      const widthWithSizes = createElement(
        '<link rel="preload" as="image" imagesrcset="a.jpg 400w, b.jpg 800w" imagesizes="100vw">',
      );
      assert.strictEqual(hasValidationWarning(widthWithSizes, adapter), false);

      const sizesWithoutSrcset = createElement('<link rel="preload" as="image" href="/a.jpg" imagesizes="100vw">');
      assert.strictEqual(hasValidationWarning(sizesWithoutSrcset, adapter), true);
      const res = getCustomValidations(sizesWithoutSrcset, adapter);
      assert.strictEqual(res.ruleId, "valid-link");
      assert.ok((res.warnings || []).some((w) => w.includes("imagesizes") && w.includes("imagesrcset")));
    });

    it("should enforce disabled and blocking attribute rules", () => {
      const disabledStylesheet = createElement('<link rel="stylesheet" href="/a.css" disabled>');
      assert.strictEqual(hasValidationWarning(disabledStylesheet, adapter), false);

      const disabledIcon = createElement('<link rel="icon" href="/a.ico" disabled>');
      assert.strictEqual(hasValidationWarning(disabledIcon, adapter), true);

      const blockingStylesheet = createElement('<link rel="stylesheet" href="/a.css" blocking="render">');
      assert.strictEqual(hasValidationWarning(blockingStylesheet, adapter), false);

      const blockingExpect = createElement('<link rel="expect" href="#main" blocking="render">');
      assert.strictEqual(hasValidationWarning(blockingExpect, adapter), false);

      const blockingPreload = createElement('<link rel="preload" as="script" href="/a.js" blocking="render">');
      assert.strictEqual(hasValidationWarning(blockingPreload, adapter), true);
    });

    it("should warn on obsolete charset, rev, target, urn, and methods attributes and ineffective resource hints", () => {
      for (const attr of ["charset", "rev", "target", "urn", "methods"]) {
        const el = createElement(`<link rel="stylesheet" href="/a.css" ${attr}="x">`);
        assert.strictEqual(hasValidationWarning(el, adapter), true, `Should warn on obsolete link[${attr}]`);
      }

      // Same-origin preconnects (relative "/" and matching pageOrigin)
      const relativePreconnect = createElement('<link rel="preconnect" href="/" crossorigin="anonymous">');
      assert.strictEqual(hasValidationWarning(relativePreconnect, adapter), true);
      assert.ok(
        (getCustomValidations(relativePreconnect, adapter).warnings || []).some((w) => w.includes("own origin")),
      );

      const explicitSameOrigin = createElement('<link rel="preconnect" href="https://www.bbc.com">');
      assert.strictEqual(hasValidationWarning(explicitSameOrigin, adapter, "https://www.bbc.com"), true);
      assert.strictEqual(hasValidationWarning(explicitSameOrigin, adapter, "https://example.com"), false);

      const crossOriginWithBase = createDocument(
        '<base href="https://cdn.example.com/"><link rel="preconnect" href="/">',
      );
      const preconnectWithBase = crossOriginWithBase.head.querySelector("link");
      assert.strictEqual(hasValidationWarning(preconnectWithBase, adapter, "https://example.com"), false);

      // crossorigin on standalone dns-prefetch vs combined preconnect dns-prefetch
      const dnsPrefetchCrossorigin = createElement(
        '<link rel="dns-prefetch" href="https://r.bing.com" crossorigin="">',
      );
      assert.strictEqual(hasValidationWarning(dnsPrefetchCrossorigin, adapter), true);

      const combinedPreconnectDns = createElement(
        '<link rel="preconnect dns-prefetch" href="https://cdn.example.com" crossorigin>',
      );
      assert.strictEqual(hasValidationWarning(combinedPreconnectDns, adapter), false);

      const combinedPrefetchDns = createElement(
        '<link rel="dns-prefetch prefetch" href="https://cdn.example.com/a.js" crossorigin>',
      );
      assert.strictEqual(hasValidationWarning(combinedPrefetchDns, adapter), false);

      const whitespaceHrefLink = createElement('<link rel="stylesheet" href="   ">');
      assert.strictEqual(hasValidationWarning(whitespaceHrefLink, adapter), true);
      assert.ok(
        (getCustomValidations(whitespaceHrefLink, adapter).warnings || []).some((w) => w.includes("whitespace-only")),
      );
    });
  });

  describe("<script> (valid-script)", () => {
    it("should warn on async, defer, or blocking on inline classic scripts", () => {
      const inlineAsync = createElement("<script async>console.log(1)</script>");
      assert.strictEqual(hasValidationWarning(inlineAsync, adapter), true);
      assert.strictEqual(getCustomValidations(inlineAsync, adapter).ruleId, "valid-script");

      const inlineDefer = createElement("<script defer>console.log(1)</script>");
      assert.strictEqual(hasValidationWarning(inlineDefer, adapter), true);

      const inlineBlocking = createElement('<script blocking="render">console.log(1)</script>');
      assert.strictEqual(hasValidationWarning(inlineBlocking, adapter), true);

      const externalAsync = createElement('<script async src="/a.js"></script>');
      assert.strictEqual(hasValidationWarning(externalAsync, adapter), false);

      const externalBlocking = createElement('<script blocking="render" src="/a.js"></script>');
      assert.strictEqual(hasValidationWarning(externalBlocking, adapter), false);

      const inlineModuleBlocking = createElement('<script type="module" blocking="render">console.log(1)</script>');
      assert.strictEqual(hasValidationWarning(inlineModuleBlocking, adapter), false);
    });

    it("should warn on defer or nomodule on type=module scripts", () => {
      const moduleDefer = createElement('<script type="module" defer src="/a.js"></script>');
      assert.strictEqual(hasValidationWarning(moduleDefer, adapter), true);

      const moduleNomodule = createElement('<script type="module" nomodule src="/a.js"></script>');
      assert.strictEqual(hasValidationWarning(moduleNomodule, adapter), true);

      const moduleAsync = createElement('<script type="module" async src="/a.js"></script>');
      assert.strictEqual(hasValidationWarning(moduleAsync, adapter), false);
    });

    it("should warn on disallowed attributes on importmap, speculationrules, and data block scripts", () => {
      for (const type of ["importmap", "speculationrules", "application/ld+json"]) {
        const clean = createElement(`<script type="${type}">{}</script>`);
        assert.strictEqual(hasValidationWarning(clean, adapter), false);

        for (const attr of [
          "src",
          "async",
          "defer",
          "nomodule",
          "crossorigin",
          "integrity",
          "referrerpolicy",
          "blocking",
          "fetchpriority",
        ]) {
          const val =
            attr === "src"
              ? '="/a.json"'
              : attr === "crossorigin"
                ? '="anonymous"'
                : attr === "blocking"
                  ? '="render"'
                  : attr === "fetchpriority"
                    ? '="high"'
                    : "";
          const el = createElement(`<script type="${type}" ${attr}${val}>{}</script>`);
          assert.strictEqual(hasValidationWarning(el, adapter), true, `${type} should disallow ${attr}`);
          assert.strictEqual(getCustomValidations(el, adapter).ruleId, "valid-script");
        }
      }
    });

    it("should warn on obsolete charset, language, event, and for attributes on <script>", () => {
      for (const attr of ["charset", "language", "event", "for"]) {
        const el = createElement(`<script src="/otSDKStub.js" ${attr}="UTF-8"></script>`);
        assert.strictEqual(hasValidationWarning(el, adapter), true, `Should warn on obsolete script[${attr}]`);
        const res = getCustomValidations(el, adapter);
        assert.strictEqual(res.ruleId, "valid-script");
        assert.ok((res.warnings || []).some((w) => w.includes(`The ${attr} attribute on <script> is obsolete`)));
      }
    });
  });

  describe("<style> (valid-style)", () => {
    it("should NOT warn on <style> without type", () => {
      const el = createElement("<style>body { color: red; }</style>");
      assert.strictEqual(hasValidationWarning(el, adapter), false);
    });

    it('should warn on <style type="text/css"> as unnecessary/obsolete', () => {
      const el = createElement('<style type="text/css">body { color: red; }</style>');
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-style");
      assert.ok((res.warnings || []).some((w) => w.includes("unnecessary") && w.includes("obsolete")));
    });

    it("should warn on <style> with non-text/css type as non-conforming", () => {
      const el = createElement('<style type="text/less">body { color: red; }</style>');
      assert.strictEqual(hasValidationWarning(el, adapter), true);
      const res = getCustomValidations(el, adapter);
      assert.strictEqual(res.ruleId, "valid-style");
      assert.ok((res.warnings || []).some((w) => w.includes("non-conforming")));
    });

    it("should discourage @import in <style> without flagging misplaced warning when placed at top", () => {
      for (const css of [
        '@import url("fonts.css");',
        '@IMPORT "theme.css" screen;',
        '<!-- @import url("legacy.css"); -->',
        '@charset "UTF-8"; @layer reset, base; @import url("base.css") layer(base);',
      ]) {
        const el = createElement(`<style>${css}</style>`);
        assert.strictEqual(hasValidationWarning(el, adapter), true, `Expected warning for: ${css}`);
        const res = getCustomValidations(el, adapter);
        assert.strictEqual(res.ruleId, "valid-style");
        assert.strictEqual(res.warnings?.length, 1, `Expected 1 warning for: ${css}`);
        assert.ok(res.warnings?.[0].includes('use <link rel="stylesheet"> instead'));
      }
    });

    it("should warn both about @import usage and ignored placement when @import follows rules or is nested", () => {
      for (const css of [
        'body { margin: 0; } @import url("fonts.css");',
        '@layer base { body { margin: 0; } } @import url("late.css");',
        '@media (min-width: 600px) { @import url("desktop.css"); }',
        '@font-face { font-family: X; src: url("x.woff2"); } @import "after-font.css";',
        '@import url("a.css") { body { color: red; } }',
        '@import url("first.css"); body { margin: 0; } @import url("second.css");',
      ]) {
        const el = createElement(`<style>${css}</style>`);
        assert.strictEqual(hasValidationWarning(el, adapter), true, `Expected warning for: ${css}`);
        const res = getCustomValidations(el, adapter);
        assert.strictEqual(res.ruleId, "valid-style");
        assert.strictEqual(res.warnings?.length, 2, `Expected 2 warnings for: ${css}`);
        assert.ok((res.warnings || []).some((w) => w.includes('use <link rel="stylesheet"> instead')));
        assert.ok((res.warnings || []).some((w) => w.includes("ignored by browsers")));
      }
    });

    it("should NOT false-positive on @import in CSS comments, strings, URLs, escaped selectors, or non-CSS types", () => {
      for (const html of [
        '<style>/* @import url("commented.css"); */ body { color: red; }</style>',
        '<style>.tip::before { content: "Avoid @import in CSS"; }</style>',
        "<style>.tip::after { content: '@import url(foo.css)'; }</style>",
        "<style>.bg { background: url(https://example.com/assets/@import;v=1.png); }</style>",
        "<style>.before\\:content-\\[\\'\\@import\\'\\]::before { content: '@import'; }</style>",
        "<style>@import-custom { color: red; }</style>",
      ]) {
        const el = createElement(html);
        assert.strictEqual(hasValidationWarning(el, adapter), false, `Unexpected warning for: ${html}`);
      }

      // Non-CSS style blocks should only warn about the non-conforming type attribute, not CSS @import rules
      const nonCss = createElement('<style type="text/less">@import "mixins.less";</style>');
      const nonCssRes = getCustomValidations(nonCss, adapter);
      assert.strictEqual(nonCssRes.warnings?.length, 1);
      assert.ok(nonCssRes.warnings?.[0].includes("non-conforming"));

      // Commented-out, non-CSS, or ignored-only @import should not count as a URL-fetching <style> before <base href> or <meta name="referrer">
      for (const styleTag of [
        '<style>/* @import "old.css"; */ body { margin: 0; }</style>',
        '<style type="text/less">@import "mixins.less";</style>',
        '<style>body { margin: 0; } @import "late.css";</style>',
        '<style>@import url("a.css") { body { color: red; } }</style>',
      ]) {
        const { head } = createDocument(`${styleTag}<base href="/app/"><meta name="referrer" content="no-referrer">`);
        assert.strictEqual(
          hasValidationWarning(head.querySelector("base"), adapter),
          false,
          `Unexpected <base> warning for: ${styleTag}`,
        );
        assert.strictEqual(
          hasValidationWarning(head.querySelector("meta"), adapter),
          false,
          `Unexpected <meta> warning for: ${styleTag}`,
        );
      }

      // Mixed valid + misplaced @import still fetches the valid @import and should flag <base href> / <meta name="referrer">
      const { head: mixedHead } = createDocument(
        '<style>@import "first.css"; body { margin: 0; } @import "second.css";</style><base href="/app/"><meta name="referrer" content="no-referrer">',
      );
      assert.strictEqual(hasValidationWarning(mixedHead.querySelector("base"), adapter), true);
      assert.strictEqual(hasValidationWarning(mixedHead.querySelector("meta"), adapter), true);
    });
  });
});
