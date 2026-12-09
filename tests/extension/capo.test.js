import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { IO } from "../../src/lib/io.js";
import { Options } from "../../src/lib/options.js";
import { createDocument, mockConsole } from "../setup.js";

/** @type {any} */
const g = globalThis;
g.__CAPO_NO_AUTO_INIT__ = true;

const capoExt = await import("../../src/extension/capo.js");

function createTestConsole() {
  const base = mockConsole();
  return {
    ...base,
    groupCollapsed: (/** @type {any[]} */ ...args) => base.group(...args),
  };
}

/**
 * @param {string} headHTML
 * @param {{ contentType?: string, useStaticHead?: boolean }} [opts]
 */
function setupDomGlobals(headHTML, { contentType = "text/html", useStaticHead = false } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><head>${headHTML}</head><body></body></html>`, {
    url: "https://example.com/",
    contentType,
  });
  const cssMock = { escape: (/** @type {string} */ s) => s };
  if (useStaticHead) {
    const staticDom = new JSDOM(`<!DOCTYPE html><html><static-head>${headHTML}</static-head><body></body></html>`, {
      url: "https://example.com/",
    });
    g.document = staticDom.window.document;
    g.window = staticDom.window;
    g.Element = staticDom.window.Element;
    g.DOMParser = staticDom.window.DOMParser;
    g.CSS = cssMock;
    return staticDom;
  }
  g.document = dom.window.document;
  g.window = dom.window;
  g.Element = dom.window.Element;
  g.DOMParser = dom.window.DOMParser;
  g.CSS = cssMock;
  return dom;
}

describe("extension/capo", () => {
  const saved = {
    document: g.document,
    window: g.window,
    chrome: g.chrome,
    Element: g.Element,
    DOMParser: g.DOMParser,
    CSS: g.CSS,
    fetch: g.fetch,
    capoQueue: g.__capoQueue,
  };

  /** @type {Record<string, any>} */
  let localStore;
  /** @type {Record<string, any>} */
  let syncStore;

  beforeEach(() => {
    localStore = {};
    syncStore = {};
    delete g.__capoQueue;
    g.chrome = {
      storage: {
        sync: {
          get: async (/** @type {string} */ key) => ({ [key]: syncStore[key] }),
        },
        local: {
          get: async (/** @type {string | string[]} */ keys) => {
            const keyList = Array.isArray(keys) ? keys : [keys];
            /** @type {Record<string, any>} */
            const res = {};
            for (const k of keyList) {
              if (k in localStore) res[k] = localStore[k];
            }
            return res;
          },
          set: async (/** @type {Record<string, any>} */ items) => {
            Object.assign(localStore, items);
          },
          remove: async (/** @type {string | string[]} */ keys) => {
            const keyList = Array.isArray(keys) ? keys : [keys];
            for (const k of keyList) {
              delete localStore[k];
            }
          },
        },
      },
    };
  });

  afterEach(() => {
    g.document = saved.document;
    g.window = saved.window;
    g.chrome = saved.chrome;
    g.Element = saved.Element;
    g.DOMParser = saved.DOMParser;
    g.CSS = saved.CSS;
    g.fetch = saved.fetch;
    if (saved.capoQueue === undefined) {
      delete g.__capoQueue;
    } else {
      g.__capoQueue = saved.capoQueue;
    }
  });

  describe("sanitizeForStorage", () => {
    it("stringifies Elements, omits element fields, handles non-element Nodes, Dates, and cycles", () => {
      const { document } = createDocument('<meta charset="utf-8">');
      g.CSS = { escape: (/** @type {string} */ s) => s };
      const options = new Options();
      const io = new IO(document, options, createTestConsole());

      const meta = document.querySelector("meta");
      const textNode = document.createTextNode("hello text");
      const expiry = new Date("2026-01-01T00:00:00Z");
      const shared = { ok: true };
      /** @type {Record<string, any>} */
      const cyclic = {
        element: meta,
        firstMetaViewport: meta,
        textNode,
        expiry,
        sharedA: shared,
        sharedB: shared,
        items: [meta, { element: meta, label: "kept" }],
      };
      cyclic.self = cyclic;

      const sanitized = capoExt.sanitizeForStorage(cyclic, io);

      assert.equal("element" in sanitized, false);
      assert.equal(sanitized.firstMetaViewport, 'META[charset="utf-8"]');
      assert.equal(sanitized.textNode, "hello text");
      assert.equal(sanitized.expiry, expiry.toString());
      assert.deepEqual(sanitized.sharedA, { ok: true });
      assert.deepEqual(sanitized.sharedB, { ok: true });
      assert.deepEqual(sanitized.items, ['META[charset="utf-8"]', { label: "kept" }]);
      assert.equal(sanitized.self, undefined);
    });
  });

  describe("run", () => {
    it("respects disabled validation option", async () => {
      const rawHtml =
        '<!DOCTYPE html><html><head><div id="bad-in-head"></div><meta name="viewport" content="user-scalable=no"><title>Test</title></head><body></body></html>';
      const dom = setupDomGlobals('<meta name="viewport" content="user-scalable=no"><title>Test</title>');
      g.fetch = async () =>
        /** @type {Response} */ ({
          text: async () => rawHtml,
        });

      const options = new Options({ validation: false });
      const consoleMock = createTestConsole();
      const io = new IO(dom.window.document, options, consoleMock);

      const data = await capoExt.run(io, options, "run-validation-off");

      assert.equal(data.runId, "run-validation-off");
      assert.equal(data.error, undefined);
      assert.equal(data.actual.length, 3);
      assert.ok(data.actual.every((item) => item.isValid === true));
      assert.ok(data.actual.every((item) => Object.keys(item.customValidations).length === 0));
      assert.equal(
        consoleMock.getLogs().some((entry) => entry.type === "warn"),
        false,
      );
    });

    it("returns missing-<head> error on XML/SVG documents even in default static mode", async () => {
      const svgDom = new JSDOM('<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>', {
        url: "https://example.com/icon.svg",
        contentType: "image/svg+xml",
      });
      g.document = svgDom.window.document;
      g.window = svgDom.window;
      g.DOMParser = svgDom.window.DOMParser;

      let fetchCalled = false;
      g.fetch = async () => {
        fetchCalled = true;
        throw new Error("should not fetch non-HTML documents");
      };

      const options = new Options({ preferredAssessmentMode: Options.AssessmentMode.STATIC });
      const io = new IO(svgDom.window.document, options, createTestConsole());

      const data = await capoExt.run(io, options, "run-svg");

      assert.equal(fetchCalled, false);
      assert.deepEqual(data, {
        runId: "run-svg",
        error: "No <head> element found on this page.",
        actual: [],
      });
    });

    it("strips element innerHTML exceeding MAX_ELEMENT_HTML_LENGTH", async () => {
      const hugeCss = "a{}".repeat(30_000);
      const dom = setupDomGlobals(`<style>${hugeCss}</style><title>Tiny</title>`);
      const options = new Options({ preferredAssessmentMode: Options.AssessmentMode.DYNAMIC });
      const io = new IO(dom.window.document, options, createTestConsole());

      const data = await capoExt.run(io, options, "run-large");
      const styleItem = data.actual.find((item) => item.selector === "STYLE");
      const titleItem = data.actual.find((item) => item.selector === "TITLE");

      assert.ok(styleItem);
      assert.equal(styleItem.html, "");
      assert.ok(titleItem);
      assert.equal(titleItem.html, "Tiny");
    });

    it("captures and sanitizes HTTP header validations in static mode and compacts them on quota fallback", async () => {
      const dom = setupDomGlobals(
        '<meta charset="utf-8"><link rel="preload" href="/a.js" as="script"><title>Hi</title>',
      );
      const longCsp = `default-src 'self'; unknown-directive ${"https://cdn.example.com ".repeat(30)}`;
      g.fetch = async () => ({
        ok: true,
        url: "https://example.com/",
        redirected: false,
        type: "basic",
        headers: new Headers({
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": longCsp,
          Link: "</a.js>; rel=preload; as=style",
        }),
        text: async () =>
          '<!doctype html><html><head><meta charset="utf-8"><link rel="preload" href="/a.js" as="script"><title>Hi</title></head></html>',
      });

      syncStore.options = { preferredAssessmentMode: "static", validation: true };
      let setCalls = 0;
      g.chrome.storage.local.set = async (/** @type {Record<string, any>} */ items) => {
        setCalls++;
        if (setCalls === 1) {
          throw new Error("QuotaExceededError");
        }
        Object.assign(localStore, items);
      };

      g.__capoQueue = [{ type: "analyze", runId: "run-headers-compact" }];
      await capoExt.init();

      assert.equal(localStore.data.runId, "run-headers-compact");
      assert.ok(Array.isArray(localStore.data.headerValidations));
      assert.equal(localStore.data.headerValidations.length, 1);
      assert.ok(localStore.data.headerValidations[0].value.length <= 259);
      assert.equal(localStore.data.headerValidations[0].payload, undefined);

      const preloadItem = localStore.data.actual.find((/** @type {any} */ item) => item.selector.startsWith("LINK"));
      assert.ok(preloadItem);
      assert.equal(preloadItem.isValid, false);
      assert.equal(preloadItem.customValidations.payload, undefined);
      assert.ok(
        preloadItem.customValidations.warnings.some((/** @type {string} */ w) => w.includes("Duplicate preload")),
      );
    });
  });

  describe("init", () => {
    it("falls back to compactData and then quota error when storage.local.set rejects", async () => {
      const dom = setupDomGlobals('<meta charset="utf-8"><title>Quota Test</title>');
      syncStore.options = { preferredAssessmentMode: "dynamic", validation: true };

      // 1. First set throws QuotaExceededError; compactData succeeds
      let setCalls = 0;
      g.chrome.storage.local.set = async (/** @type {Record<string, any>} */ items) => {
        setCalls++;
        if (setCalls === 1) {
          throw new Error("QuotaExceededError");
        }
        Object.assign(localStore, items);
      };

      g.__capoQueue = [{ type: "analyze", runId: "run-quota-1" }];
      await capoExt.init();

      assert.equal(localStore.data.runId, "run-quota-1");
      assert.ok(localStore.data.actual.every((/** @type {any} */ item) => item.html === ""));

      // 2. Both full and compactData throw; error payload still stored
      setCalls = 0;
      localStore = {};
      g.chrome.storage.local.set = async (/** @type {Record<string, any>} */ items) => {
        setCalls++;
        if (setCalls <= 2) {
          throw new Error("QuotaExceededError");
        }
        Object.assign(localStore, items);
      };

      g.__capoQueue = [{ type: "analyze", runId: "run-quota-2" }];
      await capoExt.init();

      assert.equal(localStore.data.runId, "run-quota-2");
      assert.match(localStore.data.error, /exceeded extension storage quota/i);
      assert.deepEqual(localStore.data.actual, []);
    });

    it("handles null options in sync storage without throwing", async () => {
      const dom = setupDomGlobals('<meta charset="utf-8"><title>Null Opts</title>');
      g.fetch = async () =>
        /** @type {Response} */ ({
          text: async () => dom.serialize(),
        });
      syncStore.options = null;
      g.__capoQueue = [{ type: "analyze", runId: "run-null-opts" }];

      await capoExt.init();

      assert.equal(localStore.data.runId, "run-null-opts");
      assert.ok(localStore.data.actual.length >= 2);
    });

    it("logs clicked element with isStaticHead = true without running full analysis", async () => {
      const dom = setupDomGlobals('<meta charset="utf-8"><div id="bad">invalid</div>');
      syncStore.options = { preferredAssessmentMode: "static", validation: true };

      const warns = /** @type {any[][]} */ ([]);
      dom.window.console.warn = (/** @type {any[]} */ ...args) => warns.push(args);
      dom.window.console.log = () => {};

      g.__capoQueue = [
        {
          type: "click",
          click: {
            weight: "0",
            selector: 'DIV[id="bad"]',
            html: "invalid",
            isValid: false,
            customValidations: {},
          },
        },
      ];

      await capoExt.init();

      assert.equal(localStore.data, undefined);
      assert.equal(warns.length, 1);
      assert.ok(warns[0].some((arg) => typeof arg === "string" && arg.includes("invalid element (DIV)")));
    });

    it("handles malformed JSON click in storage fallback without throwing", async () => {
      setupDomGlobals("<title>Test</title>");
      localStore.click = "{not-valid-json";
      const origError = console.error;
      const errors = /** @type {any[][]} */ ([]);
      console.error = (...args) => errors.push(args);

      try {
        await assert.doesNotReject(() => capoExt.init());
      } finally {
        console.error = origError;
      }

      assert.equal(localStore.click, undefined);
      assert.equal(errors.length, 1);
    });

    it("stores error payload when analysis throws unexpectedly", async () => {
      const dom = setupDomGlobals("<title>Err</title>");
      // Simulate getAttributeNames throwing during analysis
      Object.defineProperty(dom.window.document.head.firstElementChild, "getAttributeNames", {
        value: () => {
          throw new Error("boom");
        },
      });
      syncStore.options = { preferredAssessmentMode: "dynamic", validation: true };
      g.__capoQueue = [{ type: "analyze", runId: "run-unexpected-err" }];

      const origError = console.error;
      console.error = () => {};
      try {
        await capoExt.init();
      } finally {
        console.error = origError;
      }

      assert.deepEqual(localStore.data, {
        runId: "run-unexpected-err",
        error: "Capo encountered an error inspecting this page.",
        actual: [],
      });
    });
  });
});
