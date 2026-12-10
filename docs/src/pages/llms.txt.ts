import type { APIRoute } from "astro";
import { getCollection, type CollectionEntry } from "astro:content";

export const prerender = true;

function formatDocUrl(id: string, site: URL | undefined, base: string): string {
  const origin = site?.origin ?? "https://rviscomi.github.io";
  const normalizedBase = base.replace(/\/+$/, "");
  const path = id === "index" ? `${normalizedBase}/` : `${normalizedBase}/${id}/`;
  return new URL(path, origin).href;
}

function formatEntry(doc: CollectionEntry<"docs">, site: URL | undefined, base: string): string {
  const url = formatDocUrl(doc.id, site, base);
  const description = doc.data.description ? `: ${doc.data.description}` : "";
  return `- [${doc.data.title}](${url})${description}`;
}

export const GET: APIRoute = async ({ site }) => {
  const docs = (await getCollection("docs")).sort((a, b) => a.id.localeCompare(b.id));
  const base = import.meta.env.BASE_URL;

  const userDocs = docs.filter((doc) => doc.id === "index" || doc.id.startsWith("user/"));
  const developerDocs = docs.filter(
    (doc) => doc.id.startsWith("developer/") || doc.id === "migration-v2"
  );
  const otherDocs = docs.filter(
    (doc) => !userDocs.includes(doc) && !developerDocs.includes(doc)
  );

  const lines = [
    "# capo.js",
    "",
    "> capo.js (`@rviscomi/capo.js`) analyzes and validates the `<head>` of HTML documents and related HTTP response headers to optimize loading performance and HTML specification conformance.",
    "",
    "capo.js scores `<head>` elements across 11 weight tiers (from pragma directives and `<title>` down to deferred scripts, prefetch/prerender hints, and everything else) and flags HTML spec violations, duplicate or invalid `<meta>` tags, unnecessary or invalid preloads, expired/mismatched origin trial tokens, and `<head>` vs. HTTP header conflicts. It is available as a programmatic Node/browser library (`@rviscomi/capo.js`), Chrome/Firefox extension, and WordPress plugin.",
    "",
    "## User guides",
    "",
    ...userDocs.map((doc) => formatEntry(doc, site, base)),
    "",
    "## Developer guides",
    "",
    ...developerDocs.map((doc) => formatEntry(doc, site, base)),
  ];

  if (otherDocs.length > 0) {
    lines.push("", "## Other", "", ...otherDocs.map((doc) => formatEntry(doc, site, base)));
  }

  lines.push(
    "",
    "## Optional",
    "",
    "- [GitHub repository](https://github.com/rviscomi/capo.js): Source code, issue tracker, and programmatic API README.",
    "- [npm package (`@rviscomi/capo.js`)](https://www.npmjs.com/package/@rviscomi/capo.js): Package exports (`analyzeHead`, `checkOrdering`, `validateHeaders`, rules, and adapters).",
    "- [Ordering rules source](https://github.com/rviscomi/capo.js/blob/main/src/lib/rules.js): Weight definitions and element classification logic.",
    "- [Validation rules source](https://github.com/rviscomi/capo.js/blob/main/src/lib/validation.js): Element and header validation entry points and `ruleId` definitions.",
    ""
  );

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
