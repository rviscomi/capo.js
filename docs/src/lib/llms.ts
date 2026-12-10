export interface LlmsDocEntry {
  id: string;
  data: {
    title: string;
    description?: string;
  };
}

export interface RenderLlmsTxtOptions {
  site?: URL | undefined;
  base?: string;
}

const DOC_ORDER = [
  "index",
  "user/quick-start",
  "user/rules",
  "user/validation",
  "user/config",
  "user/assessment-mode",
  "user/extension",
  "user/wordpress",
  "user/demo",
  "developer/custom-adapters",
  "migration-v2",
  "developer/crx-local",
  "developer/contributing",
];

const DOC_ORDER_INDEX = new Map(DOC_ORDER.map((id, index) => [id, index]));

export function compareDocIds(a: string, b: string): number {
  const indexA = DOC_ORDER_INDEX.get(a);
  const indexB = DOC_ORDER_INDEX.get(b);
  if (indexA !== undefined && indexB !== undefined) {
    return indexA - indexB;
  }
  if (indexA !== undefined) {
    return -1;
  }
  if (indexB !== undefined) {
    return 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function formatDocUrl(id: string, site?: URL, base = "/"): string {
  const origin = site?.origin ?? "https://rviscomi.github.io";
  const normalizedBase = base.replace(/\/+$/, "");
  const slug = id === "index" ? "" : id.replace(/^\/+|\/+$/g, "");
  const path = slug ? `${normalizedBase}/${slug}/` : `${normalizedBase}/`;
  return new URL(path, origin).href;
}

export function formatEntry(doc: LlmsDocEntry, site?: URL, base = "/"): string {
  const url = formatDocUrl(doc.id, site, base);
  const normalizedDescription = doc.data.description?.trim().replace(/\s+/g, " ");
  const description = normalizedDescription ? `: ${normalizedDescription}` : "";
  return `- [${doc.data.title}](${url})${description}`;
}

export function renderLlmsTxt(docs: LlmsDocEntry[], { site, base = "/" }: RenderLlmsTxtOptions = {}): string {
  const sortedDocs = [...docs].sort((a, b) => compareDocIds(a.id, b.id));

  const userDocs: LlmsDocEntry[] = [];
  const developerDocs: LlmsDocEntry[] = [];
  const otherDocs: LlmsDocEntry[] = [];

  for (const doc of sortedDocs) {
    if (doc.id === "index" || doc.id === "" || doc.id.startsWith("user/")) {
      userDocs.push(doc);
    } else if (doc.id.startsWith("developer/") || doc.id === "migration-v2") {
      developerDocs.push(doc);
    } else {
      otherDocs.push(doc);
    }
  }

  const lines = [
    "# capo.js",
    "",
    "> capo.js (`@rviscomi/capo.js`) analyzes and validates the `<head>` of HTML documents and related HTTP response headers to optimize loading performance and HTML specification conformance.",
    "",
    "capo.js scores `<head>` elements across 11 weight tiers (from pragma directives and `<title>` down to deferred scripts, prefetch/prerender hints, and everything else) and flags HTML spec violations, duplicate or invalid `<meta>` tags, unnecessary or invalid preloads, expired/mismatched origin trial tokens, and `<head>` vs. HTTP header conflicts. It is available as a programmatic Node/browser library (`@rviscomi/capo.js`), Chrome/Firefox extension, and WordPress plugin.",
  ];

  const sections: Array<{ heading: string; entries: LlmsDocEntry[] }> = [
    { heading: "User guides", entries: userDocs },
    { heading: "Developer guides", entries: developerDocs },
    { heading: "Other", entries: otherDocs },
  ];

  for (const { heading, entries } of sections) {
    if (entries.length === 0) {
      continue;
    }
    lines.push("", `## ${heading}`, "", ...entries.map((doc) => formatEntry(doc, site, base)));
  }

  lines.push(
    "",
    "## Optional",
    "",
    "- [GitHub repository](https://github.com/rviscomi/capo.js): Source code, issue tracker, and programmatic API README.",
    "- [npm package (`@rviscomi/capo.js`)](https://www.npmjs.com/package/@rviscomi/capo.js): Package exports (`analyzeHead`, `checkOrdering`, `validateHeaders`, rules, and adapters).",
    "- [Ordering rules source](https://github.com/rviscomi/capo.js/blob/main/src/lib/rules.js): Weight definitions and element classification logic.",
    "- [Validation rules source](https://github.com/rviscomi/capo.js/blob/main/src/lib/validation.js): Element and header validation entry points and `ruleId` definitions.",
    "",
  );

  return lines.join("\n");
}
