init();

/**
 * @returns {Promise<{ target: chrome.scripting.InjectionTarget, url?: string } | null>}
 */
async function getCurrentTab() {
  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  }
  if (tab?.id == null || tab.id === chrome.tabs.TAB_ID_NONE) {
    return null;
  }
  return { target: { tabId: tab.id }, url: tab.url };
}

/**
 * @param {string} message
 */
function showStatus(message) {
  const statusEl = document.getElementById("status");
  if (statusEl) {
    statusEl.textContent = message;
    statusEl.hidden = false;
  }
}

/**
 * @returns {Promise<void>}
 */
async function init() {
  document.body.addEventListener("click", handleCapoClick);

  const tabInfo = await getCurrentTab();
  if (!tabInfo) {
    showStatus("No active tab available to inspect.");
    return;
  }

  const runId = crypto.randomUUID();
  let rendered = false;
  /** @param {any} result */
  const renderIfMatching = (result) => {
    if (!result || result.runId !== runId) return;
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
  await chrome.storage.local.set({ runId });

  try {
    await chrome.scripting.executeScript({
      target: tabInfo.target,
      files: ["capo.js"],
    });
  } catch (err) {
    console.error("Failed to inspect page:", err);
    showStatus("Capo cannot inspect this page.");
    return;
  }

  if (!rendered) {
    const { data } = await chrome.storage.local.get("data");
    if (data) {
      renderIfMatching(data);
    }
  }
}

/**
 * @param {any} result
 */
function print(result) {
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
function getCapoHeadElement({ weight, color, selector, html, isValid, customValidations }) {
  const span = document.createElement("span");
  span.classList.add("capo-head-element");
  span.classList.toggle("invalid", !isValid);
  span.dataset.weight = String(weight);
  span.style.backgroundColor = color;
  span.dataset.selector = selector;
  span.dataset.html = html;
  span.dataset.customValidations = JSON.stringify(customValidations);
  span.title = `[${weight + 1}] ${selector}`;
  return span;
}

/**
 * @param {MouseEvent} event
 */
async function handleCapoClick(event) {
  const target = event.target instanceof Element ? event.target.closest(".capo-head-element") : null;
  if (!(target instanceof HTMLElement)) return;
  const { weight, selector, html } = target.dataset;
  if (!selector) return;
  const customValidations = JSON.parse(target.dataset.customValidations || "{}");
  const isValid = !target.classList.contains("invalid");

  await chrome.storage.local.set({
    click: JSON.stringify({
      weight,
      selector,
      html,
      isValid,
      customValidations,
    }),
  });
  const tabInfo = await getCurrentTab();
  if (!tabInfo) {
    await chrome.storage.local.remove("click");
    return;
  }
  try {
    await chrome.scripting.executeScript({
      target: tabInfo.target,
      files: ["capo.js"],
    });
  } catch (err) {
    await chrome.storage.local.remove("click");
    console.error("Failed to execute click handler script:", err);
  }
}
