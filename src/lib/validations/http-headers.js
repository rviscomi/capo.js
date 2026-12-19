/**
 * HTTP response header validations (Categories 1, 2, and 3)
 *
 * - Category 1: Shared <head> + HTTP header validations (CSP, Origin-Trial, Content-Type, Link, Default-Style, Refresh, X-UA-Compatible)
 * - Category 2: HTTP-only validations (CSP-Report-Only, Link RFC 8288 specifics, Speculation-Rules, X-DNS-Prefetch-Control, Accept-CH / Critical-CH)
 * - Category 3: Cross-boundary validations between HTTP headers and <head> elements (surfaced as element-targeted CustomValidation entries)
 *
 * @module lib/validations/http-headers
 */

import {
  normalizeHeaders,
  parseContentTypeHeader,
  parseLinkHeader,
  parseOriginTrialHeader,
  parseStructuredFieldList,
  splitCSPPolicies,
  splitHeaderList,
} from "../headers.js";
import { getRelTokens, VALID_PRELOAD_AS_DESTINATIONS } from "../rules.js";
import { parseCSPDirectives, validateCSPDirectiveSyntax } from "./csp.js";
import { validateCacheControlHeader } from "./cache-control.js";
import { validateOriginTrialToken } from "./origin-trial.js";
import { UNSUPPORTED_PRELOAD_AS } from "./preload.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../headers.js').HeadersInput} HeadersInput
 * @typedef {import('../headers.js').NormalizedHeaders} NormalizedHeaders
 * @typedef {import('../headers.js').ParsedLinkEntry} ParsedLinkEntry
 * @typedef {import('../../analyzer.js').CustomValidation} CustomValidation
 *
 * @typedef {Object} HeaderValidation
 * @property {string} ruleId - The validation rule identifier
 * @property {string} header - Header name (canonical display casing)
 * @property {string} value - Header value that was validated
 * @property {string[]} warnings - Validation warning messages
 * @property {any} [payload] - Optional diagnostic payload
 *
 * @typedef {Object} ValidateHeadersOptions
 * @property {string|null} [pageOrigin=undefined] - Document URL or origin (full URL preferred for path-relative Link resolution)
 * @property {string|null} [pageUrl=undefined] - Full document URL (takes precedence over pageOrigin when provided)
 *
 * @typedef {Object} ValidateHeadersResult
 * @property {HeaderValidation[]} headerValidations - Category 1 & 2 header validation findings
 * @property {CustomValidation[]} crossValidations - Category 3 element-targeted cross-boundary findings
 * @property {NormalizedHeaders} [normalizedHeaders] - Normalized HTTP response headers
 */

const VALID_FETCH_PRIORITY = new Set(["high", "low", "auto"]);
const VALID_CROSSORIGIN = new Set(["", "anonymous", "use-credentials"]);

/** @type {Record<string, string>} */
const DEPRECATED_CLIENT_HINTS = {
  dpr: "Sec-CH-DPR",
  width: "Sec-CH-Width",
  "viewport-width": "Sec-CH-Viewport-Width",
};

const HTML_MEDIA_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/**
 * Resolve the effective document URL/origin from `pageUrl` and `pageOrigin`.
 * Shared between `analyzeHead()` (Pass 3 & Pass 4) and standalone `validateHeaders()`.
 *
 * - Prefers a non-empty string `pageUrl`, then a non-empty string `pageOrigin`.
 * - If either was explicitly set to `null` (and neither provided a non-empty string), returns `null`
 *   to disable global `document.location.href` fallback.
 * - Otherwise returns `undefined` (allowing downstream validators to fall back to `document.location.href`).
 *
 * @param {string | null | undefined} pageUrl
 * @param {string | null | undefined} pageOrigin
 * @returns {string | null | undefined}
 */
export function resolveEffectivePageUrl(pageUrl, pageOrigin) {
  if (typeof pageUrl === "string" && pageUrl.trim()) {
    return pageUrl;
  }
  if (typeof pageOrigin === "string" && pageOrigin.trim()) {
    return pageOrigin;
  }
  if (pageUrl === null || pageOrigin === null) {
    return null;
  }
  return undefined;
}

/**
 * Resolve the effective document URL string (including `document.location.href` fallback when not disabled).
 *
 * @param {ValidateHeadersOptions} options
 * @returns {string | null}
 */
function resolveDocumentUrl(options) {
  const effective = resolveEffectivePageUrl(options.pageUrl, options.pageOrigin);
  if (effective !== undefined) {
    return effective;
  }
  if (typeof document !== "undefined" && document.location && document.location.href) {
    return document.location.href;
  }
  return null;
}

/**
 * Check whether an `http:` URL is a potentially trustworthy loopback/localhost origin
 * per W3C Secure Contexts §3.2 (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`).
 *
 * @param {URL} parsedUrl
 * @returns {boolean}
 */
function isPotentiallyTrustworthyOrigin(parsedUrl) {
  if (parsedUrl.protocol === "https:" || parsedUrl.protocol === "wss:") {
    return true;
  }
  const host = parsedUrl.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0:0:0:0:0:0:0:1") {
    return true;
  }
  if (/^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(host)) {
    return true;
  }
  return false;
}

/**
 * Resolve a potentially relative URL against a base URL.
 *
 * @param {string} rawUrl
 * @param {string | null} baseUrl
 * @returns {string}
 */
function resolveUrl(rawUrl, baseUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    return baseUrl ? new URL(trimmed, baseUrl).href : new URL(trimmed).href;
  } catch {
    return trimmed;
  }
}

/**
 * Resolve the origin of a URL string if parseable.
 *
 * @param {string} rawUrl
 * @param {string | null} baseUrl
 * @returns {string | null}
 */
function resolveOrigin(rawUrl, baseUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    return parsed.origin !== "null" ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Normalize an encoding label to its canonical WHATWG Encoding name (e.g. "MS932" and "Shift_JIS" -> "shift-jis",
 * "utf8" and "UTF-8" -> "utf-8"), falling back to lowercase if unrecognized.
 *
 * @param {string} label
 * @returns {string}
 */
function canonicalizeEncodingLabel(label) {
  const trimmed = label.trim().toLowerCase();
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder(trimmed).encoding.toLowerCase();
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}
/**
 * Extract charset from a `<meta charset>` or `<meta http-equiv="content-type">` element.
 *
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {string | null}
 */
function extractMetaCharset(element, adapter) {
  if (adapter.hasAttribute(element, "charset")) {
    return adapter.getAttribute(element, "charset")?.trim() || null;
  }
  const httpEquiv = adapter.getAttribute(element, "http-equiv");
  if (httpEquiv?.toLowerCase() === "content-type") {
    const content = adapter.getAttribute(element, "content") || "";
    const parsed = parseContentTypeHeader(content, { allowSingleQuotes: true });
    if (!parsed.valid || parsed.mediaType !== "text/html") {
      return null;
    }
    return parsed.charset;
  }
  return null;
}

/**
 * Normalize a crossorigin attribute/parameter value into its effective CORS mode.
 * Note: `rel="modulepreload"` defaults to `"anonymous"` when `crossorigin` is omitted (HTML spec §4.6.7.15),
 * whereas `rel="preload"` and `rel="preconnect"` default to `"none"` (no-cors).
 *
 * @param {string | true | null | undefined} value
 * @param {boolean} [defaultAnonymous=false]
 * @returns {'none' | 'anonymous' | 'use-credentials'}
 */
function normalizeCrossorigin(value, defaultAnonymous = false) {
  if (value === undefined || value === null) {
    return defaultAnonymous ? "anonymous" : "none";
  }
  if (value === true) return "anonymous";
  const lower = String(value).trim().toLowerCase();
  if (lower === "use-credentials") return "use-credentials";
  return "anonymous";
}

/**
 * Check whether `<head>` already has a valid UTF-8 `<meta charset>` within 1024 bytes.
 *
 * @param {any} headNode
 * @param {AdapterInterface | null | undefined} adapter
 * @returns {boolean}
 */
function hasValidHeadUtf8Charset(headNode, adapter) {
  if (!headNode || !adapter) return false;
  for (const child of adapter.getChildren(headNode)) {
    if (adapter.getTagName(child) !== "meta") continue;
    const isCharset = adapter.hasAttribute(child, "charset");
    const isContentType = adapter.getAttribute(child, "http-equiv")?.toLowerCase() === "content-type";
    if (!isCharset && !isContentType) continue;

    const charset = extractMetaCharset(child, adapter);
    if (charset?.toLowerCase() !== "utf-8") continue;

    if (typeof adapter.getCharacterPosition === "function") {
      const pos = adapter.getCharacterPosition(child);
      if (pos !== null && pos > 1024) continue;
    }
    return true;
  }
  return false;
}

/**
 * Truncate overly long header fragments before interpolating into human-readable warning strings.
 *
 * @param {string} str
 * @param {number} [maxLen=120]
 * @returns {string}
 */
function previewValue(str, maxLen = 120) {
  return str.length > maxLen ? `${str.slice(0, maxLen)}...` : str;
}

/**
 * Validate `Content-Security-Policy` and `Content-Security-Policy-Report-Only` HTTP headers.
 *
 * @param {string} headerDisplayName
 * @param {string[]} values
 * @param {boolean} isReportOnly
 * @param {HeaderValidation[]} out
 */
function validateCSPHeaders(headerDisplayName, values, isReportOnly, out) {
  const ruleId = isReportOnly ? "valid-csp-report-only-header" : "valid-csp-header";

  for (const rawValue of values) {
    const policies = splitCSPPolicies(rawValue);
    if (policies.length === 0) {
      out.push({
        ruleId,
        header: headerDisplayName,
        value: rawValue,
        warnings: [`Empty ${headerDisplayName} header has no effect.`],
      });
      continue;
    }

    for (const policy of policies) {
      /** @type {string[]} */
      const warnings = [];
      const { directives, duplicates } = parseCSPDirectives(policy);

      for (const dup of duplicates) {
        warnings.push(`Duplicate CSP directive "${dup}" ignored; only the first occurrence takes effect.`);
      }

      warnings.push(...validateCSPDirectiveSyntax(directives));

      if ("report-uri" in directives && !("report-to" in directives)) {
        warnings.push(
          'The "report-uri" directive is deprecated in CSP3. Consider adding "report-to" alongside "report-uri" (keeping "report-uri" for browsers that do not yet support "report-to").',
        );
      }

      if (isReportOnly) {
        if ("sandbox" in directives) {
          warnings.push('The "sandbox" directive is ignored in Content-Security-Policy-Report-Only headers.');
        }
        if (!("report-to" in directives) && !("report-uri" in directives)) {
          warnings.push(
            'Content-Security-Policy-Report-Only without "report-to" or "report-uri" has no effect because violations are not reported.',
          );
        }
      }

      if (warnings.length > 0) {
        out.push({
          ruleId,
          header: headerDisplayName,
          value: policy,
          warnings,
          payload: { directives },
        });
      }
    }
  }
}

/**
 * Validate `Origin-Trial` HTTP headers and return normalized decoded tokens for Category 3 deduplication.
 *
 * @param {string[]} values
 * @param {string | null | undefined} effectiveDocUrl
 * @param {HeaderValidation[]} out
 * @returns {Set<string>} Set of raw unquoted tokens present in HTTP headers
 */
function validateOriginTrialHeaders(values, effectiveDocUrl, out) {
  /** @type {Set<string>} */
  const headerTokens = new Set();

  for (const rawValue of values) {
    const entries = parseOriginTrialHeader(rawValue);
    if (entries.length === 0) {
      out.push({
        ruleId: "no-invalid-origin-trial-header",
        header: "Origin-Trial",
        value: rawValue,
        warnings: ["Invalid origin trial token: empty header"],
      });
      continue;
    }

    for (const entry of entries) {
      if (!entry.valid || !entry.token) {
        out.push({
          ruleId: "no-invalid-origin-trial-header",
          header: "Origin-Trial",
          value: entry.raw,
          warnings: [`Invalid origin trial header syntax: ${entry.error || "empty token"}`],
        });
        continue;
      }

      const isDuplicateInHeader = headerTokens.has(entry.token);
      headerTokens.add(entry.token);

      const result = validateOriginTrialToken(entry.token, effectiveDocUrl);
      const warnings = [...(result.warnings || [])];
      if (isDuplicateInHeader) {
        warnings.push("Duplicate Origin-Trial token within HTTP response headers.");
      }

      if (warnings.length > 0) {
        out.push({
          ruleId: "no-invalid-origin-trial-header",
          header: "Origin-Trial",
          value: entry.raw,
          warnings,
          payload: result.payload,
        });
      }
    }
  }

  return headerTokens;
}

/**
 * Validate `Content-Type` HTTP header and return parsed charset for Category 3 checks.
 *
 * @param {string[]} values
 * @param {any} headNode
 * @param {AdapterInterface | null | undefined} adapter
 * @param {HeaderValidation[]} out
 * @returns {{ charset: string | null, mediaType: string | null }}
 */
function validateContentTypeHeaders(values, headNode, adapter, out) {
  if (values.length === 0) {
    return { charset: null, mediaType: null };
  }

  // Expand unquoted comma-separated Content-Type values (e.g. Fetch `Headers` joining repeated wire headers with `, `)
  /** @type {string[]} */
  const candidates = [];
  for (const raw of values) {
    const parts = splitHeaderList(raw, { preserveEmpty: true });
    if (parts.length > 1) {
      candidates.push(...parts);
    } else {
      candidates.push(raw);
    }
  }

  /** @type {string[]} */
  const warnings = [];

  if (candidates.length > 1) {
    warnings.push(
      `Multiple Content-Type headers found (${candidates.length}); combine into a single Content-Type header.`,
    );
  }

  // Browsers use the last valid Content-Type when multiple values are present
  let effectiveRaw = candidates[candidates.length - 1];
  let parsed = parseContentTypeHeader(effectiveRaw);
  if ((!parsed.valid || !parsed.mediaType) && candidates.length > 1) {
    for (let i = candidates.length - 2; i >= 0; i--) {
      const candidateParsed = parseContentTypeHeader(candidates[i]);
      if (candidateParsed.valid && candidateParsed.mediaType) {
        effectiveRaw = candidates[i];
        parsed = candidateParsed;
        break;
      }
    }
  }

  const displayValue = values.length === 1 ? values[0] : effectiveRaw;

  if (!parsed.valid || !parsed.mediaType) {
    warnings.push(
      parsed.error
        ? `Invalid Content-Type header "${previewValue(effectiveRaw)}": ${parsed.error}`
        : `Invalid Content-Type header value "${previewValue(effectiveRaw)}".`,
    );
  } else {
    if (!HTML_MEDIA_TYPES.has(parsed.mediaType)) {
      warnings.push(`Expected an HTML Content-Type (text/html or application/xhtml+xml). Found "${parsed.mediaType}".`);
    }

    if (parsed.hasCharsetParam) {
      if (parsed.charset?.toLowerCase() !== "utf-8") {
        warnings.push(`Documents are required to use UTF-8 encoding. Found charset "${parsed.charset ?? ""}".`);
      }
    } else if (parsed.mediaType === "text/html" && headNode && adapter && !hasValidHeadUtf8Charset(headNode, adapter)) {
      warnings.push(
        'Content-Type "text/html" omits a charset parameter and no valid UTF-8 <meta charset> was found within the first 1024 bytes of <head>.',
      );
    }
  }

  if (warnings.length > 0) {
    out.push({
      ruleId: "valid-content-type-header",
      header: "Content-Type",
      value: displayValue,
      warnings,
      payload: { mediaType: parsed.mediaType, charset: parsed.charset },
    });
  }

  return { charset: parsed.valid ? parsed.charset : null, mediaType: parsed.mediaType };
}

/**
 * Validate `Link` HTTP headers (RFC 8288) and return parsed entries for Category 3 checks.
 *
 * @param {string[]} values
 * @param {string | null} docUrl
 * @param {HeaderValidation[]} out
 * @returns {ParsedLinkEntry[]}
 */
function validateLinkHeaders(values, docUrl, out) {
  /** @type {ParsedLinkEntry[]} */
  const parsedEntries = [];
  /** @type {Set<string>} */
  const seenHeaderPreloads = new Set();

  for (const rawValue of values) {
    const entries = parseLinkHeader(rawValue);
    for (const entry of entries) {
      parsedEntries.push(entry);
      /** @type {string[]} */
      const warnings = [];

      if (!entry.valid) {
        warnings.push(entry.error || "Malformed RFC 8288 Link header.");
        out.push({
          ruleId: "valid-link-header",
          header: "Link",
          value: entry.raw,
          warnings,
        });
        continue;
      }

      if ("nopush" in entry.params) {
        warnings.push('The "nopush" Link parameter is obsolete (HTTP/2 Server Push has been removed from browsers).');
      }

      if ("fetchpriority" in entry.params) {
        if (entry.params.fetchpriority === true) {
          warnings.push('Link parameter "fetchpriority" requires a value ("high", "low", or "auto").');
        } else {
          const fp = entry.params.fetchpriority.trim().toLowerCase();
          if (!VALID_FETCH_PRIORITY.has(fp)) {
            warnings.push(
              `Invalid fetchpriority="${previewValue(entry.params.fetchpriority)}" in Link header. Expected "high", "low", or "auto".`,
            );
          }
        }
      }

      if (typeof entry.params.crossorigin === "string") {
        const corsVal = entry.params.crossorigin.trim().toLowerCase();
        if (!VALID_CROSSORIGIN.has(corsVal)) {
          warnings.push(
            `Invalid crossorigin="${previewValue(entry.params.crossorigin)}" in Link header. Expected "anonymous" or "use-credentials".`,
          );
        }
      }

      if ("type" in entry.params) {
        const typeVal = entry.params.type;
        if (typeVal === true || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;.*)?$/i.test(typeVal.trim())) {
          warnings.push(`Invalid MIME type "${previewValue(String(typeVal))}" in Link header "type" parameter.`);
        }
      }

      const isPreload = entry.rels.includes("preload");
      const isModulePreload = entry.rels.includes("modulepreload");
      const asParam = typeof entry.params.as === "string" ? entry.params.as.trim().toLowerCase() : "";

      if ("imagesrcset" in entry.params) {
        const srcset = entry.params.imagesrcset;
        if (srcset === true || !srcset.trim()) {
          warnings.push('Link parameter "imagesrcset" must not be empty.');
        } else if (isPreload && asParam && asParam !== "image") {
          warnings.push('Link parameter "imagesrcset" is only valid when as="image".');
        }
      }

      if (isPreload) {
        if (!asParam) {
          warnings.push('Link rel="preload" must specify a valid "as" parameter.');
        } else if (!VALID_PRELOAD_AS_DESTINATIONS.has(asParam)) {
          warnings.push(`Invalid Link rel="preload" "as" parameter "${previewValue(String(entry.params.as))}".`);
        } else if (UNSUPPORTED_PRELOAD_AS.has(asParam)) {
          warnings.push(
            `Preloading as="${asParam}" in Link header is not supported by Chromium browsers and will be ignored.`,
          );
        }

        if (asParam === "font" && !("crossorigin" in entry.params)) {
          warnings.push("Font preloads must have the crossorigin parameter set, even for same-origin fonts.");
        }
      }

      if ((isPreload || isModulePreload) && entry.url) {
        const resolvedLinkUrl = resolveUrl(entry.url, docUrl);
        if (seenHeaderPreloads.has(resolvedLinkUrl)) {
          warnings.push(`Duplicate preload in Link HTTP headers for ${previewValue(entry.url)}.`);
        } else {
          seenHeaderPreloads.add(resolvedLinkUrl);
        }
      }

      if (warnings.length > 0) {
        out.push({
          ruleId: "valid-link-header",
          header: "Link",
          value: entry.raw,
          warnings,
          payload: { url: entry.url, rels: entry.rels, params: entry.params },
        });
      }
    }
  }

  return parsedEntries;
}

/**
 * Validate `Speculation-Rules` HTTP header (RFC 8941 sf-list of sf-string).
 *
 * @param {string[]} values
 * @param {string | null} docUrl
 * @param {HeaderValidation[]} out
 */
function validateSpeculationRulesHeaders(values, docUrl, out) {
  for (const rawValue of values) {
    const items = parseStructuredFieldList(rawValue);
    /** @type {string[]} */
    const warnings = [];

    for (const item of items) {
      if (item.type !== "string") {
        warnings.push(
          item.error && !item.raw
            ? `Invalid Speculation-Rules syntax: ${item.error}`
            : `Speculation-Rules entries must be double-quoted RFC 8941 strings (e.g. "/rules.json"). Found "${previewValue(item.raw)}" — browsers will drop the header.`,
        );
        continue;
      }
      if (!item.value.trim()) {
        warnings.push("Speculation-Rules URL string must not be empty.");
        continue;
      }
      if (docUrl) {
        try {
          new URL(item.value, docUrl);
        } catch {
          warnings.push(`Invalid Speculation-Rules URL "${previewValue(item.value)}".`);
        }
      }
    }

    if (warnings.length > 0) {
      out.push({
        ruleId: "valid-speculation-rules-header",
        header: "Speculation-Rules",
        value: rawValue,
        warnings,
      });
    }
  }
}

/**
 * Validate `Cache-Control` HTTP response headers (RFC 9111 / RFC 8246 / RFC 5861).
 * Multiple `Cache-Control` headers are combined per RFC 9110 §5.3.
 *
 * @param {string[]} values
 * @param {HeaderValidation[]} out
 */
function validateCacheControlHeaders(values, out) {
  const combinedValue = values.join(", ");
  const { warnings } = validateCacheControlHeader(combinedValue);
  if (warnings.length > 0) {
    out.push({
      ruleId: "valid-cache-control-header",
      header: "Cache-Control",
      value: combinedValue,
      warnings,
    });
  }
}

/**
 * Validate `X-DNS-Prefetch-Control` HTTP header.
 *
 * @param {string[]} values
 * @param {HeaderValidation[]} out
 */
function validateDnsPrefetchControlHeaders(values, out) {
  for (const rawValue of values) {
    const normalized = rawValue.trim().toLowerCase();
    /** @type {string[]} */
    const warnings = [];

    if (normalized === "on") {
      warnings.push(
        `DNS prefetching is enabled by default in most browsers (though some only enable automatic HTTPS link prefetching when explicitly set to "on"). Setting X-DNS-Prefetch-Control to "${previewValue(rawValue)}" is usually unnecessary.`,
      );
    } else if (normalized === "off") {
      warnings.push(
        "DNS prefetching is a generally accepted performance optimization; only disable it with X-DNS-Prefetch-Control: off if you have specific security concerns.",
      );
    } else {
      warnings.push(
        `Invalid X-DNS-Prefetch-Control value "${previewValue(rawValue)}". Expected "off" (if you have a security concern) or remove the header.`,
      );
    }

    out.push({
      ruleId: "valid-dns-prefetch-control-header",
      header: "X-DNS-Prefetch-Control",
      value: rawValue,
      warnings,
    });
  }
}

/**
 * Validate `Accept-CH` and `Critical-CH` HTTP headers (RFC 8941 / 8942).
 *
 * @param {string[]} acceptChValues
 * @param {string[]} criticalChValues
 * @param {string | null} docUrl
 * @param {HeaderValidation[]} out
 */
function validateClientHintHeaders(acceptChValues, criticalChValues, docUrl, out) {
  let isInsecureOrigin = false;
  if (docUrl) {
    try {
      const parsed = new URL(docUrl);
      isInsecureOrigin = !isPotentiallyTrustworthyOrigin(parsed);
    } catch {
      // Ignore unparseable docUrl
    }
  }

  /** @type {Set<string>} */
  const acceptedTokens = new Set();

  for (const rawValue of acceptChValues) {
    // Per RFC 8942 §3.1, an empty Accept-CH header is valid and intentionally clears stored Client Hints preferences.
    if (!rawValue.trim()) {
      continue;
    }

    const items = parseStructuredFieldList(rawValue, { tokenMode: "http-token" });
    /** @type {string[]} */
    const warnings = [];

    if (isInsecureOrigin) {
      warnings.push("Accept-CH is ignored on insecure (http:) origins. Serve over HTTPS to use Client Hints.");
    }

    for (const item of items) {
      if (item.type !== "token" || item.value === "*") {
        warnings.push(
          item.error && !item.raw
            ? `Invalid Accept-CH syntax: ${item.error}`
            : `Accept-CH entries must be valid unquoted HTTP header field-name tokens. Found "${previewValue(item.raw)}".`,
        );
        continue;
      }
      const lower = item.value.toLowerCase();
      acceptedTokens.add(lower);
      if (lower in DEPRECATED_CLIENT_HINTS) {
        warnings.push(`Client Hint "${item.value}" is deprecated. Use "${DEPRECATED_CLIENT_HINTS[lower]}" instead.`);
      }
    }

    if (warnings.length > 0) {
      out.push({
        ruleId: "valid-client-hints-header",
        header: "Accept-CH",
        value: rawValue,
        warnings,
      });
    }
  }

  for (const rawValue of criticalChValues) {
    const items = parseStructuredFieldList(rawValue, { tokenMode: "http-token" });
    /** @type {string[]} */
    const warnings = [];

    if (isInsecureOrigin) {
      warnings.push("Critical-CH is ignored on insecure (http:) origins. Serve over HTTPS to use Client Hints.");
    }

    for (const item of items) {
      if (item.type !== "token" || item.value === "*") {
        warnings.push(
          item.error && !item.raw
            ? `Invalid Critical-CH syntax: ${item.error}`
            : `Critical-CH entries must be valid unquoted HTTP header field-name tokens. Found "${previewValue(item.raw)}".`,
        );
        continue;
      }
      const lower = item.value.toLowerCase();
      if (!acceptedTokens.has(lower)) {
        warnings.push(`Critical-CH token "${item.value}" must also be listed in the Accept-CH header to take effect.`);
      }
      if (lower in DEPRECATED_CLIENT_HINTS) {
        warnings.push(`Client Hint "${item.value}" is deprecated. Use "${DEPRECATED_CLIENT_HINTS[lower]}" instead.`);
      }
    }

    if (warnings.length > 0) {
      out.push({
        ruleId: "valid-client-hints-header",
        header: "Critical-CH",
        value: rawValue,
        warnings,
      });
    }
  }
}

/**
 * Parse a `Refresh` value per HTML spec §4.2.5.3 (leading integer/fractional seconds + optional `[;,] [url=] target`).
 *
 * @param {string} rawValue
 * @returns {{ valid: boolean, hasRedirectUrl: boolean }}
 */
function parseRefreshDirective(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { valid: false, hasRedirectUrl: false };
  }
  const match = trimmed.match(/^(\d+(?:\.\d*)?)(?:\s*[;,]\s*(.*))?$/);
  if (!match) {
    return { valid: false, hasRedirectUrl: false };
  }
  const rest = (match[2] || "").trim();
  if (!rest) {
    return { valid: true, hasRedirectUrl: false };
  }
  const target = rest.replace(/^url\s*=\s*/i, "").trim();
  return { valid: true, hasRedirectUrl: Boolean(target) };
}

/**
 * Validate `Refresh`, `Default-Style`, and `X-UA-Compatible` HTTP headers.
 *
 * @param {NormalizedHeaders} normalized
 * @param {any} headNode
 * @param {AdapterInterface | null | undefined} adapter
 * @param {HeaderValidation[]} out
 */
function validateMiscEquivHeaders(normalized, headNode, adapter, out) {
  for (const rawValue of normalized["refresh"] || []) {
    const parsed = parseRefreshDirective(rawValue);
    /** @type {string[]} */
    const warnings = [];
    if (!rawValue.trim()) {
      warnings.push("Empty Refresh header has no effect, and using Refresh is discouraged.");
    } else if (!parsed.valid) {
      warnings.push(
        `Invalid Refresh header syntax "${previewValue(rawValue)}". Refresh is also discouraged in favor of HTTP 3XX redirects.`,
      );
    } else if (parsed.hasRedirectUrl) {
      warnings.push("Refresh auto-redirects are discouraged. Use HTTP 3XX responses instead.");
    } else {
      warnings.push("Refresh auto-refreshes are discouraged unless users have the ability to disable them.");
    }
    out.push({
      ruleId: "no-refresh-header",
      header: "Refresh",
      value: rawValue,
      warnings,
    });
  }

  for (const rawValue of normalized["default-style"] || []) {
    const title = rawValue.trim();
    /** @type {string[]} */
    const warnings = [];

    if (!title) {
      warnings.push("This has no effect. Default-Style must be set to a valid alternate stylesheet title.");
    } else if (headNode && adapter) {
      const alternateStylesheets = adapter.getChildren(headNode).filter((child) => {
        if (adapter.getTagName(child) !== "link") return false;
        const rels = getRelTokens(child, adapter);
        return rels.includes("alternate") && rels.includes("stylesheet");
      });
      const match = alternateStylesheets.find((child) => adapter.getAttribute(child, "title") === title);
      if (!match) {
        warnings.push(`This has no effect. No alternate stylesheet found having title="${previewValue(title)}".`);
      }
    }

    warnings.push(
      "Even when used correctly, the Default-Style method of setting a preferred stylesheet results in a flash of unstyled content. Use modern CSS features like @media rules instead.",
    );

    out.push({
      ruleId: "no-default-style-header",
      header: "Default-Style",
      value: rawValue,
      warnings,
    });
  }

  for (const rawValue of normalized["x-ua-compatible"] || []) {
    out.push({
      ruleId: "no-x-ua-compatible-header",
      header: "X-UA-Compatible",
      value: rawValue,
      warnings: ["This doesn't do anything. It was an Internet Explorer feature and is now deprecated."],
    });
  }
}

/**
 * Category 3: Cross-boundary validations comparing HTTP response headers against `<head>` elements.
 * Returns deduplicated element-targeted `CustomValidation` entries so they attach directly to affected `<head>` elements.
 *
 * @param {NormalizedHeaders} normalized
 * @param {{ charset: string | null, headerTokens: Set<string>, linkEntries: ParsedLinkEntry[] }} parsedHeaderInfo
 * @param {any} headNode
 * @param {AdapterInterface} adapter
 * @param {string | null} docUrl
 * @returns {CustomValidation[]}
 */
function validateHeaderHeadIntersections(normalized, parsedHeaderInfo, headNode, adapter, docUrl) {
  /** @type {CustomValidation[]} */
  const crossValidations = [];

  /**
   * Append or merge a cross-validation finding onto an element so standalone `validateHeaders()`
   * never returns duplicate entries for the same DOM node.
   *
   * @param {CustomValidation} item
   */
  const addCrossValidation = (item) => {
    const existing = crossValidations.find((v) => v.element === item.element);
    if (existing) {
      existing.warnings.push(...item.warnings);
      const mergedIds = new Set([
        ...(existing.ruleIds || (existing.ruleId ? [existing.ruleId] : [])),
        ...(item.ruleIds || (item.ruleId ? [item.ruleId] : [])),
      ]);
      if (mergedIds.size > 1) {
        existing.ruleIds = Array.from(mergedIds);
      } else if (!existing.ruleId && item.ruleId) {
        existing.ruleId = item.ruleId;
      }
      if (item.payload) {
        existing.payload = { ...(existing.payload || {}), ...item.payload };
      }
    } else {
      crossValidations.push(item);
    }
  };

  const hasEnforcingCspHeader = (normalized["content-security-policy"] || []).some(
    (v) => splitCSPPolicies(v).length > 0,
  );
  const hasRefreshHeader = (normalized["refresh"] || []).length > 0;
  const hasDefaultStyleHeader = (normalized["default-style"] || []).length > 0;
  const httpCharset = parsedHeaderInfo.charset;

  // Pre-index valid Link header hints for fast lookup (HTTP Link headers ignore <base href> per RFC 8288 §3.1)
  /** @type {Map<string, ParsedLinkEntry>} */
  const headerPreloads = new Map();
  /** @type {Map<string, ParsedLinkEntry>} */
  const headerPreconnects = new Map();
  /** @type {Map<string, ParsedLinkEntry>} */
  const headerDnsPrefetches = new Map();

  for (const entry of parsedHeaderInfo.linkEntries) {
    if (!entry.valid || !entry.url) continue;
    if (entry.rels.includes("preload") || entry.rels.includes("modulepreload")) {
      headerPreloads.set(resolveUrl(entry.url, docUrl), entry);
    }
    if (entry.rels.includes("preconnect")) {
      const origin = resolveOrigin(entry.url, docUrl);
      if (origin) {
        const key = `${origin}|${normalizeCrossorigin(entry.params.crossorigin, false)}`;
        headerPreconnects.set(key, entry);
      }
    }
    if (entry.rels.includes("dns-prefetch")) {
      const origin = resolveOrigin(entry.url, docUrl);
      if (origin) {
        headerDnsPrefetches.set(origin, entry);
      }
    }
  }

  // Track <base href> in document order so elements preceding <base> resolve against docUrl
  let activeBaseUrl = docUrl;
  let seenFirstBase = false;

  for (const child of adapter.getChildren(headNode)) {
    const tagName = adapter.getTagName(child);

    if (tagName === "base" && !seenFirstBase) {
      const href = adapter.getAttribute(child, "href");
      if (href) {
        seenFirstBase = true;
        activeBaseUrl = resolveUrl(href, docUrl) || docUrl;
      }
      continue;
    }

    if (tagName === "meta") {
      const isCharset = adapter.hasAttribute(child, "charset");
      const httpEquiv = adapter.getAttribute(child, "http-equiv")?.toLowerCase() || "";

      // 1. Charset mismatch (HTTP Content-Type vs <meta charset> / <meta http-equiv="content-type">)
      if (httpCharset && (isCharset || httpEquiv === "content-type")) {
        const metaCharset = extractMetaCharset(child, adapter);
        if (metaCharset && canonicalizeEncodingLabel(metaCharset) !== canonicalizeEncodingLabel(httpCharset)) {
          addCrossValidation({
            ruleId: "header-charset-mismatch",
            element: child,
            warnings: [
              `Charset mismatch: HTTP Content-Type specifies "${httpCharset}", which overrides <meta> charset "${metaCharset}" per the HTML specification.`,
            ],
            payload: { httpCharset, metaCharset },
          });
        }
      }

      // 2. Enforcing CSP header + <meta http-equiv="Content-Security-Policy">
      if (hasEnforcingCspHeader && httpEquiv === "content-security-policy") {
        addCrossValidation({
          ruleId: "header-meta-csp-conflict",
          element: child,
          warnings: [
            "Content-Security-Policy is declared in both an HTTP header and a <meta> tag. Browsers enforce the intersection of all policies, which may cause unexpected breakage.",
          ],
        });
      }

      // 3. Duplicate Origin-Trial token
      if (httpEquiv === "origin-trial" && parsedHeaderInfo.headerTokens.size > 0) {
        const metaToken = adapter.getAttribute(child, "content")?.trim();
        if (metaToken && parsedHeaderInfo.headerTokens.has(metaToken)) {
          addCrossValidation({
            ruleId: "header-duplicate-origin-trial",
            element: child,
            warnings: [
              "Duplicate Origin-Trial token: this token is already declared in the Origin-Trial HTTP response header.",
            ],
          });
        }
      }

      // 4. Duplicate/conflicting Refresh
      if (httpEquiv === "refresh" && hasRefreshHeader) {
        addCrossValidation({
          ruleId: "header-duplicate-refresh",
          element: child,
          warnings: ['Refresh is declared in both an HTTP response header and a <meta http-equiv="refresh"> tag.'],
        });
      }

      // 5. Duplicate/conflicting Default-Style
      if (httpEquiv === "default-style" && hasDefaultStyleHeader) {
        addCrossValidation({
          ruleId: "header-duplicate-default-style",
          element: child,
          warnings: [
            'Default-Style is declared in both an HTTP response header and a <meta http-equiv="default-style"> tag.',
          ],
        });
      }
    }

    if (tagName === "link") {
      const rels = getRelTokens(child, adapter);
      const href = adapter.getAttribute(child, "href");
      if (!href) continue;

      const isHeadPreload = rels.includes("preload");
      const isHeadModulePreload = rels.includes("modulepreload");

      // 6. Duplicate preload / modulepreload
      if (isHeadPreload || isHeadModulePreload) {
        const resolvedHeadUrl = resolveUrl(href, activeBaseUrl);
        const match = headerPreloads.get(resolvedHeadUrl);
        if (match) {
          /** @type {string[]} */
          const warnings = [
            `Duplicate preload: ${previewValue(href)} is already preloaded via the Link HTTP response header.`,
          ];

          const isHeaderModulePreload = match.rels.includes("modulepreload") && !match.rels.includes("preload");
          const isOnlyHeadModulePreload = isHeadModulePreload && !isHeadPreload;
          if (isHeaderModulePreload !== isOnlyHeadModulePreload) {
            warnings.push(
              `Conflicting preload relation: HTTP Link header uses "${isHeaderModulePreload ? "modulepreload" : "preload"}" while <link> uses "${isOnlyHeadModulePreload ? "modulepreload" : "preload"}".`,
            );
          }

          const headAs = adapter.getAttribute(child, "as")?.trim().toLowerCase() || "";
          const headerAs = typeof match.params.as === "string" ? match.params.as.trim().toLowerCase() : "";
          if (headAs && headerAs && headAs !== headerAs) {
            warnings.push(
              `Conflicting preload "as" attribute: HTTP Link header specifies "${headerAs}" while <link> specifies "${headAs}".`,
            );
          }

          const headCors = normalizeCrossorigin(
            adapter.hasAttribute(child, "crossorigin") ? (adapter.getAttribute(child, "crossorigin") ?? true) : null,
            isOnlyHeadModulePreload,
          );
          const headerCors = normalizeCrossorigin(match.params.crossorigin, isHeaderModulePreload);
          if (headCors !== headerCors) {
            warnings.push(
              `Conflicting preload "crossorigin" mode: HTTP Link header uses "${headerCors}" while <link> uses "${headCors}".`,
            );
          }

          const headFp = adapter.getAttribute(child, "fetchpriority")?.trim().toLowerCase() || "";
          const headerFp =
            typeof match.params.fetchpriority === "string" ? match.params.fetchpriority.trim().toLowerCase() : "";
          if (headFp && headerFp && headFp !== headerFp) {
            warnings.push(
              `Conflicting preload "fetchpriority": HTTP Link header specifies "${headerFp}" while <link> specifies "${headFp}".`,
            );
          }

          addCrossValidation({
            ruleId: "header-duplicate-link-hint",
            element: child,
            warnings,
            payload: { headerLink: previewValue(match.raw, 256) },
          });
        }
      }

      // 7. Duplicate preconnect (by origin + crossorigin mode)
      if (rels.includes("preconnect")) {
        const origin = resolveOrigin(href, activeBaseUrl);
        if (origin) {
          const cors = normalizeCrossorigin(
            adapter.hasAttribute(child, "crossorigin") ? (adapter.getAttribute(child, "crossorigin") ?? true) : null,
            false,
          );
          const match = headerPreconnects.get(`${origin}|${cors}`);
          if (match) {
            addCrossValidation({
              ruleId: "header-duplicate-link-hint",
              element: child,
              warnings: [`Duplicate preconnect: ${origin} is already preconnected via the Link HTTP response header.`],
              payload: { headerLink: previewValue(match.raw, 256) },
            });
          }
        }
      }

      // 8. Duplicate dns-prefetch (by origin)
      if (rels.includes("dns-prefetch")) {
        const origin = resolveOrigin(href, activeBaseUrl);
        if (origin) {
          const match = headerDnsPrefetches.get(origin);
          if (match) {
            addCrossValidation({
              ruleId: "header-duplicate-link-hint",
              element: child,
              warnings: [`Duplicate dns-prefetch: ${origin} is already declared via the Link HTTP response header.`],
              payload: { headerLink: previewValue(match.raw, 256) },
            });
          }
        }
      }
    }
  }

  return crossValidations;
}

/**
 * Validate HTTP response headers (Categories 1, 2, and 3).
 *
 * @param {HeadersInput | null | undefined} headersInput - Raw HTTP response headers
 * @param {any} [headNode=null] - Optional <head> element for Category 3 cross-boundary checks
 * @param {AdapterInterface | null} [adapter=null] - Optional adapter for <head> inspection
 * @param {ValidateHeadersOptions} [options={}] - Validation options
 * @returns {ValidateHeadersResult}
 */
export function validateHeaders(headersInput, headNode = null, adapter = null, options = {}) {
  const normalized = normalizeHeaders(headersInput);
  if (Object.keys(normalized).length === 0) {
    return { headerValidations: [], crossValidations: [], normalizedHeaders: normalized };
  }

  const effectiveDocUrl = resolveEffectivePageUrl(options.pageUrl, options.pageOrigin);
  const docUrl = resolveDocumentUrl(options);

  /** @type {HeaderValidation[]} */
  const headerValidations = [];

  if (normalized["content-security-policy"]) {
    validateCSPHeaders("Content-Security-Policy", normalized["content-security-policy"], false, headerValidations);
  }
  if (normalized["content-security-policy-report-only"]) {
    validateCSPHeaders(
      "Content-Security-Policy-Report-Only",
      normalized["content-security-policy-report-only"],
      true,
      headerValidations,
    );
  }

  const headerTokens = normalized["origin-trial"]
    ? validateOriginTrialHeaders(normalized["origin-trial"], effectiveDocUrl, headerValidations)
    : new Set();

  const { charset } = normalized["content-type"]
    ? validateContentTypeHeaders(normalized["content-type"], headNode, adapter, headerValidations)
    : { charset: null };

  const linkEntries = normalized["link"] ? validateLinkHeaders(normalized["link"], docUrl, headerValidations) : [];

  if (normalized["speculation-rules"]) {
    validateSpeculationRulesHeaders(normalized["speculation-rules"], docUrl, headerValidations);
  }

  if (normalized["cache-control"]) {
    validateCacheControlHeaders(normalized["cache-control"], headerValidations);
  }

  if (normalized["x-dns-prefetch-control"]) {
    validateDnsPrefetchControlHeaders(normalized["x-dns-prefetch-control"], headerValidations);
  }

  if (normalized["accept-ch"] || normalized["critical-ch"]) {
    validateClientHintHeaders(
      normalized["accept-ch"] || [],
      normalized["critical-ch"] || [],
      docUrl,
      headerValidations,
    );
  }

  validateMiscEquivHeaders(normalized, headNode, adapter, headerValidations);

  const crossValidations =
    headNode && adapter
      ? validateHeaderHeadIntersections(normalized, { charset, headerTokens, linkEntries }, headNode, adapter, docUrl)
      : [];

  return { headerValidations, crossValidations, normalizedHeaders: normalized };
}
