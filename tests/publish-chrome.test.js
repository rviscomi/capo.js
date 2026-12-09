import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { getConfig, getAccessToken, uploadPackage, publishItem, main } from "../scripts/publish-chrome.js";

const VALID_ENV = {
  CHROME_CLIENT_ID: "test-client-id",
  CHROME_CLIENT_SECRET: "test-client-secret",
  CHROME_REFRESH_TOKEN: "test-refresh-token",
  CHROME_PUBLISHER_ID: "test-publisher-id",
  CHROME_EXTENSION_ID: "test-extension-id",
};

/**
 * @param {any} body
 * @param {{ ok?: boolean, status?: number }} [options]
 * @returns {Response}
 */
function createJsonResponse(body, { ok = true, status = 200 } = {}) {
  return /** @type {Response} */ (
    /** @type {unknown} */ ({
      ok,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    })
  );
}

describe("publish-chrome", () => {
  /** @type {typeof globalThis.fetch} */
  let originalFetch;
  /** @type {typeof console.log} */
  let originalConsoleLog;
  /** @type {string[]} */
  let logs;
  /** @type {string} */
  let tempDir;
  /** @type {string} */
  let tempZipPath;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalConsoleLog = console.log;
    logs = [];
    console.log = (...args) => {
      logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    };

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "capo-publish-test-"));
    tempZipPath = path.join(tempDir, "chrome.zip");
    fs.writeFileSync(tempZipPath, Buffer.from("fake-zip-bytes"));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.log = originalConsoleLog;
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe("getConfig / missing required env vars", () => {
    it("throws when all required env vars are missing", () => {
      assert.throws(() => getConfig({}), {
        message:
          "Missing required environment variables: CHROME_CLIENT_ID, CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN, CHROME_PUBLISHER_ID, CHROME_EXTENSION_ID",
      });
    });

    it("throws listing only the missing env vars", () => {
      assert.throws(
        () =>
          getConfig({
            CHROME_CLIENT_ID: "id",
            CHROME_CLIENT_SECRET: "secret",
            CHROME_REFRESH_TOKEN: "token",
          }),
        {
          message: "Missing required environment variables: CHROME_PUBLISHER_ID, CHROME_EXTENSION_ID",
        },
      );
    });

    it("throws from main when required env vars are missing", async () => {
      await assert.rejects(() => main(["--dry-run"], {}), {
        message: /Missing required environment variables/,
      });
    });
  });

  describe("--dry-run mode", () => {
    it("validates env, logs v2 upload and publish URLs and payloads, and makes no network requests", async () => {
      let fetchCalled = false;
      globalThis.fetch = async () => {
        fetchCalled = true;
        throw new Error("fetch should not be called in dry-run mode");
      };

      const nonExistentZip = path.join(tempDir, "does-not-exist.zip");
      await main(["--dry-run"], VALID_ENV, { zipPath: nonExistentZip });

      assert.equal(fetchCalled, false);
      const output = logs.join("\n");
      assert.match(
        output,
        /https:\/\/chromewebstore\.googleapis\.com\/upload\/v2\/publishers\/test-publisher-id\/items\/test-extension-id:upload/,
      );
      assert.match(
        output,
        /https:\/\/chromewebstore\.googleapis\.com\/v2\/publishers\/test-publisher-id\/items\/test-extension-id:publish/,
      );
      assert.match(output, /\{\}/);
    });
  });

  describe("--check-status mode", () => {
    it("obtains an access token and calls :fetchStatus without uploading or publishing", async () => {
      /** @type {Array<{ url: string | URL | Request, options: RequestInit }>} */
      const requests = [];
      globalThis.fetch = async (url, options = {}) => {
        requests.push({ url, options });
        if (url === "https://oauth2.googleapis.com/token") {
          return createJsonResponse({ access_token: "mock-access-token" });
        }
        if (
          url ===
          "https://chromewebstore.googleapis.com/v2/publishers/test-publisher-id/items/test-extension-id:fetchStatus"
        ) {
          return createJsonResponse({
            itemId: "test-extension-id",
            lastAsyncUploadState: "SUCCEEDED",
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      const status = await main(["--check-status"], VALID_ENV);

      assert.deepEqual(status, {
        itemId: "test-extension-id",
        lastAsyncUploadState: "SUCCEEDED",
      });
      assert.equal(requests.length, 2);
      assert.equal(requests[0].url, "https://oauth2.googleapis.com/token");
      assert.equal(requests[0].options.method, "POST");
      assert.equal(
        requests[1].url,
        "https://chromewebstore.googleapis.com/v2/publishers/test-publisher-id/items/test-extension-id:fetchStatus",
      );
      assert.equal(
        /** @type {Record<string, string>} */ (requests[1].options.headers).Authorization,
        "Bearer mock-access-token",
      );

      const output = logs.join("\n");
      assert.match(output, /"lastAsyncUploadState": "SUCCEEDED"/);
    });
  });

  describe("uploadPackage", () => {
    it("resolves immediately when uploadState is SUCCEEDED", async () => {
      const config = getConfig(VALID_ENV);
      /** @type {Array<{ url: string | URL | Request, options: RequestInit }>} */
      const requests = [];
      globalThis.fetch = async (url, options = {}) => {
        requests.push({ url, options });
        return createJsonResponse({ uploadState: "SUCCEEDED", crxVersion: "2.3.1" });
      };

      const result = await uploadPackage("token-123", config, { zipPath: tempZipPath, delayMs: 0 });

      assert.deepEqual(result, { uploadState: "SUCCEEDED", crxVersion: "2.3.1" });
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, config.uploadUrl);
      assert.equal(requests[0].options.method, "POST");
      assert.equal(
        /** @type {Record<string, string>} */ (requests[0].options.headers).Authorization,
        "Bearer token-123",
      );
      assert.equal(
        /** @type {Record<string, string>} */ (requests[0].options.headers)["Content-Type"],
        "application/zip",
      );
      assert.deepEqual(requests[0].options.body, Buffer.from("fake-zip-bytes"));
    });

    it("polls :fetchStatus when uploadState is IN_PROGRESS until SUCCEEDED", async () => {
      const config = getConfig(VALID_ENV);
      /** @type {Array<{ url: string | URL | Request, options: RequestInit }>} */
      const requests = [];
      let statusCallCount = 0;

      globalThis.fetch = async (url, options = {}) => {
        requests.push({ url, options });
        if (url === config.uploadUrl) {
          return createJsonResponse({ uploadState: "IN_PROGRESS" });
        }
        if (url === config.statusUrl) {
          statusCallCount++;
          if (statusCallCount === 1) {
            return createJsonResponse({ lastAsyncUploadState: "IN_PROGRESS" });
          }
          return createJsonResponse({ lastAsyncUploadState: "SUCCEEDED", crxVersion: "2.3.1" });
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const result = await uploadPackage("token-123", config, {
        zipPath: tempZipPath,
        maxAttempts: 5,
        delayMs: 0,
      });

      assert.deepEqual(result, { lastAsyncUploadState: "SUCCEEDED", crxVersion: "2.3.1" });
      assert.equal(requests.length, 3);
      assert.equal(requests[0].url, config.uploadUrl);
      assert.equal(requests[1].url, config.statusUrl);
      assert.equal(requests[2].url, config.statusUrl);
    });

    it("throws when uploadState is FAILED", async () => {
      const config = getConfig(VALID_ENV);
      globalThis.fetch = async () =>
        createJsonResponse({ uploadState: "FAILED", itemError: [{ errorCode: "BAD_ZIP" }] });

      await assert.rejects(() => uploadPackage("token-123", config, { zipPath: tempZipPath, delayMs: 0 }), {
        message: /Package upload failed/,
      });
    });

    it("throws when async polling returns FAILED", async () => {
      const config = getConfig(VALID_ENV);
      globalThis.fetch = async (url) => {
        if (url === config.uploadUrl) {
          return createJsonResponse({ uploadState: "IN_PROGRESS" });
        }
        return createJsonResponse({ lastAsyncUploadState: "FAILED" });
      };

      await assert.rejects(() => uploadPackage("token-123", config, { zipPath: tempZipPath, delayMs: 0 }), {
        message: /Async upload failed with state 'FAILED'/,
      });
    });
  });

  describe("publishItem", () => {
    it("posts to :publish and returns the response on success", async () => {
      const config = getConfig(VALID_ENV);
      /** @type {Array<{ url: string | URL | Request, options: RequestInit }>} */
      const requests = [];
      globalThis.fetch = async (url, options = {}) => {
        requests.push({ url, options });
        return createJsonResponse({ state: "PENDING_REVIEW" });
      };

      const result = await publishItem("token-123", config);

      assert.deepEqual(result, { state: "PENDING_REVIEW" });
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, config.publishUrl);
      assert.equal(requests[0].options.method, "POST");
      assert.equal(
        /** @type {Record<string, string>} */ (requests[0].options.headers).Authorization,
        "Bearer token-123",
      );
      assert.equal(
        /** @type {Record<string, string>} */ (requests[0].options.headers)["Content-Type"],
        "application/json",
      );
      assert.equal(requests[0].options.body, "{}");
    });

    it("throws an error when :publish returns a non-ok HTTP status", async () => {
      const config = getConfig(VALID_ENV);
      globalThis.fetch = async () =>
        createJsonResponse({ error: { message: "Item not in publishable state" } }, { ok: false, status: 400 });

      await assert.rejects(() => publishItem("token-123", config), {
        message: /Publish failed \(HTTP 400\)/,
      });
    });

    it("surfaces HTTP status and raw body when API returns non-JSON error (e.g. HTML 502)", async () => {
      const config = getConfig(VALID_ENV);
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: false,
          status: 502,
          text: async () => "<html>Bad Gateway</html>",
        });

      await assert.rejects(() => publishItem("token-123", config), {
        message: /Publish failed \(HTTP 502\): <html>Bad Gateway<\/html>/,
      });
    });

    it("trims and URL-encodes publisherId and extensionId in config URLs", () => {
      const config = getConfig({
        ...VALID_ENV,
        CHROME_PUBLISHER_ID: " pub-123 \n",
        CHROME_EXTENSION_ID: " ext/456 ",
      });
      assert.equal(config.itemPath, "publishers/pub-123/items/ext%2F456");
    });

    it("rejects whitespace-only required env vars", () => {
      assert.throws(() => getConfig({ ...VALID_ENV, CHROME_PUBLISHER_ID: "   \n" }), {
        message: /CHROME_PUBLISHER_ID/,
      });
    });

    it("throws when OAuth response omits access_token or returns non-JSON 200", async () => {
      const config = getConfig(VALID_ENV);
      globalThis.fetch = async () => createJsonResponse({ token_type: "Bearer" });
      await assert.rejects(() => getAccessToken(config), {
        message: /missing access_token/,
      });

      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          status: 200,
          text: async () => "not-json",
        });
      await assert.rejects(() => publishItem("token-123", config), {
        message: /Expected JSON response/,
      });
    });

    it("rejects whitespace-only access_token and empty 200 response bodies", async () => {
      const config = getConfig(VALID_ENV);
      globalThis.fetch = async () => createJsonResponse({ access_token: "   \t\n" });
      await assert.rejects(() => getAccessToken(config), {
        message: /missing access_token/,
      });

      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          status: 200,
          text: async () => "",
        });
      await assert.rejects(() => publishItem("token-123", config), {
        message: /Expected JSON response, got: \(empty body\)/,
      });
    });
  });
});
