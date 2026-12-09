import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { getLibraryEntryPoints, buildCjs } from "../../scripts/build-cjs.js";

describe("build-cjs", () => {
  /** @type {string} */
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capo-test-build-cjs-"));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("should collect nested library files and exclude extension, web, and worker", () => {
    const srcDir = path.join(tmpDir, "src");
    const files = {
      "index.js": "export const a = 1;\n",
      "lib/nested/helper.js": "export const b = 2;\n",
      "extension/capo.js": "console.log('ext');\n",
      "web/capo.js": "console.log('web');\n",
      "worker/worker.js": "console.log('worker');\n",
    };

    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(srcDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content);
    }

    const entries = getLibraryEntryPoints(srcDir).map((p) => path.relative(srcDir, p).replaceAll("\\", "/"));
    assert.deepEqual(entries, ["index.js", "lib/nested/helper.js"]);
  });

  it("should clean stale outputs, compile unbundled CJS files, and emit commonjs package.json", async () => {
    const srcDir = path.join(tmpDir, "src");
    const outDir = path.join(tmpDir, "dist/cjs");

    fs.mkdirSync(path.join(srcDir, "lib/nested"), { recursive: true });
    fs.mkdirSync(path.join(srcDir, "worker"), { recursive: true });
    fs.writeFileSync(path.join(srcDir, "index.js"), 'export { helper } from "./lib/nested/helper.js";\n');
    fs.writeFileSync(path.join(srcDir, "lib/nested/helper.js"), 'export const helper = "ok";\n');
    fs.writeFileSync(path.join(srcDir, "worker/worker.js"), "export default {};\n");

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "stale.js"), "// stale\n");

    await buildCjs({ srcDir, outDir });

    assert.equal(fs.existsSync(path.join(outDir, "stale.js")), false, "Should remove stale files");
    assert.equal(fs.existsSync(path.join(outDir, "index.js")), true);
    assert.equal(fs.existsSync(path.join(outDir, "lib/nested/helper.js")), true);
    assert.equal(fs.existsSync(path.join(outDir, "worker/worker.js")), false);
    const pkg = JSON.parse(fs.readFileSync(path.join(outDir, "package.json"), "utf8"));
    assert.deepEqual(pkg, { type: "commonjs" });
  });
});
