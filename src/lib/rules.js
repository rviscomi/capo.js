/**
 * @typedef {import('../adapters/adapter.js').AdapterInterface} AdapterInterface
 */

export const ElementWeights = {
  META: 10,
  TITLE: 9,
  PRECONNECT: 8,
  ASYNC_SCRIPT: 7,
  /**
   * @deprecated Scheduled for removal in v3.0.0 (https://github.com/rviscomi/capo.js/issues/162).
   * Inline `<style>` elements will be weighted as `SYNC_STYLES`, and `@import` rules in `<style>`
   * are flagged as a validation warning instead.
   */
  IMPORT_STYLES: 6,
  SYNC_SCRIPT: 5,
  SYNC_STYLES: 4,
  PRELOAD: 3,
  DEFER_SCRIPT: 2,
  PREFETCH_PRERENDER: 1,
  OTHER: 0,
};

/** @type {string[]} */
export const META_HTTP_EQUIV_KEYWORDS = [
  "accept-ch",
  "content-security-policy",
  "content-type",
  "default-style",
  "delegate-ch",
  "origin-trial",
  "x-dns-prefetch-control",
];

/**
 * Check if element is a critical meta/base element
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isMeta(element, adapter) {
  const tagName = adapter.getTagName(element);

  if (tagName === "base") {
    return true;
  }

  if (tagName === "script") {
    return getScriptKind(element, adapter) === "importmap";
  }

  if (tagName !== "meta") {
    return false;
  }

  if (adapter.hasAttribute(element, "charset")) {
    return true;
  }

  const name = adapter.getAttribute(element, "name");
  if (name) {
    const normalizedName = name.toLowerCase();
    if (
      normalizedName === "viewport" ||
      normalizedName === "text-scale" ||
      normalizedName === "referrer" ||
      normalizedName === "color-scheme"
    ) {
      return true;
    }
  }

  const httpEquiv = adapter.getAttribute(element, "http-equiv");
  if (httpEquiv) {
    const normalizedValue = httpEquiv.toLowerCase();
    return META_HTTP_EQUIV_KEYWORDS.includes(normalizedValue);
  }

  return false;
}

/**
 * Check if element is a title element
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isTitle(element, adapter) {
  return adapter.getTagName(element) === "title";
}

const JS_MIME_TYPES = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/**
 * Strip leading and trailing WHATWG ASCII whitespace (\t, \n, \f, \r, space).
 * @param {string} str
 * @returns {string}
 */
export function trimAsciiWhitespace(str) {
  return str.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
}

/**
 * Valid `as` potential-destination keywords per WHATWG Fetch / HTML specs.
 */
export const VALID_PRELOAD_AS_DESTINATIONS = new Set([
  "audio",
  "audioworklet",
  "document",
  "embed",
  "fetch",
  "font",
  "frame",
  "iframe",
  "image",
  "json",
  "manifest",
  "object",
  "paintworklet",
  "report",
  "script",
  "serviceworker",
  "sharedworker",
  "style",
  "track",
  "video",
  "webidentity",
  "worker",
  "xslt",
]);

export const SCRIPT_LIKE_DESTINATIONS = new Set([
  "audioworklet",
  "paintworklet",
  "script",
  "serviceworker",
  "sharedworker",
  "worker",
]);

/**
 * Valid `as` module-preload-destination keywords per WHATWG HTML Living Standard
 * (§4.6.8.12): `"json"`, `"style"`, `"text"`, or a script-like destination.
 */
export const VALID_MODULEPRELOAD_AS_DESTINATIONS = new Set([...SCRIPT_LIKE_DESTINATIONS, "json", "style", "text"]);

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
function hasNonEmptyHref(element, adapter) {
  const href = adapter.getAttribute(element, "href");
  return href !== null && href !== "";
}

/**
 * Check whether a `<link>` with `preload` or `modulepreload` will actually initiate a fetch.
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {string[]} [relTokens]
 * @returns {boolean}
 */
export function isEffectivePreload(element, adapter, relTokens = getRelTokens(element, adapter)) {
  const hasHref = hasNonEmptyHref(element, adapter);
  const asAttr = adapter.getAttribute(element, "as");
  const asLower = asAttr?.toLowerCase();

  if (relTokens.includes("modulepreload")) {
    // Per WHATWG HTML §4.6.8.12: known non-module preload destinations (e.g. "image", "font")
    // put `as` in that state and fail step 3 without fetching; unknown keywords map to "no state"
    // and default to "script".
    if (
      hasHref &&
      (asLower === undefined ||
        asLower === "" ||
        VALID_MODULEPRELOAD_AS_DESTINATIONS.has(asLower) ||
        !VALID_PRELOAD_AS_DESTINATIONS.has(asLower))
    ) {
      return true;
    }
  }

  if (relTokens.includes("preload")) {
    if (!asLower || !VALID_PRELOAD_AS_DESTINATIONS.has(asLower)) {
      return false;
    }
    if (hasHref) {
      return true;
    }
    if (asLower === "image") {
      const srcset = adapter.getAttribute(element, "imagesrcset");
      return Boolean(srcset && trimAsciiWhitespace(srcset) !== "");
    }
  }

  return false;
}

/**
 * Tokenize a link element's rel attribute per HTML spec (ASCII whitespace-separated).
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {string[]}
 */
export function getRelTokens(element, adapter) {
  const rel = adapter.getAttribute(element, "rel");
  if (!rel) {
    return [];
  }
  const trimmed = trimAsciiWhitespace(rel).toLowerCase();
  return trimmed ? trimmed.split(/[\t\n\f\r ]+/) : [];
}

/**
 * Check if element has a blocking attribute containing the "render" token (ASCII whitespace-separated, case-insensitive).
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function hasBlockingRender(element, adapter) {
  const blocking = adapter.getAttribute(element, "blocking");
  if (!blocking) {
    return false;
  }
  const trimmed = trimAsciiWhitespace(blocking).toLowerCase();
  return trimmed ? trimmed.split(/[\t\n\f\r ]+/).includes("render") : false;
}

/**
 * Classify a script element's type per HTML spec:
 * - "classic": absent type, empty string "", or valid JS MIME type (ignoring parameters)
 * - "module": exact "module" keyword (ASCII case-insensitive, trimmed, no MIME parameters)
 * - "importmap": exact "importmap" keyword (ASCII case-insensitive, trimmed)
 * - "speculationrules": exact "speculationrules" keyword (ASCII case-insensitive, trimmed)
 * - "non-js": any other type (data blocks, malformed types)
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {"classic" | "module" | "importmap" | "speculationrules" | "non-js"}
 */
export function getScriptKind(element, adapter) {
  const type = adapter.getAttribute(element, "type");
  if (type === null || type === "") {
    return "classic";
  }
  const trimmed = trimAsciiWhitespace(type).toLowerCase();
  if (trimmed === "module" || trimmed === "importmap" || trimmed === "speculationrules") {
    return trimmed;
  }
  const mime = trimAsciiWhitespace(type.split(";")[0]).toLowerCase();
  if (mime && JS_MIME_TYPES.has(mime)) {
    return "classic";
  }
  return "non-js";
}

/**
 * Check if element is a high-priority preload link
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isHighPriorityPreload(element, adapter) {
  if (adapter.getTagName(element) !== "link") {
    return false;
  }

  const relTokens = getRelTokens(element, adapter);
  if (!isEffectivePreload(element, adapter, relTokens)) {
    return false;
  }

  const priority = adapter.getAttribute(element, "fetchpriority")?.toLowerCase();
  return priority === "high";
}

/**
 * Check if element is a preconnect or high-priority preload link
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isPreconnect(element, adapter) {
  if (adapter.getTagName(element) !== "link") {
    return false;
  }

  const relTokens = getRelTokens(element, adapter);
  return (
    (relTokens.includes("preconnect") && hasNonEmptyHref(element, adapter)) || isHighPriorityPreload(element, adapter)
  );
}

/**
 * Check if element is an async script
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isAsyncScript(element, adapter) {
  if (adapter.getTagName(element) !== "script") {
    return false;
  }
  const kind = getScriptKind(element, adapter);
  if (kind !== "classic" && kind !== "module") {
    return false;
  }
  if (kind === "classic" && adapter.hasAttribute(element, "nomodule")) {
    return false;
  }
  if (hasBlockingRender(element, adapter)) {
    return false;
  }
  return adapter.hasAttribute(element, "async") && (adapter.hasAttribute(element, "src") || kind === "module");
}

/**
 * Check if element is a style element containing CSS import rules
 * @deprecated Scheduled for removal in v3.0.0 (https://github.com/rviscomi/capo.js/issues/162).
 * Inline `<style>` elements will be weighted as `SYNC_STYLES`, and `@import` rules in `<style>`
 * are flagged as a validation warning instead.
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isImportStyles(element, adapter) {
  const importRe = /@import/i;

  if (adapter.getTagName(element) === "style") {
    const media = adapter.getAttribute(element, "media");
    if (media && trimAsciiWhitespace(media).toLowerCase() === "print") {
      return false;
    }
    return importRe.test(adapter.getTextContent(element));
  }

  return false;
}

/**
 * Check if element is a synchronous script
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isSyncScript(element, adapter) {
  if (adapter.getTagName(element) !== "script") {
    return false;
  }

  const kind = getScriptKind(element, adapter);
  if (kind !== "classic" && kind !== "module") {
    return false;
  }

  if (kind === "classic" && adapter.hasAttribute(element, "nomodule")) {
    return false;
  }

  if (hasBlockingRender(element, adapter)) {
    return true;
  }

  if (kind !== "classic") {
    return false;
  }

  if (adapter.hasAttribute(element, "src") && adapter.hasAttribute(element, "defer")) {
    return false;
  }

  if (adapter.hasAttribute(element, "src") && adapter.hasAttribute(element, "async")) {
    return false;
  }

  return true;
}

/**
 * Check if element is a synchronous stylesheet or style block
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isSyncStyles(element, adapter) {
  const tagName = adapter.getTagName(element);

  if (tagName === "style") {
    const media = adapter.getAttribute(element, "media");
    if (media && trimAsciiWhitespace(media).toLowerCase() === "print") {
      return false;
    }
    return true;
  }

  if (tagName === "link") {
    if (!hasNonEmptyHref(element, adapter)) {
      return false;
    }
    const media = adapter.getAttribute(element, "media");
    const isPrintMedia = Boolean(media && trimAsciiWhitespace(media).toLowerCase() === "print");
    const relTokens = getRelTokens(element, adapter);
    if (relTokens.includes("expect") && hasBlockingRender(element, adapter)) {
      return !isPrintMedia;
    }
    if (
      relTokens.includes("stylesheet") &&
      !relTokens.includes("alternate") &&
      !adapter.hasAttribute(element, "disabled")
    ) {
      return !isPrintMedia;
    }
  }

  return false;
}

/**
 * Check if element is a preload link
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isPreload(element, adapter) {
  if (adapter.getTagName(element) !== "link") {
    return false;
  }

  const relTokens = getRelTokens(element, adapter);
  return isEffectivePreload(element, adapter, relTokens);
}

/**
 * Check if element is a deferred script
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isDeferScript(element, adapter) {
  if (adapter.getTagName(element) !== "script") {
    return false;
  }

  const kind = getScriptKind(element, adapter);
  if (kind !== "classic" && kind !== "module") {
    return false;
  }

  if (kind === "classic" && adapter.hasAttribute(element, "nomodule")) {
    return false;
  }

  if (adapter.hasAttribute(element, "async") || hasBlockingRender(element, adapter)) {
    return false;
  }

  if (kind === "module") {
    return true;
  }

  return adapter.hasAttribute(element, "src") && adapter.hasAttribute(element, "defer");
}

/**
 * Check if element is prefetch/dns-prefetch/prerender link or speculationrules script
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isPrefetchPrerender(element, adapter) {
  const tagName = adapter.getTagName(element);

  if (tagName === "script") {
    return getScriptKind(element, adapter) === "speculationrules";
  }

  if (tagName !== "link" || !hasNonEmptyHref(element, adapter)) {
    return false;
  }

  const relTokens = getRelTokens(element, adapter);
  return relTokens.includes("prefetch") || relTokens.includes("dns-prefetch") || relTokens.includes("prerender");
}

/**
 * Check if element is an origin trial meta element
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isOriginTrial(element, adapter) {
  if (adapter.getTagName(element) !== "meta") {
    return false;
  }

  const httpEquiv = adapter.getAttribute(element, "http-equiv");
  return httpEquiv?.toLowerCase() === "origin-trial";
}

/**
 * Check if element is a Content Security Policy meta element
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isMetaCSP(element, adapter) {
  if (adapter.getTagName(element) !== "meta") {
    return false;
  }

  const httpEquiv = adapter.getAttribute(element, "http-equiv");
  if (!httpEquiv) {
    return false;
  }

  const httpEquivLower = httpEquiv.toLowerCase();
  return httpEquivLower === "content-security-policy" || httpEquivLower === "content-security-policy-report-only";
}

/** @type {Record<Exclude<keyof typeof ElementWeights, "OTHER">, (element: any, adapter: AdapterInterface) => boolean>} */
export const ElementDetectors = {
  META: isMeta,
  TITLE: isTitle,
  PRECONNECT: isPreconnect,
  ASYNC_SCRIPT: isAsyncScript,
  IMPORT_STYLES: isImportStyles,
  SYNC_SCRIPT: isSyncScript,
  SYNC_STYLES: isSyncStyles,
  PRELOAD: isPreload,
  DEFER_SCRIPT: isDeferScript,
  PREFETCH_PRERENDER: isPrefetchPrerender,
};

/**
 * Compute weight for an element
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {number}
 */
export function getWeight(element, adapter) {
  for (let [id, detector] of Object.entries(ElementDetectors)) {
    if (detector(element, adapter)) {
      return ElementWeights[/** @type {keyof typeof ElementWeights} */ (id)];
    }
  }

  return ElementWeights.OTHER;
}

/**
 * Compute weights for all children of head element
 * @param {any} head
 * @param {AdapterInterface} adapter
 * @returns {Array<{ element: any, weight: number }>}
 */
export function getHeadWeights(head, adapter) {
  const headChildren = adapter.getChildren(head);
  return headChildren
    .filter((element) => {
      const tagName = adapter.getTagName(element);
      return tagName && tagName !== "";
    })
    .map((element) => {
      return {
        element,
        weight: getWeight(element, adapter),
      };
    });
}
