/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateTitle(element, adapter) {
  /** @type {string[]} */
  const warnings = [];
  const text = adapter.getTextContent(element);
  if (!text || text.trim() === "") {
    warnings.push("The <title> element must not be empty or whitespace-only.");
  }
  return { ruleId: "valid-title", warnings, payload: null };
}
