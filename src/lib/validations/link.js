import { getRelTokens } from "../rules.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isLink(element, adapter) {
  return adapter.getTagName(element) === "link";
}

/**
 * Check if an imagesrcset attribute value contains any width descriptors (e.g. "100w").
 * @param {string} srcset
 * @returns {boolean}
 */
function hasWidthDescriptor(srcset) {
  return srcset.split(",").some((candidate) => {
    const parts = candidate.trim().split(/\s+/);
    // First part is the URL; subsequent parts are descriptors
    return parts.slice(1).some((descriptor) => /^[1-9]\d*w$/.test(descriptor));
  });
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateLink(element, adapter) {
  /** @type {string[]} */
  const warnings = [];

  const hasRel = adapter.hasAttribute(element, "rel");
  const hasItemprop = adapter.hasAttribute(element, "itemprop");
  const hasProperty = adapter.hasAttribute(element, "property");

  if (!hasRel && !hasItemprop && !hasProperty) {
    warnings.push("A <link> element must have a rel, itemprop, or property attribute.");
  } else if (hasRel && hasItemprop) {
    warnings.push("A <link> element must not have both rel and itemprop attributes.");
  }

  const hasHref = adapter.hasAttribute(element, "href");
  const hasImageSrcset = adapter.hasAttribute(element, "imagesrcset");
  if (!hasHref && !hasImageSrcset) {
    warnings.push("A <link> element must have an href or imagesrcset attribute.");
  }

  const relTokens = getRelTokens(element, adapter);
  const isPreload = relTokens.includes("preload");
  const isModulePreload = relTokens.includes("modulepreload");
  const isStylesheet = relTokens.includes("stylesheet");
  const isExpect = relTokens.includes("expect");

  const hasAs = adapter.hasAttribute(element, "as");
  if (isPreload && !hasAs) {
    warnings.push('A <link rel="preload"> element must have an as attribute.');
  } else if (!isPreload && !isModulePreload && hasAs) {
    warnings.push('The as attribute is only valid on <link> elements with rel="preload" or rel="modulepreload".');
  }

  const hasImageSizes = adapter.hasAttribute(element, "imagesizes");
  const asLower = adapter.getAttribute(element, "as")?.trim().toLowerCase();
  const isImagePreload = isPreload && asLower === "image";

  if ((hasImageSrcset || hasImageSizes) && !isImagePreload) {
    warnings.push(
      'The imagesrcset and imagesizes attributes are only valid on <link rel="preload" as="image"> elements.',
    );
  } else if (isImagePreload) {
    if (hasImageSizes && !hasImageSrcset) {
      warnings.push("The imagesizes attribute must not be specified without the imagesrcset attribute.");
    } else if (hasImageSrcset) {
      const srcset = adapter.getAttribute(element, "imagesrcset") || "";
      if (hasWidthDescriptor(srcset) && !hasImageSizes) {
        warnings.push("The imagesizes attribute must be specified when imagesrcset uses width descriptors.");
      }
    }
  }

  if (adapter.hasAttribute(element, "disabled") && !isStylesheet) {
    warnings.push('The disabled attribute on <link> is only valid when rel="stylesheet".');
  }

  if (adapter.hasAttribute(element, "blocking") && !isStylesheet && !isExpect) {
    warnings.push('The blocking attribute on <link> is only valid when rel="stylesheet" or rel="expect".');
  }

  if (adapter.hasAttribute(element, "charset")) {
    warnings.push("The charset attribute on <link> is obsolete.");
  }

  if (adapter.hasAttribute(element, "rev")) {
    warnings.push("The rev attribute on <link> is obsolete.");
  }

  return { ruleId: "valid-link", warnings, payload: null };
}
