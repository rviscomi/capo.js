import { run } from "../../../src/web/capo.js";

export function escapeHTML(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function highlightHTML(code) {
  const escaped = escapeHTML(code);
  return escaped.replace(/&lt;(\/?)([\w-]+)(.*?)&gt;/g, (match, slash, tag, attrs) => {
    const highlightedAttrs = attrs.replace(
      / ([\w-]+)=(&quot;.*?&quot;|&#039;.*?&#039;|"[^"]*"|'[^\']*'|[^\s&]+)/g,
      ' <span class="attr">$1</span>=<span class="val">$2</span>',
    );
    return `&lt;${slash}<span class="tag">${tag}</span>${highlightedAttrs}&gt;`;
  });
}

function getResultsTabTarget(target) {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const tab = element?.closest('[role="tab"]');
  if (!tab) return null;
  return (tab.textContent || "").trim().toUpperCase().includes("RESULTS") ? tab : null;
}

export class CapoWidgetElement extends HTMLElement {
  connectedCallback() {
    this.init();
  }

  disconnectedCallback() {
    if (this.textarea) {
      if (this.onInput) this.textarea.removeEventListener("input", this.onInput);
      if (this.onScroll) this.textarea.removeEventListener("scroll", this.onScroll);
    }
    if (this.onClickCapture) {
      this.removeEventListener("click", this.onClickCapture, true);
    }
    if (this.onClick) {
      this.removeEventListener("click", this.onClick);
    }
    if (this._clickResetTimer) {
      clearTimeout(this._clickResetTimer);
      this._clickResetTimer = null;
    }
    if (this.tabObserver) {
      this.tabObserver.disconnect();
      this.tabObserver = null;
    }
    this._ranOnClick = false;
  }

  init() {
    this.disconnectedCallback();

    this.textarea = this.querySelector(".capo-widget-input");
    this.highlightPre = this.querySelector(".capo-widget-highlight");
    this.code = this.querySelector(".capo-widget-code");
    this.virtualConsole = this.querySelector("virtual-console");

    if (this.textarea) {
      this.onInput = () => this.syncHighlight();
      this.onScroll = () => this.syncScroll();

      this.textarea.addEventListener("input", this.onInput);
      this.textarea.addEventListener("scroll", this.onScroll);
      this.syncHighlight();
    }

    // Re-run whenever user switches to Results tab (via click or keyboard Arrow keys).
    // Capture runs before StarlightTabs mutates aria-selected (so MutationObserver skips even
    // when browsers flush microtasks between child and ancestor listeners), and bubble resets
    // the guard after StarlightTabs finishes (with a macrotask fallback if propagation stops).
    this.onClickCapture = (e) => {
      if (!getResultsTabTarget(e.target)) return;
      this._ranOnClick = true;
      clearTimeout(this._clickResetTimer);
      this._clickResetTimer = setTimeout(() => {
        this._ranOnClick = false;
        this._clickResetTimer = null;
      }, 0);
      this.runCapo();
    };
    this.onClick = (e) => {
      if (!getResultsTabTarget(e.target)) return;
      clearTimeout(this._clickResetTimer);
      this._clickResetTimer = null;
      queueMicrotask(() => {
        this._ranOnClick = false;
      });
    };
    this.addEventListener("click", this.onClickCapture, true);
    this.addEventListener("click", this.onClick);

    const resultsTab = Array.from(this.querySelectorAll('[role="tab"]')).find((tab) =>
      (tab.textContent || "").trim().toUpperCase().includes("RESULTS"),
    );
    if (resultsTab && typeof MutationObserver !== "undefined") {
      this.tabObserver = new MutationObserver(() => {
        if (this.isConnected && !this._ranOnClick && resultsTab.getAttribute("aria-selected") === "true") {
          this.runCapo();
        }
      });
      this.tabObserver.observe(resultsTab, { attributes: true, attributeFilter: ["aria-selected"] });
    }

    // Auto-run initial snippet on mount (wait for virtual-console upgrade if needed)
    if (this.virtualConsole && typeof this.virtualConsole.clear === "function") {
      this.runCapo();
    } else if (typeof customElements !== "undefined") {
      customElements.whenDefined("virtual-console").then(() => {
        if (this.isConnected) {
          this.runCapo();
        }
      });
    }
  }

  syncHighlight() {
    if (!this.textarea || !this.code) return;
    this.code.innerHTML = highlightHTML(this.textarea.value) + "\n";
    this.syncScroll();
  }

  syncScroll() {
    if (!this.textarea || !this.highlightPre) return;
    this.highlightPre.scrollTop = this.textarea.scrollTop;
    this.highlightPre.scrollLeft = this.textarea.scrollLeft;
  }

  runCapo() {
    if (!this.textarea || !this.virtualConsole || typeof this.virtualConsole.clear !== "function") return;
    const html = this.textarea.value;
    try {
      this.virtualConsole.clear();
      run(html, this.virtualConsole);
    } catch (e) {
      console.error("Capo widget execution error:", e);
    }
  }
}
