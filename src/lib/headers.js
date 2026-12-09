/**
 * HTTP header normalization and spec-compliant header value parsers
 * (RFC 8288 Link, RFC 8941 Structured Fields, CSP3 policy lists, Content-Type, Origin-Trial).
 *
 * @module lib/headers
 */

/**
 * Accepted input shapes for HTTP response headers.
 * Compatible with Fetch `Headers`, `[name, value][]` / `Map` iterables,
 * and plain objects including Node's `http.IncomingHttpHeaders`.
 *
 * @typedef {Headers | Iterable<[string, string]> | Record<string, string | string[] | undefined>} HeadersInput
 */

/**
 * Normalized header map: lowercase header names mapped to arrays of raw header string values.
 *
 * @typedef {Record<string, string[]>} NormalizedHeaders
 */

/**
 * Parsed RFC 8288 Link header entry.
 *
 * @typedef {Object} ParsedLinkEntry
 * @property {string} raw
 * @property {string | null} url
 * @property {Record<string, string | true>} params
 * @property {string[]} rels
 * @property {boolean} valid
 * @property {string} [error]
 */

/**
 * Parsed RFC 8941 Structured Field list item (string or token).
 *
 * @typedef {Object} StructuredListItem
 * @property {'string' | 'token' | 'invalid'} type
 * @property {string} value
 * @property {string} raw
 * @property {string} [error]
 */

/**
 * Parsed Origin-Trial token entry from an HTTP header.
 *
 * @typedef {Object} ParsedOriginTrialEntry
 * @property {string} raw
 * @property {string | null} token
 * @property {boolean} valid
 * @property {string} [error]
 */

/**
 * Parsed HTTP Content-Type header.
 *
 * @typedef {Object} ParsedContentType
 * @property {string | null} mediaType
 * @property {string | null} charset
 * @property {boolean} hasCharsetParam
 * @property {boolean} valid
 * @property {string} [error]
 */

/**
 * RFC 9110 token (`1*tchar`).
 */
const HTTP_TOKEN_PATTERN = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;

/**
 * RFC 8941 `sf-token`: starts with ALPHA or `*`, followed by `tchar`, `:`, or `/`.
 */
const SF_TOKEN_PATTERN = /^[A-Za-z*][A-Za-z0-9!#$%&'*+\-.^_`|~:/]*$/;

/**
 * RFC 8941 `sf-key` for parameter keys: `( lcalpha / "*" ) *( lcalpha / DIGIT / "_" / "-" / "." / "*" )`.
 */
const SF_KEY_PATTERN = /^[a-z*][a-z0-9_\-.*]*$/;

/**
 * RFC 8187 `ext-value` (`charset "'" [ language ] "'" value-chars`) for extended HTTP parameters like `title*`.
 */
const EXT_VALUE_PATTERN = /^[A-Za-z0-9!#$%&+\-^_`{}~]+'[A-Za-z0-9\-]*'(?:%[0-9A-Fa-f]{2}|[A-Za-z0-9!#$&+\-.^_`|~])*$/;

/**
 * Normalize any supported HeadersInput into a lowercase-keyed map of string arrays.
 * Does not split comma-joined values generically; header-specific parsers split
 * each string according to the header's own grammar.
 *
 * @param {HeadersInput | null | undefined} headers
 * @returns {NormalizedHeaders}
 */
export function normalizeHeaders(headers) {
  /** @type {NormalizedHeaders} */
  const normalized = {};
  if (!headers) {
    return normalized;
  }

  /**
   * @param {string} name
   * @param {string} value
   */
  const addEntry = (name, value) => {
    const key = String(name).trim().toLowerCase();
    if (!key) return;
    if (!normalized[key]) {
      normalized[key] = [];
    }
    normalized[key].push(String(value));
  };

  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    for (const [name, value] of headers.entries()) {
      addEntry(name, value);
    }
    return normalized;
  }

  if (typeof (/** @type {any} */ (headers)[Symbol.iterator]) === "function" && typeof headers !== "string") {
    for (const entry of /** @type {Iterable<[string, string]>} */ (headers)) {
      if (Array.isArray(entry) && entry.length >= 2 && entry[0] != null && entry[1] != null) {
        addEntry(entry[0], entry[1]);
      }
    }
    return normalized;
  }

  if (typeof headers === "object") {
    for (const [name, value] of Object.entries(headers)) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) {
        for (const v of value) {
          if (v !== undefined && v !== null) {
            addEntry(name, v);
          }
        }
      } else {
        addEntry(name, value);
      }
    }
  }

  return normalized;
}

/**
 * Split a comma-separated list while respecting quoted strings (with backslash escapes)
 * and optionally angle-bracketed URI references (`<...>`).
 *
 * When `respectAngleBrackets` is true, `<` only enters URI mode at the start of an item,
 * and illegal URI characters (whitespace or nested `<`) exit URI mode so an unclosed `<`
 * cannot swallow subsequent comma-separated Link entries.
 *
 * @param {string} value
 * @param {{ respectAngleBrackets?: boolean, preserveEmpty?: boolean }} [options={}]
 * @returns {string[]}
 */
export function splitHeaderList(value, { respectAngleBrackets = false, preserveEmpty = false } = {}) {
  if (!preserveEmpty && !value.trim()) {
    return [];
  }
  if (preserveEmpty && !value.trim()) {
    return [""];
  }

  /** @type {string[]} */
  const parts = [];
  let current = "";
  let inQuotes = false;
  let inAngleBrackets = false;
  let escaped = false;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];

    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }

    if (inQuotes) {
      current += ch;
      if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }

    if (respectAngleBrackets && inAngleBrackets) {
      if (ch === ">") {
        inAngleBrackets = false;
        current += ch;
        continue;
      }
      // Whitespace or nested '<' is illegal inside <URI-Reference>; exit angle-bracket mode
      // so an unclosed '<' does not consume subsequent comma-delimited Link entries.
      if (/\s/.test(ch) || ch === "<") {
        inAngleBrackets = false;
      } else {
        current += ch;
        continue;
      }
    }

    if (ch === '"') {
      inQuotes = true;
      current += ch;
    } else if (respectAngleBrackets && ch === "<" && current.trim() === "") {
      inAngleBrackets = true;
      current += ch;
    } else if (ch === ",") {
      const trimmed = current.trim();
      if (preserveEmpty || trimmed) {
        parts.push(trimmed);
      }
      current = "";
    } else {
      current += ch;
    }
  }

  const trimmed = current.trim();
  if (preserveEmpty || trimmed) {
    parts.push(trimmed);
  }

  return parts;
}

/**
 * Unwrap a double-quoted string (`"..."`).
 * - When `strictAscii` is true (RFC 8941 `sf-string`), requires printable ASCII (`%x20-7E`)
 *   and allows only `\"` and `\\` escape sequences.
 * - When `strictAscii` is false (RFC 9110 §5.6.4 HTTP `quoted-string`), allows `quoted-pair`
 *   escapes for HTAB, SP, VCHAR (`%x21-7E`), and `obs-text` (`%x80-FF`).
 *
 * @param {string} raw
 * @param {{ strictAscii?: boolean }} [options={}]
 * @returns {{ valid: boolean, value: string, error?: string }}
 */
export function parseQuotedString(raw, { strictAscii = false } = {}) {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) {
    return { valid: false, value: "", error: "Unterminated or malformed quoted string." };
  }

  let out = "";
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    const code = ch.charCodeAt(0);
    if (strictAscii && (code < 0x20 || code > 0x7e)) {
      return { valid: false, value: "", error: "Invalid non-ASCII or control character in structured string." };
    }
    if (!strictAscii && code !== 0x09 && (code < 0x20 || code === 0x7f)) {
      return { valid: false, value: "", error: "Invalid control character in quoted string." };
    }
    if (ch === "\\") {
      if (i + 1 >= raw.length - 1) {
        return { valid: false, value: "", error: "Trailing backslash in quoted string." };
      }
      const next = raw[++i];
      const nextCode = next.charCodeAt(0);
      if (strictAscii) {
        if (next !== '"' && next !== "\\") {
          return { valid: false, value: "", error: `Invalid escape sequence "\\${next}" in quoted string.` };
        }
      } else if (nextCode !== 0x09 && (nextCode < 0x20 || nextCode === 0x7f)) {
        return { valid: false, value: "", error: "Invalid escaped control character in quoted string." };
      }
      out += next;
    } else if (ch === '"') {
      return { valid: false, value: "", error: "Unescaped quote inside quoted string." };
    } else {
      out += ch;
    }
  }

  return { valid: true, value: out };
}

/**
 * Split a parameter string into `;`-delimited tokens outside double quotes.
 *
 * @param {string} paramStr
 * @param {{ preserveEmpty?: boolean }} [options={}]
 * @returns {string[]}
 */
function splitSemicolonParams(paramStr, { preserveEmpty = false } = {}) {
  /** @type {string[]} */
  const parts = [];
  let current = "";
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < paramStr.length; i++) {
    const ch = paramStr[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (inQuotes) {
      current += ch;
      if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      current += ch;
    } else if (ch === ";") {
      const trimmed = current.trim();
      if (preserveEmpty || trimmed) parts.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }

  const trimmed = current.trim();
  if (preserveEmpty || trimmed) parts.push(trimmed);
  return parts;
}

/**
 * Parse an RFC 8288 Link header value (which may contain multiple comma-separated links).
 *
 * @param {string} headerValue
 * @returns {ParsedLinkEntry[]}
 */
export function parseLinkHeader(headerValue) {
  const entries = splitHeaderList(headerValue, { respectAngleBrackets: true, preserveEmpty: true });
  return entries.map((raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        raw: trimmed,
        url: null,
        params: {},
        rels: [],
        valid: false,
        error: "Empty Link header entry (check for empty value or trailing comma).",
      };
    }

    if (!trimmed.startsWith("<")) {
      return {
        raw: trimmed,
        url: null,
        params: {},
        rels: [],
        valid: false,
        error: "Link header entry must start with a URI reference enclosed in angle brackets (<...>).",
      };
    }

    const closeIdx = trimmed.indexOf(">");
    if (closeIdx === -1) {
      return {
        raw: trimmed,
        url: null,
        params: {},
        rels: [],
        valid: false,
        error: "Link header URI reference is missing a closing '>'.",
      };
    }

    const rawUriSlice = trimmed.slice(1, closeIdx);
    const url = rawUriSlice.trim();
    if (!url) {
      return {
        raw: trimmed,
        url: null,
        params: {},
        rels: [],
        valid: false,
        error: "Link header URI reference is empty.",
      };
    }
    if (/\s|[<>]/.test(url)) {
      return {
        raw: trimmed,
        url: null,
        params: {},
        rels: [],
        valid: false,
        error: `Invalid characters in Link header URI reference "<${rawUriSlice}>".`,
      };
    }

    const rest = trimmed.slice(closeIdx + 1).trim();
    if (rest && !rest.startsWith(";")) {
      return {
        raw: trimmed,
        url,
        params: {},
        rels: [],
        valid: false,
        error: "Link header parameters must be separated from the URI reference by ';'.",
      };
    }

    /** @type {Record<string, string | true>} */
    const params = {};
    const paramParts = rest ? splitSemicolonParams(rest.slice(1)) : [];

    for (const part of paramParts) {
      const eqIdx = part.indexOf("=");
      if (eqIdx === -1) {
        const key = part.trim().toLowerCase();
        if (!HTTP_TOKEN_PATTERN.test(key)) {
          return {
            raw: trimmed,
            url,
            params,
            rels: [],
            valid: false,
            error: `Malformed Link header parameter "${part}".`,
          };
        }
        if (!(key in params)) {
          params[key] = true;
        }
        continue;
      }

      const key = part.slice(0, eqIdx).trim().toLowerCase();
      let val = part.slice(eqIdx + 1).trim();
      if (!key || !HTTP_TOKEN_PATTERN.test(key) || !val) {
        return {
          raw: trimmed,
          url,
          params,
          rels: [],
          valid: false,
          error: `Malformed Link header parameter "${part}".`,
        };
      }

      if (val.startsWith('"')) {
        const unquoted = parseQuotedString(val);
        if (!unquoted.valid) {
          return {
            raw: trimmed,
            url,
            params,
            rels: [],
            valid: false,
            error: `Malformed quoted value for Link parameter "${key}": ${unquoted.error}`,
          };
        }
        val = unquoted.value;
      } else if (key.endsWith("*") && EXT_VALUE_PATTERN.test(val)) {
        // RFC 8187 ext-value (e.g. title*=UTF-8''hello%20world)
      } else if (val.startsWith("'") || /["'\s,;]/.test(val)) {
        return {
          raw: trimmed,
          url,
          params,
          rels: [],
          valid: false,
          error: `Malformed Link parameter "${key}=${val}": non-token values must use double quotes.`,
        };
      }

      // First occurrence of rel/as/type wins per RFC 8288 §3.2 / §3.3
      if (!(key in params)) {
        params[key] = val;
      }
    }

    if (!("rel" in params) || typeof params.rel !== "string" || !params.rel.trim()) {
      return {
        raw: trimmed,
        url,
        params,
        rels: [],
        valid: false,
        error: 'Link header entry is missing a valid "rel" parameter (required by RFC 8288).',
      };
    }

    const rels = params.rel.trim().toLowerCase().split(/\s+/).filter(Boolean);

    return {
      raw: trimmed,
      url,
      params,
      rels,
      valid: true,
    };
  });
}

/**
 * Split a CSP3 serialized policy list on commas (CSP3 §2.2.1).
 *
 * @param {string} headerValue
 * @returns {string[]}
 */
export function splitCSPPolicies(headerValue) {
  return headerValue
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Validate optional RFC 8941 item parameters (`;key` or `;key=bare-item`).
 *
 * @param {string} trailing
 * @returns {{ valid: boolean, error?: string }}
 */
function validateSfParameters(trailing) {
  if (!trailing) return { valid: true };
  if (!trailing.startsWith(";")) {
    return { valid: false, error: `Unexpected characters "${trailing}".` };
  }
  const parts = splitSemicolonParams(trailing.slice(1), { preserveEmpty: true });
  for (const part of parts) {
    if (!part) {
      return { valid: false, error: "Empty structured field parameter after ';'." };
    }
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      if (!SF_KEY_PATTERN.test(part)) {
        return { valid: false, error: `Invalid structured field parameter key "${part}".` };
      }
      continue;
    }
    const key = part.slice(0, eqIdx);
    const val = part.slice(eqIdx + 1);
    if (!SF_KEY_PATTERN.test(key) || !val) {
      return { valid: false, error: `Invalid structured field parameter "${part}".` };
    }
    if (val.startsWith('"')) {
      const parsed = parseQuotedString(val, { strictAscii: true });
      if (!parsed.valid) {
        return { valid: false, error: parsed.error };
      }
    } else if (val === "?0" || val === "?1") {
      // RFC 8941 boolean
    } else if (/^-?\d+(?:\.\d+)?$/.test(val)) {
      // RFC 8941 integer / decimal
    } else if (!SF_TOKEN_PATTERN.test(val)) {
      return { valid: false, error: `Invalid structured field parameter value "${val}".` };
    }
  }
  return { valid: true };
}

/**
 * Parse an RFC 8941 Structured Field list of strings or tokens.
 * Rejects empty headers, trailing/consecutive commas, non-ASCII string characters,
 * and malformed `;parameters`.
 *
 * @param {string} headerValue
 * @param {{ tokenMode?: 'sf-token' | 'http-token' }} [options={}]
 * @returns {StructuredListItem[]}
 */
export function parseStructuredFieldList(headerValue, { tokenMode = "sf-token" } = {}) {
  if (!headerValue.trim()) {
    return [
      {
        type: "invalid",
        value: "",
        raw: headerValue,
        error: "Structured field list must not be empty.",
      },
    ];
  }

  const tokenRegex = tokenMode === "http-token" ? HTTP_TOKEN_PATTERN : SF_TOKEN_PATTERN;
  const rawItems = splitHeaderList(headerValue, { preserveEmpty: true });

  return rawItems.map((raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        type: "invalid",
        value: "",
        raw,
        error: "Empty list item (trailing or consecutive comma).",
      };
    }

    if (trimmed.startsWith('"')) {
      let endQuote = -1;
      let escaped = false;
      for (let i = 1; i < trimmed.length; i++) {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (trimmed[i] === "\\") {
          escaped = true;
          continue;
        }
        if (trimmed[i] === '"') {
          endQuote = i;
          break;
        }
      }

      if (endQuote === -1) {
        return {
          type: "invalid",
          value: "",
          raw: trimmed,
          error: "Unterminated quoted string.",
        };
      }

      const trailing = trimmed.slice(endQuote + 1).trim();
      const paramCheck = validateSfParameters(trailing);
      if (!paramCheck.valid) {
        return {
          type: "invalid",
          value: "",
          raw: trimmed,
          error: paramCheck.error,
        };
      }

      const parsed = parseQuotedString(trimmed.slice(0, endQuote + 1), { strictAscii: true });
      if (!parsed.valid) {
        return {
          type: "invalid",
          value: "",
          raw: trimmed,
          error: parsed.error,
        };
      }

      return {
        type: "string",
        value: parsed.value,
        raw: trimmed,
      };
    }

    const semiIdx = trimmed.indexOf(";");
    const bare = (semiIdx === -1 ? trimmed : trimmed.slice(0, semiIdx)).trim();
    const trailing = semiIdx === -1 ? "" : trimmed.slice(semiIdx).trim();

    if (tokenRegex.test(bare)) {
      const paramCheck = validateSfParameters(trailing);
      if (!paramCheck.valid) {
        return {
          type: "invalid",
          value: bare,
          raw: trimmed,
          error: paramCheck.error,
        };
      }
      return {
        type: "token",
        value: bare,
        raw: trimmed,
      };
    }

    return {
      type: "invalid",
      value: bare,
      raw: trimmed,
      error: `Invalid structured field item "${trimmed}".`,
    };
  });
}

/**
 * Parse an Origin-Trial HTTP header value into individual Base64 tokens.
 * Supports both RFC 8941 double-quoted strings and unquoted comma-separated tokens.
 *
 * @param {string} headerValue
 * @returns {ParsedOriginTrialEntry[]}
 */
export function parseOriginTrialHeader(headerValue) {
  const items = splitHeaderList(headerValue, { preserveEmpty: true });
  return items.map((raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        raw,
        token: null,
        valid: false,
        error: "Empty Origin-Trial token entry.",
      };
    }
    if (trimmed.startsWith('"')) {
      const parsed = parseQuotedString(trimmed, { strictAscii: true });
      if (!parsed.valid) {
        return {
          raw: trimmed,
          token: null,
          valid: false,
          error: parsed.error,
        };
      }
      return {
        raw: trimmed,
        token: parsed.value.trim(),
        valid: Boolean(parsed.value.trim()),
        ...(parsed.value.trim() ? {} : { error: "Empty quoted Origin-Trial token." }),
      };
    }
    return {
      raw: trimmed,
      token: trimmed,
      valid: true,
    };
  });
}

/**
 * Parse an HTTP Content-Type header value (or `<meta http-equiv="content-type">` when `allowSingleQuotes` is true).
 *
 * @param {string} headerValue
 * @param {{ allowSingleQuotes?: boolean }} [options={}]
 * @returns {ParsedContentType}
 */
export function parseContentTypeHeader(headerValue, { allowSingleQuotes = false } = {}) {
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return { mediaType: null, charset: null, hasCharsetParam: false, valid: false };
  }

  const parts = splitSemicolonParams(trimmed);
  const mediaType = parts[0]?.trim().toLowerCase() || null;
  if (!mediaType || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mediaType)) {
    return { mediaType, charset: null, hasCharsetParam: false, valid: false };
  }

  let charset = null;
  let hasCharsetParam = false;

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      return {
        mediaType,
        charset: null,
        hasCharsetParam,
        valid: false,
        error: `Malformed Content-Type parameter "${part}".`,
      };
    }
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key || !HTTP_TOKEN_PATTERN.test(key)) {
      return {
        mediaType,
        charset: null,
        hasCharsetParam,
        valid: false,
        error: `Malformed Content-Type parameter "${part}".`,
      };
    }

    if (key === "charset") {
      hasCharsetParam = true;
      if (rawVal.startsWith('"')) {
        const parsed = parseQuotedString(rawVal);
        if (!parsed.valid) {
          return {
            mediaType,
            charset: rawVal,
            hasCharsetParam: true,
            valid: false,
            error: `Malformed quoted charset parameter: ${parsed.error}`,
          };
        }
        charset = parsed.value.trim() || null;
      } else if (rawVal.startsWith("'")) {
        if (!allowSingleQuotes || !rawVal.endsWith("'") || rawVal.length < 2) {
          return {
            mediaType,
            charset: rawVal,
            hasCharsetParam: true,
            valid: false,
            error: "Single-quoted charset values are not valid in HTTP Content-Type headers.",
          };
        }
        charset = rawVal.slice(1, -1).trim() || null;
      } else if (!rawVal || /["'\s,;]/.test(rawVal)) {
        return {
          mediaType,
          charset: rawVal || null,
          hasCharsetParam: true,
          valid: false,
          error: `Malformed charset value "${rawVal}".`,
        };
      } else {
        charset = rawVal;
      }
      break;
    }
  }

  return {
    mediaType,
    charset,
    hasCharsetParam,
    valid: true,
  };
}
