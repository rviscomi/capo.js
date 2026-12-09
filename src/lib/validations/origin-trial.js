/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function isSameOrigin(a, b) {
  return new URL(a).origin === new URL(b).origin;
}

/**
 * @param {string} tokenOrigin - Origin from origin trial token (e.g., https://youtube.com:443)
 * @param {string} pageUrl - Page URL or origin (e.g., https://www.youtube.com)
 * @returns {boolean}
 */
function isSubdomain(tokenOrigin, pageUrl) {
  const urlA = new URL(tokenOrigin);
  const urlB = new URL(pageUrl);
  return urlA.protocol === urlB.protocol && urlB.host.endsWith(`.${urlA.host}`);
}

/**
 * Decode origin trial token payload
 * @param {string|null} token
 * @returns {any}
 */
export function decodeOriginTrialToken(token) {
  if (!token) throw new Error("Missing token");
  const buffer = new Uint8Array([...atob(token)].map((a) => a.charCodeAt(0)));
  const view = new DataView(buffer.buffer);
  const length = view.getUint32(65, false);
  const payload = JSON.parse(new TextDecoder().decode(buffer.slice(69, 69 + length)));
  payload.expiry = new Date(payload.expiry * 1000);
  return payload;
}

/**
 * Validate a raw Base64 origin trial token string against an optional page origin/URL.
 *
 * @param {string|null} token
 * @param {string|null} [pageOrigin=undefined]
 * @returns {CustomValidationResult}
 */
export function validateOriginTrialToken(token, pageOrigin = undefined) {
  /** @type {CustomValidationResult} */
  const metadata = {
    ruleId: "no-invalid-origin-trial",
    payload: null,
    warnings: [],
  };

  try {
    metadata.payload = decodeOriginTrialToken(token);
  } catch {
    metadata.warnings?.push("Invalid origin trial token: invalid token");
    return metadata;
  }

  const expiry = metadata.payload?.expiry;
  if (!(expiry instanceof Date) || Number.isNaN(expiry.getTime())) {
    metadata.warnings?.push("Invalid origin trial token: invalid expiry");
  } else if (expiry < new Date()) {
    metadata.warnings?.push("Invalid origin trial token: expired");
  }

  let tokenOrigin = null;
  try {
    if (typeof metadata.payload?.origin !== "string") {
      throw new TypeError("Missing token origin");
    }
    const parsedTokenUrl = new URL(metadata.payload.origin);
    if (parsedTokenUrl.origin === "null") {
      throw new TypeError("Opaque token origin");
    }
    tokenOrigin = metadata.payload.origin;
  } catch {
    metadata.warnings?.push("Invalid origin trial token: invalid origin");
  }

  const targetOrigin =
    pageOrigin !== undefined
      ? pageOrigin
      : typeof document !== "undefined" && document.location && document.location.href;
  if (tokenOrigin && targetOrigin) {
    let validTarget = false;
    try {
      new URL(targetOrigin);
      validTarget = true;
    } catch {
      // Ignore unparseable targetOrigin so caller errors are not misattributed to the token
    }
    if (validTarget && !isSameOrigin(tokenOrigin, targetOrigin)) {
      const subdomain = isSubdomain(tokenOrigin, targetOrigin);
      if (subdomain && !metadata.payload.isSubdomain) {
        metadata.warnings?.push("Invalid origin trial token: invalid subdomain");
      } else if (!subdomain && !metadata.payload.isThirdParty) {
        metadata.warnings?.push("Invalid origin trial token: invalid third-party origin");
      }
    }
  }

  return metadata;
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @param {string|null} [pageOrigin=undefined]
 * @returns {CustomValidationResult}
 */
export function validateOriginTrial(element, adapter, pageOrigin = undefined) {
  const token = adapter.getAttribute(element, "content");
  return validateOriginTrialToken(token, pageOrigin);
}
