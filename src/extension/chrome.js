/** @type {chrome.scripting.InjectionTarget | null} */
let activeTarget = null;
/** @type {Promise<void>} */
let clickQueue = Promise.resolve();

/**
 * @param {any} task
 */
export function enqueueCapoTask(task) {
  const capoGlobal = /** @type {any} */ (globalThis);
  capoGlobal.__capoQueue ??= [];
  capoGlobal.__capoQueue.push(task);
}

/**
 * @param {chrome.scripting.InjectionTarget} target
 * @param {any} task
 * @returns {Promise<void>}
 */
async function executeCapoWithTask(target, task) {
  await chrome.scripting.executeScript({
    target,
    func: /** @type {() => void} */ (/** @type {unknown} */ (enqueueCapoTask)),
    args: [task],
  });
  await chrome.scripting.executeScript({
    target,
    files: ["capo.js"],
  });
}

/**
 * @returns {Promise<{ target: chrome.scripting.InjectionTarget } | null>}
 */
export async function getCurrentTab() {
  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  }
  if (tab?.id == null || tab.id === chrome.tabs.TAB_ID_NONE) {
    return null;
  }
  return { target: { tabId: tab.id } };
}

/**
 * @param {string} message
 */
export function showStatus(message) {
  const statusEl = document.getElementById("status");
  if (statusEl) {
    statusEl.textContent = message;
    statusEl.hidden = false;
  }
}

/**
 * @returns {Promise<void>}
 */
export async function init() {
  activeTarget = null;
  clickQueue = Promise.resolve();
  document.body.addEventListener("click", handleCapoClick);

  try {
    const tabInfo = await getCurrentTab();
    if (!tabInfo) {
      showStatus("No active tab available to inspect.");
      return;
    }
    activeTarget = tabInfo.target;

    const runId = crypto.randomUUID();
    let rendered = false;
    /** @param {any} result */
    const renderIfMatching = (result) => {
      if (rendered || !result || result.runId !== runId) return;
      rendered = true;
      print(result);
    };

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      console.log("Storage changed", changes);
      const { data } = changes;
      if (data?.newValue) {
        renderIfMatching(data.newValue);
      }
    });

    await chrome.storage.local.remove(["data", "click"]);

    try {
      await executeCapoWithTask(tabInfo.target, { type: "analyze", runId });
    } catch (err) {
      console.debug("Failed to inspect page:", err);
      showStatus("Capo cannot inspect this page.");
      return;
    }

    if (!rendered) {
      const { data } = await chrome.storage.local.get("data");
      if (data) {
        renderIfMatching(data);
      }
    }
  } catch (error) {
    console.debug("[Capo] Popup init failed:", error);
    const statusEl = document.getElementById("status");
    if (!statusEl?.textContent) {
      showStatus("Capo cannot inspect this page.");
    }
  }
}

/**
 * @param {any} result
 */
export function print(result) {
  console.log("Data", result);
  const statusEl = document.getElementById("status");
  const actualEl = document.getElementById("actual");
  const sortedEl = document.getElementById("sorted");

  if (actualEl) actualEl.textContent = "";
  if (sortedEl) sortedEl.textContent = "";

  if (result.error) {
    showStatus(result.error);
    return;
  }

  if (statusEl) statusEl.hidden = true;

  if (!Array.isArray(result.actual) || result.actual.length === 0) {
    showStatus("No <head> elements found on this page.");
    return;
  }

  let frag = document.createDocumentFragment();
  for (let r of result.actual) {
    frag.appendChild(getCapoHeadElement(r));
  }
  if (actualEl) actualEl.appendChild(frag);

  result.sorted = result.actual.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => {
    return b.weight - a.weight;
  });
  frag = document.createDocumentFragment();
  for (let r of result.sorted) {
    frag.appendChild(getCapoHeadElement(r));
  }
  if (sortedEl) sortedEl.appendChild(frag);
}

/**
 * @param {Object} params
 * @param {number} params.weight
 * @param {string} params.color
 * @param {string} params.selector
 * @param {string} params.html
 * @param {boolean} params.isValid
 * @param {any} params.customValidations
 * @returns {HTMLSpanElement}
 */
export function getCapoHeadElement({ weight, color, selector, html, isValid, customValidations }) {
  const span = document.createElement("span");
  span.classList.add("capo-head-element");
  span.classList.toggle("invalid", !isValid);
  span.dataset.weight = String(weight);
  span.style.backgroundColor = color;
  span.dataset.selector = selector ?? "";
  span.dataset.html = html ?? "";
  span.dataset.customValidations = JSON.stringify(customValidations ?? {});
  span.title = `[${weight + 1}] ${selector}`;
  return span;
}

/**
 * @param {MouseEvent} event
 * @returns {Promise<void>}
 */
export function handleCapoClick(event) {
  const target = event.target instanceof Element ? event.target.closest(".capo-head-element") : null;
  if (!(target instanceof HTMLElement)) return Promise.resolve();
  const { weight, selector, html } = target.dataset;
  if (!selector) return Promise.resolve();

  let customValidations = {};
  try {
    customValidations = JSON.parse(target.dataset.customValidations || "{}");
  } catch {
    customValidations = {};
  }
  const isValid = !target.classList.contains("invalid");

  const clickPayload = {
    weight,
    selector,
    html: html ?? "",
    isValid,
    customValidations,
  };

  clickQueue = clickQueue.then(async () => {
    const injectionTarget = activeTarget || (await getCurrentTab())?.target;
    if (!injectionTarget) return;
    try {
      await executeCapoWithTask(injectionTarget, { type: "click", click: clickPayload });
    } catch (err) {
      console.debug("Failed to execute click handler script:", err);
    }
  });
  return clickQueue;
}

if (
  typeof chrome !== "undefined" &&
  typeof document !== "undefined" &&
  !(/** @type {any} */ (globalThis).__CAPO_NO_AUTO_INIT__)
) {
  init();
}
