import { getScriptKind } from "../rules.js";
import { inspectCssImports, isCssStyle } from "./style.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

const INLINE_MODULE_URL_RE = /\bimport\b|\bexport\b[\s\S]*?\bfrom\b/;

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isBase(element, adapter) {
  return adapter.getTagName(element) === "base";
}

/**
 * Check if an element has a URL-taking attribute or resolves relative URLs affected by <base href>.
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
function hasUrlAttribute(element, adapter) {
  const tagName = adapter.getTagName(element);
  if (tagName === "link") {
    return adapter.hasAttribute(element, "href") || adapter.hasAttribute(element, "imagesrcset");
  }
  if (tagName === "script") {
    if (adapter.hasAttribute(element, "src")) {
      return true;
    }
    const kind = getScriptKind(element, adapter);
    if (kind === "importmap") {
      return true;
    }
    if (kind === "module" && INLINE_MODULE_URL_RE.test(adapter.getTextContent(element))) {
      return true;
    }
    return false;
  }
  if (tagName === "style") {
    return isCssStyle(element, adapter) && inspectCssImports(adapter.getTextContent(element)).hasEffectiveImport;
  }
  if (tagName === "meta") {
    const httpEquiv = adapter.getAttribute(element, "http-equiv");
    if (httpEquiv?.toLowerCase() === "refresh") {
      const content = adapter.getAttribute(element, "content") || "";
      return /\burl\s*=/i.test(content);
    }
  }
  if (tagName === "noscript") {
    return adapter.getChildren(element).some((child) => hasUrlAttribute(child, adapter));
  }
  return false;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {any} [parentElement=null]
 * @returns {CustomValidationResult}
 */
export function validateBase(element, adapter, parentElement = null) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {any} */
  let payload = null;

  const hasHref = adapter.hasAttribute(element, "href");
  const hasTarget = adapter.hasAttribute(element, "target");

  if (!hasHref && !hasTarget) {
    warnings.push("The <base> element must have an href attribute, a target attribute, or both.");
  }

  if (hasHref) {
    const parent = parentElement || adapter.getParent(element);
    if (parent) {
      const children = adapter.getChildren(parent);
      const baseIndex = children.indexOf(element);
      if (baseIndex > 0) {
        const precedingUrlElements = children.slice(0, baseIndex).filter((child) => hasUrlAttribute(child, adapter));
        if (precedingUrlElements.length > 0) {
          payload = { precedingUrlElements };
          warnings.push(
            "The <base> element with an href attribute must come before any other elements in <head> with URL-taking attributes.",
          );
        }
      }
    }
  }

  return { ruleId: "valid-base", warnings, payload };
}
