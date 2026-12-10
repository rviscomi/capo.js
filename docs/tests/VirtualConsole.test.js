/**
 * @vitest-environment jsdom
 */
import { describe, it, beforeEach, expect } from "vitest";
import { VirtualConsole } from "../src/lib/VirtualConsole.js";

describe("VirtualConsole", () => {
  let virtualConsole;

  beforeEach(() => {
    if (!customElements.get("virtual-console")) {
      customElements.define("virtual-console", VirtualConsole);
    }
    virtualConsole = document.createElement("virtual-console");
    document.body.appendChild(virtualConsole);
  });

  it("should clear content and reset active group", () => {
    virtualConsole.groupCollapsed("unclosed outer group");
    virtualConsole.groupCollapsed("unclosed nested group");
    virtualConsole.clear();
    expect(virtualConsole.innerHTML).toBe("");
    virtualConsole.log("after clear");
    const logDiv = virtualConsole.querySelector(".log");
    expect(logDiv).toBeTruthy();
    expect(logDiv.textContent).toBe("after clear");

    virtualConsole.groupCollapsed("new group");
    virtualConsole.log("inside new group");
    virtualConsole.groupEnd();
    expect(virtualConsole.querySelector("details > .log")?.textContent).toBe("inside new group");
  });

  it("should highlight HTML", () => {
    const html = "&lt;div class=&quot;test&quot;&gt;content&lt;/div&gt;";
    const highlighted = virtualConsole.highlightHTML(html);
    expect(highlighted).toContain('<span class="tag">div</span>');
    expect(highlighted).toContain('<span class="attr">class</span>');
    expect(highlighted).toContain('<span class="val">&quot;test&quot;</span>');
  });

  it("should highlight JSON", () => {
    const json =
      "&quot;key&quot;: &quot;value&quot;, &quot;number&quot;: 123, &quot;bool&quot;: true, &quot;null&quot;: null";
    const highlighted = virtualConsole.highlightJSON(json);
    expect(highlighted).toContain('<span class="key">&quot;key&quot;:</span>');
    expect(highlighted).toContain('<span class="string">&quot;value&quot;</span>');
    expect(highlighted).toContain('<span class="number">123</span>');
    expect(highlighted).toContain('<span class="boolean">true</span>');
    expect(highlighted).toContain('<span class="null">null</span>');
  });

  it("should render log elements", () => {
    virtualConsole.log("test message");
    const logDiv = virtualConsole.querySelector(".log");
    expect(logDiv).toBeTruthy();
    expect(logDiv.textContent).toBe("test message");
  });

  it("should render warn elements", () => {
    virtualConsole.warn("warning message");
    const warnDiv = virtualConsole.querySelector(".warn");
    expect(warnDiv).toBeTruthy();
    expect(warnDiv.textContent).toBe("warning message");
  });

  it("should render error elements", () => {
    virtualConsole.error("error message");
    const errorDiv = virtualConsole.querySelector(".error");
    expect(errorDiv).toBeTruthy();
    expect(errorDiv.textContent).toBe("error message");
  });

  it("should handle grouped logs", () => {
    virtualConsole.groupCollapsed("group title");
    virtualConsole.log("grouped message");
    virtualConsole.groupEnd();

    const details = virtualConsole.querySelector("details");
    expect(details).toBeTruthy();
    const summary = details.querySelector("summary");
    expect(summary.textContent).toBe("group title");
    const logDiv = details.querySelector(".log");
    expect(logDiv).toBeTruthy();
    expect(logDiv.textContent).toBe("grouped message");
  });

  it("should render numbers with weight class without treating numeric string header values as weights", () => {
    const output = virtualConsole.renderLog(123);
    expect(output).toBe('<span class="weight">123</span>');

    const headerOutput = virtualConsole.renderLog("age:", "3304");
    expect(headerOutput).toBe("age: 3304");
  });

  it("should linkify percent-encoded URLs containing %c when no style argument follows", () => {
    const output = virtualConsole.renderLog("link:", "<https://example.com/caf%c3%a9.css>; rel=preload; as=style");
    expect(output).toContain(
      '&lt;<a href="https://example.com/caf%c3%a9.css" target="_blank" rel="noopener noreferrer" class="vc-link">https://example.com/caf%c3%a9.css</a>&gt;; rel=preload; as=style',
    );
  });

  it("should render elements with highlighted HTML", () => {
    const div = document.createElement("div");
    div.className = "test";
    const output = virtualConsole.renderLog(div);
    expect(output).toContain('<span class="tag">div</span>');
    expect(output).toContain('<span class="attr">class</span>');
  });

  it("should render objects with highlighted JSON", () => {
    const obj = { key: "value" };
    const output = virtualConsole.renderLog(obj);
    expect(output).toContain("<pre");
    expect(output).toContain('<span class="key">&quot;key&quot;:</span>');
  });

  it("should handle console style formatting", () => {
    const output = virtualConsole.renderLog("%cstyled text", "color: red");
    expect(output).toContain('<span class="color-bar-item" style="color: red">styled text</span>');
  });

  it("should handle color bar formatting", () => {
    const output = virtualConsole.renderLog("%c ", "background-color: red", "%c ", "background-color: blue");
    expect(output).toContain('<div class="color-bar" data-console-block="true">');
    expect(output).toContain("background-color: red");
    expect(output).toContain("background-color: blue");
  });

  it("should convert URLs to safe links", () => {
    const output = virtualConsole.renderLog("Visit https://example.com/path for details");
    expect(output).toContain(
      '<a href="https://example.com/path" target="_blank" rel="noopener noreferrer" class="vc-link">https://example.com/path</a>',
    );
  });

  it("should sanitize quote characters in href attribute", () => {
    const output = virtualConsole.renderLog("Check https://example.com/foo&quot;bar");
    expect(output).toContain('href="https://example.com/foo%22bar"');
  });

  it("should not crash when %c is followed by a non-string argument like an HTMLElement", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "viewport");
    meta.setAttribute("content", "width=%c");
    const output = virtualConsole.renderLog('[Capo] Invalid width "%c".', meta, "");
    expect(output).toContain("%c");
    expect(output).toContain('<span class="tag">meta</span>');
  });

  it("should escape quotes and HTML in style arguments to prevent attribute injection", () => {
    const output = virtualConsole.renderLog("%ctext", 'color: red" onclick="alert(1)');
    expect(output).not.toContain('onclick="alert(1)"');
    expect(output).toContain("&quot;");
  });

  it("should reset styling cleanly on empty-string %c style argument", () => {
    const output = virtualConsole.renderLog("%cfoo%cbar", "color: red", "");
    expect(output).toBe('<span class="color-bar-item" style="color: red">foo</span>bar');
  });

  it("should preserve trailing arguments when multiple %c tokens precede a non-string argument", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "viewport");
    const output = virtualConsole.renderLog('[Capo] Invalid "%c" and "%c".', meta, "trailing details");
    expect(output).toContain("[Capo] Invalid &quot;%c&quot; and &quot;%c&quot;.");
    expect(output).toContain('<span class="tag">meta</span>');
    expect(output).toContain("trailing details");
  });

  it("should linkify RFC 8288 angle-bracketed URLs without corrupting &gt; entities", () => {
    const output = virtualConsole.renderLog("Link:", "<https://example.com/app.js>; rel=preload\n  ❌ missing as");
    expect(output).toContain(
      '&lt;<a href="https://example.com/app.js" target="_blank" rel="noopener noreferrer" class="vc-link">https://example.com/app.js</a>&gt;; rel=preload',
    );
    expect(output).not.toContain('href="https://example.com/app.js&gt"');
  });

  it("should collapse lengthy multiline elements into details/summary by default", () => {
    const style = document.createElement("style");
    style.id = "core-block-supports-inline-css";
    style.textContent = "\n  .a { color: red; }\n  .b { color: blue; }\n";
    virtualConsole.log(5, style);

    const details = virtualConsole.querySelector("details.console-element");
    expect(details).toBeTruthy();
    expect(details.hasAttribute("open")).toBe(false);

    const summary = details.firstElementChild;
    expect(summary?.tagName).toBe("SUMMARY");
    expect(summary.textContent).toBe('<style id="core-block-supports-inline-css">…</style>');
    expect(details.querySelector(".console-element-body")?.textContent).toContain(".a { color: red; }");
    expect(details.querySelector(".console-element-close")?.textContent).toBe("</style>");
  });

  it("should collapse single-line elements with long innerHTML into details/summary", () => {
    const style = document.createElement("style");
    style.textContent = ".x{color:red}".repeat(10);
    virtualConsole.log(style);

    const details = virtualConsole.querySelector("details.console-element");
    expect(details).toBeTruthy();
    expect(details.hasAttribute("open")).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("<style>…</style>");
  });

  it("should keep short elements inline without details/summary", () => {
    const title = document.createElement("title");
    title.textContent = "Short Title";
    virtualConsole.log(title);

    expect(virtualConsole.querySelector("details.console-element")).toBeNull();
    expect(virtualConsole.querySelector("span.console-element")?.textContent).toBe("<title>Short Title</title>");
  });

  it("should not nest details inside summary when groupCollapsed receives a lengthy element", () => {
    const style = document.createElement("style");
    style.textContent = "\n  .a { color: red; }\n  .b { color: blue; }\n";
    virtualConsole.groupCollapsed("Group", style);
    virtualConsole.groupEnd();

    const summary = virtualConsole.querySelector("details > summary");
    expect(summary).toBeTruthy();
    expect(summary.querySelector("details")).toBeNull();
    expect(summary.querySelector("span.console-element")).toBeTruthy();
  });
});
