/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isBase(element, adapter) {
  return adapter.getTagName(element) === "base";
}

/**
 * Check if an element has a URL-taking attribute affected by <base href>.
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
    return adapter.hasAttribute(element, "src");
  }
  if (tagName === "meta") {
    const httpEquiv = adapter.getAttribute(element, "http-equiv");
    if (httpEquiv?.toLowerCase() === "refresh") {
      const content = adapter.getAttribute(element, "content") || "";
      return /\burl\s*=/i.test(content);
    }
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
