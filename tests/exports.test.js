/**
 * Tests for package exports
 * Verifies that all public APIs are accessible via index.js
 */

import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";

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
  });

  it("should export validation API", async () => {
    const capo = await import("@rviscomi/capo.js");

    assert.ok(capo.VALID_HEAD_ELEMENTS, "Should export VALID_HEAD_ELEMENTS");
    assert.ok(capo.isValidElement, "Should export isValidElement");
    assert.ok(capo.hasValidationWarning, "Should export hasValidationWarning");
    assert.ok(capo.getValidationWarnings, "Should export getValidationWarnings");
    assert.ok(capo.getCustomValidations, "Should export getCustomValidations");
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
    for (const subpath of Object.keys(pkg.exports)) {
      const specifier = subpath === "." ? pkg.name : `${pkg.name}${subpath.slice(1)}`;
      const mod = await import(specifier);
      assert.ok(Object.keys(mod).length > 0, `Expected exports from ${specifier}`);
    }
  });

  it("should resolve every CJS subpath with shared class identity when dist/cjs is built", async (t) => {
    const cjsEntry = new URL("../dist/cjs/index.js", import.meta.url);
    if (!fs.existsSync(cjsEntry)) {
      if (process.env.CI) {
        assert.fail("dist/cjs must be built in CI");
      }
      t.skip("dist/cjs not built");
      return;
    }

    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    const req = createRequire(import.meta.url);

    for (const [subpath, cond] of Object.entries(pkg.exports)) {
      const specifier = subpath === "." ? pkg.name : `${pkg.name}${subpath.slice(1)}`;
      const mod = req(specifier);
      assert.ok(Object.keys(mod).length > 0, `Expected CJS exports from ${specifier}`);
      assert.ok(
        fs.existsSync(new URL(`../${cond.require.types}`, import.meta.url)),
        `Missing CJS types for ${subpath}`,
      );
    }

    // Verify every emitted .d.ts in dist/cjs has a matching compiled .js sibling
    const cjsRoot = new URL("../dist/cjs/", import.meta.url);
    /** @param {URL} dir */
    function checkCjsParity(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const entryUrl = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
        if (entry.isDirectory()) {
          checkCjsParity(entryUrl);
        } else if (entry.name.endsWith(".d.ts")) {
          const jsUrl = new URL(entry.name.replace(/\.d\.ts$/, ".js"), dir);
          assert.ok(fs.existsSync(jsUrl), `Missing compiled CJS module for ${entryUrl.pathname}`);
        }
      }
    }
    checkCjsParity(cjsRoot);

    const root = req("@rviscomi/capo.js");
    const browser = req("@rviscomi/capo.js/adapters/browser");
    assert.strictEqual(root.BrowserAdapter, browser.BrowserAdapter, "CJS subpaths must share BrowserAdapter class");
    assert.ok(
      new browser.BrowserAdapter() instanceof root.AdapterInterface,
      "BrowserAdapter instance must satisfy instanceof AdapterInterface across CJS subpaths",
    );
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
});
