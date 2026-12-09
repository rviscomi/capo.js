import { isMetaCSP, isOriginTrial } from "../rules.js";
import { isContentType } from "./content-type.js";
import { isDefaultStyle } from "./default-style.js";
import { isMetaTextScale } from "./text-scale.js";
import { isMetaViewport } from "./viewport.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

const META_KIND_ATTRIBUTES = ["name", "http-equiv", "charset", "itemprop"];

/**
 * Check if an element initiates a subresource fetch.
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
function initiatesSubresourceFetch(element, adapter) {
  const tagName = adapter.getTagName(element);
  if (tagName === "link") {
    return adapter.hasAttribute(element, "href") || adapter.hasAttribute(element, "imagesrcset");
  }
  if (tagName === "script") {
    return adapter.hasAttribute(element, "src");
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

  const presentKindAttrs = META_KIND_ATTRIBUTES.filter((attr) => adapter.hasAttribute(element, attr));

  if (presentKindAttrs.length === 0) {
    warnings.push("A <meta> element must specify exactly one of name, http-equiv, charset, or itemprop.");
  } else if (presentKindAttrs.length > 1) {
    warnings.push(
      `A <meta> element must specify only one of name, http-equiv, charset, or itemprop. Found: ${presentKindAttrs.join(", ")}.`,
    );
  }

  const hasContent = adapter.hasAttribute(element, "content");
  const hasCharset = adapter.hasAttribute(element, "charset");
  const hasName = adapter.hasAttribute(element, "name");
  const hasHttpEquiv = adapter.hasAttribute(element, "http-equiv");
  const hasItemprop = adapter.hasAttribute(element, "itemprop");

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

  if ((hasName || hasHttpEquiv || hasItemprop) && !hasContent && !contentCheckedElsewhere) {
    warnings.push("The content attribute must be specified on <meta> elements with name, http-equiv, or itemprop.");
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
    const parent = parentElement || adapter.getParent(element);
    if (parent) {
      const children = adapter.getChildren(parent);
      const elementIndex = children.indexOf(element);
      if (elementIndex > 0) {
        const precedingFetches = children
          .slice(0, elementIndex)
          .filter((child) => initiatesSubresourceFetch(child, adapter));
        if (precedingFetches.length > 0) {
          payload = { precedingFetches };
          warnings.push(
            'The <meta name="referrer"> element should come before any elements in <head> that initiate subresource fetches (such as <link> or <script src>), as it only applies to fetches initiated after it is processed.',
          );
        }
      }
    }
  }

  return { ruleId: "valid-meta", warnings, payload };
}
