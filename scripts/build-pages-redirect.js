import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_TARGET_ORIGIN = "https://capo.rviscomi.dev";
const DEFAULT_LEGACY_PREFIX = "/capo.js";

/**
 * Escape special HTML characters in attribute/text interpolations.
 * @param {string} value
 * @returns {string}
 */
function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render a standalone HTML redirect document for a canonical destination URL.
 * Preserves any runtime subpath (after stripping `legacyPrefix`), query string,
 * and hash while verifying the resolved destination stays on `targetOrigin`.
 *
 * @param {string} canonicalUrl
 * @param {{ targetOrigin?: string, legacyPrefix?: string }} [options={}]
 * @returns {string}
 */
export function renderRedirectHtml(
  canonicalUrl,
  { targetOrigin = DEFAULT_TARGET_ORIGIN, legacyPrefix = DEFAULT_LEGACY_PREFIX } = {},
) {
  const escapedCanonical = escapeHtml(canonicalUrl);
  const serializedOrigin = JSON.stringify(targetOrigin);
  const serializedPrefix = JSON.stringify(legacyPrefix.replace(/\/+$/, ""));

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Redirecting to capo.rviscomi.dev…</title>
    <link rel="canonical" href="${escapedCanonical}" />
    <meta http-equiv="refresh" content="0; url=${escapedCanonical}" />
    <script>
      (function () {
        var origin = ${serializedOrigin};
        var prefix = ${serializedPrefix};
        var path = location.pathname;
        if (prefix && (path === prefix || path.indexOf(prefix + "/") === 0)) {
          path = path.slice(prefix.length);
        }
        var safePath = "/" + path.replace(/^\\/+/, "");
        var target = new URL(safePath + location.search + location.hash, origin);
        if (target.origin === origin) {
          location.replace(target.href);
        }
      })();
    </script>
  </head>
  <body>
    <p>Redirecting to <a href="${escapedCanonical}">${escapedCanonical}</a>…</p>
  </body>
</html>
`;
}

/**
 * Recursively collect `.md` and `.mdx` content slugs relative to `contentDir`.
 * @param {string} contentDir
 * @param {string} [prefix=""]
 * @returns {string[]}
 */
function collectDocSlugs(contentDir, prefix = "") {
  if (!fs.existsSync(contentDir)) {
    return [];
  }
  /** @type {string[]} */
  const slugs = [];
  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = path.join(contentDir, entry.name);
    if (entry.isDirectory()) {
      slugs.push(...collectDocSlugs(fullPath, rel));
    } else if (entry.isFile() && /\.(md|mdx)$/i.test(entry.name)) {
      const withoutExt = rel.replace(/\.(md|mdx)$/i, "");
      const normalized = withoutExt === "index" ? "" : withoutExt.replace(/\/index$/i, "");
      slugs.push(normalized);
    }
  }
  return slugs;
}

/**
 * Build a static GitHub Pages redirect site that forwards every legacy
 * `/capo.js/*` doc route (plus a catch-all `404.html`) to `targetOrigin`
 * and preserves `docs/public` assets (e.g. social preview images).
 *
 * @param {{
 *   docsDir: string,
 *   outDir: string,
 *   targetOrigin?: string,
 *   legacyPrefix?: string,
 * }} options
 * @returns {{ routes: string[] }}
 */
export function buildPagesRedirectSite({
  docsDir,
  outDir,
  targetOrigin = DEFAULT_TARGET_ORIGIN,
  legacyPrefix = DEFAULT_LEGACY_PREFIX,
}) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const publicDir = path.join(docsDir, "public");
  if (fs.existsSync(publicDir)) {
    fs.cpSync(publicDir, outDir, { recursive: true });
  }

  const contentDir = path.join(docsDir, "src", "content", "docs");
  const slugs = Array.from(new Set(["", ...collectDocSlugs(contentDir)])).sort();

  /** @type {string[]} */
  const routes = [];
  for (const slug of slugs) {
    const routePath = slug ? `/${slug}/` : "/";
    const canonicalUrl = new URL(routePath, targetOrigin).href;
    const htmlPath = slug ? path.join(outDir, slug, "index.html") : path.join(outDir, "index.html");
    fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
    fs.writeFileSync(htmlPath, renderRedirectHtml(canonicalUrl, { targetOrigin, legacyPrefix }), "utf8");
    routes.push(routePath);
  }

  const fallbackUrl = new URL("/", targetOrigin).href;
  fs.writeFileSync(
    path.join(outDir, "404.html"),
    renderRedirectHtml(fallbackUrl, { targetOrigin, legacyPrefix }),
    "utf8",
  );
  fs.writeFileSync(path.join(outDir, ".nojekyll"), "", "utf8");

  return { routes };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const docsDir = path.resolve(repoRoot, process.argv[2] || "docs");
  const outDir = path.resolve(repoRoot, process.argv[3] || "dist/pages-redirect");
  const { routes } = buildPagesRedirectSite({ docsDir, outDir });
  console.log(`Generated GitHub Pages redirect stub (${routes.length} routes + 404.html) in ${outDir}`);
}
