/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isStyle(element, adapter) {
  return adapter.getTagName(element) === "style";
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateStyle(element, adapter) {
  /** @type {string[]} */
  const warnings = [];

  if (adapter.hasAttribute(element, "type")) {
    const rawType = adapter.getAttribute(element, "type") || "";
    if (rawType.trim().toLowerCase() === "text/css") {
      warnings.push('The type="text/css" attribute on <style> is unnecessary and obsolete.');
    } else {
      warnings.push(`The type="${rawType}" attribute on <style> is obsolete and non-conforming.`);
    }
  }

  return { ruleId: "valid-style", warnings, payload: null };
}
