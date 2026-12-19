/**
 * RFC 9111 / RFC 8246 / RFC 5861 Cache-Control response header parser and validator.
 *
 * @module lib/validations/cache-control
 */

/**
 * @typedef {"error" | "superseded" | "warning" | null} CacheControlDiagnostic
 *
 * @typedef {Object} CacheControlDirective
 * @property {string} raw - Exact directive substring from the header
 * @property {string} name - Lowercased directive name
 * @property {string | null} value - Unquoted directive value, or null when valueless
 * @property {number | null} seconds - Parsed delta-seconds value for numeric directives, or null
 * @property {boolean} quoted - Whether the directive value was quoted
 * @property {number} index - Zero-based directive index
 * @property {CacheControlDiagnostic} diagnostic - Diagnostic severity for this directive
 * @property {string | null} message - Per-directive validation warning, if any
 *
 * @typedef {Object} ParseCacheControlResult
 * @property {CacheControlDirective[]} directives
 *
 * @typedef {Object} ValidateCacheControlResult
 * @property {CacheControlDirective[]} directives
 * @property {string[]} warnings
 */

export const MAX_DELTA_SECONDS = 2147483648; // RFC 9111 §1.2.2 recommended upper bound (2^31)

/** @type {readonly string[]} */
export const KNOWN_CACHE_CONTROL_DIRECTIVES = Object.freeze([
  "public",
  "private",
  "max-age",
  "s-maxage",
  "immutable",
  "stale-while-revalidate",
  "stale-if-error",
  "no-cache",
  "no-store",
  "must-revalidate",
  "proxy-revalidate",
  "must-understand",
  "no-transform",
]);

const VALUELESS_DIRECTIVES = new Set([
  "public",
  "no-store",
  "immutable",
  "must-revalidate",
  "proxy-revalidate",
  "must-understand",
  "no-transform",
]);

const NUMERIC_DIRECTIVES = new Set(["max-age", "s-maxage", "stale-while-revalidate", "stale-if-error"]);
const LEGACY_IE_DIRECTIVES = new Set(["post-check", "pre-check"]);
const REQUEST_ONLY_DIRECTIVES = new Set(["min-fresh", "max-stale", "only-if-cached"]);

const listFmt = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

/**
 * Strict RFC 9111 §1.2.2 delta-seconds parser (`1*DIGIT`).
 *
 * @param {string | null | undefined} rawValue
 * @returns {number | null}
 */
export function parseDeltaSeconds(rawValue) {
  if (rawValue === null || rawValue === undefined) return null;
  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return MAX_DELTA_SECONDS;
  return Math.min(parsed, MAX_DELTA_SECONDS);
}

/**
 * Compute Levenshtein edit distance between two strings.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Find the closest known Cache-Control directive within edit distance 2.
 *
 * @param {string} name
 * @returns {string | null}
 */
function findClosestDirective(name) {
  let best = null;
  let bestDist = 3;
  for (const candidate of KNOWN_CACHE_CONTROL_DIRECTIVES) {
    const d = levenshtein(name, candidate);
    if (d < bestDist) {
      bestDist = d;
      best = candidate;
    }
  }
  return best;
}

/**
 * Validate a single parsed directive's syntax and semantics.
 *
 * @param {string} name
 * @param {string | null} value
 * @returns {{ diagnostic: CacheControlDiagnostic, seconds: number | null, message: string | null }}
 */
function validateSingleDirective(name, value) {
  const hasValue = value !== null;

  if (VALUELESS_DIRECTIVES.has(name)) {
    if (hasValue) {
      return {
        diagnostic: "error",
        seconds: null,
        message: `Invalid Cache-Control directive "${name}": ${name} does not take a value.`,
      };
    }
    return { diagnostic: null, seconds: null, message: null };
  }

  if (name === "private" || name === "no-cache") {
    if (hasValue && !value) {
      return {
        diagnostic: "error",
        seconds: null,
        message: `Invalid Cache-Control directive "${name}": when given a value, ${name} requires at least one header field name (for example, ${name}="Set-Cookie").`,
      };
    }
    return { diagnostic: null, seconds: null, message: null };
  }

  if (NUMERIC_DIRECTIVES.has(name)) {
    const seconds = parseDeltaSeconds(value);
    if (seconds === null) {
      return {
        diagnostic: "error",
        seconds: null,
        message: `Invalid Cache-Control directive "${name}": requires a non-negative integer number of seconds.`,
      };
    }
    return { diagnostic: null, seconds, message: null };
  }

  if (LEGACY_IE_DIRECTIVES.has(name)) {
    return {
      diagnostic: "error",
      seconds: null,
      message: `Obsolete Cache-Control directive "${name}": non-standard Internet Explorer 5 directive ignored by modern browsers and CDNs.`,
    };
  }

  if (REQUEST_ONLY_DIRECTIVES.has(name)) {
    return {
      diagnostic: "error",
      seconds: null,
      message: `Invalid response Cache-Control directive "${name}": request-only directive ignored in HTTP responses.`,
    };
  }

  const suggestion = findClosestDirective(name);
  if (suggestion) {
    return {
      diagnostic: "error",
      seconds: null,
      message: `Unrecognized Cache-Control directive "${name}". Did you mean "${suggestion}"?`,
    };
  }

  return {
    diagnostic: "error",
    seconds: null,
    message: `Unrecognized Cache-Control directive "${name}": not a standard RFC 9111 response directive.`,
  };
}

/**
 * Parse a `Cache-Control` response header value into directive tokens.
 *
 * @param {string} raw
 * @returns {ParseCacheControlResult}
 */
export function parseCacheControlHeader(raw) {
  const input = String(raw || "");
  /** @type {CacheControlDirective[]} */
  const directives = [];

  let i = 0;
  const len = input.length;
  while (i < len) {
    while (i < len && (input[i] === " " || input[i] === "\t" || input[i] === ",")) {
      i++;
    }
    if (i >= len) break;

    const start = i;
    let inQuotes = false;
    while (i < len) {
      const ch = input[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        i++;
      } else if (ch === "\\" && inQuotes && i + 1 < len) {
        i += 2;
      } else if (ch === "," && !inQuotes) {
        break;
      } else {
        i++;
      }
    }

    let end = i;
    while (end > start && (input[end - 1] === " " || input[end - 1] === "\t")) {
      end--;
    }

    const tokenRaw = input.slice(start, end);
    if (!tokenRaw) continue;

    const eqIdx = tokenRaw.indexOf("=");
    let name;
    /** @type {string | null} */
    let value = null;
    let quoted = false;

    if (eqIdx === -1) {
      name = tokenRaw.toLowerCase();
    } else {
      name = tokenRaw.slice(0, eqIdx).trim().toLowerCase();
      let v = tokenRaw.slice(eqIdx + 1).trim();
      if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
        quoted = true;
        v = v.slice(1, -1).replace(/\\(.)/g, "$1");
      }
      value = v;
    }

    const { diagnostic, seconds, message } = validateSingleDirective(name, value);
    directives.push({
      raw: tokenRaw,
      name,
      value,
      seconds,
      quoted,
      index: directives.length,
      diagnostic,
      message,
    });
  }

  return { directives };
}

/**
 * Analyze valid directives for cross-directive interactions, conflicts, and duplicates.
 *
 * @param {CacheControlDirective[]} directives
 */
function analyzeDirectives(directives) {
  /** @type {Map<string, CacheControlDirective[]>} */
  const groups = new Map();
  /** @type {Map<string, CacheControlDirective>} */
  const map = new Map();
  /** @type {Set<number>} */
  const duplicateIndices = new Set();

  for (const dir of directives) {
    if (dir.diagnostic === "error") continue;
    if (!groups.has(dir.name)) groups.set(dir.name, []);
    groups.get(dir.name)?.push(dir);
    if (!map.has(dir.name)) map.set(dir.name, dir);
  }

  /** @type {string[]} */
  const identicalDuplicates = [];
  /** @type {string[]} */
  const conflictingDuplicates = [];

  for (const [name, list] of groups.entries()) {
    if (list.length <= 1) continue;
    const isFieldQualifiedList =
      (name === "private" || name === "no-cache") && list.every((d) => d.value !== null && d.value !== "");
    if (isFieldQualifiedList) {
      /** @type {Set<string>} */
      const seenFields = new Set();
      let hasDupField = false;
      for (const d of list) {
        const key = String(d.value).toLowerCase();
        if (seenFields.has(key)) {
          duplicateIndices.add(d.index);
          hasDupField = true;
        } else {
          seenFields.add(key);
        }
      }
      if (hasDupField) identicalDuplicates.push(name);
      continue;
    }

    const normVals = list.map((d) =>
      d.seconds !== null ? String(d.seconds) : d.value === null ? "" : String(d.value).toLowerCase(),
    );
    const allSame = normVals.every((v) => v === normVals[0]);
    for (let k = 1; k < list.length; k++) {
      duplicateIndices.add(list[k].index);
    }
    if (allSame) identicalDuplicates.push(name);
    else conflictingDuplicates.push(name);
  }

  /** @param {string} name */
  const has = (name) => map.has(name);
  /** @param {string} name */
  const validSecs = (name) => {
    const d = map.get(name);
    return d && d.seconds !== null ? d.seconds : null;
  };

  const privateList = groups.get("private") || [];
  const hasBarePrivate = privateList.some((d) => d.value === null);

  const noCacheList = groups.get("no-cache") || [];
  const hasBareNoCache = noCacheList.some((d) => d.value === null);

  const hasMustUnderstandNoStore = has("must-understand") && has("no-store");
  const effectiveNoStore = has("no-store") && !has("must-understand");

  return {
    has,
    validSecs,
    hasBarePrivate,
    hasBareNoCache,
    hasMustUnderstandNoStore,
    effectiveNoStore,
    duplicateIndices,
    identicalDuplicates,
    conflictingDuplicates,
  };
}

/**
 * Parse and validate a `Cache-Control` response header value against RFC 9111, RFC 8246, and RFC 5861.
 *
 * @param {string} raw
 * @returns {ValidateCacheControlResult}
 */
export function validateCacheControlHeader(raw) {
  const { directives } = parseCacheControlHeader(raw);
  /** @type {string[]} */
  const warnings = [];

  if (directives.length === 0) {
    warnings.push("Empty Cache-Control header has no effect; remove it or specify caching directives.");
    return { directives, warnings };
  }

  for (const dir of directives) {
    if (dir.message) {
      warnings.push(dir.message);
    }
  }

  const {
    has,
    validSecs,
    hasBarePrivate,
    hasBareNoCache,
    effectiveNoStore,
    duplicateIndices,
    identicalDuplicates,
    conflictingDuplicates,
  } = analyzeDirectives(directives);

  const maxAge = validSecs("max-age");
  const sMaxAge = validSecs("s-maxage");
  const effectiveSMaxAge = hasBarePrivate ? null : sMaxAge;
  const swr = validSecs("stale-while-revalidate");
  const sie = validSecs("stale-if-error");
  const hasExplicitTtl = maxAge !== null || effectiveSMaxAge !== null;
  const hasPositiveFreshness = (maxAge !== null && maxAge > 0) || (effectiveSMaxAge !== null && effectiveSMaxAge > 0);
  const missingNoStoreForMustUnderstand = has("must-understand") && !has("no-store");

  const overriddenByNoStore = new Set([
    "public",
    "private",
    "max-age",
    "s-maxage",
    "immutable",
    "stale-while-revalidate",
    "stale-if-error",
    "no-cache",
    "must-revalidate",
    "proxy-revalidate",
  ]);
  const overriddenByPrivate = new Set(["public", "s-maxage", "proxy-revalidate"]);
  const overriddenByNoCache = new Set([
    "must-revalidate",
    "proxy-revalidate",
    "max-age",
    "s-maxage",
    "immutable",
    "stale-while-revalidate",
  ]);
  const staleOrRevalNeedsTtl = new Set([
    "stale-while-revalidate",
    "stale-if-error",
    "must-revalidate",
    "proxy-revalidate",
  ]);

  for (const dir of directives) {
    if (dir.diagnostic === "error") continue;
    if (duplicateIndices.has(dir.index)) {
      dir.diagnostic = "superseded";
    } else if (effectiveNoStore && overriddenByNoStore.has(dir.name)) {
      dir.diagnostic = "superseded";
    } else if (hasBarePrivate && overriddenByPrivate.has(dir.name)) {
      dir.diagnostic = "superseded";
    } else if (hasBareNoCache && overriddenByNoCache.has(dir.name)) {
      dir.diagnostic = "superseded";
    } else if (missingNoStoreForMustUnderstand && dir.name === "must-understand") {
      dir.diagnostic = "warning";
    } else if (!effectiveNoStore && !hasBareNoCache && dir.name === "immutable" && !hasPositiveFreshness) {
      dir.diagnostic = "warning";
    } else if (!effectiveNoStore && !hasBareNoCache && !hasExplicitTtl && staleOrRevalNeedsTtl.has(dir.name)) {
      dir.diagnostic = "warning";
    }
  }

  if (has("public") && hasBarePrivate) {
    warnings.push(
      "Conflicting Cache-Control directives: public and private contradict each other; private takes precedence.",
    );
  }

  if (effectiveNoStore) {
    /** @type {string[]} */
    const overridden = [];
    /** @type {string[]} */
    const redundant = [];
    if (has("public")) overridden.push("public");
    if (has("private")) redundant.push("private");
    if (maxAge !== null) {
      if (maxAge > 0) overridden.push("max-age");
      else redundant.push("max-age=0");
    }
    if (sMaxAge !== null) {
      if (sMaxAge > 0) overridden.push("s-maxage");
      else redundant.push("s-maxage=0");
    }
    if (has("immutable")) overridden.push("immutable");
    if (swr !== null) {
      if (swr > 0) overridden.push("stale-while-revalidate");
      else redundant.push("stale-while-revalidate=0");
    }
    if (sie !== null) {
      if (sie > 0) overridden.push("stale-if-error");
      else redundant.push("stale-if-error=0");
    }
    for (const d of ["no-cache", "must-revalidate", "proxy-revalidate"]) {
      if (has(d)) redundant.push(d);
    }

    if (overridden.length > 0 && redundant.length > 0) {
      warnings.push(
        `no-store prevents all storage, overriding ${listFmt.format(overridden)} and making ${listFmt.format(redundant)} redundant.`,
      );
    } else if (overridden.length > 0) {
      warnings.push(`no-store prevents all storage, overriding ${listFmt.format(overridden)}.`);
    } else if (redundant.length > 0) {
      warnings.push(`no-store prevents all storage, making ${listFmt.format(redundant)} redundant.`);
    }
  }

  if (hasBarePrivate && !effectiveNoStore) {
    const sharedOnly = ["s-maxage", "proxy-revalidate"].filter(has);
    if (sharedOnly.length > 0) {
      const verb = sharedOnly.length === 1 ? "has" : "have";
      warnings.push(`private forbids shared caches from storing, so ${listFmt.format(sharedOnly)} ${verb} no effect.`);
    }
  }

  if (hasBareNoCache && !effectiveNoStore) {
    /** @type {string[]} */
    const overriddenByNC = [];
    if (maxAge !== null && maxAge > 0) overriddenByNC.push("max-age");
    if (sMaxAge !== null && sMaxAge > 0 && !hasBarePrivate) overriddenByNC.push("s-maxage");
    if (has("immutable")) overriddenByNC.push("immutable");
    if (swr !== null && swr > 0) overriddenByNC.push("stale-while-revalidate");
    if (overriddenByNC.length > 0) {
      const verb = overriddenByNC.length === 1 ? "is" : "are";
      warnings.push(
        `no-cache forces revalidation on every request even while ${listFmt.format(overriddenByNC)} ${verb} set.`,
      );
    }

    /** @type {string[]} */
    const redundantWithNC = [];
    if (maxAge === 0) redundantWithNC.push("max-age=0");
    if (sMaxAge === 0 && !hasBarePrivate) redundantWithNC.push("s-maxage=0");
    if (swr === 0) redundantWithNC.push("stale-while-revalidate=0");
    if (has("must-revalidate")) redundantWithNC.push("must-revalidate");
    if (has("proxy-revalidate") && !hasBarePrivate) redundantWithNC.push("proxy-revalidate");
    if (redundantWithNC.length > 0) {
      warnings.push(
        `no-cache already forces revalidation on every request, making ${listFmt.format(redundantWithNC)} redundant.`,
      );
    }
  }

  if (missingNoStoreForMustUnderstand) {
    warnings.push(
      "must-understand should be paired with no-store so caches that do not recognize it will not store the response.",
    );
  }

  if (!effectiveNoStore && !hasBareNoCache) {
    if (has("immutable") && !hasPositiveFreshness) {
      /** @type {string[]} */
      const zeroTtls = [];
      if (maxAge === 0) zeroTtls.push("max-age=0");
      if (effectiveSMaxAge === 0) zeroTtls.push("s-maxage=0");
      if (zeroTtls.length > 0) {
        warnings.push(
          `immutable only applies while a response is fresh, so it has no effect with ${listFmt.format(zeroTtls)}.`,
        );
      } else {
        warnings.push("immutable only applies while a response is fresh; pair it with a positive max-age or s-maxage.");
      }
    }

    if (!hasExplicitTtl) {
      /** @type {string[]} */
      const needsTtl = [];
      if (swr !== null) needsTtl.push("stale-while-revalidate");
      if (sie !== null) needsTtl.push("stale-if-error");
      if (has("must-revalidate")) needsTtl.push("must-revalidate");
      if (has("proxy-revalidate") && !hasBarePrivate) needsTtl.push("proxy-revalidate");
      if (needsTtl.length > 0) {
        const verb = needsTtl.length === 1 ? "only takes" : "only take";
        warnings.push(
          `${listFmt.format(needsTtl)} ${verb} effect once a response becomes stale; pair with max-age or s-maxage instead of relying on heuristic freshness.`,
        );
      }
    }
  }

  if (conflictingDuplicates.length > 0) {
    const verb = conflictingDuplicates.length === 1 ? "appears" : "appear";
    warnings.push(
      `${listFmt.format(conflictingDuplicates)} ${verb} more than once with conflicting values; caches handle duplicates inconsistently.`,
    );
  }

  if (identicalDuplicates.length > 0) {
    const verb = identicalDuplicates.length === 1 ? "appears" : "appear";
    warnings.push(`${listFmt.format(identicalDuplicates)} ${verb} more than once; duplicates are redundant.`);
  }

  return { directives, warnings };
}
