import { getRelTokens, getScriptKind, isEffectivePreload, isMetaCSP, isOriginTrial } from "../rules.js";
import { isContentType } from "./content-type.js";
import { isDefaultStyle } from "./default-style.js";
import { isMetaTextScale } from "./text-scale.js";
import { inspectCssImports, isCssStyle } from "./style.js";
import { isMetaViewport } from "./viewport.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

const META_EXCLUSIVE_ATTRIBUTES = ["name", "http-equiv", "charset", "itemprop"];

const VALID_REFERRER_POLICIES = new Set([
  "",
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);

/** @type {Record<string, string>} */
const LEGACY_REFERRER_POLICIES = {
  never: "no-referrer",
  default: "strict-origin-when-cross-origin",
  always: "unsafe-url",
  "origin-when-crossorigin": "origin-when-cross-origin",
};

const FETCHING_LINK_RELS = new Set([
  "stylesheet",
  "preload",
  "modulepreload",
  "prefetch",
  "prerender",
  "icon",
  "apple-touch-icon",
  "apple-touch-icon-precomposed",
  "mask-icon",
  "fluid-icon",
  "manifest",
  "compression-dictionary",
]);

const INLINE_MODULE_FETCH_RE = /\bimport\b|\bexport\b[\s\S]*?\bfrom\b/;

/**
 * Check if an element initiates an HTTP subresource fetch affected by referrer policy.
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
function initiatesSubresourceFetch(element, adapter) {
  const tagName = adapter.getTagName(element);
  if (tagName === "link") {
    if (adapter.hasAttribute(element, "disabled")) {
      return false;
    }
    const relTokens = getRelTokens(element, adapter);
    if (
      (relTokens.includes("preload") || relTokens.includes("modulepreload")) &&
      isEffectivePreload(element, adapter, relTokens)
    ) {
      return true;
    }
    const href = adapter.getAttribute(element, "href");
    if (href === null || href === "") {
      return false;
    }
    return relTokens.some((token) => token !== "preload" && token !== "modulepreload" && FETCHING_LINK_RELS.has(token));
  }
  if (tagName === "script") {
    const kind = getScriptKind(element, adapter);
    if (kind === "classic" && adapter.hasAttribute(element, "nomodule")) {
      return false;
    }
    if ((kind === "classic" || kind === "module") && adapter.hasAttribute(element, "src")) {
      return true;
    }
    if (kind === "module" && INLINE_MODULE_FETCH_RE.test(adapter.getTextContent(element))) {
      return true;
    }
    return false;
  }
  if (tagName === "style") {
    return isCssStyle(element, adapter) && inspectCssImports(adapter.getTextContent(element)).hasEffectiveImport;
  }
  if (tagName === "noscript") {
    return adapter.getChildren(element).some((child) => initiatesSubresourceFetch(child, adapter));
  }
  return false;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isMetaElement(element, adapter) {
  return adapter.getTagName(element) === "meta";
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isMetaColorScheme(element, adapter) {
  if (adapter.getTagName(element) !== "meta") return false;
  const name = adapter.getAttribute(element, "name");
  return name?.toLowerCase() === "color-scheme";
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {any} [parentElement=null]
 * @returns {CustomValidationResult}
 */
export function validateMetaColorScheme(element, adapter, parentElement = null) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {any} */
  let payload = null;

  const parent = parentElement || adapter.getParent(element);
  if (parent) {
    const colorSchemeElements = adapter
      .getChildren(parent)
      .filter((/** @type {any} */ child) => isMetaColorScheme(child, adapter));
    if (colorSchemeElements.length > 1 && colorSchemeElements[0] !== element) {
      payload = { firstMetaColorScheme: colorSchemeElements[0] };
      warnings.push(
        'Another <meta name="color-scheme"> element has already been declared. Only one is allowed per <head>.',
      );
    }
  }

  return { ruleId: "valid-meta-color-scheme", warnings, payload };
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {any} [parentElement=null]
 * @returns {CustomValidationResult}
 */
export function validateMeta(element, adapter, parentElement = null) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {any} */
  let payload = null;

  const hasContent = adapter.hasAttribute(element, "content");
  const hasCharset = adapter.hasAttribute(element, "charset");
  const hasName = adapter.hasAttribute(element, "name");
  const hasHttpEquiv = adapter.hasAttribute(element, "http-equiv");
  const hasItemprop = adapter.hasAttribute(element, "itemprop");
  const hasProperty = adapter.hasAttribute(element, "property");

  const presentExclusiveAttrs = META_EXCLUSIVE_ATTRIBUTES.filter((attr) => adapter.hasAttribute(element, attr));

  if (presentExclusiveAttrs.length === 0 && !hasProperty) {
    warnings.push("A <meta> element must specify one of name, http-equiv, charset, itemprop, or property.");
  } else if (presentExclusiveAttrs.length > 1) {
    warnings.push(
      `A <meta> element must specify only one of name, http-equiv, charset, or itemprop. Found: ${presentExclusiveAttrs.join(", ")}.`,
    );
  } else if (hasProperty && (hasCharset || hasHttpEquiv)) {
    warnings.push(`A <meta> element must not combine property with ${hasCharset ? "charset" : "http-equiv"}.`);
  }

  if (hasCharset && hasContent) {
    warnings.push("The content attribute must not be specified on a <meta charset> element.");
  }

  const httpEquivLower = adapter.getAttribute(element, "http-equiv")?.toLowerCase();
  const contentCheckedElsewhere =
    isMetaViewport(element, adapter) ||
    isMetaTextScale(element, adapter) ||
    isMetaCSP(element, adapter) ||
    isDefaultStyle(element, adapter) ||
    isOriginTrial(element, adapter) ||
    isContentType(element, adapter) ||
    httpEquivLower === "refresh";

  if (
    (hasName || hasHttpEquiv || hasItemprop || hasProperty) &&
    !hasCharset &&
    !hasContent &&
    !contentCheckedElsewhere
  ) {
    warnings.push(
      "The content attribute must be specified on <meta> elements with name, http-equiv, itemprop, or property.",
    );
  }

  const nameLower = adapter.getAttribute(element, "name")?.toLowerCase();
  const hasMedia = adapter.hasAttribute(element, "media");

  if (hasMedia && nameLower !== "theme-color") {
    warnings.push('The media attribute on <meta> is only valid when name="theme-color".');
  }

  if (nameLower === "theme-color") {
    const parent = parentElement || adapter.getParent(element);
    if (parent) {
      const children = adapter.getChildren(parent);
      const elementIndex = children.indexOf(element);
      if (elementIndex > 0) {
        const currentMedia = hasMedia ? (adapter.getAttribute(element, "media") || "").trim().toLowerCase() : null;
        const duplicate = children.slice(0, elementIndex).find((child) => {
          if (adapter.getTagName(child) !== "meta") return false;
          if (adapter.getAttribute(child, "name")?.toLowerCase() !== "theme-color") return false;
          const childHasMedia = adapter.hasAttribute(child, "media");
          const childMedia = childHasMedia ? (adapter.getAttribute(child, "media") || "").trim().toLowerCase() : null;
          return childMedia === currentMedia;
        });

        if (duplicate) {
          payload = { duplicateThemeColor: duplicate };
          if (currentMedia === null) {
            warnings.push('Multiple <meta name="theme-color"> elements without a media attribute are not allowed.');
          } else {
            warnings.push(
              `Duplicate <meta name="theme-color"> element with media="${adapter.getAttribute(element, "media")}".`,
            );
          }
        }
      }
    }
  }

  if (nameLower === "referrer") {
    if (hasContent) {
      const rawPolicy = adapter.getAttribute(element, "content") || "";
      const policy = rawPolicy.toLowerCase();
      if (policy in LEGACY_REFERRER_POLICIES) {
        warnings.push(
          `The referrer policy "${rawPolicy}" is obsolete. Use "${LEGACY_REFERRER_POLICIES[policy]}" instead.`,
        );
      } else if (!VALID_REFERRER_POLICIES.has(policy)) {
        warnings.push(`Unsupported referrer policy "${rawPolicy}".`);
      }
    }

    const parent = parentElement || adapter.getParent(element);
    if (parent) {
      const children = adapter.getChildren(parent);
      const elementIndex = children.indexOf(element);
      if (elementIndex > 0) {
        const precedingChildren = children.slice(0, elementIndex);
        const firstMetaReferrer = precedingChildren.find(
          (child) =>
            adapter.getTagName(child) === "meta" && adapter.getAttribute(child, "name")?.toLowerCase() === "referrer",
        );
        if (firstMetaReferrer) {
          payload = Object.assign(payload || {}, { firstMetaReferrer });
          warnings.push('Multiple <meta name="referrer"> elements found; later declarations override earlier ones.');
        }

        const precedingFetches = precedingChildren.filter((child) => initiatesSubresourceFetch(child, adapter));
        if (precedingFetches.length > 0) {
          payload = Object.assign(payload || {}, { precedingFetches });
          warnings.push(
            'The <meta name="referrer"> element should come before any elements in <head> that initiate subresource fetches (such as <link> or <script src>), as it only applies to fetches initiated after it is processed.',
          );
        }
      }
    }
  }

  if (adapter.hasAttribute(element, "scheme")) {
    warnings.push("The scheme attribute on <meta> is obsolete.");
  }

  return { ruleId: "valid-meta", warnings, payload };
}
