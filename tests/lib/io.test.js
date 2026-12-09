import { describe, it } from "node:test";
import assert from "node:assert";
import { IO } from "../../src/lib/io.js";
import { Options } from "../../src/lib/options.js";
import { createDocument, mockConsole } from "../setup.js";

describe("IO", () => {
  describe("logElement", () => {
    it("should not throw TypeError when customValidations is undefined", () => {
      const { document } = createDocument("");
      const console = mockConsole();
      const options = new Options();
      const io = new IO(document, options, console);

      const viz = { visual: "test", style: "color: red" };
      const element = document.createElement("div");

      // This should not throw
      assert.doesNotThrow(() => {
        io.logElement({
          viz,
          weight: 1,
          element,
          isValid: true,
          // customValidations is omitted, simulating undefined
        });
      });

      const logs = console.getLogs();
      assert.strictEqual(logs.length, 1);
      assert.strictEqual(logs[0].type, "log");
    });

    it("should handle customValidations with payload", () => {
      const { document } = createDocument("");
      const console = mockConsole();
      const options = new Options();
      const io = new IO(document, options, console);

      const viz = { visual: "test", style: "color: red" };
      const element = document.createElement("div");
      const customValidations = {
        payload: { expiry: "2025-01-01" },
        warnings: [],
      };

      io.logElement({
        viz,
        weight: 1,
        element,
        isValid: true,
        customValidations,
      });

      const logs = console.getLogs();
      assert.strictEqual(logs.length, 1);
      assert.ok(logs[0].args.some((arg) => arg && arg.expiry instanceof Date));
    });

    it("should handle customValidations with warnings", () => {
      const { document } = createDocument("");
      const console = mockConsole();
      const options = new Options();
      const io = new IO(document, options, console);

      const viz = { visual: "test", style: "color: red" };
      const element = document.createElement("div");
      const customValidations = {
        warnings: ["Test warning"],
      };

      io.logElement({
        viz,
        weight: 1,
        element,
        isValid: true,
        customValidations,
      });

      const logs = console.getLogs();
      assert.strictEqual(logs.length, 1);
      assert.strictEqual(logs[0].type, "warn");
      assert.ok(logs[0].args.some((arg) => typeof arg === "string" && arg.includes("Test warning")));
    });
  });

  describe("getElementVisualization", () => {
    it("should not return striped background for invalid elements", () => {
      const { document } = createDocument("");
      const options = new Options();
      const io = new IO(document, options, mockConsole());

      const weight = 1;
      const isValid = false;
      const viz = io.getElementVisualization(weight, isValid);

      assert.ok(viz.style.includes("color:"));
      assert.ok(!viz.style.includes("background-image"));
      assert.ok(!viz.style.includes("-webkit-background-clip: text"));
      assert.ok(!viz.style.includes("color: transparent"));
    });

    it("should return normal style for valid elements", () => {
      const { document } = createDocument("");
      const options = new Options();
      const io = new IO(document, options, mockConsole());

      const weight = 1;
      const isValid = true;
      const viz = io.getElementVisualization(weight, isValid);

      assert.ok(viz.style.includes("color:"));
      assert.ok(!viz.style.includes("background-image"));
    });
  });

  describe("getHeadVisualization", () => {
    it("should return striped background for invalid elements", () => {
      const { document } = createDocument("");
      const options = new Options();
      const io = new IO(document, options, mockConsole());

      const elements = [{ weight: 1, isValid: false }];
      const viz = io.getHeadVisualization(elements);

      assert.ok(viz.styles[0].includes("background-image"));
      assert.ok(viz.styles[0].includes("repeating-linear-gradient"));
    });

    it("should return solid background for valid elements", () => {
      const { document } = createDocument("");
      const options = new Options();
      const io = new IO(document, options, mockConsole());

      const elements = [{ weight: 1, isValid: true }];
      const viz = io.getHeadVisualization(elements);

      assert.ok(viz.styles[0].includes("background-color"));
      assert.ok(!viz.styles[0].includes("background-image"));
    });
  });

  describe("formatStaticHeadHTML & initFromHTML", () => {
    it("should convert head tags to static-head", () => {
      const html = "<html><head><title>Test</title></head></html>";
      const formatted = IO.formatStaticHeadHTML(html);
      assert.strictEqual(formatted, "<html><static-head><title>Test</title></static-head></html>");
    });

    it("should wrap headless snippets with static-head", () => {
      const html = '<title>Test</title><meta charset="utf-8">';
      const formatted = IO.formatStaticHeadHTML(html);
      assert.strictEqual(formatted, '<static-head><title>Test</title><meta charset="utf-8"></static-head>');
    });

    it("should initialize head element from HTML snippet", () => {
      const { document } = createDocument("");
      const options = new Options();
      const io = new IO(document, options, mockConsole());

      io.initFromHTML("<title>Snippet Test</title>");

      const head = io.getHead();
      assert.ok(head);
      assert.strictEqual(io.isStaticHead, true);
      assert.strictEqual(head.tagName.toLowerCase(), "static-head");
      assert.ok(head.querySelector("title"));
      assert.strictEqual(head.querySelector("title").textContent, "Snippet Test");
    });

    it("should not rewrite <header> tags or match commented <head>", () => {
      const withHeader = "<html><head><title>T</title></head><body><header>H</header></body></html>";
      assert.strictEqual(
        IO.formatStaticHeadHTML(withHeader),
        "<html><static-head><title>T</title></static-head><body><header>H</header></body></html>",
      );

      const commented = "<!-- <head> --><title>T</title>";
      assert.strictEqual(
        IO.formatStaticHeadHTML(commented),
        "<static-head><!-- <head> --><title>T</title></static-head>",
      );
    });

    it("should not mutate <head> inside <script>, <style>, <title>, or quoted attributes, nor swallow </head> on <!-- in <script>", () => {
      const redditLike =
        '<html><head><script>throw Error("Deferred script in <head> must have a nonce");</script></head><body data-note="The <head> element"></body></html>';
      assert.strictEqual(
        IO.formatStaticHeadHTML(redditLike),
        '<html><static-head><script>throw Error("Deferred script in <head> must have a nonce");</script></static-head><body data-note="The <head> element"></body></html>',
      );

      const legacyScriptComment =
        '<!DOCTYPE html><html><head><title>T</title><script><!--\nconsole.log("hi");\n</script></head><body><div>Body</div><!-- end --></body></html>';
      const { document } = createDocument("");
      const io = new IO(document, new Options(), mockConsole());
      io.initFromHTML(legacyScriptComment);
      const children = Array.from(io.getHead().children).map((el) => el.tagName.toLowerCase());
      assert.deepStrictEqual(children, ["title", "script"]);

      // Unquoted apostrophes, abrupt comments (`<!-->`, `<!--->`), and `--!>` comment ends must not swallow `</head>`
      const unquotedApostropheHtml =
        '<html><!--><!---><head><!-- bang --!><meta name=description content=it\'s><title>Hi</title></head><body data-a="1"data-b="2 > <head>"><p>That\'s body</p></body></html>';
      assert.strictEqual(
        IO.formatStaticHeadHTML(unquotedApostropheHtml),
        '<html><!--><!---><static-head><!-- bang --!><meta name=description content=it\'s><title>Hi</title></static-head><body data-a="1"data-b="2 > <head>"><p>That\'s body</p></body></html>',
      );
      const ioApostrophe = new IO(document, new Options(), mockConsole());
      ioApostrophe.initFromHTML(unquotedApostropheHtml);
      assert.deepStrictEqual(
        Array.from(ioApostrophe.getHead().children).map((el) => el.tagName.toLowerCase()),
        ["meta", "title"],
      );
    });
  });

  describe("input immutability and null safety", () => {
    it("should not mutate caller viz or payload objects in logElement", () => {
      const { document } = createDocument("");
      const io = new IO(document, new Options(), mockConsole());
      const viz = { visual: "test", style: "color: red" };
      const payload = { expiry: "2025-01-01" };
      io.logElement({
        viz,
        weight: 1,
        element: document.createElement("meta"),
        isValid: true,
        customValidations: { payload, warnings: [] },
      });
      assert.strictEqual(viz.visual, "test");
      assert.strictEqual(typeof payload.expiry, "string");
    });

    it("should round-trip CSS-escaped attribute names and multiline values in stringifyElement, createElementFromSelector, and getLoggableElement", () => {
      const multilineHtml =
        '<meta 1leading="a" -1dash="b" http-equiv="Content-Security-Policy" content="\n  Frame-Ancestors \'none\';\n\tReport-Uri /csp;">';
      const { document } = createDocument(multilineHtml, { useStaticHead: false });
      const io = new IO(document, new Options(), mockConsole());
      io.initFromHTML(multilineHtml);

      const staticMeta = io.getHead().querySelector("meta");
      const liveMeta = document.head.querySelector("meta");
      assert.strictEqual(io.getLoggableElement(staticMeta), liveMeta);

      const el = document.createElement("meta");
      el.setAttribute("xml:lang", "en");
      el.setAttribute("data-foo", "bar");
      el.setAttribute("data-café", 'line1\nline2\t"quoted"');
      const selector = `${io.stringifyElement(el)}[\\64 ata-hex="val"]`;
      const recreated = io.createElementFromSelector(selector);
      assert.ok(recreated);
      assert.strictEqual(recreated.getAttribute("xml:lang"), "en");
      assert.strictEqual(recreated.getAttribute("data-foo"), "bar");
      assert.strictEqual(recreated.getAttribute("data-hex"), "val");
      assert.strictEqual(recreated.getAttribute("data-café"), 'line1\nline2\t"quoted"');
    });
  });

  describe("init static fallback", () => {
    it("should fall back to document.head instead of wrapping headless pages in static-head", async () => {
      const { document } = createDocument("<title>Live Head</title>", { useStaticHead: false });
      const options = new Options();
      const consoleMock = mockConsole();
      const io = new IO(document, options, consoleMock);

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          text: async () => "<title>No explicit head tag</title><p>Body text</p>",
        });

      try {
        await io.init();
      } finally {
        globalThis.fetch = originalFetch;
      }

      assert.strictEqual(io.isStaticHead, false);
      assert.strictEqual(io.getHead(), document.head);
      assert.strictEqual(io.getHead()?.querySelector("p"), null);
    });

    it("should set head to null when fetched document has no <head> and document.head is absent", async () => {
      const { document } = createDocument("", { useStaticHead: false });
      document.head.remove();
      const options = new Options();
      const io = new IO(document, options, mockConsole());

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          text: async () => '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>',
        });

      try {
        await io.init();
      } finally {
        globalThis.fetch = originalFetch;
      }

      assert.strictEqual(io.isStaticHead, false);
      assert.strictEqual(io.getHead(), null);
    });

    it("should fall back to document.head when static fetch returns HTTP 403/404 HTML or non-HTML content-type", async () => {
      const { document } = createDocument(
        '<title>Live Page</title><meta name="viewport" content="width=device-width">',
        {
          useStaticHead: false,
        },
      );
      const io403 = new IO(document, new Options(), mockConsole());
      const originalFetch = globalThis.fetch;
      let cancelled403 = false;
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: false,
          status: 403,
          headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
          body: /** @type {any} */ ({
            cancel: async () => {
              cancelled403 = true;
            },
          }),
          text: async () =>
            '<html><head><title>Just a moment...</title><meta http-equiv="refresh" content="360"></head></html>',
        });

      try {
        await io403.init();
      } finally {
        globalThis.fetch = originalFetch;
      }

      assert.strictEqual(cancelled403, true);
      assert.strictEqual(io403.isStaticHead, false);
      assert.strictEqual(io403.getHead(), document.head);
      assert.strictEqual(io403.getHead()?.querySelector("title")?.textContent, "Live Page");

      const ioJson = new IO(document, new Options(), mockConsole());
      let cancelledJson = false;
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          body: /** @type {any} */ ({
            cancel: async () => {
              cancelledJson = true;
            },
          }),
          text: async () => '{"html":"<head><title>JSON</title></head>"}',
        });

      try {
        await ioJson.init();
      } finally {
        globalThis.fetch = originalFetch;
      }

      assert.strictEqual(cancelledJson, true);
      assert.strictEqual(ioJson.isStaticHead, false);
      assert.strictEqual(ioJson.getHead(), document.head);
    });

    it("should mark only duplicate occurrences (2nd+) as invalid in logAnalysis, matching hasValidationWarning", async () => {
      const { analyzeHead } = await import("../../src/analyzer.js");
      const { BrowserAdapter } = await import("../../src/adapters/browser.js");
      const { hasValidationWarning } = await import("../../src/lib/validation.js");
      const adapter = new BrowserAdapter();
      const { document } = createDocument("");
      const io = new IO(document, new Options(), mockConsole());
      io.initFromHTML(
        '<title>First</title><title>Second</title><meta name="viewport" content="width=device-width"><meta name="viewport" content="width=device-width">',
      );
      const head = io.getHead();
      const result = analyzeHead(head, adapter);
      const logged = io.logAnalysis(result);

      assert.strictEqual(logged.length, 4);
      for (const entry of logged) {
        assert.strictEqual(entry.isValid, !hasValidationWarning(entry.element, adapter));
      }
      assert.strictEqual(logged[0].isValid, true);
      assert.strictEqual(logged[1].isValid, false);
      assert.strictEqual(logged[2].isValid, true);
      assert.strictEqual(logged[3].isValid, false);
    });
  });
});
