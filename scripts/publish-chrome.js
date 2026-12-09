import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

export const REQUIRED_ENV = [
  "CHROME_CLIENT_ID",
  "CHROME_CLIENT_SECRET",
  "CHROME_REFRESH_TOKEN",
  "CHROME_PUBLISHER_ID",
  "CHROME_EXTENSION_ID",
];

export const DEFAULT_ZIP_PATH = path.resolve("dist/chrome.zip");

/**
 * @typedef {object} PublishConfig
 * @property {string} clientId
 * @property {string} clientSecret
 * @property {string} refreshToken
 * @property {string} publisherId
 * @property {string} extensionId
 * @property {string} itemPath
 * @property {string} uploadUrl
 * @property {string} baseUrl
 * @property {string} statusUrl
 * @property {string} publishUrl
 */

/**
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {PublishConfig}
 */
export function getConfig(env = process.env) {
  const missingEnv = REQUIRED_ENV.filter((name) => !env[name]?.trim());
  if (missingEnv.length > 0) {
    throw new Error(`Missing required environment variables: ${missingEnv.join(", ")}`);
  }

  const clientId = /** @type {string} */ (env.CHROME_CLIENT_ID).trim();
  const clientSecret = /** @type {string} */ (env.CHROME_CLIENT_SECRET).trim();
  const refreshToken = /** @type {string} */ (env.CHROME_REFRESH_TOKEN).trim();
  const publisherId = /** @type {string} */ (env.CHROME_PUBLISHER_ID).trim();
  const extensionId = /** @type {string} */ (env.CHROME_EXTENSION_ID).trim();

  const itemPath = `publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}`;
  const uploadUrl = `https://chromewebstore.googleapis.com/upload/v2/${itemPath}:upload`;
  const baseUrl = `https://chromewebstore.googleapis.com/v2/${itemPath}`;
  const statusUrl = `${baseUrl}:fetchStatus`;
  const publishUrl = `${baseUrl}:publish`;

  return {
    clientId,
    clientSecret,
    refreshToken,
    publisherId,
    extensionId,
    itemPath,
    uploadUrl,
    baseUrl,
    statusUrl,
    publishUrl,
  };
}

/**
 * Safely read and parse a JSON response body, preserving HTTP status and raw text on non-JSON errors.
 * @param {Response} res
 * @param {string} errorPrefix
 * @returns {Promise<any>}
 */
async function readJsonResponse(res, errorPrefix) {
  const rawText = await res.text();
  let data;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const details = data !== null ? JSON.stringify(data, null, 2) : rawText || "(empty body)";
    throw new Error(`${errorPrefix} (HTTP ${res.status}): ${details}`);
  }
  if (data === null) {
    throw new Error(`${errorPrefix} (HTTP ${res.status}): Expected JSON response, got: ${rawText || "(empty body)"}`);
  }
  return data;
}

/**
 * @param {PublishConfig} config
 * @returns {Promise<string>}
 */
export async function getAccessToken(config) {
  console.log("🔑 Requesting OAuth2 access token...");
  const params = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });

  const data = await readJsonResponse(res, "Failed to obtain access token");
  if (typeof data.access_token !== "string" || data.access_token.trim().length === 0) {
    throw new Error(`Failed to obtain access token: missing access_token in response`);
  }
  return data.access_token;
}

/**
 * @param {string} accessToken
 * @param {PublishConfig} config
 * @returns {Promise<any>}
 */
export async function fetchStatus(accessToken, config) {
  const res = await fetch(config.statusUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  return readJsonResponse(res, "Status check failed");
}

/**
 * @param {string} accessToken
 * @param {PublishConfig} config
 * @param {{ maxAttempts?: number, delayMs?: number }} [options]
 * @returns {Promise<any>}
 */
export async function waitForUpload(accessToken, config, { maxAttempts = 12, delayMs = 5000 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const data = await fetchStatus(accessToken, config);

    const state = data.lastAsyncUploadState;
    if (state === "SUCCEEDED") {
      return data;
    }
    if (state !== "IN_PROGRESS") {
      throw new Error(`Async upload failed with state '${state}': ${JSON.stringify(data, null, 2)}`);
    }
    console.log(`⏳ Upload still in progress (attempt ${attempt}/${maxAttempts})...`);
  }

  throw new Error("Timed out waiting for Chrome Web Store upload to finish processing.");
}

/**
 * @param {string} accessToken
 * @param {PublishConfig} config
 * @param {{ zipPath?: string, maxAttempts?: number, delayMs?: number }} [options]
 * @returns {Promise<any>}
 */
export async function uploadPackage(
  accessToken,
  config,
  { zipPath = DEFAULT_ZIP_PATH, maxAttempts = 12, delayMs = 5000 } = {},
) {
  console.log(`📦 Uploading package (${zipPath}) to Chrome Web Store item ${config.extensionId}...`);
  const zipBuffer = fs.readFileSync(zipPath);

  const res = await fetch(config.uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/zip",
    },
    body: zipBuffer,
  });

  const data = await readJsonResponse(res, "Package upload failed");

  if (data.uploadState === "IN_PROGRESS") {
    console.log("⏳ Upload accepted and processing asynchronously...");
    const statusData = await waitForUpload(accessToken, config, { maxAttempts, delayMs });
    console.log("✅ Package uploaded successfully.");
    return statusData;
  }

  if (data.uploadState !== "SUCCEEDED") {
    throw new Error(`Package upload failed: ${JSON.stringify(data, null, 2)}`);
  }

  console.log("✅ Package uploaded successfully.");
  return data;
}

/**
 * @param {string} accessToken
 * @param {PublishConfig} config
 * @returns {Promise<any>}
 */
export async function publishItem(accessToken, config) {
  console.log(`🚀 Submitting item ${config.extensionId} for review / publishing...`);
  const res = await fetch(config.publishUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
  });

  const data = await readJsonResponse(res, "Publish failed");

  console.log("✅ Item submitted to Chrome Web Store successfully:", data);
  return data;
}

export async function main(argv = process.argv.slice(2), env = process.env, { zipPath = DEFAULT_ZIP_PATH } = {}) {
  const dryRun = argv.includes("--dry-run");
  const checkStatus = argv.includes("--check-status");

  const config = getConfig(env);

  if (dryRun) {
    console.log("🧪 Dry run mode — no network requests will be made.");
    console.log(`Upload: POST ${config.uploadUrl}`);
    console.log(`Upload payload: <binary zip from ${zipPath}> (Content-Type: application/zip)`);
    console.log(`Publish: POST ${config.publishUrl}`);
    console.log(`Publish payload: ${JSON.stringify({})}`);
    return;
  }

  if (checkStatus) {
    const accessToken = await getAccessToken(config);
    console.log(`🔍 Fetching status from ${config.statusUrl}...`);
    const status = await fetchStatus(accessToken, config);
    console.log("📋 Item status:", JSON.stringify(status, null, 2));
    return status;
  }

  if (!fs.existsSync(zipPath)) {
    throw new Error(`Zip file not found at ${zipPath}. Run 'npm run build' first.`);
  }

  const accessToken = await getAccessToken(config);
  await uploadPackage(accessToken, config, { zipPath });
  await publishItem(accessToken, config);
  console.log("🎉 Chrome Web Store update completed successfully!");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error("❌ Chrome Web Store publish error:", error.message);
    process.exit(1);
  });
}
