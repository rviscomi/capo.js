import { describe, it } from "node:test";
import assert from "node:assert";
import {
  normalizeHeaders,
  parseContentTypeHeader,
  parseLinkHeader,
  parseOriginTrialHeader,
  parseQuotedString,
  parseStructuredFieldList,
  splitCSPPolicies,
  splitHeaderList,
} from "../../src/lib/headers.js";

describe("headers.js", () => {
  describe("normalizeHeaders", () => {
    it("should normalize Fetch Headers instance", () => {
      const h = new Headers();
      h.append("Content-Type", "text/html; charset=utf-8");
      h.append("Link", "</a.css>; rel=preload; as=style");
      h.append("Link", "</b.js>; rel=preload; as=script");

      const normalized = normalizeHeaders(h);
      assert.deepStrictEqual(normalized["content-type"], ["text/html; charset=utf-8"]);
      assert.strictEqual(normalized["link"].length, 1);
      assert.ok(normalized["link"][0].includes("</a.css>"));
      assert.ok(normalized["link"][0].includes("</b.js>"));
    });

    it("should normalize tuple iterables and Maps", () => {
      const entries = [
        ["X-Test", "one"],
        ["x-test", "two"],
        [null, "ignored"],
        ["x-null", null],
      ];
      const normalized = normalizeHeaders(/** @type {any} */ (entries));
      assert.deepStrictEqual(normalized["x-test"], ["one", "two"]);
      assert.strictEqual(normalized["null"], undefined);
      assert.strictEqual(normalized["x-null"], undefined);
    });

    it("should normalize plain objects including Node IncomingHttpHeaders with undefined values", () => {
      /** @type {Record<string, string | string[] | undefined>} */
      const raw = {
        "Content-Type": "text/html; charset=utf-8",
        Link: ["</a.css>; rel=preload; as=style", "</b.js>; rel=preload; as=script"],
        "X-Optional": undefined,
      };
      const normalized = normalizeHeaders(raw);
      assert.deepStrictEqual(normalized["content-type"], ["text/html; charset=utf-8"]);
      assert.strictEqual(normalized["link"].length, 2);
      assert.strictEqual(normalized["x-optional"], undefined);
    });

    it("should return empty object for null or undefined", () => {
      assert.deepStrictEqual(normalizeHeaders(null), {});
      assert.deepStrictEqual(normalizeHeaders(undefined), {});
    });
  });

  describe("splitHeaderList & parseQuotedString", () => {
    it("should split commas outside quotes and angle brackets", () => {
      const raw =
        '<https://fonts.googleapis.com/css2?family=Inter:wght@400,700>; rel=preload; as=style, </img.jpg>; rel=preload; as=image; imagesrcset="a.jpg 1x, b.jpg 2x"';
      const parts = splitHeaderList(raw, { respectAngleBrackets: true });
      assert.strictEqual(parts.length, 2);
      assert.ok(parts[0].includes("wght@400,700"));
      assert.ok(parts[1].includes('imagesrcset="a.jpg 1x, b.jpg 2x"'));
    });

    it("should unwrap escaped RFC 9110 and strict RFC 8941 quoted strings", () => {
      assert.deepStrictEqual(parseQuotedString('"hello \\"world\\" \\\\ test"'), {
        valid: true,
        value: 'hello "world" \\ test',
      });
      assert.strictEqual(parseQuotedString('"unterminated').valid, false);
      // RFC 9110 quoted-pair allows escaping any VCHAR (e.g. \x), whereas strictAscii (RFC 8941) allows only \" and \\
      assert.deepStrictEqual(parseQuotedString('"allowed\\xescape"'), {
        valid: true,
        value: "allowedxescape",
      });
      assert.strictEqual(parseQuotedString('"bad\\xescape"', { strictAscii: true }).valid, false);
    });
  });

  describe("parseLinkHeader", () => {
    it("should parse valid multi-entry Link header with commas in URIs and quoted params", () => {
      const value =
        '<https://fonts.googleapis.com/css2?family=Inter:wght@400,700>; rel="preload"; as=style, </hero.jpg>; rel=preload; as=image; imagesrcset="hero-1x.jpg 1x, hero-2x.jpg 2x"; fetchpriority=high; crossorigin';
      const parsed = parseLinkHeader(value);
      assert.strictEqual(parsed.length, 2);
      assert.strictEqual(parsed[0].valid, true);
      assert.strictEqual(parsed[0].url, "https://fonts.googleapis.com/css2?family=Inter:wght@400,700");
      assert.deepStrictEqual(parsed[0].rels, ["preload"]);
      assert.strictEqual(parsed[0].params.as, "style");

      assert.strictEqual(parsed[1].valid, true);
      assert.strictEqual(parsed[1].url, "/hero.jpg");
      assert.strictEqual(parsed[1].params.imagesrcset, "hero-1x.jpg 1x, hero-2x.jpg 2x");
      assert.strictEqual(parsed[1].params.fetchpriority, "high");
      assert.strictEqual(parsed[1].params.crossorigin, true);
    });

    it("should flag malformed Link header syntax, missing rel, single quotes, and unclosed angle brackets without swallowing next entry", () => {
      const missingBrackets = parseLinkHeader("/missing-brackets.css; rel=preload");
      assert.strictEqual(missingBrackets.length, 1);
      assert.strictEqual(missingBrackets[0].valid, false);

      const missingRel = parseLinkHeader("</app.js>; as=script");
      assert.strictEqual(missingRel[0].valid, false);

      const singleQuoted = parseLinkHeader("</app.js>; rel='preload'; as=script");
      assert.strictEqual(singleQuoted[0].valid, false);

      const unclosedFirst = parseLinkHeader("<broken.css; rel=preload, </valid.js>; rel=preload; as=script");
      assert.strictEqual(unclosedFirst.length, 2);
      assert.strictEqual(unclosedFirst[0].valid, false);
      assert.strictEqual(unclosedFirst[1].valid, true);
      assert.strictEqual(unclosedFirst[1].url, "/valid.js");

      // RFC 8187 ext-value parameter (e.g. title*=UTF-8''hello%20world) is valid unquoted
      const extValueParam = parseLinkHeader("</a.css>; rel=preload; as=style; title*=UTF-8''hello%20world");
      assert.strictEqual(extValueParam.length, 1);
      assert.strictEqual(extValueParam[0].valid, true);
      assert.strictEqual(extValueParam[0].params["title*"], "UTF-8''hello%20world");
    });
  });

  describe("parseStructuredFieldList", () => {
    it("should distinguish double-quoted strings from unquoted tokens and reject trailing commas or URLs in http-token mode", () => {
      const items = parseStructuredFieldList('"/rules.json", Sec-CH-UA, "bad');
      assert.strictEqual(items.length, 3);
      assert.strictEqual(items[0].type, "string");
      assert.strictEqual(items[0].value, "/rules.json");
      assert.strictEqual(items[1].type, "token");
      assert.strictEqual(items[1].value, "Sec-CH-UA");
      assert.strictEqual(items[2].type, "invalid");

      const trailingComma = parseStructuredFieldList('"/rules.json",');
      assert.strictEqual(trailingComma.length, 2);
      assert.strictEqual(trailingComma[1].type, "invalid");

      const urlInHttpToken = parseStructuredFieldList("https://example.com, text/html, Sec-CH-UA", {
        tokenMode: "http-token",
      });
      assert.strictEqual(urlInHttpToken[0].type, "invalid");
      assert.strictEqual(urlInHttpToken[1].type, "invalid");
      assert.strictEqual(urlInHttpToken[2].type, "token");
    });
  });

  describe("parseOriginTrialHeader", () => {
    it("should split comma-separated quoted and unquoted tokens", () => {
      const entries = parseOriginTrialHeader('"TokenOne==", TokenTwo==');
      assert.strictEqual(entries.length, 2);
      assert.strictEqual(entries[0].valid, true);
      assert.strictEqual(entries[0].token, "TokenOne==");
      assert.strictEqual(entries[1].valid, true);
      assert.strictEqual(entries[1].token, "TokenTwo==");
    });
  });

  describe("parseContentTypeHeader & splitCSPPolicies", () => {
    it("should parse media type and double-quoted charset while rejecting single quotes in HTTP mode", () => {
      const parsed = parseContentTypeHeader('TEXT/HTML; charset="UTF-8"');
      assert.strictEqual(parsed.valid, true);
      assert.strictEqual(parsed.mediaType, "text/html");
      assert.strictEqual(parsed.charset, "UTF-8");
      assert.strictEqual(parsed.hasCharsetParam, true);

      const singleQuotedHttp = parseContentTypeHeader("text/html; charset='utf-8'");
      assert.strictEqual(singleQuotedHttp.valid, false);

      const singleQuotedMeta = parseContentTypeHeader("text/html; charset='utf-8'", { allowSingleQuotes: true });
      assert.strictEqual(singleQuotedMeta.valid, true);
      assert.strictEqual(singleQuotedMeta.charset, "utf-8");

      const malformedQuote = parseContentTypeHeader('text/html; charset="utf-8"extra');
      assert.strictEqual(malformedQuote.valid, false);
    });

    it("should split CSP policy lists on commas", () => {
      const policies = splitCSPPolicies("default-src 'self', script-src https://example.com");
      assert.deepStrictEqual(policies, ["default-src 'self'", "script-src https://example.com"]);
    });
  });
});
