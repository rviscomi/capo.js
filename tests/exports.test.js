/**
 * Tests for package exports
 * Verifies that all public APIs are accessible via index.js
 */

import { describe, it } from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { getLibraryEntryPoints } from "../scripts/build-cjs.js";

const NON_LIBRARY_DIRS = ["extension", "web", "worker"];
const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));
const SRC_DIR = path.join(ROOT_DIR, "src");
const DIST_CJS_DIR = path.join(ROOT_DIR, "dist", "cjs");

/**
 * Rebuild dist/cjs if it already exists on disk but is stale relative to src/.
 * @returns {boolean} True if dist/cjs exists (and is up-to-date).
 */
function ensureFreshDistCjs() {
  const cjsEntry = path.join(DIST_CJS_DIR, "index.js");
  if (!fs.existsSync(cjsEntry)) {
    return false;
  }

  const cjsMtime = fs.statSync(cjsEntry).mtimeMs;
  const isStale = getLibraryEntryPoints(SRC_DIR).some((srcFile) => {
    const relPath = path.relative(SRC_DIR, srcFile);
    const cjsFile = path.join(DIST_CJS_DIR, relPath);
    const cjsDts = path.join(DIST_CJS_DIR, relPath.replace(/\.js$/, ".d.ts"));
    return !fs.existsSync(cjsFile) || !fs.existsSync(cjsDts) || fs.statSync(srcFile).mtimeMs > cjsMtime;
  });

  if (isStale) {
    execFileSync("npm", ["run", "build:cjs"], {
      cwd: ROOT_DIR,
      stdio: "pipe",
      shell: process.platform === "win32",
    });
  }

  return true;
}

describe("Package Exports", () => {
  it("should export core analyzer functions via package entry", async () => {
    const capo = await import("@rviscomi/capo.js");

    assert.ok(capo.analyzeHead, "Should export analyzeHead");
    assert.ok(capo.analyzeHeadWithOrdering, "Should export analyzeHeadWithOrdering");
    assert.ok(capo.checkOrdering, "Should export checkOrdering");
    assert.ok(capo.getWeightCategory, "Should export getWeightCategory");
  });

  it("should export rules API", async () => {
    const capo = await import("@rviscomi/capo.js");

    assert.ok(capo.ElementWeights, "Should export ElementWeights");
    assert.ok(capo.getWeight, "Should export getWeight");
    assert.ok(capo.getHeadWeights, "Should export getHeadWeights");
    assert.ok(capo.isMeta, "Should export isMeta");
    assert.ok(capo.isTitle, "Should export isTitle");
    assert.ok(capo.isPreconnect, "Should export isPreconnect");
    assert.ok(capo.isHighPriorityPreload, "Should export isHighPriorityPreload");
    assert.ok(capo.hasBlockingRender, "Should export hasBlockingRender");
  });

  it("should export validation API", async () => {
    const capo = await import("@rviscomi/capo.js");
    const validationSubpath = await import("@rviscomi/capo.js/validation");

    assert.ok(capo.VALID_HEAD_ELEMENTS, "Should export VALID_HEAD_ELEMENTS");
    assert.ok(capo.isValidElement, "Should export isValidElement");
    assert.ok(capo.hasValidationWarning, "Should export hasValidationWarning");
    assert.ok(capo.getValidationWarnings, "Should export getValidationWarnings");
    assert.ok(capo.getCustomValidations, "Should export getCustomValidations");
    assert.ok(capo.validateHeaders, "Should export validateHeaders from root");
    assert.ok(capo.normalizeHeaders, "Should export normalizeHeaders from root");
    assert.ok(capo.parseCacheControlHeader, "Should export parseCacheControlHeader from root");
    assert.ok(capo.validateCacheControlHeader, "Should export validateCacheControlHeader from root");
    assert.ok(capo.KNOWN_CACHE_CONTROL_DIRECTIVES, "Should export KNOWN_CACHE_CONTROL_DIRECTIVES from root");
    assert.strictEqual(validationSubpath.validateHeaders, capo.validateHeaders);
    assert.strictEqual(validationSubpath.normalizeHeaders, capo.normalizeHeaders);
    assert.strictEqual(validationSubpath.parseCacheControlHeader, capo.parseCacheControlHeader);
    assert.strictEqual(validationSubpath.validateCacheControlHeader, capo.validateCacheControlHeader);
    assert.strictEqual(validationSubpath.KNOWN_CACHE_CONTROL_DIRECTIVES, capo.KNOWN_CACHE_CONTROL_DIRECTIVES);
  });

  it("should export adapters", async () => {
    const capo = await import("@rviscomi/capo.js");

    assert.ok(capo.BrowserAdapter, "Should export BrowserAdapter");
    assert.ok(capo.AdapterInterface, "Should export AdapterInterface");
    assert.ok(capo.validateAdapter, "Should export validateAdapter");
  });

  it("should work with named imports", async () => {
    const { analyzeHead, BrowserAdapter } = await import("@rviscomi/capo.js");

    assert.strictEqual(typeof analyzeHead, "function");
    assert.strictEqual(typeof BrowserAdapter, "function");
  });

  it("should resolve every ESM subpath declared in package.json exports", async () => {
    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    const tsconfig = JSON.parse(await fs.promises.readFile(new URL("../tsconfig.json", import.meta.url), "utf8"));

    assert.ok(fs.existsSync(new URL(`../${pkg.module}`, import.meta.url)), `Missing module entry ${pkg.module}`);

    /** @type {Record<string, string[]>} */
    const expectedPaths = {};
    for (const [subpath, cond] of Object.entries(pkg.exports)) {
      const specifier = subpath === "." ? pkg.name : `${pkg.name}${subpath.slice(1)}`;
      expectedPaths[specifier] = [cond.import.default];
      const mod = await import(specifier);
      assert.ok(Object.keys(mod).length > 0, `Expected exports from ${specifier}`);
    }

    assert.deepStrictEqual(
      tsconfig.compilerOptions.paths,
      expectedPaths,
      "tsconfig.json paths must match package.json exports",
    );
  });

  it("should resolve every CJS subpath with shared class identity when dist/cjs is built", async (t) => {
    if (!ensureFreshDistCjs()) {
      if (process.env.CI) {
        assert.fail("dist/cjs must be built in CI");
      }
      t.skip("dist/cjs not built");
      return;
    }

    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    const req = createRequire(import.meta.url);

    assert.ok(fs.existsSync(new URL(`../${pkg.main}`, import.meta.url)), `Missing main entry ${pkg.main}`);

    const cjsPkg = JSON.parse(await fs.promises.readFile(new URL("../dist/cjs/package.json", import.meta.url), "utf8"));
    assert.strictEqual(cjsPkg.type, "commonjs", "dist/cjs/package.json must declare type: commonjs");

    for (const [subpath, cond] of Object.entries(pkg.exports)) {
      const specifier = subpath === "." ? pkg.name : `${pkg.name}${subpath.slice(1)}`;
      const esmMod = await import(specifier);
      const cjsMod = req(specifier);
      assert.ok(Object.keys(cjsMod).length > 0, `Expected CJS exports from ${specifier}`);
      assert.deepStrictEqual(
        Object.keys(cjsMod).sort(),
        Object.keys(esmMod).sort(),
        `CJS and ESM exports must match for ${specifier}`,
      );
      assert.ok(
        fs.existsSync(new URL(`../${cond.require.default}`, import.meta.url)),
        `Missing CJS runtime entry for ${subpath}`,
      );
      assert.ok(
        fs.existsSync(new URL(`../${cond.require.types}`, import.meta.url)),
        `Missing CJS types for ${subpath}`,
      );
    }

    // Verify bidirectional .js <-> .d.ts parity in dist/cjs
    const cjsRoot = new URL("../dist/cjs/", import.meta.url);
    for (const dirName of NON_LIBRARY_DIRS) {
      assert.ok(!fs.existsSync(new URL(dirName, cjsRoot)), `dist/cjs must not include ${dirName}/`);
    }

    /** @param {URL} dir */
    function checkCjsParity(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const entryUrl = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
        if (entry.isDirectory()) {
          checkCjsParity(entryUrl);
        } else if (entry.name.endsWith(".d.ts")) {
          const jsUrl = new URL(entry.name.replace(/\.d\.ts$/, ".js"), dir);
          assert.ok(fs.existsSync(jsUrl), `Missing compiled CJS module for ${entryUrl.pathname}`);
        } else if (entry.name.endsWith(".js")) {
          const dtsUrl = new URL(entry.name.replace(/\.js$/, ".d.ts"), dir);
          assert.ok(fs.existsSync(dtsUrl), `Missing CJS type declaration for ${entryUrl.pathname}`);
        }
      }
    }
    checkCjsParity(cjsRoot);

    const root = req("@rviscomi/capo.js");
    const adapters = req("@rviscomi/capo.js/adapters");
    const browser = req("@rviscomi/capo.js/adapters/browser");
    assert.strictEqual(root.BrowserAdapter, browser.BrowserAdapter, "CJS subpaths must share BrowserAdapter class");
    assert.strictEqual(root.BrowserAdapter, adapters.BrowserAdapter, "CJS adapters subpath must share BrowserAdapter");
    assert.strictEqual(
      root.AdapterInterface,
      adapters.AdapterInterface,
      "CJS adapters subpath must share AdapterInterface",
    );
    const adapterInstance = new browser.BrowserAdapter();
    assert.ok(
      adapterInstance instanceof root.AdapterInterface,
      "BrowserAdapter instance must satisfy instanceof AdapterInterface across CJS subpaths",
    );

    const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Test</title></head></html>');
    const analysis = root.analyzeHead(dom.window.document.head, adapterInstance);
    assert.strictEqual(analysis.weights.length, 2, "CJS analyzeHead should analyze head using CJS BrowserAdapter");
  });

  it("should emit ESM type declarations for every export when dist/types is built", async (t) => {
    const typesEntry = new URL("../dist/types/index.d.ts", import.meta.url);
    if (!fs.existsSync(typesEntry)) {
      if (process.env.CI) {
        assert.fail("dist/types must be built in CI");
      }
      t.skip("dist/types not built");
      return;
    }

    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.ok(fs.existsSync(new URL(`../${pkg.types}`, import.meta.url)), `Missing types entry ${pkg.types}`);

    const typesRoot = new URL("../dist/types/", import.meta.url);
    for (const dirName of NON_LIBRARY_DIRS) {
      assert.ok(!fs.existsSync(new URL(dirName, typesRoot)), `dist/types must not include ${dirName}/`);
    }

    for (const [subpath, cond] of Object.entries(pkg.exports)) {
      assert.ok(fs.existsSync(new URL(`../${cond.import.types}`, import.meta.url)), `Missing ESM types for ${subpath}`);
    }
  });

  it("should whitelist only library dist outputs and exclude extension, web, and worker sources", async () => {
    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.ok(!pkg.files.includes("dist"), "Should not include raw dist/ directory");
    assert.ok(pkg.files.includes("dist/cjs"), "Should whitelist dist/cjs");
    assert.ok(pkg.files.includes("dist/types"), "Should whitelist dist/types");
    assert.ok(pkg.files.includes("!src/extension"), "Should exclude src/extension");
    assert.ok(pkg.files.includes("!src/web"), "Should exclude src/web");
    assert.ok(pkg.files.includes("!src/worker"), "Should exclude src/worker");
  });

  it("should package source archive using git archive so untracked files like .env are excluded", async () => {
    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.ok(
      pkg.scripts["package:source"].includes("git archive"),
      "package:source should use git archive to avoid bundling gitignored files like .env",
    );
  });

  it("should keep published npm tarball within size limits when dist is built", (t) => {
    const typesEntry = new URL("../dist/types/index.d.ts", import.meta.url);
    if (!ensureFreshDistCjs() || !fs.existsSync(typesEntry)) {
      if (process.env.CI) {
        assert.fail("dist/cjs and dist/types must be built in CI");
      }
      t.skip("dist/cjs or dist/types not built");
      return;
    }

    const stdout = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      encoding: "utf8",
      shell: process.platform === "win32",
    });
    const [{ size, unpackedSize, files }] = JSON.parse(stdout);
    const maxPacked = 115 * 1024;
    const maxUnpacked = 700 * 1024;
    const maxFile = 50 * 1024;

    assert.ok(size <= maxPacked, `Packed size ${size} B exceeds limit of ${maxPacked} B`);
    assert.ok(unpackedSize <= maxUnpacked, `Unpacked size ${unpackedSize} B exceeds limit of ${maxUnpacked} B`);
    for (const file of files) {
      assert.ok(file.size <= maxFile, `File "${file.path}" (${file.size} B) exceeds per-file limit of ${maxFile} B`);
    }
  });
});
