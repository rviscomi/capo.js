/**
 * Tests for BrowserAdapter
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { BrowserAdapter } from "../../src/adapters/browser.js";

describe("BrowserAdapter", () => {
  /** @type {BrowserAdapter} */
  let adapter;
  /** @type {Document} */
  let document;

  // Helper to create a DOM element
  function createElement(/** @type {string} */ html) {
    const dom = new JSDOM(`<!DOCTYPE html><html><head>${html}</head><body></body></html>`);
    document = dom.window.document;
    return document.head.firstElementChild;
  }

  // Create adapter before each test
  function setup() {
    adapter = new BrowserAdapter();
  }

  describe("isElement", () => {
    it("should return true for element nodes", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.isElement(el), true);
    });

    it("should return false for text nodes", () => {
      setup();
      const el = createElement("<title>Test</title>");
      const textNode = el?.firstChild;
      assert.equal(adapter.isElement(textNode), false);
    });

    it("should return false for null", () => {
      setup();
      assert.equal(adapter.isElement(null), false);
    });

    it("should return false for undefined", () => {
      setup();
      assert.equal(adapter.isElement(undefined), false);
    });
  });

  describe("getTagName", () => {
    it("should return lowercase tag name for meta", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.getTagName(el), "meta");
    });

    it("should return lowercase tag name for LINK", () => {
      setup();
      const el = createElement('<LINK rel="stylesheet" href="/styles.css">');
      assert.equal(adapter.getTagName(el), "link");
    });

    it("should return lowercase tag name for script", () => {
      setup();
      const el = createElement('<script src="/app.js"></script>');
      assert.equal(adapter.getTagName(el), "script");
    });

    it("should return empty string for null", () => {
      setup();
      assert.equal(adapter.getTagName(null), "");
    });
  });

  describe("getAttribute", () => {
    it("should get attribute value", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.getAttribute(el, "charset"), "utf-8");
    });

    it("should be case-insensitive for attribute names", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.getAttribute(el, "CHARSET"), "utf-8");
      assert.equal(adapter.getAttribute(el, "Charset"), "utf-8");
    });

    it("should return null for missing attribute", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.getAttribute(el, "name"), null);
    });

    it("should get http-equiv attribute", () => {
      setup();
      const el = createElement('<meta http-equiv="content-type" content="text/html; charset=utf-8">');
      assert.equal(adapter.getAttribute(el, "http-equiv"), "content-type");
    });

    it("should return null for null node", () => {
      setup();
      assert.equal(adapter.getAttribute(null, "charset"), null);
    });
  });

  describe("hasAttribute", () => {
    it("should return true when attribute exists", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.hasAttribute(el, "charset"), true);
    });

    it("should return false when attribute does not exist", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.hasAttribute(el, "name"), false);
    });

    it("should be case-insensitive", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.hasAttribute(el, "CHARSET"), true);
    });

    it("should return false for null node", () => {
      setup();
      assert.equal(adapter.hasAttribute(null, "charset"), false);
    });
  });

  describe("getAttributeNames", () => {
    it("should return all attribute names", () => {
      setup();
      const el = createElement('<meta charset="utf-8" name="viewport" content="width=device-width">');
      const names = adapter.getAttributeNames(el);
      assert.deepEqual(names.sort(), ["charset", "content", "name"].sort());
    });

    it("should return empty array for element with no attributes", () => {
      setup();
      const el = createElement("<title>Test</title>");
      assert.deepEqual(adapter.getAttributeNames(el), []);
    });

    it("should return empty array for null node", () => {
      setup();
      assert.deepEqual(adapter.getAttributeNames(null), []);
    });
  });

  describe("getTextContent", () => {
    it("should get text content from title", () => {
      setup();
      const el = createElement("<title>My Page Title</title>");
      assert.equal(adapter.getTextContent(el), "My Page Title");
    });

    it("should get text content from inline script", () => {
      setup();
      const el = createElement('<script>console.log("test");</script>');
      assert.equal(adapter.getTextContent(el), 'console.log("test");');
    });

    it("should get text content from inline style", () => {
      setup();
      const el = createElement("<style>body { margin: 0; }</style>");
      assert.equal(adapter.getTextContent(el), "body { margin: 0; }");
    });

    it("should return empty string for empty element", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.getTextContent(el), "");
    });

    it("should return empty string for null node", () => {
      setup();
      assert.equal(adapter.getTextContent(null), "");
    });
  });

  describe("getChildren", () => {
    it("should return array of child elements", () => {
      setup();
      const dom = new JSDOM(`
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <title>Test</title>
            <link rel="stylesheet" href="/styles.css">
          </head>
          <body></body>
        </html>
      `);
      const head = dom.window.document.querySelector("head");
      const children = adapter.getChildren(head);

      assert.equal(children.length, 3);
      assert.equal(adapter.getTagName(children[0]), "meta");
      assert.equal(adapter.getTagName(children[1]), "title");
      assert.equal(adapter.getTagName(children[2]), "link");
    });

    it("should exclude text nodes", () => {
      const dom = new JSDOM(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body></body></html>`);
      const head = dom.window.document.querySelector("head");
      assert.ok(head);
      // Manually insert a text node
      const textNode = dom.window.document.createTextNode("Text node");
      head.insertBefore(textNode, head.firstChild);

      const children = adapter.getChildren(head);

      // Should only get the <meta>, not text nodes (element.children already filters)
      assert.equal(children.length, 1);
      assert.equal(adapter.getTagName(children[0]), "meta");
    });

    it("should return empty array for element with no children", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.deepEqual(adapter.getChildren(el), []);
    });

    it("should return empty array for null node", () => {
      setup();
      assert.deepEqual(adapter.getChildren(null), []);
    });

    it("should return existing child elements for noscript without reparsing", () => {
      setup();
      const dom = new JSDOM(
        `<!DOCTYPE html><html><head><noscript><link rel="stylesheet" href="/a.css"></noscript></head><body></body></html>`,
      );
      const noscript = dom.window.document.head.querySelector("noscript");
      assert.ok(noscript);
      const children = adapter.getChildren(noscript);

      assert.equal(children.length, 1);
      assert.ok(noscript.firstElementChild);
      assert.equal(children[0], noscript.firstElementChild);
      assert.equal(children[0].parentElement, noscript);
    });

    it("should parse raw text noscript content in an inert document", () => {
      setup();
      // Enable scripting in JSDOM so the HTML parser treats <noscript> as rawtext, matching live browsers
      const dom = new JSDOM(
        `<!DOCTYPE html><html><head><noscript><link rel="stylesheet" href="/a.css"><img src="x" onerror="window.__xss=true"></noscript></head><body></body></html>`,
        { runScripts: "dangerously" },
      );
      const doc = dom.window.document;
      const noscript = doc.head.querySelector("noscript");
      assert.ok(noscript);
      assert.equal(noscript.children.length, 0, "Scripting-enabled DOM stores <noscript> content as raw text");

      let createdOnLiveDoc = false;
      const origCreateElement = doc.createElement.bind(doc);
      doc.createElement = /** @type {typeof doc.createElement} */ (
        (/** @type {string} */ tagName, /** @type {any} */ options) => {
          createdOnLiveDoc = true;
          return origCreateElement(tagName, options);
        }
      );

      const children = adapter.getChildren(noscript);

      assert.equal(createdOnLiveDoc, false, "Should not create elements on the live ownerDocument");
      assert.equal(dom.window.__xss, undefined, "Inert document must not execute inline event handlers");
      assert.equal(children.length, 2);
      assert.equal(adapter.getTagName(children[0]), "link");
      assert.equal(adapter.getTagName(children[1]), "img");
      assert.notEqual(children[0].ownerDocument, doc, "Parsed elements must belong to an inert document");
      assert.equal(children[0].ownerDocument.defaultView, null, "Inert document must have no browsing context");

      // Repeated calls return stable cached references
      const secondCall = adapter.getChildren(noscript);
      assert.equal(secondCall[0], children[0]);
      assert.equal(secondCall[1], children[1]);
    });

    it("should not double-decode escaped HTML entities inside noscript parsed via DOMParser", () => {
      setup();
      const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body></body></html>`);
      const parsed = new dom.window.DOMParser().parseFromString(
        `<static-head><noscript>&lt;img src="x"&gt;</noscript></static-head>`,
        "text/html",
      );
      const noscript = parsed.querySelector("noscript");
      assert.ok(noscript);
      assert.deepEqual(adapter.getChildren(noscript), []);
    });
  });

  describe("getParent and getSiblings", () => {
    it("should return parent element for child nodes and null for root/null", () => {
      setup();
      const dom = new JSDOM(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head></html>`);
      const head = dom.window.document.head;
      const meta = head.querySelector("meta");
      assert.equal(adapter.getParent(meta), head);
      assert.equal(adapter.getParent(dom.window.document.documentElement), null);
      assert.equal(adapter.getParent(null), null);
    });

    it("should return sibling elements excluding the node itself", () => {
      setup();
      const dom = new JSDOM(
        `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><link rel="stylesheet" href="/a.css"></head></html>`,
      );
      const head = dom.window.document.head;
      const title = head.querySelector("title");
      const siblings = adapter.getSiblings(title);
      assert.equal(siblings.length, 2);
      assert.equal(adapter.getTagName(siblings[0]), "meta");
      assert.equal(adapter.getTagName(siblings[1]), "link");
      assert.deepEqual(adapter.getSiblings(dom.window.document.documentElement), []);
      assert.deepEqual(adapter.getSiblings(null), []);
    });

    it("should return empty array when element is the only child", () => {
      setup();
      const dom = new JSDOM(`<!DOCTYPE html><html><head><meta charset="utf-8"></head></html>`);
      const meta = dom.window.document.head.querySelector("meta");
      assert.deepEqual(adapter.getSiblings(meta), []);
    });
  });

  describe("getLocation", () => {
    it("should return null (not available in browser DOM)", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.getLocation(el), null);
    });
  });

  describe("getCharacterPosition", () => {
    it("should return null for null or detached elements", () => {
      setup();
      assert.equal(adapter.getCharacterPosition(null), null);
      const el = createElement('<meta charset="utf-8">');
      assert.ok(el);
      const detached = document.createElement("meta");
      detached.setAttribute("charset", "utf-8");
      assert.equal(adapter.getCharacterPosition(detached), null);
    });

    it("should include doctype and measure UTF-8 byte length", () => {
      setup();
      const dom = new JSDOM('<!DOCTYPE html><html><head><title>Café 🚀</title><meta charset="utf-8"></head></html>');
      const meta = dom.window.document.querySelector("meta");
      const expected = new TextEncoder().encode(
        '<!DOCTYPE html><html><head><title>Café 🚀</title><meta charset="utf-8">',
      ).byteLength;
      assert.equal(adapter.getCharacterPosition(meta), expected);
    });

    it("should distinguish duplicate identical tags and normalize static-head offsets", () => {
      setup();
      const padding = "x".repeat(1100);
      const dom = new JSDOM(
        `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${padding}</title><meta charset="utf-8"></head></html>`,
      );
      const metas = dom.window.document.querySelectorAll("meta");
      const firstPos = adapter.getCharacterPosition(metas[0]);
      const secondPos = adapter.getCharacterPosition(metas[1]);
      assert.ok(firstPos !== null && firstPos < 100);
      assert.ok(secondPos !== null && secondPos > 1024);

      const staticDom = new JSDOM(
        '<!DOCTYPE html><html><static-head><title>Hi</title><meta charset="utf-8"></static-head><body></body></html>',
      );
      const staticMeta = staticDom.window.document.querySelector("meta");
      const liveDom = new JSDOM(
        '<!DOCTYPE html><html><head><title>Hi</title><meta charset="utf-8"></head><body></body></html>',
      );
      const liveMeta = liveDom.window.document.querySelector("meta");
      assert.equal(adapter.getCharacterPosition(staticMeta), adapter.getCharacterPosition(liveMeta));
    });

    it("should ignore merged <body> attributes when normalizing static-head offsets", () => {
      setup();
      const bodyAttrs = `class="page-home ${"theme-token ".repeat(40)}" data-expr="a>b"`;
      const staticDom = new JSDOM(
        `<!DOCTYPE html><html><!-- banner --><static-head><title>Hi</title><meta charset="utf-8"></static-head><body ${bodyAttrs}></body></html>`,
      );
      const liveDom = new JSDOM(
        `<!DOCTYPE html><html><!-- banner --><head><title>Hi</title><meta charset="utf-8"></head><body ${bodyAttrs}></body></html>`,
      );
      const staticMeta = staticDom.window.document.querySelector("meta");
      const liveMeta = liveDom.window.document.querySelector("meta");
      assert.equal(adapter.getCharacterPosition(staticMeta), adapter.getCharacterPosition(liveMeta));
    });

    it("should preserve pre-html comments and match exact raw UTF-8 byte offsets via IO.initFromHTML", async () => {
      setup();
      const { IO } = await import("../../src/lib/io.js");
      const { Options } = await import("../../src/lib/options.js");

      const licenseBanner = `<!-- ${"Copyright 2026 Example Corp. ".repeat(40)} -->`;
      const rawHtml = `\n      ${licenseBanner}\n      <!doctype html>\n      <html\n        lang="en-US"\n        data-theme="light dark"\n      >\n        <head>\n          <meta charset="UTF-8" />\n          <title>MDN-like</title>\n        </head>\n        <body></body>\n      </html>`;

      const io = new IO(document, new Options());
      io.initFromHTML(rawHtml);
      const meta = io.getHead().querySelector("meta[charset]");

      const rawTagEnd = rawHtml.indexOf('<meta charset="UTF-8" />') + '<meta charset="UTF-8" />'.length;
      const expectedBytes = new TextEncoder().encode(rawHtml.slice(0, rawTagEnd)).byteLength;
      assert.ok(expectedBytes > 1024, "Raw offset should exceed 1024 bytes due to leading comment and whitespace");
      assert.equal(adapter.getCharacterPosition(meta), expectedBytes);

      // Direct JSDOM (without IO) should also count comments before <html>
      const directDom = new JSDOM(`${licenseBanner}<!DOCTYPE html><html><head><meta charset="utf-8"></head></html>`);
      const directMeta = directDom.window.document.querySelector("meta");
      const directPos = adapter.getCharacterPosition(directMeta);
      assert.ok(directPos !== null && directPos > 1024);
    });

    it("should resolve exact raw byte offsets past nested <template> blocks and unquoted apostrophe attributes", async () => {
      setup();
      const { IO } = await import("../../src/lib/io.js");
      const { Options } = await import("../../src/lib/options.js");

      const rawHtml = [
        "<!DOCTYPE html><html><head>",
        "<meta name=description content=it's>",
        '<template id="outer"><template id="inner"><div></template><meta name="inside-outer" content="1"></template>',
        '<meta charset="utf-8">',
        "<title>Nested Template</title>",
        "</head><body><p>That's all</p></body></html>",
      ].join("");

      const io = new IO(document, new Options());
      io.initFromHTML(rawHtml);
      const meta = io.getHead().querySelector("meta[charset]");
      const expectedEnd = rawHtml.indexOf('<meta charset="utf-8">') + '<meta charset="utf-8">'.length;
      const expectedBytes = new TextEncoder().encode(rawHtml.slice(0, expectedEnd)).byteLength;
      assert.equal(adapter.getCharacterPosition(meta), expectedBytes);

      // Non-void HTML tag with `/>` (e.g. `<span/>`) is not self-closing in text/html DOM parsing
      const spanHtml = '<head><meta name=a><span/><meta name=b></span><meta charset="utf-8"></head>';
      const ioSpan = new IO(document, new Options());
      ioSpan.initFromHTML(spanHtml);
      const spanMeta = ioSpan.getHead().querySelector("meta[charset]");
      const spanExpectedEnd = spanHtml.indexOf('<meta charset="utf-8">') + '<meta charset="utf-8">'.length;
      assert.equal(
        adapter.getCharacterPosition(spanMeta),
        new TextEncoder().encode(spanHtml.slice(0, spanExpectedEnd)).byteLength,
      );

      // Document with <html> but no explicit <head> should still resolve exact raw UTF-8 byte offsets
      const implicitHeadHtml = `<!-- ${"x".repeat(40)} -->\n<!doctype html>\n<html lang="en"><meta charset="utf-8"><title>No Head</title><body><p>Body</p></body></html>`;
      const ioImplicit = new IO(document, new Options());
      ioImplicit.initFromHTML(implicitHeadHtml);
      const implicitMeta = ioImplicit.getHead().querySelector("meta[charset]");
      const implicitExpectedEnd = implicitHeadHtml.indexOf('<meta charset="utf-8">') + '<meta charset="utf-8">'.length;
      assert.equal(
        adapter.getCharacterPosition(implicitMeta),
        new TextEncoder().encode(implicitHeadHtml.slice(0, implicitExpectedEnd)).byteLength,
      );
    });
  });

  describe("stringify", () => {
    it("should stringify element with single attribute", () => {
      setup();
      const el = createElement('<meta charset="utf-8">');
      assert.equal(adapter.stringify(el), '<meta charset="utf-8">');
    });

    it("should stringify element with multiple attributes", () => {
      setup();
      const el = createElement('<meta name="viewport" content="width=device-width">');
      const str = adapter.stringify(el);
      assert.ok(str.includes("<meta"));
      assert.ok(str.includes('name="viewport"'));
      assert.ok(str.includes('content="width=device-width"'));
    });

    it("should stringify element with no attributes", () => {
      setup();
      const el = createElement("<title>Test</title>");
      assert.equal(adapter.stringify(el), "<title>");
    });

    it("should escape quotes in attribute values", () => {
      setup();
      const el = createElement('<meta content="value with &quot;quotes&quot;">');
      const str = adapter.stringify(el);
      assert.ok(str.includes('content="value with &quot;quotes&quot;"'));
    });

    it("should handle invalid node", () => {
      setup();
      assert.equal(adapter.stringify(null), "[invalid node]");
    });
  });
});
