/**
 * Cloudflare worker script for Capo.js:
 *
 * - Proxies requests ONLY from allowed origins using CORS.
 * - Accepts a POST request to `/auth` with `{ code, redirect_uri }` to exchange GitHub OAuth codes for access tokens.
 * - Accepts a `url` GET parameter to proxy HTML text responses from target sites.
 */

const ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:4321",
  "https://rviscomi.github.io",
  "https://dash.cloudflare.com",
];

const ALLOWED_AUTH_ORIGINS = ["http://localhost:3000", "http://localhost:4321", "https://rviscomi.github.io"];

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

const WORKER_HTML_TOKEN_RE =
  /(<!--[\s\S]*?-->)|(<(script|style|title|textarea|xmp)(?=[\s>/])(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\3\s*>)|(<\/head\s*>)|(<\/?[a-zA-Z][^\s>/]*(?:"[^"]*"|'[^']*'|[^>"'])*>)/gi;

/**
 * If `html` contains a complete closing `</head>` tag (outside comments, rawtext elements,
 * and attribute values), return a valid truncated HTML document ending right after `</head>`.
 * @param {string} html
 * @returns {string | null}
 */
function truncateAfterHeadClose(html) {
  WORKER_HTML_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = WORKER_HTML_TOKEN_RE.exec(html)) !== null) {
    if (match[4] !== undefined) {
      return `${html.slice(0, match.index + match[0].length)}<body></body></html>`;
    }
  }
  return null;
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
  let totalBytes = 0;
  let text = "";

  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - totalBytes;
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          text += decoder.decode(value.subarray(0, remaining), { stream: false });
        } else {
          text += decoder.decode();
        }
        await reader.cancel();
        const truncated = truncateAfterHeadClose(text);
        return truncated ? { text: truncated } : { tooLarge: true };
      }
      totalBytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (declaredOversized) {
        const truncated = truncateAfterHeadClose(text);
        if (truncated) {
          await reader.cancel();
          return { text: truncated };
        }
      }
    }
    text += decoder.decode();
    if (declaredOversized) {
      const truncated = truncateAfterHeadClose(text);
      return truncated ? { text: truncated } : { tooLarge: true };
    }
    return { text };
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
    const isAllowed = ALLOWED_ORIGINS.includes(origin);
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
  const origin = request.headers.get("origin") || "";
  const pathname = url.pathname.replace(/\/$/, ""); // Normalize trailing slashes

  if (!ALLOWED_ORIGINS.includes(origin)) {
    return new CorsResponse(origin, JSON.stringify({ error: "Forbidden origin" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Handle OAuth code exchange (/auth)
  if (pathname === "/auth") {
    if (!ALLOWED_AUTH_ORIGINS.includes(origin)) {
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

  // Original proxy handler (?url=...)
  const target = url.searchParams.get("url");
  if (!target) {
    return new CorsResponse(origin, "Missing `url` parameter", { status: 400 });
  }

  let currentUrl = validateTargetUrl(target);
  if (!currentUrl) {
    return new CorsResponse(origin, "Invalid or disallowed `url` parameter", { status: 400 });
  }

  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let response;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(currentUrl.toString(), {
        redirect: "manual",
        signal: timeoutSignal,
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
  const isAllowed = ALLOWED_ORIGINS.includes(origin);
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
