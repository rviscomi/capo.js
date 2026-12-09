/**
 * Tests for package exports
 * Verifies that all public APIs are accessible via index.js
 */

import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

describe("Package Exports", () => {
  it("should export core analyzer functions", async () => {
    const capo = await import("../src/index.js");

    assert.ok(capo.analyzeHead, "Should export analyzeHead");
    assert.ok(capo.analyzeHeadWithOrdering, "Should export analyzeHeadWithOrdering");
    assert.ok(capo.checkOrdering, "Should export checkOrdering");
    assert.ok(capo.getWeightCategory, "Should export getWeightCategory");
  });

  it("should export rules API", async () => {
    const capo = await import("../src/index.js");

    assert.ok(capo.ElementWeights, "Should export ElementWeights");
    assert.ok(capo.getWeight, "Should export getWeight");
    assert.ok(capo.getHeadWeights, "Should export getHeadWeights");
    assert.ok(capo.isMeta, "Should export isMeta");
    assert.ok(capo.isTitle, "Should export isTitle");
    assert.ok(capo.isPreconnect, "Should export isPreconnect");
    assert.ok(capo.isHighPriorityPreload, "Should export isHighPriorityPreload");
  });

  it("should export validation API", async () => {
    const capo = await import("../src/index.js");

    assert.ok(capo.VALID_HEAD_ELEMENTS, "Should export VALID_HEAD_ELEMENTS");
    assert.ok(capo.isValidElement, "Should export isValidElement");
    assert.ok(capo.hasValidationWarning, "Should export hasValidationWarning");
    assert.ok(capo.getValidationWarnings, "Should export getValidationWarnings");
    assert.ok(capo.getCustomValidations, "Should export getCustomValidations");
  });

  it("should export adapters", async () => {
    const capo = await import("../src/index.js");

    assert.ok(capo.BrowserAdapter, "Should export BrowserAdapter");
    assert.ok(capo.AdapterInterface, "Should export AdapterInterface");
    assert.ok(capo.validateAdapter, "Should export validateAdapter");
  });

  it("should work with named imports", async () => {
    const { analyzeHead, BrowserAdapter } = await import("../src/index.js");

    assert.strictEqual(typeof analyzeHead, "function");
    assert.strictEqual(typeof BrowserAdapter, "function");
  });

  it("should support subpath exports - core", async () => {
    const core = await import("../src/analyzer.js");

    assert.ok(core.analyzeHead, "Core export should work");
  });

  it("should support subpath exports - adapters", async () => {
    const adapters = await import("../src/adapters/index.js");

    assert.ok(adapters.BrowserAdapter, "Adapters export should work");
  });

  it("should exclude extension builds and archives from package files", async () => {
    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.ok(pkg.files.includes("!dist/*.zip"), "Should exclude dist/*.zip");
    assert.ok(pkg.files.includes("!dist/chrome"), "Should exclude dist/chrome");
    assert.ok(pkg.files.includes("!dist/firefox"), "Should exclude dist/firefox");
  });

  it("should package source archive using git archive so untracked files like .env are excluded", async () => {
    const pkg = JSON.parse(await fs.promises.readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.ok(
      pkg.scripts["package:source"].includes("git archive"),
      "package:source should use git archive to avoid bundling gitignored files like .env",
    );
  });
});
