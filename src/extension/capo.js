import { analyzeHead } from "../index.js";
import { BrowserAdapter } from "../adapters/browser.js";
import { IO } from "../lib/io.js";
import { Options } from "../lib/options.js";

/**
 * @param {any} obj
 * @param {IO} [io]
 * @param {WeakSet<object>} [seen]
 * @returns {any}
 */
export function sanitizeForStorage(obj, io, seen = new WeakSet()) {
  if (obj === null || obj === undefined) {
    return obj;
  }
  if (typeof obj === "object" && (obj.nodeType || (typeof Element !== "undefined" && obj instanceof Element))) {
    if (io && typeof obj.getAttributeNames === "function") {
      return io.stringifyElement(obj);
    }
    return obj.outerHTML || obj.textContent || obj.nodeName || obj.tagName || String(obj);
  }
  if (obj instanceof Date) {
    return obj.toString();
  }
  if (typeof obj === "object") {
    if (seen.has(obj)) {
      return undefined;
    }
    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        return obj.map((item) => sanitizeForStorage(item, io, seen));
      }
      /** @type {Record<string, any>} */
      const clean = {};
      for (const [key, value] of Object.entries(obj)) {
        if (
          key === "element" &&
          value &&
          typeof value === "object" &&
          (value.nodeType || (typeof Element !== "undefined" && value instanceof Element))
        ) {
          continue;
        }
        clean[key] = sanitizeForStorage(value, io, seen);
      }
      return clean;
    } finally {
      seen.delete(obj);
    }
  }
  return obj;
}

export const MAX_ELEMENT_HTML_LENGTH = 50_000;
const HTML_CONTENT_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/**
 * @param {IO} io
 * @param {Options} options
 * @param {string | undefined} runId
 * @returns {Promise<{ runId?: string, error?: string, actual: Array<{ weight: number, color: string, selector: string, html: string, isValid: boolean, customValidations: any }>, headerValidations?: Array<{ ruleId: string, header: string, value: string, warnings: string[], payload?: any }> }>}
 */
export async function run(io, options, runId) {
  const doc = io.document ?? (typeof document !== "undefined" ? document : null);
  if (doc?.contentType && !HTML_CONTENT_TYPES.has(doc.contentType)) {
    return {
      runId,
      error: "No <head> element found on this page.",
      actual: [],
    };
  }

  await io.init();
  const headElement = io.getHead();
  if (!headElement) {
    return {
      runId,
      error: "No <head> element found on this page.",
      actual: [],
    };
  }

  const adapter = new BrowserAdapter();
  const validationEnabled = options.isValidationEnabled();
  const docUrl = doc?.location?.href;
  const result = analyzeHead(headElement, adapter, {
    includeValidation: validationEnabled,
    includeCustomValidations: validationEnabled,
    includeHeaderValidations: validationEnabled,
    pageOrigin: docUrl,
    pageUrl: docUrl,
    headers: io.isStaticHead ? io.headers : undefined,
  });

  const headWeights = io.logAnalysis(result);

  return {
    runId,
    actual: headWeights.map(({ element, weight, isValid, customValidations }) => {
      const rawHtml = element.innerHTML || "";
      return {
        weight,
        color: io.getColor(weight),
        selector: io.stringifyElement(element),
        html: rawHtml.length > MAX_ELEMENT_HTML_LENGTH ? "" : rawHtml,
        isValid: Boolean(isValid),
        customValidations: sanitizeForStorage(customValidations, io),
      };
    }),
    headerValidations: (result.headerValidations || []).map((item) => ({
      ruleId: item.ruleId,
      header: item.header,
      value: item.value,
      warnings: item.warnings,
      ...(item.payload !== undefined ? { payload: sanitizeForStorage(item.payload, io) } : {}),
    })),
  };
}

/**
 * @returns {Promise<Options>}
 */
export async function initOptions() {
  try {
    const { options } = await chrome.storage.sync.get("options");
    return new Options(options ?? undefined);
  } catch (err) {
    console.warn("Failed to load Capo options, using defaults:", err);
    return new Options();
  }
}

/**
 * @param {IO} io
 * @param {any} clickPayload
 */
function handleClickTask(io, clickPayload) {
  if (!clickPayload?.selector) {
    return;
  }
  try {
    io.isStaticHead = true;
    io.logElementFromSelector(clickPayload);
  } catch (err) {
    console.error("Failed to log clicked element:", err);
  }
}

/**
 * @param {IO} io
 * @param {Options} options
 * @param {string | undefined} runId
 * @returns {Promise<void>}
 */
async function handleAnalyzeTask(io, options, runId) {
  let data;
  try {
    data = await run(io, options, runId);
  } catch (err) {
    console.error("Failed to analyze <head>:", err);
    data = {
      runId,
      error: "Capo encountered an error inspecting this page.",
      actual: [],
    };
  }

  try {
    await chrome.storage.local.set({ data });
  } catch {
    // Fall back to storing without element innerHTML or bulky payloads/strings if storage quota is exceeded
    const truncateStr = (/** @type {string} */ s) => (s.length > 256 ? `${s.slice(0, 256)}...` : s);
    const compactData = {
      ...data,
      actual: data.actual.map((item) => ({
        ...item,
        html: "",
        customValidations: item.customValidations?.warnings
          ? {
              ...(item.customValidations.ruleId ? { ruleId: item.customValidations.ruleId } : {}),
              ...(item.customValidations.ruleIds ? { ruleIds: item.customValidations.ruleIds } : {}),
              warnings: item.customValidations.warnings.map(truncateStr),
            }
          : {},
      })),
      ...(data.headerValidations
        ? {
            headerValidations: data.headerValidations.map(({ ruleId, header, value, warnings }) => ({
              ruleId,
              header,
              value: truncateStr(value),
              warnings: warnings.map(truncateStr),
            })),
          }
        : {}),
    };
    try {
      await chrome.storage.local.set({ data: compactData });
    } catch (quotaErr) {
      console.error("Failed to store Capo analysis in extension storage:", quotaErr);
      try {
        await chrome.storage.local.set({
          data: {
            runId,
            error: "Head analysis exceeded extension storage quota (see DevTools console).",
            actual: [],
          },
        });
      } catch (fallbackErr) {
        console.error("Failed to store fallback Capo error:", fallbackErr);
      }
    }
  }
}

/**
 * @returns {Promise<void>}
 */
export async function init() {
  const capoGlobal = /** @type {any} */ (globalThis);
  const task = Array.isArray(capoGlobal.__capoQueue) ? capoGlobal.__capoQueue.shift() : null;

  const options = await initOptions();
  const io = new IO(document, options);

  if (task?.type === "click") {
    handleClickTask(io, task.click);
    return;
  }

  if (task?.type === "analyze") {
    await handleAnalyzeTask(io, options, task.runId);
    return;
  }

  const { click, runId } = await chrome.storage.local.get(["click", "runId"]);
  if (click) {
    await chrome.storage.local.remove("click");
    try {
      const parsedClick = typeof click === "string" ? JSON.parse(click) : click;
      handleClickTask(io, parsedClick);
    } catch (err) {
      console.error("Failed to handle click event:", err);
    }
  } else {
    await handleAnalyzeTask(io, options, runId);
  }
}

if (
  typeof chrome !== "undefined" &&
  typeof document !== "undefined" &&
  !(/** @type {any} */ (globalThis).__CAPO_NO_AUTO_INIT__)
) {
  init();
}
