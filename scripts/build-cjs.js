import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { build } from "esbuild";

const EXCLUDED_DIRS = new Set(["extension", "web", "worker"]);

/**
 * Recursively collect library JavaScript entry points under src/,
 * excluding non-library directories (extension, web, worker) to match tsconfig.json.
 * @param {string} [srcDir="src"]
 * @returns {string[]}
 */
export function getLibraryEntryPoints(srcDir = "src") {
  /** @type {string[]} */
  const entries = [];

  /**
   * @param {string} dir
   * @param {boolean} isRoot
   */
  function walk(dir, isRoot) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (isRoot && EXCLUDED_DIRS.has(entry.name)) {
          continue;
        }
        walk(path.join(dir, entry.name), false);
      } else if (entry.name.endsWith(".js")) {
        entries.push(path.join(dir, entry.name));
      }
    }
  }

  walk(srcDir, true);
  return entries.sort();
}

/**
 * Build unbundled CommonJS modules into outDir/ and emit outDir/package.json.
 * @param {Object} [options={}]
 * @param {string} [options.srcDir="src"]
 * @param {string} [options.outDir="dist/cjs"]
 * @returns {Promise<void>}
 */
export async function buildCjs({ srcDir = "src", outDir = "dist/cjs" } = {}) {
  fs.rmSync(outDir, { recursive: true, force: true });

  await build({
    entryPoints: getLibraryEntryPoints(srcDir),
    platform: "node",
    format: "cjs",
    outbase: srcDir,
    outdir: outDir,
  });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "package.json"), JSON.stringify({ type: "commonjs" }, null, 2) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await buildCjs();
}
