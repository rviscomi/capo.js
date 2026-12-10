/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from "vitest";
import { resolvePageOrigin, buildRunUrl, buildShareUrl, parseProxyResponse } from "../src/lib/capoClient.js";

describe("capoClient helpers", () => {
  describe("resolvePageOrigin", () => {
    it("returns origin for valid http/https URL on URL tab", () => {
      expect(resolvePageOrigin("URL", "https://example.com/path?foo=bar", "https://capo.test/user/demo/")).toBe(
        "https://example.com",
      );
      expect(resolvePageOrigin("URL", "http://localhost:8080/page", "https://capo.test/user/demo/")).toBe(
        "http://localhost:8080",
      );
    });

    it("ignores non-http(s) or malformed URLs", () => {
      expect(resolvePageOrigin("URL", "ftp://example.com/file", "https://capo.test/user/demo/")).toBeUndefined();
      expect(resolvePageOrigin("URL", "javascript:alert(1)", "https://capo.test/user/demo/")).toBeUndefined();
      expect(resolvePageOrigin("URL", "not a url", "https://capo.test/user/demo/")).toBeUndefined();
      expect(resolvePageOrigin("URL", "", "https://capo.test/user/demo/")).toBeUndefined();
    });

    it("does not leak stale ?url= into HTML tab runs without ?gist=", () => {
      expect(
        resolvePageOrigin(
          "HTML",
          "https://example.com/",
          "https://capo.test/user/demo/?url=https%3A%2F%2Fstale.com%2F",
        ),
      ).toBeUndefined();
    });

    it("preserves ?url= origin on HTML tab when viewing a shared ?gist= permalink", () => {
      expect(
        resolvePageOrigin(
          "HTML",
          "https://www.example.com/",
          "https://capo.test/user/demo/?url=https%3A%2F%2Fshared.example.org%2Fpage&gist=abc123",
        ),
      ).toBe("https://shared.example.org");
    });

    it("rejects non-http(s) ?url= on shared ?gist= permalink", () => {
      expect(
        resolvePageOrigin("HTML", undefined, "https://capo.test/user/demo/?url=javascript%3Aalert(1)&gist=abc123"),
      ).toBeUndefined();
    });
  });

  describe("buildRunUrl", () => {
    const placeholder = "https://www.example.com/";

    it("sets ?url= and clears ?gist= for non-placeholder URLs", () => {
      const next = buildRunUrl(
        "https://capo.test/user/demo/?gist=abc123&url=https%3A%2F%2Fold.example%2F",
        "https://new.example/page",
        placeholder,
      );
      expect(next?.toString()).toBe("https://capo.test/user/demo/?url=https%3A%2F%2Fnew.example%2Fpage");
    });

    it("returns null for placeholder URL when no url/gist query params exist", () => {
      expect(buildRunUrl("https://capo.test/user/demo/", placeholder, placeholder)).toBeNull();
    });

    it("clears stale ?url= and ?gist= when running placeholder URL", () => {
      const next = buildRunUrl(
        "https://capo.test/user/demo/?url=https%3A%2F%2Fstale.example%2F&gist=abc123",
        placeholder,
        placeholder,
      );
      expect(next?.toString()).toBe("https://capo.test/user/demo/");
    });
  });

  describe("buildShareUrl", () => {
    it("sets ?url= and ?gist= when sharing from URL tab", () => {
      const shareUrl = buildShareUrl("https://capo.test/user/demo/", "URL", "https://target.example/foo", "deadbeef");
      expect(shareUrl.searchParams.get("url")).toBe("https://target.example/foo");
      expect(shareUrl.searchParams.get("gist")).toBe("deadbeef");
    });

    it("deletes ?url= and sets ?gist= when sharing from HTML tab", () => {
      const shareUrl = buildShareUrl(
        "https://capo.test/user/demo/?url=https%3A%2F%2Fstale.example%2F",
        "HTML",
        "https://stale.example/",
        "deadbeef",
      );
      expect(shareUrl.searchParams.has("url")).toBe(false);
      expect(shareUrl.searchParams.get("gist")).toBe("deadbeef");
    });
  });

  describe("parseProxyResponse", () => {
    it("parses JSON response with html, headers, url, and status", async () => {
      const response = new Response(
        JSON.stringify({
          url: "https://example.com/final",
          status: 200,
          headers: { "content-type": "text/html", link: "<https://cdn.example.com>; rel=preconnect" },
          html: "<html><head></head></html>",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json;charset=utf-8" },
        },
      );
      const result = await parseProxyResponse(response);
      expect(result).toEqual({
        url: "https://example.com/final",
        status: 200,
        headers: { "content-type": "text/html", link: "<https://cdn.example.com>; rel=preconnect" },
        html: "<html><head></head></html>",
      });
    });

    it("falls back to plain-text HTML when response is not JSON", async () => {
      const response = new Response("<html><head></head></html>", {
        status: 200,
        headers: { "Content-Type": "text/plain;charset=utf-8" },
      });
      const result = await parseProxyResponse(response);
      expect(result).toEqual({
        html: "<html><head></head></html>",
        headers: null,
      });
    });
  });
});
