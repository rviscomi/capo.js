import { splitCSPPolicies } from "../headers.js";

/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * Standard CSP Level 2 / Level 3 directive names (plus widely deployed browser directives).
 */
export const KNOWN_CSP_DIRECTIVES = new Set([
  // Fetch directives
  "child-src",
  "connect-src",
  "default-src",
  "fenced-frame-src",
  "font-src",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "object-src",
  "prefetch-src",
  "script-src",
  "script-src-attr",
  "script-src-elem",
  "style-src",
  "style-src-attr",
  "style-src-elem",
  "worker-src",
  // Document & navigation directives
  "base-uri",
  "form-action",
  "frame-ancestors",
  "navigate-to",
  "plugin-types",
  "sandbox",
  // Reporting directives
  "report-to",
  "report-uri",
  // Other / trusted types / mixed content directives
  "block-all-mixed-content",
  "require-sri-for",
  "require-trusted-types-for",
  "trusted-types",
  "upgrade-insecure-requests",
  "webrtc",
]);

/**
 * Obsolete, deprecated, or removed CSP directives that browsers largely ignore or no longer enforce.
 *
 * @type {Record<string, string>}
 */
export const DEPRECATED_CSP_DIRECTIVES = {
  "block-all-mixed-content":
    'The "block-all-mixed-content" CSP directive is obsolete (modern browsers auto-upgrade or block mixed content; use "upgrade-insecure-requests" if needed).',
  "navigate-to": 'The "navigate-to" CSP directive was removed from CSP3 and is not supported by browsers.',
  "plugin-types": 'The "plugin-types" CSP directive is obsolete and ignored by modern browsers.',
  "prefetch-src":
    'The "prefetch-src" CSP directive is deprecated and removed from Chromium; use "default-src" or "connect-src" instead.',
  "require-sri-for": 'The "require-sri-for" CSP directive was withdrawn and is not supported by browsers.',
};

/**
 * Source-list directives whose keyword tokens (`'self'`, `'none'`, `'unsafe-inline'`, etc.) MUST be single-quoted.
 */
const SOURCE_LIST_DIRECTIVES = new Set([
  "base-uri",
  "child-src",
  "connect-src",
  "default-src",
  "fenced-frame-src",
  "font-src",
  "form-action",
  "frame-ancestors",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "navigate-to",
  "object-src",
  "prefetch-src",
  "script-src",
  "script-src-attr",
  "script-src-elem",
  "style-src",
  "style-src-attr",
  "style-src-elem",
  "worker-src",
]);

const CSP_MUST_QUOTE_KEYWORDS = new Set([
  "inline-speculation-rules",
  "none",
  "report-sample",
  "self",
  "strict-dynamic",
  "unsafe-allow-redirects",
  "unsafe-eval",
  "unsafe-hashes",
  "unsafe-inline",
  "wasm-unsafe-eval",
]);

/**
 * Parse a single CSP policy string into directives (first directive wins per CSP3 §4.1)
 * and return any duplicate directive names encountered.
 *
 * @param {string} policy
 * @returns {{ directives: Record<string, string>, duplicates: string[] }}
 */
export function parseCSPDirectives(policy) {
  /** @type {Record<string, string>} */
  const directives = {};
  /** @type {string[]} */
  const duplicates = [];

  for (const rawDirective of policy.trim().split(/\s*;\s*/)) {
    const trimmed = rawDirective.trim();
    if (!trimmed) continue;
    const [key, ...value] = trimmed.split(/\s+/);
    const normalizedKey = key.toLowerCase();
    if (normalizedKey in directives) {
      if (!duplicates.includes(normalizedKey)) {
        duplicates.push(normalizedKey);
      }
      continue;
    }
    directives[normalizedKey] = value.join(" ");
  }

  return { directives, duplicates };
}

/**
 * Run shared CSP directive and source-expression syntax checks on a parsed policy.
 *
 * @param {Record<string, string>} directives
 * @param {{ checkUnknownDirectives?: boolean }} [options={}]
 * @returns {string[]}
 */
export function validateCSPDirectiveSyntax(directives, { checkUnknownDirectives = true } = {}) {
  /** @type {string[]} */
  const warnings = [];

  for (const [name, rawValue] of Object.entries(directives)) {
    if (checkUnknownDirectives && !KNOWN_CSP_DIRECTIVES.has(name)) {
      warnings.push(`Unrecognized CSP directive "${name}" (browsers will ignore it).`);
      continue;
    }

    if (name in DEPRECATED_CSP_DIRECTIVES) {
      warnings.push(DEPRECATED_CSP_DIRECTIVES[name]);
    }

    if (SOURCE_LIST_DIRECTIVES.has(name) && rawValue) {
      const tokens = rawValue.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        const lower = token.toLowerCase();
        if (CSP_MUST_QUOTE_KEYWORDS.has(lower)) {
          warnings.push(
            `CSP keyword "${lower}" in "${name}" must be enclosed in single quotes ('${lower}'); unquoted "${token}" is treated as a hostname.`,
          );
        } else if (
          (lower.startsWith("nonce-") ||
            lower.startsWith("sha256-") ||
            lower.startsWith("sha384-") ||
            lower.startsWith("sha512-")) &&
          !token.startsWith("'")
        ) {
          warnings.push(`CSP hash/nonce source "${token}" in "${name}" must be enclosed in single quotes.`);
        }
      }
    }
  }

  return warnings;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateCSP(element, adapter) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {any} */
  let payload = null;

  const httpEquiv = adapter.getAttribute(element, "http-equiv");
  const httpEquivLower = httpEquiv?.toLowerCase();

  if (httpEquivLower === "content-security-policy-report-only") {
    warnings.push("CSP Report-Only is forbidden in meta tags");
    return {
      ruleId: "no-meta-csp",
      warnings,
      payload,
    };
  }

  if (httpEquivLower === "content-security-policy") {
    warnings.push("meta CSP discouraged. See https://crbug.com/1458493.");
  }

  const content = adapter.getAttribute(element, "content");
  if (!content || !content.trim()) {
    warnings.push("Invalid CSP. The content attribute must be set.");
    return { ruleId: "no-meta-csp", warnings, payload };
  }

  const policies = splitCSPPolicies(content);
  if (policies.length === 0) {
    warnings.push("Invalid CSP. The content attribute must be set.");
    return { ruleId: "no-meta-csp", warnings, payload };
  }

  /** @type {Record<string, string>} */
  const mergedDirectives = {};
  let hasReportUri = false;
  let hasFrameAncestors = false;
  let hasSandbox = false;

  for (const policy of policies) {
    const { directives, duplicates } = parseCSPDirectives(policy);
    Object.assign(mergedDirectives, directives);

    for (const dup of duplicates) {
      warnings.push(`Duplicate CSP directive "${dup}" ignored; only the first occurrence takes effect.`);
    }

    warnings.push(...validateCSPDirectiveSyntax(directives));

    if ("report-uri" in directives) hasReportUri = true;
    if ("frame-ancestors" in directives) hasFrameAncestors = true;
    if ("sandbox" in directives) hasSandbox = true;
  }

  payload = { directives: mergedDirectives };

  if (hasReportUri) {
    warnings.push(
      "The report-uri directive is not supported. Use the Content-Security-Policy or Content-Security-Policy-Report-Only HTTP header instead.",
    );
  }
  if (hasFrameAncestors) {
    warnings.push(
      "The frame-ancestors directive is not supported. Use the Content-Security-Policy HTTP header instead.",
    );
  }
  if (hasSandbox) {
    warnings.push("The sandbox directive is not supported. Use the Content-Security-Policy HTTP header instead.");
  }

  return {
    ruleId: "no-meta-csp",
    warnings,
    payload,
  };
}
