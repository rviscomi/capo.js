import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { buildPagesRedirectSite, renderRedirectHtml } from "../../scripts/build-pages-redirect.js";

/**
 * Execute the inline `<script>` inside generated redirect HTML against a mock `location`.
 * @param {string} html
 * @param {{ pathname: string, search?: string, hash?: string }} loc
 * @returns {string | null}
 */
function runInlineRedirectScript(html, { pathname, search = "", hash = "" }) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, "Expected inline <script> in redirect HTML");

  /** @type {string | null} */
  let replacedWith = null;
  const context = vm.createContext({
    URL,
    location: {
      pathname,
      search,
      hash,
      replace(/** @type {string} */ url) {
        replacedWith = url;
      },
    },
  });
  vm.runInContext(match[1], context);
  return replacedWith;
}

describe("build-pages-redirect", () => {
  it("generates per-doc HTML redirect stubs, 404.html, .nojekyll, and copies docs/public assets", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capo-pages-redirect-"));
    try {
      const docsDir = path.join(tmpDir, "docs");
      const outDir = path.join(tmpDir, "out");
      fs.mkdirSync(path.join(docsDir, "src", "content", "docs", "user"), { recursive: true });
      fs.mkdirSync(path.join(docsDir, "public"), { recursive: true });

      fs.writeFileSync(path.join(docsDir, "src", "content", "docs", "index.mdx"), "# Home\n");
      fs.writeFileSync(path.join(docsDir, "src", "content", "docs", "user", "demo.mdx"), "# Demo\n");
      fs.writeFileSync(path.join(docsDir, "src", "content", "docs", "user", "extension.mdx"), "# Ext\n");
      fs.writeFileSync(path.join(docsDir, "public", "capo-social-alt.webp"), "webp-bytes");

      const { routes } = buildPagesRedirectSite({ docsDir, outDir });
      assert.deepStrictEqual(routes, ["/", "/user/demo/", "/user/extension/"]);

      assert.ok(fs.existsSync(path.join(outDir, ".nojekyll")));
      assert.ok(fs.existsSync(path.join(outDir, "404.html")));
      assert.strictEqual(fs.readFileSync(path.join(outDir, "capo-social-alt.webp"), "utf8"), "webp-bytes");

      const extHtml = fs.readFileSync(path.join(outDir, "user", "extension", "index.html"), "utf8");
      assert.ok(extHtml.includes('<link rel="canonical" href="https://capo.rviscomi.dev/user/extension/" />'));
      assert.ok(
        extHtml.includes('<meta http-equiv="refresh" content="0; url=https://capo.rviscomi.dev/user/extension/" />'),
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("strips /capo.js prefix, preserves query/hash, and prevents protocol-relative open redirects", () => {
    const html = renderRedirectHtml("https://capo.rviscomi.dev/");

    assert.strictEqual(
      runInlineRedirectScript(html, {
        pathname: "/capo.js/user/demo/",
        search: "?url=https%3A%2F%2Fexample.com%2F",
        hash: "#results",
      }),
      "https://capo.rviscomi.dev/user/demo/?url=https%3A%2F%2Fexample.com%2F#results",
    );

    assert.strictEqual(runInlineRedirectScript(html, { pathname: "/capo.js" }), "https://capo.rviscomi.dev/");
    assert.strictEqual(runInlineRedirectScript(html, { pathname: "/capo.js/" }), "https://capo.rviscomi.dev/");

    // Double-slash after /capo.js must never redirect off-origin to https://evil.example
    assert.strictEqual(
      runInlineRedirectScript(html, { pathname: "/capo.js//evil.example/phish" }),
      "https://capo.rviscomi.dev/evil.example/phish",
    );
  });
});
