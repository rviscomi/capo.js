import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

/** @type {any} */
const g = globalThis;
g.__CAPO_NO_AUTO_INIT__ = true;

const chromeExt = await import("../../src/extension/chrome.js");

function setupPopupDom() {
  const dom = new JSDOM(
    `<!doctype html>
    <html>
      <body>
        <div id="status" class="capo-status" hidden></div>
        <div id="actual" class="capo-container"></div>
        <div id="sorted" class="capo-container"></div>
      </body>
    </html>`,
    { url: "chrome-extension://test-ext/capo.html" },
  );
  g.document = dom.window.document;
  g.window = dom.window;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.MouseEvent = dom.window.MouseEvent;
  return dom;
}

describe("extension/chrome", () => {
  const saved = {
    document: g.document,
    window: g.window,
    chrome: g.chrome,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    MouseEvent: g.MouseEvent,
    crypto: g.crypto,
  };

  /** @type {Record<string, any>} */
  let localStore;
  /** @type {Array<(changes: Record<string, any>, areaName: string) => void>} */
  let storageListeners;
  /** @type {Array<{ target: { tabId: number }, func?: any, args?: any[], files?: string[] }>} */
  let scriptCalls;
  /** @type {Array<{ id?: number }>} */
  let activeTabs;
  /** @type {((injection: any) => Promise<any>) | null} */
  let executeScriptImpl;

  beforeEach(() => {
    setupPopupDom();
    localStore = {};
    storageListeners = [];
    scriptCalls = [];
    activeTabs = [{ id: 101 }];
    executeScriptImpl = null;

    g.chrome = {
      tabs: {
        TAB_ID_NONE: -1,
        query: async () => activeTabs,
      },
      storage: {
        onChanged: {
          addListener: (/** @type {(changes: Record<string, any>, areaName: string) => void} */ fn) => {
            storageListeners.push(fn);
          },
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
      scripting: {
        executeScript: async (/** @type {any} */ injection) => {
          scriptCalls.push(injection);
          if (executeScriptImpl) {
            return executeScriptImpl(injection);
          }
          return [];
        },
      },
    };
  });

  afterEach(() => {
    g.document = saved.document;
    g.window = saved.window;
    g.chrome = saved.chrome;
    g.Element = saved.Element;
    g.HTMLElement = saved.HTMLElement;
    g.MouseEvent = saved.MouseEvent;
  });

  describe("getCurrentTab", () => {
    it("returns null for missing tab or TAB_ID_NONE", async () => {
      activeTabs = [];
      assert.equal(await chromeExt.getCurrentTab(), null);

      activeTabs = [{ id: -1 }];
      assert.equal(await chromeExt.getCurrentTab(), null);
    });

    it("returns target when valid tab id exists", async () => {
      activeTabs = [{ id: 77 }];
      assert.deepEqual(await chromeExt.getCurrentTab(), { target: { tabId: 77 } });
    });
  });

  describe("init", () => {
    it("shows status message when no active tab is available", async () => {
      activeTabs = [{ id: -1 }];
      await chromeExt.init();

      const status = g.document.getElementById("status");
      assert.equal(status.hidden, false);
      assert.equal(status.textContent, "No active tab available to inspect.");
      assert.equal(scriptCalls.length, 0);
    });

    it("shows status message when executeScript rejects on restricted pages", async () => {
      const origDebug = console.debug;
      console.debug = () => {};
      executeScriptImpl = async () => {
        throw new Error("Cannot access a chrome:// URL");
      };

      try {
        await chromeExt.init();
      } finally {
        console.debug = origDebug;
      }

      const status = g.document.getElementById("status");
      assert.equal(status.hidden, false);
      assert.equal(status.textContent, "Capo cannot inspect this page.");
    });

    it("ignores non-local storage changes, mismatched runId, and prevents double render", async () => {
      /** @type {string | undefined} */
      let injectedRunId;
      executeScriptImpl = async (injection) => {
        if (injection.func && injection.args?.[0]?.type === "analyze") {
          injectedRunId = injection.args[0].runId;
        }
        return [];
      };

      // Delay local.get("data") and fire storage.onChanged while it is pending
      /** @type {(value: any) => void} */
      let resolveGetData = () => {};
      g.chrome.storage.local.get = () =>
        new Promise((resolve) => {
          resolveGetData = resolve;
        });

      const initPromise = chromeExt.init();
      // Wait for executeScript calls to complete and get("data") to start
      await new Promise((r) => setTimeout(r, 10));

      assert.ok(injectedRunId);

      // 1. Non-local areaName ignored
      storageListeners.forEach((fn) =>
        fn(
          {
            data: {
              newValue: {
                runId: injectedRunId,
                actual: [
                  { weight: 10, color: "#000", selector: "META", html: "", isValid: true, customValidations: {} },
                ],
              },
            },
          },
          "sync",
        ),
      );
      assert.equal(g.document.getElementById("actual").children.length, 0);

      // 2. Mismatched runId (from another tab) ignored
      storageListeners.forEach((fn) =>
        fn(
          {
            data: {
              newValue: {
                runId: "other-tab-run",
                actual: [
                  { weight: 10, color: "#000", selector: "META", html: "", isValid: true, customValidations: {} },
                ],
              },
            },
          },
          "local",
        ),
      );
      assert.equal(g.document.getElementById("actual").children.length, 0);

      // 3. Matching runId renders once; resolving pending get("data") does not duplicate render
      const matchingData = {
        runId: injectedRunId,
        actual: [{ weight: 9, color: "#111", selector: "TITLE", html: "Hi", isValid: true, customValidations: {} }],
      };
      storageListeners.forEach((fn) => fn({ data: { newValue: matchingData } }, "local"));
      resolveGetData({ data: matchingData });
      await initPromise;

      assert.equal(g.document.getElementById("actual").children.length, 1);
      assert.equal(g.document.getElementById("sorted").children.length, 1);
      assert.equal(g.document.getElementById("status").hidden, true);
    });

    it("renders error status and empty-head status cleanly", () => {
      chromeExt.print({ error: "No <head> element found on this page.", actual: [] });
      assert.equal(g.document.getElementById("status").hidden, false);
      assert.equal(g.document.getElementById("status").textContent, "No <head> element found on this page.");

      chromeExt.print({ actual: [] });
      assert.equal(g.document.getElementById("status").hidden, false);
      assert.equal(g.document.getElementById("status").textContent, "No <head> elements found on this page.");
    });

    it("catches unexpected rejections in getCurrentTab or storage.local and shows error status", async () => {
      const origDebug = console.debug;
      console.debug = () => {};
      g.chrome.tabs.query = async () => {
        throw new Error("Tabs API unavailable");
      };

      try {
        await assert.doesNotReject(() => chromeExt.init());
      } finally {
        console.debug = origDebug;
      }

      const status = g.document.getElementById("status");
      assert.equal(status.hidden, false);
      assert.equal(status.textContent, "Capo cannot inspect this page.");
    });
  });

  describe("getCapoHeadElement & handleCapoClick", () => {
    /**
     * @param {EventTarget | null} target
     * @returns {MouseEvent}
     */
    function createClickEvent(target) {
      return /** @type {MouseEvent} */ (/** @type {unknown} */ ({ target }));
    }

    it("handles undefined customValidations without invalid JSON in dataset", () => {
      const span = chromeExt.getCapoHeadElement({
        weight: 9,
        color: "#abc",
        selector: "TITLE",
        html: "Hello",
        isValid: true,
        customValidations: undefined,
      });

      assert.equal(span.dataset.customValidations, "{}");
      assert.doesNotThrow(() => JSON.parse(span.dataset.customValidations || "{}"));
    });

    it("ignores non-capo clicks and targets the analyzed tab for rapid sequential clicks", async () => {
      await chromeExt.init();
      scriptCalls.length = 0;

      // Simulate user switching tabs after popup opened: getCurrentTab now returns a different tab
      activeTabs = [{ id: 999 }];

      chromeExt.print({
        actual: [
          {
            weight: 10,
            color: "#111",
            selector: 'META[charset="utf-8"]',
            html: "",
            isValid: true,
            customValidations: {},
          },
          { weight: 5, color: "#222", selector: "SCRIPT", html: "x=1", isValid: false, customValidations: undefined },
        ],
      });

      // Clicking outside .capo-head-element should do nothing
      const statusEl = g.document.getElementById("status");
      await chromeExt.handleCapoClick(new g.MouseEvent("click", { bubbles: true }));
      statusEl.dispatchEvent(new g.MouseEvent("click", { bubbles: true }));
      assert.equal(scriptCalls.length, 0);

      // Clicking a nested child inside .capo-head-element resolves via closest()
      const bars = g.document.querySelectorAll("#actual .capo-head-element");
      const child = g.document.createElement("em");
      bars[0].appendChild(child);

      // Rapidly click both bars
      const firstPromise = chromeExt.handleCapoClick(createClickEvent(child));
      const secondPromise = chromeExt.handleCapoClick(createClickEvent(bars[1]));
      await Promise.all([firstPromise, secondPromise]);

      // Each click executed func + files against original tab 101 (not 999) in exact order
      assert.equal(scriptCalls.length, 4);
      assert.equal(scriptCalls[0].target.tabId, 101);
      assert.equal(scriptCalls[0].args?.[0].type, "click");
      assert.equal(scriptCalls[0].args?.[0].click.selector, 'META[charset="utf-8"]');
      assert.deepEqual(scriptCalls[1].files, ["capo.js"]);

      assert.equal(scriptCalls[2].target.tabId, 101);
      assert.equal(scriptCalls[2].args?.[0].type, "click");
      assert.equal(scriptCalls[2].args?.[0].click.selector, "SCRIPT");
      assert.deepEqual(scriptCalls[3].files, ["capo.js"]);
    });

    it("recovers cleanly when executeScript throws during a click", async () => {
      await chromeExt.init();
      scriptCalls.length = 0;
      chromeExt.print({
        actual: [{ weight: 9, color: "#111", selector: "TITLE", html: "Hi", isValid: true, customValidations: {} }],
      });
      const bar = g.document.querySelector("#actual .capo-head-element");

      const origDebug = console.debug;
      console.debug = () => {};
      executeScriptImpl = async () => {
        throw new Error("Tab closed");
      };

      try {
        await assert.doesNotReject(() => chromeExt.handleCapoClick(createClickEvent(bar)));
      } finally {
        console.debug = origDebug;
      }

      // Queue stays unblocked for subsequent clicks
      executeScriptImpl = async () => [];
      await chromeExt.handleCapoClick(createClickEvent(bar));
      assert.equal(scriptCalls.length, 3);
    });
  });
});
