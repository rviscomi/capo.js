import { getRelTokens, getScriptKind } from "../rules.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * Valid Fetch/HTML destination values for `as` on `<link rel="preload">` and `Link: ...; rel=preload`.
 */
export const VALID_PRELOAD_AS = new Set([
  "audio",
  "audioworklet",
  "document",
  "embed",
  "fetch",
  "font",
  "frame",
  "iframe",
  "image",
  "json",
  "manifest",
  "object",
  "paintworklet",
  "report",
  "script",
  "serviceworker",
  "sharedworker",
  "style",
  "track",
  "video",
  "webidentity",
  "worker",
  "xslt",
]);

/**
 * Normalize a `<link>` element's `crossorigin` attribute per WHATWG CORS settings attribute (§2.5.4).
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {"none" | "anonymous" | "use-credentials"}
 */
function getCrossoriginMode(element, adapter) {
  if (!adapter.hasAttribute(element, "crossorigin")) {
    return "none";
  }
  const value = (adapter.getAttribute(element, "crossorigin") || "").trim().toLowerCase();
  return value === "use-credentials" ? "use-credentials" : "anonymous";
}

/**
 * Find an element with matching source using adapter
 * @param {any} parent - Parent element to search within
 * @param {string} sourceUrl - URL to match
 * @param {any} excludeElement - Element to exclude from search
 * @param {AdapterInterface} adapter - Adapter instance
 * @returns {any|null} - Matching element or null
 */
export function findElementWithSource(parent, sourceUrl, excludeElement, adapter) {
  const children = adapter.getChildren(parent);
  const excludeIndex = children.indexOf(excludeElement);
  const excludeHref = (sourceUrl || "").trim();

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child === excludeElement) {
      continue;
    }

    const tagName = adapter.getTagName(child);

    if (tagName === "link") {
      if (adapter.hasAttribute(child, "disabled")) {
        continue;
      }
      const relTokens = getRelTokens(child, adapter);
      const childIsPreload = relTokens.includes("preload") || relTokens.includes("modulepreload");

      if (childIsPreload) {
        // Flag duplicate preloads only on the 2nd+ occurrence when href, as, media, imagesrcset,
        // crossorigin CORS mode, and type all match
        const childHref = (adapter.getAttribute(child, "href") || "").trim();
        const childSrcset = (adapter.getAttribute(child, "imagesrcset") || "").trim();
        const excludeSrcset = (adapter.getAttribute(excludeElement, "imagesrcset") || "").trim();
        if (
          excludeIndex !== -1 &&
          i < excludeIndex &&
          (excludeHref !== "" || excludeSrcset !== "") &&
          childHref === excludeHref &&
          childSrcset === excludeSrcset
        ) {
          const childAs = (adapter.getAttribute(child, "as") || "").trim().toLowerCase();
          const excludeAs = (adapter.getAttribute(excludeElement, "as") || "").trim().toLowerCase();
          const childMedia = (adapter.getAttribute(child, "media") || "").trim().toLowerCase();
          const excludeMedia = (adapter.getAttribute(excludeElement, "media") || "").trim().toLowerCase();
          const childType = (adapter.getAttribute(child, "type") || "").trim().toLowerCase();
          const excludeType = (adapter.getAttribute(excludeElement, "type") || "").trim().toLowerCase();
          const childCrossorigin = getCrossoriginMode(child, adapter);
          const excludeCrossorigin = getCrossoriginMode(excludeElement, adapter);
          if (
            childAs === excludeAs &&
            childMedia === excludeMedia &&
            childType === excludeType &&
            childCrossorigin === excludeCrossorigin
          ) {
            return child;
          }
        }
        continue;
      }

      if (!excludeHref || !relTokens.includes("stylesheet") || relTokens.includes("alternate")) {
        continue;
      }
      const media = adapter.getAttribute(child, "media");
      if (media && media.toLowerCase().trim() === "print") {
        continue;
      }

      const childHref = adapter.getAttribute(child, "href")?.trim();
      if (childHref === excludeHref) {
        return child;
      }
    }

    if (tagName === "script") {
      if (!excludeHref) {
        continue;
      }
      const kind = getScriptKind(child, adapter);
      if (kind !== "classic" && kind !== "module") {
        continue;
      }
      if (kind === "classic" && adapter.hasAttribute(child, "nomodule")) {
        continue;
      }
      const src = adapter.getAttribute(child, "src")?.trim();
      if (src === excludeHref) {
        return child;
      }
    }
  }

  return null;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {any} [parentElement=null]
 * @returns {boolean}
 */
export function isUnnecessaryPreload(element, adapter, parentElement = null) {
  const tagName = adapter.getTagName(element);
  if (tagName !== "link") {
    return false;
  }
  const relTokens = getRelTokens(element, adapter);
  if (!relTokens.includes("preload") && !relTokens.includes("modulepreload")) {
    return false;
  }
  const href = adapter.getAttribute(element, "href")?.trim();
  const imagesrcset = adapter.getAttribute(element, "imagesrcset")?.trim();
  if (!href && !imagesrcset) {
    return false;
  }
  const parent = parentElement || adapter.getParent(element);
  if (!parent) {
    return false;
  }
  const found = findElementWithSource(parent, href || "", element, adapter);
  return found !== null && found !== undefined;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isInvalidFontPreload(element, adapter) {
  const tagName = adapter.getTagName(element);
  if (tagName !== "link") {
    return false;
  }
  const relTokens = getRelTokens(element, adapter);
  if (!relTokens.includes("preload")) {
    return false;
  }
  const as = adapter.getAttribute(element, "as");
  if (as?.toLowerCase() !== "font") {
    return false;
  }
  return !adapter.hasAttribute(element, "crossorigin");
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {any} [parentElement=null]
 * @returns {CustomValidationResult}
 */
export function validateUnnecessaryPreload(element, adapter, parentElement = null) {
  const href = adapter.getAttribute(element, "href")?.trim();
  const imagesrcset = adapter.getAttribute(element, "imagesrcset")?.trim();
  if (!href && !imagesrcset) {
    return { ruleId: "no-unnecessary-preload", warnings: [] };
  }
  const parent = parentElement || adapter.getParent(element);
  if (!parent) {
    return { ruleId: "no-unnecessary-preload", warnings: [] };
  }
  const preloadedElement = findElementWithSource(parent, href || "", element, adapter);
  if (!preloadedElement) {
    return { ruleId: "no-unnecessary-preload", warnings: [] };
  }
  const label = href || imagesrcset;
  return {
    ruleId: "no-unnecessary-preload",
    warnings: [
      `This preload has little to no effect. ${label} is already discoverable by another ${adapter.getTagName(preloadedElement)} element.`,
    ],
  };
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateInvalidFontPreload(element, adapter) {
  const warnings = ["Font preloads must have the crossorigin attribute set, even for same-origin fonts."];
  return {
    ruleId: "valid-font-preload",
    warnings,
    payload: null,
  };
}

/**
 * Check whether a `<link rel="preload">` element is missing or has an invalid `as` attribute.
 *
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isInvalidPreloadAs(element, adapter) {
  if (adapter.getTagName(element) !== "link") {
    return false;
  }
  const relTokens = getRelTokens(element, adapter);
  if (!relTokens.includes("preload")) {
    return false;
  }
  const as = adapter.getAttribute(element, "as")?.trim().toLowerCase() || "";
  return !as || !VALID_PRELOAD_AS.has(as);
}

/**
 * Validate the `as` attribute on a `<link rel="preload">` element.
 *
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateInvalidPreloadAs(element, adapter) {
  const rawAs = adapter.getAttribute(element, "as");
  const normalized = rawAs?.trim().toLowerCase() || "";
  /** @type {string[]} */
  const warnings = [];

  if (!normalized) {
    warnings.push('Preload links must have a valid "as" attribute set.');
  } else if (!VALID_PRELOAD_AS.has(normalized)) {
    warnings.push(`Invalid preload "as" attribute value "${rawAs}".`);
  }

  return {
    ruleId: "valid-preload-as",
    warnings,
    payload: null,
  };
}
