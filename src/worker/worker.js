/**
 * Cloudflare worker script for Capo.js:
 *
 * - Proxies requests ONLY from allowed origins using CORS.
 * - Accepts a POST request to `/api/auth` (or `/auth`) with `{ code, redirect_uri }` to exchange GitHub OAuth codes for access tokens.
 * - Accepts a `url` GET parameter on `/api` to proxy HTML text responses from target sites.
 */

const ALLOWED_ORIGINS = new Set([
  "https://capo.rviscomi.dev",
  "https://rviscomi.github.io",
  "https://dash.cloudflare.com",
]);

const ALLOWED_AUTH_ORIGINS = new Set(["https://capo.rviscomi.dev", "https://rviscomi.github.io"]);

/**
 * Check whether an origin is a local HTTP development server (`localhost` or `127.0.0.1` on any port).
 * @param {string} origin
 * @returns {boolean}
 */
function isLocalDevOrigin(origin) {
  if (!origin || origin === "null") {
    return false;
  }
  try {
    const parsed = new URL(origin);
    return (
      parsed.origin === origin &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/**
 * @param {string} origin
 * @returns {boolean}
 */
function isAllowedOrigin(origin) {
  return ALLOWED_ORIGINS.has(origin) || isLocalDevOrigin(origin);
}

/**
 * @param {string} origin
 * @returns {boolean}
 */
function isAllowedAuthOrigin(origin) {
  return ALLOWED_AUTH_ORIGINS.has(origin) || isLocalDevOrigin(origin);
}

const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const FETCH_TIMEOUT_MS = 10_000;

/**
 * Check whether an IPv4 address is private, loopback, link-local, or otherwise non-public.
 * @param {string} host
 * @returns {boolean}
 */
function isPrivateIPv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d+$/.test(p))) {
    return false;
  }
  const [a, b, c] = parts.map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/**
 * Check whether an IPv6 host (with or without brackets) is non-public.
 * Only Global Unicast Addresses (2000::/3) outside special-purpose IETF/documentation/6to4
 * ranges (2001:0000::/23, 2001:db8::/32, 2002::/16) are treated as public.
 * @param {string} host
 * @returns {boolean}
 */
function isPrivateIPv6(host) {
  if (!host.includes(":")) {
    return false;
  }
  const normalized = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!/^[23][0-9a-f]{3}:/.test(normalized)) {
    return true;
  }
  if (
    normalized.startsWith("2001::") ||
    /^2001:(?:0|[1-9a-f]|[1-9a-f][0-9a-f]|1[0-9a-f]{2}):/.test(normalized) ||
    normalized === "2001:db8::" ||
    normalized.startsWith("2001:db8:") ||
    normalized.startsWith("2002:")
  ) {
    return true;
  }
  return false;
}

/**
 * Validate a target proxy URL against SSRF / scheme / private-host rules.
 * @param {string} rawUrl
 * @returns {URL | null}
 */
function validateTargetUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    isPrivateIPv4(hostname) ||
    isPrivateIPv6(hostname)
  ) {
    return null;
  }

  return parsed;
}

const WORKER_RAWTEXT_TAGS = new Set(["script", "style", "title", "textarea", "xmp"]);
const MAX_TRACKED_TAG_NAME_LEN = 12;

/**
 * @param {string} ch
 * @returns {boolean}
 */
function isWorkerTagWhitespace(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

/**
 * @param {number} code
 * @returns {boolean}
 */
function isWorkerAsciiAlpha(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Locate the end of an HTML comment (`-->` or `--!>` per WHATWG §13.2.5.52) starting at `from`.
 * Returns the index immediately after `>`, or `-1` if not yet closed.
 *
 * @param {string} html
 * @param {number} from
 * @returns {number}
 */
function findWorkerCommentEnd(html, from) {
  const len = html.length;
  let searchFrom = from;
  while (searchFrom < len) {
    const idx = html.indexOf("--", searchFrom);
    if (idx === -1) return -1;
    if (idx + 2 < len && html[idx + 2] === ">") {
      return idx + 3;
    }
    if (idx + 3 < len && html[idx + 2] === "!" && html[idx + 3] === ">") {
      return idx + 4;
    }
    searchFrom = idx + 1;
  }
  return -1;
}

/**
 * @typedef {Object} HeadScannerState
 * @property {string[]} completed
 * @property {string} buf
 * @property {"data" | "comment" | "decl" | "tagName" | "tagAttr" | "raw"} mode
 * @property {number} templateDepth
 * @property {string} rawTag
 * @property {boolean} closingRaw
 * @property {boolean} tagIsClose
 * @property {string} tagName
 * @property {number} tagAttrState
 * @property {string} quoteChar
 */

/**
 * @returns {HeadScannerState}
 */
function createHeadScannerState() {
  return {
    completed: [],
    buf: "",
    mode: "data",
    templateDepth: 0,
    rawTag: "",
    closingRaw: false,
    tagIsClose: false,
    tagName: "",
    tagAttrState: 0,
    quoteChar: "",
  };
}

/**
 * Flush `count` already-scanned characters from `state.buf` into `state.completed`
 * so `state.buf` stays bounded and avoids quadratic V8 ConsString flattening or
 * repeated tag rescanning across chunks.
 *
 * @param {HeadScannerState} state
 * @param {number} count
 */
function flushHeadScannerPrefix(state, count) {
  if (count > 0) {
    state.completed.push(state.buf.slice(0, count));
    state.buf = state.buf.slice(count);
  }
}

/**
 * Advance through an open tag's attribute list (or closing tag tail) using persisted
 * WHATWG attribute state (`state.tagAttrState`, `state.quoteChar`) so a multi-megabyte
 * unclosed tag is never rescanned from its start.
 *
 * @param {HeadScannerState} state
 * @param {number} startPos
 * @returns {number} - Index in `state.buf` immediately after `>`, or `-1` if still open
 */
function consumeWorkerTagAttrs(state, startPos) {
  const html = state.buf;
  const len = html.length;
  let i = startPos;

  while (i < len) {
    if (state.quoteChar) {
      const closeQuote = html.indexOf(state.quoteChar, i);
      if (closeQuote === -1) {
        flushHeadScannerPrefix(state, len);
        return -1;
      }
      state.quoteChar = "";
      state.tagAttrState = 0;
      i = closeQuote + 1;
      continue;
    }

    const ch = html[i];
    const attrState = state.tagAttrState;
    if (attrState === 0) {
      if (ch === ">") return i + 1;
      if (!isWorkerTagWhitespace(ch) && ch !== "/") state.tagAttrState = 1;
    } else if (attrState === 1) {
      if (ch === ">") return i + 1;
      if (ch === "=") state.tagAttrState = 3;
      else if (isWorkerTagWhitespace(ch) || ch === "/") state.tagAttrState = 2;
    } else if (attrState === 2) {
      if (ch === ">") return i + 1;
      if (ch === "=") state.tagAttrState = 3;
      else if (!isWorkerTagWhitespace(ch) && ch !== "/") state.tagAttrState = 1;
    } else if (attrState === 3) {
      if (ch === ">") return i + 1;
      if (ch === '"' || ch === "'") {
        state.quoteChar = ch;
      } else if (!isWorkerTagWhitespace(ch)) {
        state.tagAttrState = 4;
      }
    } else {
      if (ch === ">") return i + 1;
      if (isWorkerTagWhitespace(ch)) state.tagAttrState = 0;
    }
    i++;
  }

  flushHeadScannerPrefix(state, len);
  return -1;
}

/**
 * Advance through an open rawtext/RCDATA block (`<script>`, `<style>`, `<title>`, etc.)
 * starting at index `startPos` in `state.buf` until its matching closing tag is complete.
 *
 * @param {HeadScannerState} state
 * @param {number} startPos
 * @param {boolean} isFinal
 * @returns {number} - Index in `state.buf` right after the closing tag, or `-1` if still open
 */
function consumeWorkerRawText(state, startPos, isFinal) {
  const html = state.buf;
  const len = html.length;
  const tagLower = state.rawTag;
  const nameLen = tagLower.length;
  let searchFrom = startPos;

  while (searchFrom < len) {
    const closeStart = html.indexOf("</", searchFrom);
    if (closeStart === -1) {
      flushHeadScannerPrefix(state, isFinal ? len : Math.max(searchFrom, len - 1));
      return -1;
    }
    const nameStart = closeStart + 2;
    const afterName = nameStart + nameLen;
    if (afterName >= len) {
      flushHeadScannerPrefix(state, isFinal ? len : closeStart);
      return -1;
    }
    if (html.slice(nameStart, afterName).toLowerCase() === tagLower) {
      const boundary = html[afterName];
      if (boundary === ">") {
        state.rawTag = "";
        state.mode = "data";
        return afterName + 1;
      }
      if (boundary === "/" || isWorkerTagWhitespace(boundary)) {
        state.mode = "tagAttr";
        state.closingRaw = true;
        state.tagAttrState = 0;
        state.quoteChar = "";
        const closeEnd = consumeWorkerTagAttrs(state, afterName);
        if (closeEnd === -1) {
          return -1;
        }
        state.closingRaw = false;
        state.rawTag = "";
        state.mode = "data";
        return closeEnd;
      }
    }
    searchFrom = nameStart;
  }

  flushHeadScannerPrefix(state, len);
  return -1;
}

/**
 * Complete a fully-scanned non-raw-closing tag at index `openEnd` in `state.buf`.
 * Returns the truncated HTML document if `</head>` closed at top level, `null` to
 * stop (waiting for more input inside a rawtext block), or a non-negative next `pos`.
 *
 * @param {HeadScannerState} state
 * @param {number} openEnd
 * @param {boolean} isFinal
 * @returns {{ truncated?: string, nextPos: number }}
 */
function finishWorkerTag(state, openEnd, isFinal) {
  const tagLower = state.tagName;
  const isClose = state.tagIsClose;
  state.tagName = "";
  state.mode = "data";

  if (!isClose && WORKER_RAWTEXT_TAGS.has(tagLower)) {
    state.mode = "raw";
    state.rawTag = tagLower;
    const rawEnd = consumeWorkerRawText(state, openEnd, isFinal);
    return { nextPos: rawEnd };
  }

  if (tagLower === "template") {
    if (isClose) {
      if (state.templateDepth > 0) state.templateDepth--;
    } else {
      state.templateDepth++;
    }
    return { nextPos: openEnd };
  }

  if (isClose && tagLower === "head" && state.templateDepth === 0) {
    state.completed.push(state.buf.slice(0, openEnd), "<body></body></html>");
    state.buf = "";
    return { truncated: state.completed.join(""), nextPos: -1 };
  }

  return { nextPos: openEnd };
}

/**
 * Append `chunk` and incrementally scan for a complete closing `</head>` tag (outside comments,
 * rawtext/RCDATA elements, `<template>`, and quoted attribute values) in strict O(N) time
 * across arbitrary chunk boundaries.
 *
 * @param {HeadScannerState} state
 * @param {string} chunk
 * @param {boolean} isFinal
 * @returns {string | null}
 */
function advanceHeadCloseScanner(state, chunk, isFinal) {
  if (chunk) {
    state.buf += chunk;
  }

  let pos = 0;

  if (state.mode === "comment") {
    const commentEnd = findWorkerCommentEnd(state.buf, 0);
    if (commentEnd === -1) {
      flushHeadScannerPrefix(state, isFinal ? state.buf.length : Math.max(0, state.buf.length - 3));
      return null;
    }
    state.mode = "data";
    pos = commentEnd;
  } else if (state.mode === "decl") {
    const gt = state.buf.indexOf(">");
    if (gt === -1) {
      flushHeadScannerPrefix(state, state.buf.length);
      return null;
    }
    state.mode = "data";
    pos = gt + 1;
  } else if (state.mode === "tagName") {
    const html = state.buf;
    const len = html.length;
    let i = 0;
    while (i < len) {
      const c = html[i];
      if (c === ">" || c === "/" || isWorkerTagWhitespace(c)) break;
      if (state.tagName.length <= MAX_TRACKED_TAG_NAME_LEN) {
        state.tagName += c.toLowerCase();
      }
      i++;
    }
    if (i >= len) {
      flushHeadScannerPrefix(state, len);
      return null;
    }
    state.mode = "tagAttr";
    state.closingRaw = false;
    state.tagAttrState = 0;
    state.quoteChar = "";
    const openEnd = consumeWorkerTagAttrs(state, i);
    if (openEnd === -1) return null;
    const result = finishWorkerTag(state, openEnd, isFinal);
    if (result.truncated !== undefined) return result.truncated;
    if (result.nextPos === -1) return null;
    pos = result.nextPos;
  } else if (state.mode === "tagAttr") {
    const openEnd = consumeWorkerTagAttrs(state, 0);
    if (openEnd === -1) return null;
    if (state.closingRaw) {
      state.closingRaw = false;
      state.rawTag = "";
      state.mode = "data";
      pos = openEnd;
    } else {
      const result = finishWorkerTag(state, openEnd, isFinal);
      if (result.truncated !== undefined) return result.truncated;
      if (result.nextPos === -1) return null;
      pos = result.nextPos;
    }
  } else if (state.mode === "raw") {
    pos = consumeWorkerRawText(state, 0, isFinal);
    if (pos === -1) return null;
  }

  const html = state.buf;
  const len = html.length;

  while (pos < len) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      flushHeadScannerPrefix(state, len);
      return null;
    }
    if (lt + 1 >= len) {
      flushHeadScannerPrefix(state, isFinal ? len : lt);
      return null;
    }

    const next = html[lt + 1];

    if (next === "!") {
      if (!isFinal && lt + 6 > len) {
        flushHeadScannerPrefix(state, lt);
        return null;
      }
      if (html.startsWith("<!--", lt)) {
        if (html[lt + 4] === ">") {
          pos = lt + 5;
          continue;
        }
        if (html[lt + 4] === "-" && html[lt + 5] === ">") {
          pos = lt + 6;
          continue;
        }
        const commentEnd = findWorkerCommentEnd(html, lt + 4);
        if (commentEnd === -1) {
          if (isFinal) {
            flushHeadScannerPrefix(state, len);
            return null;
          }
          state.mode = "comment";
          flushHeadScannerPrefix(state, Math.max(lt + 4, len - 3));
          return null;
        }
        pos = commentEnd;
        continue;
      }
      const declGt = html.indexOf(">", lt + 2);
      if (declGt === -1) {
        state.mode = "decl";
        flushHeadScannerPrefix(state, len);
        return null;
      }
      pos = declGt + 1;
      continue;
    }

    if (next === "?") {
      const piGt = html.indexOf(">", lt + 2);
      if (piGt === -1) {
        state.mode = "decl";
        flushHeadScannerPrefix(state, len);
        return null;
      }
      pos = piGt + 1;
      continue;
    }

    const isClose = next === "/";
    const nameStart = isClose ? lt + 2 : lt + 1;
    if (nameStart >= len) {
      flushHeadScannerPrefix(state, isFinal ? len : lt);
      return null;
    }
    if (!isWorkerAsciiAlpha(html.charCodeAt(nameStart))) {
      pos = lt + 1;
      continue;
    }

    let nameEnd = nameStart + 1;
    while (nameEnd < len) {
      const c = html[nameEnd];
      if (c === ">" || c === "/" || isWorkerTagWhitespace(c)) break;
      nameEnd++;
    }

    state.tagIsClose = isClose;
    state.tagName = html.slice(nameStart, Math.min(nameEnd, nameStart + MAX_TRACKED_TAG_NAME_LEN + 1)).toLowerCase();

    if (nameEnd >= len) {
      state.mode = "tagName";
      flushHeadScannerPrefix(state, len);
      return null;
    }

    state.mode = "tagAttr";
    state.closingRaw = false;
    state.tagAttrState = 0;
    state.quoteChar = "";
    const openEnd = consumeWorkerTagAttrs(state, nameEnd);
    if (openEnd === -1) {
      return null;
    }

    const result = finishWorkerTag(state, openEnd, isFinal);
    if (result.truncated !== undefined) return result.truncated;
    if (result.nextPos === -1) return null;
    pos = result.nextPos;
  }

  flushHeadScannerPrefix(state, len);
  return null;
}

/**
 * If `html` contains a complete closing `</head>` tag (outside comments, rawtext elements,
 * `<template>`, and attribute values), return a valid truncated HTML document ending right after `</head>`.
 * @param {string} html
 * @returns {string | null}
 */
function truncateAfterHeadClose(html) {
  return advanceHeadCloseScanner(createHeadScannerState(), html, true);
}

/**
 * Read a Response body up to a strict byte limit. If the full body exceeds `maxBytes`
 * but `</head>` has already closed within `maxBytes`, cancel the stream early and return
 * the truncated document containing the complete `<head>`.
 * @param {Response} response
 * @param {number} maxBytes
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ text?: string, tooLarge?: boolean }>}
 */
async function readBoundedText(response, maxBytes, signal) {
  const contentLength = response.headers.get("content-length");
  const declaredOversized = Boolean(contentLength && Number(contentLength) > maxBytes);

  if (!response.body) {
    if (declaredOversized) {
      return { tooLarge: true };
    }
    signal?.throwIfAborted();
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      const truncated = truncateAfterHeadClose(text);
      return truncated ? { text: truncated } : { tooLarge: true };
    }
    return { text };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const scannerState = createHeadScannerState();
  const rawChunks = declaredOversized ? null : /** @type {string[]} */ ([]);
  let totalBytes = 0;

  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - totalBytes;
      if (value.byteLength > remaining) {
        const tailText =
          remaining > 0 ? decoder.decode(value.subarray(0, remaining), { stream: false }) : decoder.decode();
        await reader.cancel();
        if (declaredOversized) {
          const truncated = advanceHeadCloseScanner(scannerState, tailText, true);
          return truncated ? { text: truncated } : { tooLarge: true };
        }
        rawChunks?.push(tailText);
        const truncated = truncateAfterHeadClose(rawChunks ? rawChunks.join("") : tailText);
        return truncated ? { text: truncated } : { tooLarge: true };
      }
      totalBytes += value.byteLength;
      const chunkText = decoder.decode(value, { stream: true });
      if (declaredOversized) {
        const truncated = advanceHeadCloseScanner(scannerState, chunkText, false);
        if (truncated) {
          await reader.cancel();
          return { text: truncated };
        }
      } else {
        rawChunks?.push(chunkText);
      }
    }
    const finalTail = decoder.decode();
    if (declaredOversized) {
      const truncated = advanceHeadCloseScanner(scannerState, finalTail, true);
      return truncated ? { text: truncated } : { tooLarge: true };
    }
    if (finalTail) {
      rawChunks?.push(finalTail);
    }
    return { text: rawChunks ? rawChunks.join("") : "" };
  } finally {
    reader.releaseLock();
  }
}

class CorsResponse extends Response {
  /**
   * @param {string} origin
   * @param {BodyInit | null} body
   * @param {ResponseInit} options
   */
  constructor(origin, body, options = {}) {
    /** @type {Record<string, string>} */
    let cors = { Vary: "Origin" };
    const isAllowed = isAllowedOrigin(origin);
    if (isAllowed) {
      cors["Access-Control-Allow-Origin"] = origin;
    }

    options.headers = options.headers || {};
    Object.assign(options.headers, cors);
    super(body, options);
  }
}

export default {
  /**
   * @param {Request} request
   * @param {any} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return handleOptions(request);
    }

    return handleRequest(request, env);
  },
};

/**
 * @param {Request} request
 * @param {any} env
 * @returns {Promise<Response>}
 */
async function handleRequest(request, env) {
  const url = new URL(request.url);
  const rawOrigin = request.headers.get("origin") || "";
  const isSameOriginFetch = request.headers.get("sec-fetch-site") === "same-origin";
  const origin = rawOrigin || (isSameOriginFetch ? url.origin : "");
  const pathname = url.pathname.replace(/\/$/, ""); // Normalize trailing slashes

  if (!isAllowedOrigin(origin)) {
    return new CorsResponse(origin, JSON.stringify({ error: "Forbidden origin" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Handle OAuth code exchange (/api/auth or /auth)
  if (pathname === "/api/auth" || pathname === "/auth") {
    if (!isAllowedAuthOrigin(origin)) {
      return new CorsResponse(origin, JSON.stringify({ error: "Forbidden origin" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method !== "POST") {
      return new CorsResponse(origin, JSON.stringify({ error: "Method Not Allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return new CorsResponse(origin, JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { code, redirect_uri, client_id } = body || {};
    if (!code || typeof code !== "string") {
      return new CorsResponse(origin, JSON.stringify({ error: "Missing code" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (redirect_uri !== undefined) {
      if (typeof redirect_uri !== "string") {
        return new CorsResponse(origin, JSON.stringify({ error: "Invalid redirect_uri" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      let parsedRedirect;
      try {
        parsedRedirect = new URL(redirect_uri);
      } catch {
        parsedRedirect = null;
      }
      if (!parsedRedirect || parsedRedirect.origin !== origin) {
        return new CorsResponse(origin, JSON.stringify({ error: "Invalid redirect_uri" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    let targetClientId;
    let targetClientSecret;

    if (client_id && env?.DEV_GITHUB_CLIENT_ID && client_id === env.DEV_GITHUB_CLIENT_ID) {
      targetClientId = env.DEV_GITHUB_CLIENT_ID;
      targetClientSecret = env.DEV_GITHUB_CLIENT_SECRET;
    } else if (client_id && env?.PROD_GITHUB_CLIENT_ID && client_id === env.PROD_GITHUB_CLIENT_ID) {
      targetClientId = env.PROD_GITHUB_CLIENT_ID;
      targetClientSecret = env.PROD_GITHUB_CLIENT_SECRET;
    } else if (client_id && env?.GITHUB_CLIENT_ID && client_id === env.GITHUB_CLIENT_ID) {
      targetClientId = env.GITHUB_CLIENT_ID;
      targetClientSecret = env.GITHUB_CLIENT_SECRET;
    }

    if (!targetClientId || !targetClientSecret) {
      return new CorsResponse(origin, JSON.stringify({ error: "Invalid client_id" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    try {
      const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: targetClientId,
          client_secret: targetClientSecret,
          code: code,
          redirect_uri: redirect_uri,
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      const data = await tokenResponse.json();
      return new CorsResponse(origin, JSON.stringify(data), {
        status: tokenResponse.status,
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      console.error("OAuth token exchange failed:", err);
      return new CorsResponse(origin, JSON.stringify({ error: "Internal Server Error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  // Proxy handler (/api with ?url=...)
  if (pathname !== "/api") {
    return new CorsResponse(origin, JSON.stringify({ error: "Not Found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const target = url.searchParams.get("url");
  if (!target) {
    return new CorsResponse(origin, "Missing `url` parameter", { status: 400 });
  }

  let currentUrl = validateTargetUrl(target);
  if (!currentUrl) {
    return new CorsResponse(origin, "Invalid or disallowed `url` parameter", { status: 400 });
  }

  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const wantJson = url.searchParams.get("format") === "json";
  let response;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(currentUrl.toString(), {
        redirect: "manual",
        signal: timeoutSignal,
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) {
          return new CorsResponse(origin, "Invalid redirect response", { status: 502 });
        }
        if (hop === MAX_REDIRECTS) {
          return new CorsResponse(origin, "Too many redirects", { status: 502 });
        }
        const nextUrl = validateTargetUrl(new URL(location, currentUrl).toString());
        if (!nextUrl) {
          return new CorsResponse(origin, "Disallowed redirect target", { status: 400 });
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
  } catch {
    return new CorsResponse(origin, "Fetch error", { status: 502 });
  }

  if (!response) {
    return new CorsResponse(origin, "Fetch error", { status: 502 });
  }

  if (response.status === 530) {
    await response.body?.cancel();
    return new CorsResponse(origin, "Page does not exist", { status: 404 });
  }
  if (!response.ok) {
    await response.body?.cancel();
    return new CorsResponse(origin, "Bad response from target", { status: 502 });
  }

  const rawContentType = (response.headers.get("content-type") || "").toLowerCase();
  const mediaType = rawContentType.split(";")[0].trim();
  if (mediaType !== "text/html" && mediaType !== "application/xhtml+xml") {
    await response.body?.cancel();
    return new CorsResponse(origin, "Target did not return HTML", { status: 415 });
  }

  let bodyResult;
  try {
    bodyResult = await readBoundedText(response, MAX_BODY_BYTES, timeoutSignal);
  } catch {
    return new CorsResponse(origin, "Fetch error", { status: 502 });
  }
  const { text, tooLarge } = bodyResult;
  if (tooLarge) {
    return new CorsResponse(origin, "Response body too large", { status: 413 });
  }

  if (wantJson) {
    /** @type {Array<[string, string]>} */
    const serializedHeaders = [];
    for (const [name, value] of response.headers.entries()) {
      const lower = name.toLowerCase();
      if (lower === "set-cookie" || lower === "set-cookie2") {
        continue;
      }
      serializedHeaders.push([name, value]);
    }
    return new CorsResponse(
      origin,
      JSON.stringify({
        html: text ?? "",
        headers: serializedHeaders,
        url: currentUrl.toString(),
      }),
      {
        headers: {
          "Content-Type": "application/json;charset=utf-8",
        },
      },
    );
  }

  return new CorsResponse(origin, text ?? "", {
    headers: {
      "Content-Type": "text/plain;charset=utf-8",
    },
  });
}

/**
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function handleOptions(request) {
  const origin = request.headers.get("origin") || "";
  const isAllowed = isAllowedOrigin(origin);
  const requestMethod = request.headers.get("Access-Control-Request-Method");
  const requestHeaders = request.headers.get("Access-Control-Request-Headers");

  if (origin && requestMethod !== null) {
    if (!isAllowed) {
      return new Response(null, {
        status: 403,
        headers: {
          Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
        },
      });
    }

    /** @type {Record<string, string>} */
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    };
    if (requestHeaders !== null) {
      headers["Access-Control-Allow-Headers"] = requestHeaders;
    }
    return new Response(null, { headers });
  } else {
    return new Response(null, {
      headers: {
        Allow: "GET,POST,OPTIONS",
        Vary: "Origin",
      },
    });
  }
}
