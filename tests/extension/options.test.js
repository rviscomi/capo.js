import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { Options } from "../../src/lib/options.js";

/** @type {any} */
const g = globalThis;
g.__CAPO_NO_AUTO_INIT__ = true;

const optionsExt = await import("../../src/extension/options.js");

function setupOptionsDom() {
  const dom = new JSDOM(
    `<!doctype html>
    <html>
      <body>
        <form id="options">
          <input id="prefer-static" name="prefer-static" type="checkbox" class="option" />
          <input id="validation" name="validation" type="checkbox" class="option" />
          <select id="palette" name="palette" class="option"></select>
        </form>
      </body>
    </html>`,
    { url: "chrome-extension://test-ext/options/options.html" },
  );
  g.document = dom.window.document;
  g.window = dom.window;
  g.Event = dom.window.Event;
  return dom;
}

describe("extension/options", () => {
  const saved = {
    document: g.document,
    window: g.window,
    chrome: g.chrome,
    Event: g.Event,
  };

  /** @type {Record<string, any>} */
  let syncStore;

  beforeEach(() => {
    setupOptionsDom();
    syncStore = {};

    g.chrome = {
      storage: {
        sync: {
          get: async (/** @type {string | string[]} */ keys) => {
            const keyList = Array.isArray(keys) ? keys : [keys];
            /** @type {Record<string, any>} */
            const res = {};
            for (const k of keyList) {
              if (k in syncStore) res[k] = syncStore[k];
            }
            return res;
          },
          set: async (/** @type {Record<string, any>} */ items) => {
            Object.assign(syncStore, items);
          },
        },
      },
    };
  });

  afterEach(() => {
    g.document = saved.document;
    g.window = saved.window;
    g.chrome = saved.chrome;
    g.Event = saved.Event;
  });

  it("loads stored options into the UI and is idempotent across repeated init calls", async () => {
    syncStore.options = {
      preferredAssessmentMode: Options.AssessmentMode.DYNAMIC,
      validation: false,
      palette: Options.Palettes.PINK,
    };

    await optionsExt.init();
    await optionsExt.init();

    const preferStatic = /** @type {HTMLInputElement} */ (g.document.getElementById("prefer-static"));
    const validation = /** @type {HTMLInputElement} */ (g.document.getElementById("validation"));
    const palette = /** @type {HTMLSelectElement} */ (g.document.getElementById("palette"));

    assert.equal(preferStatic.checked, false);
    assert.equal(validation.checked, false);
    assert.equal(palette.options.length, Object.keys(Options.Palettes).length);
    assert.equal(palette.value, "PINK");
  });

  it("falls back to defaults when stored options are null or invalid", async () => {
    syncStore.options = null;
    await optionsExt.init();

    const preferStatic = /** @type {HTMLInputElement} */ (g.document.getElementById("prefer-static"));
    const validation = /** @type {HTMLInputElement} */ (g.document.getElementById("validation"));
    const palette = /** @type {HTMLSelectElement} */ (g.document.getElementById("palette"));

    assert.equal(preferStatic.checked, true);
    assert.equal(validation.checked, true);
    assert.equal(palette.value, "DEFAULT");

    const origDebug = console.debug;
    console.debug = () => {};
    try {
      syncStore.options = { validation: "not-a-boolean" };
      await assert.doesNotReject(() => optionsExt.init());
    } finally {
      console.debug = origDebug;
    }

    assert.equal(preferStatic.checked, true);
    assert.equal(validation.checked, true);
    assert.equal(palette.options.length, Object.keys(Options.Palettes).length);
  });

  it("falls back to defaults and populates UI when storage.sync.get rejects", async () => {
    const origDebug = console.debug;
    console.debug = () => {};
    g.chrome.storage.sync.get = async () => {
      throw new Error("Sync storage unavailable");
    };

    try {
      await assert.doesNotReject(() => optionsExt.init());
    } finally {
      console.debug = origDebug;
    }

    const preferStatic = /** @type {HTMLInputElement} */ (g.document.getElementById("prefer-static"));
    const validation = /** @type {HTMLInputElement} */ (g.document.getElementById("validation"));
    const palette = /** @type {HTMLSelectElement} */ (g.document.getElementById("palette"));

    assert.equal(preferStatic.checked, true);
    assert.equal(validation.checked, true);
    assert.equal(palette.options.length, Object.keys(Options.Palettes).length);
  });

  it("persists PREFERRED_ASSESSMENT_MODE, VALIDATION, and PALETTE changes", async () => {
    await optionsExt.init();

    const preferStatic = /** @type {HTMLInputElement} */ (g.document.getElementById("prefer-static"));
    const validation = /** @type {HTMLInputElement} */ (g.document.getElementById("validation"));
    const palette = /** @type {HTMLSelectElement} */ (g.document.getElementById("palette"));

    preferStatic.checked = false;
    await optionsExt.handleUpdate(/** @type {Event} */ (/** @type {unknown} */ ({ target: preferStatic })));
    assert.equal(syncStore.options.preferredAssessmentMode, Options.AssessmentMode.DYNAMIC);

    validation.checked = false;
    await optionsExt.handleUpdate(/** @type {Event} */ (/** @type {unknown} */ ({ target: validation })));
    assert.equal(syncStore.options.validation, false);

    palette.value = "PINK";
    await optionsExt.handleUpdate(/** @type {Event} */ (/** @type {unknown} */ ({ target: palette })));
    assert.deepEqual(syncStore.options.palette, Options.Palettes.PINK);
  });

  it("handles storage.sync.set rejection without throwing", async () => {
    await optionsExt.init();

    const origDebug = console.debug;
    console.debug = () => {};
    g.chrome.storage.sync.set = async () => {
      throw new Error("Quota exceeded");
    };

    const validation = /** @type {HTMLInputElement} */ (g.document.getElementById("validation"));
    validation.checked = false;

    try {
      await assert.doesNotReject(() =>
        optionsExt.handleUpdate(/** @type {Event} */ (/** @type {unknown} */ ({ target: validation }))),
      );
    } finally {
      console.debug = origDebug;
    }
  });
});
