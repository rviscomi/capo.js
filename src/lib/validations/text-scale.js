/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

export const VALID_TEXT_SCALE_VALUES = ["scale", "legacy"];

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isMetaTextScale(element, adapter) {
  if (adapter.getTagName(element) !== "meta") return false;
  const name = adapter.getAttribute(element, "name");
  return name?.toLowerCase() === "text-scale";
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateMetaTextScale(element, adapter) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {any} */
  let payload = null;

  const parent = adapter.getParent(element);
  if (parent) {
    const textScaleElements = adapter
      .getChildren(parent)
      .filter((/** @type {any} */ child) => isMetaTextScale(child, adapter));
    if (textScaleElements.length > 1 && textScaleElements[0] !== element) {
      payload = { firstMetaTextScale: textScaleElements[0] };
      warnings.push(
        "Another meta text-scale element has already been declared. Having multiple text-scale settings can lead to unexpected behavior.",
      );
      return { ruleId: "valid-meta-text-scale", warnings, payload };
    }
  }

  const content = adapter.getAttribute(element, "content")?.trim().toLowerCase();
  if (!content) {
    warnings.push("Invalid text-scale. The content attribute must be set.");
    return { ruleId: "valid-meta-text-scale", warnings, payload };
  }

  if (!VALID_TEXT_SCALE_VALUES.includes(content)) {
    warnings.push(`Unsupported value "${content}" found. Should be one of: ${VALID_TEXT_SCALE_VALUES.join(", ")}.`);
  }

  return { ruleId: "valid-meta-text-scale", warnings, payload };
}
