import { getScriptKind } from "../rules.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

const DISALLOWED_DATA_BLOCK_ATTRS = [
  "src",
  "async",
  "defer",
  "nomodule",
  "crossorigin",
  "integrity",
  "referrerpolicy",
  "blocking",
  "fetchpriority",
];

const OBSOLETE_SCRIPT_ATTRS = ["charset", "language", "event", "for"];

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isScript(element, adapter) {
  return adapter.getTagName(element) === "script";
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateScript(element, adapter) {
  /** @type {string[]} */
  const warnings = [];
  const kind = getScriptKind(element, adapter);

  const hasSrc = adapter.hasAttribute(element, "src");
  const hasAsync = adapter.hasAttribute(element, "async");
  const hasDefer = adapter.hasAttribute(element, "defer");
  const hasNomodule = adapter.hasAttribute(element, "nomodule");
  const hasBlocking = adapter.hasAttribute(element, "blocking");

  if (kind === "classic" && !hasSrc) {
    if (hasAsync) {
      warnings.push("The async attribute must not be specified on an inline classic <script> without a src attribute.");
    }
    if (hasDefer) {
      warnings.push("The defer attribute must not be specified on an inline classic <script> without a src attribute.");
    }
    if (hasBlocking) {
      warnings.push(
        "The blocking attribute must not be specified on an inline classic <script> without a src attribute.",
      );
    }
  }

  if (kind === "module") {
    if (hasDefer) {
      warnings.push(
        'The defer attribute must not be specified on a <script type="module"> element (module scripts are deferred by default).',
      );
    }
    if (hasNomodule) {
      warnings.push('The nomodule attribute must not be specified on a <script type="module"> element.');
    }
  }

  if (kind === "importmap" || kind === "speculationrules" || kind === "non-js") {
    const disallowed = DISALLOWED_DATA_BLOCK_ATTRS.filter((attr) => adapter.hasAttribute(element, attr));
    if (disallowed.length > 0) {
      const targetDesc = kind === "non-js" ? "a data block <script>" : `a <script type="${kind}">`;
      warnings.push(
        `The ${disallowed.join(", ")} attribute${disallowed.length > 1 ? "s" : ""} must not be specified on ${targetDesc} element.`,
      );
    }
  }

  for (const attr of OBSOLETE_SCRIPT_ATTRS) {
    if (adapter.hasAttribute(element, attr)) {
      warnings.push(`The ${attr} attribute on <script> is obsolete.`);
    }
  }

  return { ruleId: "valid-script", warnings, payload: null };
}
