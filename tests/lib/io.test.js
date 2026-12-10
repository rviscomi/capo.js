import { describe, it } from "node:test";
import assert from "node:assert";
import { JSDOM } from "jsdom";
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

      /** @type {Array<[string, string]>} */
      const captured = [];
      const stubDoc = {
        createElement: () => ({
          setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => captured.push([k, v]),
        }),
      };
      const stubIo = new IO(/** @type {any} */ (stubDoc), new Options(), mockConsole());
      stubIo.createElementFromSelector('meta[data\\=eq="val\\=ue"]');
      assert.deepStrictEqual(captured, [["data=eq", "val=ue"]]);
    });

    it("should mark only the 2nd+ duplicate title/base/viewport/text-scale elements invalid in logAnalysis", () => {
      const html = `
        <title>First</title>
        <title>Second</title>
        <base href="/a/">
        <base href="/b/">
        <meta name="viewport" content="width=device-width">
        <meta name="viewport" content="width=device-width">
        <meta name="text-scale" content="scale">
        <meta name="text-scale" content="legacy">
      `;
      const { head } = createDocument(html);
      const io = new IO(head.ownerDocument, new Options(), {
        ...mockConsole(),
        groupCollapsed() {},
        groupEnd() {},
      });
      const els = Array.from(head.children);
      const result = {
        weights: els.map((element, idx) => ({ element, weight: 10 - (idx < 2 ? 1 : 0) })),
        validationWarnings: [
          { ruleId: "no-duplicate-title", warning: "dup title", elements: [els[0], els[1]] },
          { ruleId: "no-duplicate-base", warning: "dup base", elements: [els[2], els[3]] },
          { ruleId: "valid-meta-viewport", warning: "dup viewport", elements: [els[4], els[5]] },
          { ruleId: "valid-meta-text-scale", warning: "dup text-scale", elements: [els[6], els[7]] },
        ],
        customValidations: [],
        headerValidations: [],
        headElement: head,
      };
      const logged = io.logAnalysis(result);
      assert.deepStrictEqual(
        logged.map((entry) => entry.isValid),
        [true, false, true, false, true, false, true, false],
      );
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
      assert.strictEqual(io.headers, null);
    });

    it("should capture response.headers on static fetch and clear them on redirect or fallback", async () => {
      const dom = new JSDOM("<!doctype html><html><head><title>Test</title></head></html>", {
        url: "https://example.com/page",
      });
      const options = new Options();
      const io = new IO(dom.window.document, options, mockConsole());

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          url: "https://example.com/page",
          redirected: false,
          type: "basic",
          headers: new Headers({ "Content-Type": "text/html; charset=utf-8", "X-UA-Compatible": "IE=edge" }),
          text: async () => "<!doctype html><html><head><title>Test</title></head></html>",
        });

      try {
        await io.init();
      } finally {
        globalThis.fetch = originalFetch;
      }

      assert.strictEqual(io.isStaticHead, true);
      assert.strictEqual(io.headers?.get("x-ua-compatible"), "IE=edge");

      // Redirected response should not capture headers
      const ioRedirect = new IO(dom.window.document, options, mockConsole());
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          url: "https://example.com/login",
          redirected: true,
          type: "basic",
          headers: new Headers({ "X-UA-Compatible": "IE=edge" }),
          text: async () => "<!doctype html><html><head><title>Login</title></head></html>",
        });

      try {
        await ioRedirect.init();
      } finally {
        globalThis.fetch = originalFetch;
      }

      assert.strictEqual(ioRedirect.headers, null);

      // Service Worker synthetic response (empty url), non-ok response, or commented-out <head> should not capture headers
      const ioSynthetic = new IO(dom.window.document, options, mockConsole());
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          url: "",
          redirected: false,
          type: "default",
          headers: new Headers({ "Content-Type": "text/plain;charset=UTF-8" }),
          text: async () => "<!doctype html><html><head><title>SW</title></head></html>",
        });

      try {
        await ioSynthetic.init();
      } finally {
        globalThis.fetch = originalFetch;
      }
      assert.strictEqual(ioSynthetic.headers, null);

      // Service Worker controlled page (navigator.serviceWorker.controller set) should not capture headers
      const swDom = new JSDOM("<!doctype html><html><head><title>SW Controlled</title></head></html>", {
        url: "https://example.com/page",
      });
      Object.defineProperty(swDom.window.navigator, "serviceWorker", {
        value: { controller: {} },
        configurable: true,
      });
      const ioSwControlled = new IO(swDom.window.document, options, mockConsole());
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          url: "https://example.com/page",
          redirected: false,
          type: "basic",
          headers: new Headers({ "Content-Type": "text/html; charset=utf-8", "X-UA-Compatible": "IE=edge" }),
          text: async () => "<!doctype html><html><head><title>SW Controlled</title></head></html>",
        });

      try {
        await ioSwControlled.init();
      } finally {
        globalThis.fetch = originalFetch;
      }
      assert.strictEqual(ioSwControlled.isStaticHead, true);
      assert.strictEqual(ioSwControlled.headers, null);

      // Resource timing entry with workerStart > 0 should also reject headers
      const workerTimingDom = new JSDOM("<!doctype html><html><head><title>SW Timing</title></head></html>", {
        url: "https://example.com/page",
      });
      workerTimingDom.window.performance.getEntriesByType = /** @type {any} */ (
        (/** @type {string} */ type) =>
          type === "resource" ? [{ name: "https://example.com/page", workerStart: 12.5 }] : []
      );
      const ioWorkerTiming = new IO(workerTimingDom.window.document, options, mockConsole());
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          url: "https://example.com/page",
          redirected: false,
          type: "basic",
          headers: new Headers({ "Content-Type": "text/html; charset=utf-8" }),
          text: async () => "<!doctype html><html><head><title>SW Timing</title></head></html>",
        });

      try {
        await ioWorkerTiming.init();
      } finally {
        globalThis.fetch = originalFetch;
      }
      assert.strictEqual(ioWorkerTiming.headers, null);

      const ioCommentedHead = new IO(dom.window.document, options, mockConsole());
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          ok: true,
          url: "https://example.com/page",
          redirected: false,
          type: "basic",
          headers: new Headers({ "Content-Type": "text/html; charset=utf-8" }),
          text: async () => "<!-- <head><title>Fake</title></head> --><p>No real head</p>",
        });

      try {
        await ioCommentedHead.init();
      } finally {
        globalThis.fetch = originalFetch;
      }
      assert.strictEqual(ioCommentedHead.isStaticHead, false);
      assert.strictEqual(ioCommentedHead.headers, null);
    });

    it("should ignore <head> inside HTML comments when falling back to document.head in init", async () => {
      const { document } = createDocument("<title>Live Head</title>", { useStaticHead: false });
      const io = new IO(document, new Options(), mockConsole());

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () =>
        /** @type {Response} */ ({
          text: async () => "<!-- <head> --><title>Commented head</title><p>Body text</p>",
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
  });

  describe("logHeaderValidations", () => {
    it("should log header validations in a collapsed group without printf injection or numeric weight styling", () => {
      /** @type {{ groupCollapsed: any[][], warn: any[][], groupEnd: number }} */
      const calls = { groupCollapsed: [], warn: [], groupEnd: 0 };
      const output = {
        log: () => {},
        warn: (/** @type {any[]} */ ...args) => calls.warn.push(args),
        error: () => {},
        groupCollapsed: (/** @type {any[]} */ ...args) => calls.groupCollapsed.push(args),
        groupEnd: () => {
          calls.groupEnd++;
        },
      };
      const io = new IO(null, new Options(), output);

      io.logHeaderValidations([
        {
          ruleId: "no-refresh-header",
          header: "Refresh",
          value: "5",
          warnings: ["Refresh auto-refreshes are discouraged."],
        },
        {
          ruleId: "valid-link-header",
          header: "Link",
          value: "</caf%c3%a9.css>; rel=preload",
          warnings: ['Missing "as" parameter.'],
          payload: { url: "/caf%c3%a9.css" },
        },
      ]);

      assert.strictEqual(calls.groupCollapsed.length, 1);
      assert.strictEqual(calls.warn.length, 2);
      // First arg is canonical header prefix (no % specifiers); second arg combines value + warnings (never /^\d+$/)
      assert.strictEqual(calls.warn[0][0], "Refresh:");
      assert.ok(calls.warn[0][1].startsWith("5\n"));
      assert.strictEqual(calls.warn[1][0], "Link:");
      assert.ok(!calls.warn[1][0].includes("%"));
      assert.deepStrictEqual(calls.warn[1][2], { url: "/caf%c3%a9.css" });
      assert.strictEqual(calls.groupEnd, 1);
    });

    it("should log clean response headers without printf format-string injection when responseHeaders are provided", () => {
      /** @type {{ groupCollapsed: any[][], log: any[][], warn: any[][], groupEnd: number }} */
      const calls = { groupCollapsed: [], log: [], warn: [], groupEnd: 0 };
      const output = {
        log: (/** @type {any[]} */ ...args) => calls.log.push(args),
        warn: (/** @type {any[]} */ ...args) => calls.warn.push(args),
        groupCollapsed: (/** @type {any[]} */ ...args) => calls.groupCollapsed.push(args),
        groupEnd: () => {
          calls.groupEnd++;
        },
      };
      const io = new IO(null, new Options(), output);

      io.logHeaderValidations([], {
        "content-type": ["text/html; charset=UTF-8"],
        link: ["</caf%c3%a9.css>; rel=preload; as=style"],
        age: ["3304"],
      });

      assert.strictEqual(calls.groupCollapsed.length, 1);
      assert.ok(calls.groupCollapsed[0][0].includes("HTTP response headers (0 warnings)"));
      assert.strictEqual(calls.warn.length, 0);
      assert.deepStrictEqual(calls.log, [
        ["content-type:", "text/html; charset=UTF-8"],
        ["link:", "</caf%c3%a9.css>; rel=preload; as=style"],
        ["age:", "3304"],
      ]);
      assert.strictEqual(calls.groupEnd, 1);

      // Should log nothing when neither warnings nor responseHeaders are present
      const emptyCalls = { groupCollapsed: 0, log: 0, warn: 0, groupEnd: 0 };
      const emptyIo = new IO(null, new Options(), {
        log: () => emptyCalls.log++,
        warn: () => emptyCalls.warn++,
        groupCollapsed: () => emptyCalls.groupCollapsed++,
        groupEnd: () => emptyCalls.groupEnd++,
      });
      emptyIo.logHeaderValidations([]);
      assert.deepStrictEqual(emptyCalls, { groupCollapsed: 0, log: 0, warn: 0, groupEnd: 0 });
    });

    it("should log both warning headers and remaining clean responseHeaders without duplicating warned headers", () => {
      /** @type {{ groupCollapsed: any[][], log: any[][], warn: any[][], groupEnd: number }} */
      const calls = { groupCollapsed: [], log: [], warn: [], groupEnd: 0 };
      const output = {
        log: (/** @type {any[]} */ ...args) => calls.log.push(args),
        warn: (/** @type {any[]} */ ...args) => calls.warn.push(args),
        groupCollapsed: (/** @type {any[]} */ ...args) => calls.groupCollapsed.push(args),
        groupEnd: () => {
          calls.groupEnd++;
        },
      };
      const io = new IO(null, new Options(), output);

      io.logHeaderValidations(
        [
          {
            ruleId: "no-x-powered-by",
            header: "X-Powered-By",
            value: "Express",
            warnings: ["Remove X-Powered-By header."],
          },
          {
            ruleId: "valid-link-header",
            header: "Link",
            value: "</bad.js>; rel=preload",
            warnings: ['Missing "as" parameter.'],
          },
        ],
        {
          "content-type": ["text/html; charset=UTF-8"],
          "x-powered-by": ["Express"],
          link: ["</bad.js>; rel=preload", "</good.css>; rel=preload; as=style"],
          age: ["120"],
        },
      );

      assert.strictEqual(calls.groupCollapsed.length, 1);
      assert.ok(calls.groupCollapsed[0][0].includes("HTTP response headers (2 warnings)"));
      assert.strictEqual(calls.warn.length, 2);
      assert.strictEqual(calls.warn[0][0], "X-Powered-By:");
      assert.strictEqual(calls.warn[1][0], "Link:");
      assert.deepStrictEqual(calls.log, [
        ["content-type:", "text/html; charset=UTF-8"],
        ["link:", "</good.css>; rel=preload; as=style"],
        ["age:", "120"],
      ]);
      assert.strictEqual(calls.groupEnd, 1);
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
