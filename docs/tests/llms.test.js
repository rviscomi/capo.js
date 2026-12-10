import { describe, it, expect } from "vitest";
import { compareDocIds, formatDocUrl, formatEntry, renderLlmsTxt } from "../src/lib/llms.ts";

describe("llms.txt generator", () => {
  describe("formatDocUrl", () => {
    it("formats index and empty ids to the base root URL", () => {
      const site = new URL("https://rviscomi.github.io");
      expect(formatDocUrl("index", site, "/capo.js")).toBe("https://rviscomi.github.io/capo.js/");
      expect(formatDocUrl("", site, "/capo.js/")).toBe("https://rviscomi.github.io/capo.js/");
    });

    it("normalizes leading and trailing slashes in ids and base", () => {
      const site = new URL("https://example.com");
      expect(formatDocUrl("user/rules", site, "/capo.js/")).toBe("https://example.com/capo.js/user/rules/");
      expect(formatDocUrl("/user/rules/", site, "/capo.js")).toBe("https://example.com/capo.js/user/rules/");
      expect(formatDocUrl("user/rules", site, "/")).toBe("https://example.com/user/rules/");
    });

    it("falls back to the default origin when site is undefined", () => {
      expect(formatDocUrl("user/validation", undefined, "/capo.js")).toBe(
        "https://rviscomi.github.io/capo.js/user/validation/",
      );
    });
  });

  describe("formatEntry", () => {
    it("normalizes multiline and extra whitespace in descriptions", () => {
      const entry = formatEntry(
        {
          id: "user/rules",
          data: {
            title: "The rules of capo.js",
            description: "  Learn how capo.js\n  classifies   elements.  ",
          },
        },
        new URL("https://rviscomi.github.io"),
        "/capo.js",
      );
      expect(entry).toBe(
        "- [The rules of capo.js](https://rviscomi.github.io/capo.js/user/rules/): Learn how capo.js classifies elements.",
      );
    });

    it("omits the colon when description is missing or blank", () => {
      const entry = formatEntry(
        { id: "user/demo", data: { title: "Demo", description: "   " } },
        new URL("https://rviscomi.github.io"),
        "/capo.js",
      );
      expect(entry).toBe("- [Demo](https://rviscomi.github.io/capo.js/user/demo/)");
    });
  });

  describe("compareDocIds", () => {
    it("prioritizes core guides over alphabetical order and falls back deterministically", () => {
      const ids = ["user/extension", "user/zeta", "user/quick-start", "user/alpha", "index", "user/rules"];
      expect([...ids].sort(compareDocIds)).toEqual([
        "index",
        "user/quick-start",
        "user/rules",
        "user/extension",
        "user/alpha",
        "user/zeta",
      ]);
    });
  });

  describe("renderLlmsTxt", () => {
    it("groups docs into User guides, Developer guides, and Other while omitting empty sections", () => {
      const output = renderLlmsTxt(
        [
          { id: "developer/custom-adapters", data: { title: "Custom Adapters", description: "Build adapters." } },
          { id: "user/validation", data: { title: "Validation", description: "Validate head." } },
          { id: "user/quick-start", data: { title: "Quick start", description: "Get started." } },
        ],
        { site: new URL("https://rviscomi.github.io"), base: "/capo.js" },
      );

      expect(output).toContain("## User guides");
      expect(output).toContain("## Developer guides");
      expect(output).not.toContain("## Other");
      expect(output).toContain("## Optional");
      expect(output.indexOf("Quick start")).toBeLessThan(output.indexOf("Validation"));
      expect(output.endsWith("\n")).toBe(true);
    });

    it("includes Other section when uncategorized docs exist and omits empty sections", () => {
      const output = renderLlmsTxt([{ id: "changelog", data: { title: "Changelog", description: "Release notes." } }], {
        site: new URL("https://rviscomi.github.io"),
        base: "/capo.js",
      });

      expect(output).not.toContain("## User guides");
      expect(output).not.toContain("## Developer guides");
      expect(output).toContain("## Other");
      expect(output).toContain("- [Changelog](https://rviscomi.github.io/capo.js/changelog/): Release notes.");
    });
  });
});
