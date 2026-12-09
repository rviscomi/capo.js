import { getRelTokens, VALID_PRELOAD_AS_DESTINATIONS, VALID_MODULEPRELOAD_AS_DESTINATIONS } from "../rules.js";
import { UNSUPPORTED_PRELOAD_AS } from "./preload.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

const OBSOLETE_LINK_ATTRS = ["charset", "rev", "target", "urn", "methods"];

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
 * Check whether a `<link rel="preconnect">` points to the document's own origin.
 * @param {string} rawHref
 * @param {any} parent
 * @param {AdapterInterface} adapter
 * @param {string|null|undefined} pageOrigin
 * @returns {boolean}
 */
function isSameOriginPreconnect(rawHref, parent, adapter, pageOrigin) {
  const trimmed = rawHref.trim();
  if (!trimmed) {
    return false;
  }

  // Find preceding or document <base href> if present
  let baseHref = null;
  if (parent) {
    const baseEl = adapter
      .getChildren(parent)
      .find((child) => adapter.getTagName(child) === "base" && adapter.hasAttribute(child, "href"));
    if (baseEl) {
      baseHref = adapter.getAttribute(baseEl, "href")?.trim() || null;
    }
  }

  const targetOrigin =
    pageOrigin !== undefined
      ? pageOrigin
      : typeof document !== "undefined" && document.location && document.location.href;

  if (targetOrigin) {
    try {
      const pageUrl = new URL(targetOrigin);
      if (pageUrl.protocol === "http:" || pageUrl.protocol === "https:") {
        const resolutionBase = baseHref ? new URL(baseHref, pageUrl).href : pageUrl.href;
        const resolved = new URL(trimmed, resolutionBase);
        return resolved.origin === pageUrl.origin;
      }
    } catch {
      // Fall through to relative-URL check
    }
  }

  // Without a known pageOrigin (and without a <base href> that could point cross-origin),
  // any relative path without scheme or `//` authority resolves to the document's own origin.
  if (!baseHref && !trimmed.startsWith("//") && !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {any} [parentElement=null]
 * @param {string|null} [pageOrigin=undefined]
 * @returns {CustomValidationResult}
 */
export function validateLink(element, adapter, parentElement = null, pageOrigin = undefined) {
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
  const rawHref = adapter.getAttribute(element, "href");
  const hasImageSrcset = adapter.hasAttribute(element, "imagesrcset");
  if (!hasHref && !hasImageSrcset) {
    warnings.push("A <link> element must have an href or imagesrcset attribute.");
  } else if (hasHref && rawHref !== null && rawHref !== "" && rawHref.trim() === "") {
    warnings.push("A <link> element with a whitespace-only href attribute resolves to the document's own URL.");
  }

  const relTokens = getRelTokens(element, adapter);
  const isPreload = relTokens.includes("preload");
  const isModulePreload = relTokens.includes("modulepreload");
  const isStylesheet = relTokens.includes("stylesheet");
  const isExpect = relTokens.includes("expect");
  const isPreconnect = relTokens.includes("preconnect");
  const isDnsPrefetch = relTokens.includes("dns-prefetch");

  const hasAs = adapter.hasAttribute(element, "as");
  const rawAs = adapter.getAttribute(element, "as");
  const asLower = rawAs?.trim().toLowerCase();

  if (isPreload) {
    if (!hasAs) {
      warnings.push('A <link rel="preload"> element must have an as attribute.');
    } else if (!asLower || !VALID_PRELOAD_AS_DESTINATIONS.has(asLower)) {
      warnings.push(`The as="${rawAs}" attribute on <link rel="preload"> is not a valid destination.`);
    } else if (UNSUPPORTED_PRELOAD_AS.has(asLower)) {
      warnings.push(`Preloading as="${asLower}" is not supported by Chromium browsers and will be ignored.`);
    }
  }
  if (isModulePreload && hasAs) {
    if (!asLower || !VALID_MODULEPRELOAD_AS_DESTINATIONS.has(asLower)) {
      warnings.push(
        `The as="${rawAs}" attribute on <link rel="modulepreload"> is not a valid module preload destination.`,
      );
    }
  }
  if (!isPreload && !isModulePreload && hasAs) {
    warnings.push('The as attribute is only valid on <link> elements with rel="preload" or rel="modulepreload".');
  }

  const hasImageSizes = adapter.hasAttribute(element, "imagesizes");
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

  if (isPreconnect && hasHref) {
    const parent = parentElement || adapter.getParent(element);
    if (isSameOriginPreconnect(rawHref || "", parent, adapter, pageOrigin)) {
      warnings.push(
        "Preconnecting to the document's own origin has little to no effect, as the connection is already established.",
      );
    }
  }

  if (
    isDnsPrefetch &&
    adapter.hasAttribute(element, "crossorigin") &&
    relTokens.every((token) => token === "dns-prefetch")
  ) {
    warnings.push(
      'The crossorigin attribute has no effect on <link rel="dns-prefetch"> (DNS lookups do not establish a connection).',
    );
  }

  if (adapter.hasAttribute(element, "disabled") && !isStylesheet) {
    warnings.push('The disabled attribute on <link> is only valid when rel="stylesheet".');
  }

  if (adapter.hasAttribute(element, "blocking") && !isStylesheet && !isExpect) {
    warnings.push('The blocking attribute on <link> is only valid when rel="stylesheet" or rel="expect".');
  }

  for (const attr of OBSOLETE_LINK_ATTRS) {
    if (adapter.hasAttribute(element, attr)) {
      warnings.push(`The ${attr} attribute on <link> is obsolete.`);
    }
  }

  return { ruleId: "valid-link", warnings, payload: null };
}
