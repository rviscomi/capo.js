import { getInvalidBackgroundColor } from "./colors.js";
import { scanHTMLTokens } from "./html-tokens.js";

/**
 * Escape a string for use inside a double-quoted CSS attribute selector value.
 * Control characters (including newlines/tabs) are encoded as CSS hex escapes so
 * querySelectorAll matches multiline attribute values accurately.
 * @param {string} str
 * @returns {string}
 */
function escapeCSSString(str) {
  return `"${str.replace(/["\\\u0000-\u001f\u007f]/g, (ch) => {
    if (ch === '"' || ch === "\\") {
      return `\\${ch}`;
    }
    return `\\${ch.charCodeAt(0).toString(16)} `;
  })}"`;
}

/**
 * Unescape CSS identifier or string escape sequences (both hex escapes like `\31 ` / `\a `
 * and single-character escapes like `\:` / `\"`).
 * @param {string} str
 * @returns {string}
 */
function unescapeCSS(str) {
  return str.replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([\s\S])/g, (_, hex, ch) => {
    if (hex !== undefined) {
      return String.fromCodePoint(parseInt(hex, 16));
    }
    return ch;
  });
}

/**
 * @typedef {import('./options.js').Options} Options
 * @typedef {import('../analyzer.js').AnalysisResult} AnalysisResult
 *
 * @typedef {Object} ConsoleOutput
 * @property {(...args: any[]) => void} log
 * @property {(...args: any[]) => void} warn
 * @property {(...args: any[]) => void} error
 * @property {(...args: any[]) => void} groupCollapsed
 * @property {() => void} groupEnd
 *
 * @typedef {Object} HeadWeightInfo
 * @property {any} [element]
 * @property {number} weight
 * @property {boolean} [isValid]
 * @property {Record<string, any>} [customValidations]
 *
 * @typedef {Object} ElementVisualization
 * @property {string} visual
 * @property {string} style
 *
 * @typedef {Object} HeadVisualization
 * @property {string} visual
 * @property {string[]} styles
 */

const RAWTEXT_AND_RCDATA_TAGS = new Set(["script", "style", "title", "textarea", "xmp"]);

export class IO {
  /**
   * @param {Document|null} document
   * @param {Options} options
   * @param {ConsoleOutput|any} [output=window.console]
   */
  constructor(document, options, output = typeof window !== "undefined" ? window.console : console) {
    this.document = document;
    this.options = options;
    this.console = output;
    this.isStaticHead = false;
    /** @type {any} */
    this.head = null;
    /** @type {Headers | null} */
    this.headers = null;
  }

  /**
   * Check whether an HTML string contains an actual `<head>` opening tag
   * (ignoring comments, rawtext elements like `<script>`, and quoted attribute values).
   * @param {string} html
   * @returns {boolean}
   */
  static hasHeadTag(html) {
    let found = false;
    scanHTMLTokens(html, RAWTEXT_AND_RCDATA_TAGS, (token) => {
      if (token.type === "open" && token.tagLower === "head") {
        found = true;
        return false;
      }
    });
    return found;
  }

  /**
   * @param {string} html
   * @returns {string}
   */
  static formatStaticHeadHTML(html) {
    let hasOpenHead = false;
    /** @type {Array<{ nameStart: number, nameEnd: number }>} */
    const headSpans = [];

    scanHTMLTokens(html, RAWTEXT_AND_RCDATA_TAGS, (token) => {
      if ((token.type === "open" || token.type === "close") && token.tagLower === "head") {
        if (token.type === "open") {
          hasOpenHead = true;
        }
        headSpans.push({ nameStart: token.nameStart, nameEnd: token.nameEnd });
      }
    });

    if (hasOpenHead) {
      let rewritten = "";
      let cursor = 0;
      for (const span of headSpans) {
        rewritten += html.slice(cursor, span.nameStart) + "static-head";
        cursor = span.nameEnd;
      }
      rewritten += html.slice(cursor);
      return rewritten;
    }
    return `<static-head>${html}</static-head>`;
  }

  /**
   * @param {any} head
   */
  initFromStaticHead(head) {
    this.head = head;
    this.isStaticHead = true;
  }

  /**
   * @param {string} html
   */
  initFromHTML(html) {
    const rawHtml = String(html);
    const formattedHtml = IO.formatStaticHeadHTML(rawHtml.trim());
    const parser = new (this.document?.defaultView?.DOMParser || DOMParser)();
    const staticDoc = parser.parseFromString(formattedHtml, "text/html");
    /** @type {any} */ (staticDoc).__capoRawHTML = rawHtml;
    this.initFromStaticHead(staticDoc.querySelector("static-head") || staticDoc.head);
  }

  /**
   * @returns {Promise<void>}
   */
  async init() {
    if (this.head) {
      return;
    }

    if (this.options.prefersDynamicAssessment()) {
      this.head = this.document?.querySelector("head") || null;
      return;
    }

    try {
      const rawHtml = await this.getStaticHTML();
      if (rawHtml && IO.hasHeadTag(rawHtml)) {
        const formattedHtml = IO.formatStaticHeadHTML(rawHtml);
        const parser = new (this.document?.defaultView?.DOMParser || DOMParser)();
        const staticDoc = parser.parseFromString(formattedHtml, "text/html");
        /** @type {any} */ (staticDoc).__capoRawHTML = rawHtml;
        const staticHead = staticDoc.querySelector("static-head");

        if (staticHead) {
          this.initFromStaticHead(staticHead);
        } else {
          this.head = this.document?.head || null;
        }
      } else {
        this.head = this.document?.head || null;
      }
    } catch (e) {
      this.console.error(`${this.options.loggingPrefix}An exception occurred while getting the static <head>:`, e);
      this.head = this.document?.head || null;
    }

    if (!this.isStaticHead) {
      this.headers = null;
      this.console.warn(
        `${this.options.loggingPrefix}Unable to parse the static (server-rendered) <head>. Falling back to document.head`,
        this.head,
      );
    }
  }

  /**
   * @returns {Promise<string>}
   */
  async getStaticHTML() {
    const url = this.document?.location.href || "";
    this.headers = null;
    const response = await fetch(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (response.ok === false) {
      await response.body?.cancel?.();
      return "";
    }
    const contentType = response.headers?.get?.("content-type");
    if (contentType) {
      const mediaType = contentType.split(";")[0].trim().toLowerCase();
      if (mediaType && mediaType !== "text/html" && mediaType !== "application/xhtml+xml") {
        await response.body?.cancel?.();
        return "";
      }
    }
    if (this._shouldCaptureResponseHeaders(url, response)) {
      this.headers = response.headers;
    }
    return await response.text();
  }

  /**
   * Determine whether response.headers from a static re-fetch can be trusted for HTTP header validation.
   * Rejects non-HTTP schemes, Service Worker-controlled documents, CORS-filtered responses,
   * and redirects to a different URL.
   *
   * @param {string} requestUrl
   * @param {Response} response
   * @returns {boolean}
   * @private
   */
  _shouldCaptureResponseHeaders(requestUrl, response) {
    if (!response || !response.headers) {
      return false;
    }
    if (response.ok === false) {
      return false;
    }
    if (response.type === "cors" || response.type === "opaque" || response.type === "error") {
      return false;
    }
    const win = this.document?.defaultView;
    const nav = win?.navigator ?? (typeof navigator !== "undefined" ? navigator : null);
    if (nav?.serviceWorker?.controller) {
      return false;
    }
    const perf = win?.performance ?? (typeof performance !== "undefined" ? performance : null);
    if (typeof perf?.getEntriesByType === "function") {
      const entries = /** @type {Array<{ name?: string, workerStart?: number }>} */ (perf.getEntriesByType("resource"));
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (entry?.name === requestUrl) {
          if (typeof entry.workerStart === "number" && entry.workerStart > 0) {
            return false;
          }
          break;
        }
      }
    }
    if (!response.url) {
      return false;
    }
    try {
      const req = new URL(requestUrl);
      if (req.protocol !== "http:" && req.protocol !== "https:") {
        return false;
      }
      if (response.redirected) {
        return false;
      }
      const res = new URL(response.url);
      req.hash = "";
      res.hash = "";
      if (req.href !== res.href) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * @returns {any}
   */
  getHead() {
    return this.head;
  }

  /**
   * @param {any} element
   * @returns {string}
   */
  stringifyElement(element) {
    const escapeIdent =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? (/** @type {string} */ s) => CSS.escape(s)
        : (/** @type {string} */ s) =>
            s
              .replace(/([^\w-\u0080-\uffff])/g, "\\$1")
              .replace(/^(-?\d)/, (m) => (m.length === 2 ? `-\\3${m[1]} ` : `\\3${m} `));
    return element.getAttributeNames().reduce((/** @type {string} */ id, /** @type {string} */ attr) => {
      return (id += `[${escapeIdent(attr)}=${escapeCSSString(element.getAttribute(attr) ?? "")}]`);
    }, escapeIdent(element.nodeName));
  }

  /**
   * @param {any} element
   * @returns {any}
   */
  getLoggableElement(element) {
    if (!this.isStaticHead) {
      return element;
    }

    const head = this.document?.head || this.head;
    if (!head) {
      return element;
    }

    const selector = this.stringifyElement(element);
    let candidates;
    try {
      candidates = Array.from(head.querySelectorAll(selector));
    } catch {
      return element;
    }
    if (candidates.length === 0) {
      return element;
    }
    if (candidates.length === 1) {
      return candidates[0];
    }

    // The way the static elements are parsed makes their innerHTML different.
    // Compare child nodes using isEqualNode to avoid unsafe innerHTML assignment.
    // This ensures a consistent parsing and positive matches.
    const candidate = candidates.find((c) => {
      if (c.childNodes.length !== element.childNodes.length) {
        return false;
      }
      for (let i = 0; i < c.childNodes.length; i++) {
        if (!c.childNodes[i].isEqualNode(element.childNodes[i])) {
          return false;
        }
      }
      return true;
    });
    if (candidate) {
      return candidate;
    }

    return element;
  }

  /**
   * Create an element from a CSS selector
   * @param {string} selector
   * @returns {any}
   */
  createElementFromSelector(selector) {
    if (!selector || typeof selector !== "string") {
      return;
    }
    const match = selector.match(/^[A-Za-z][A-Za-z0-9-]*/);
    const tagName = match ? match[0] : null;

    if (!tagName) {
      return;
    }

    const doc = this.document || (typeof document !== "undefined" ? document : null);
    if (!doc) {
      return;
    }

    // Create the new element
    const element = doc.createElement(tagName);

    // Extract the attribute key-value pairs from the selector (supporting CSS hex/char escapes and Unicode)
    const attributes = selector.matchAll(/\[((?:\\[\s\S]|[^[\]="\\])+)="((?:\\[\s\S]|[^"\\])*)"\]/g);

    // Set the attributes on the new element
    for (const [, rawKey, rawValue] of attributes) {
      // Unescape CSS identifier escapes and CSS string escapes
      const key = unescapeCSS(rawKey);
      const value = unescapeCSS(rawValue);
      try {
        element.setAttribute(key, value);
      } catch {
        // Ignore malformed attribute names
      }
    }

    return element;
  }

  /**
   * @param {AnalysisResult} result
   * @returns {HeadWeightInfo[]}
   */
  logAnalysis(result) {
    const headElement = this.getHead();
    const headWeights = result.weights.map((w) => {
      const customValidation = result.customValidations.find((v) => v.element === w.element);
      const validationWarning = result.validationWarnings.find(
        (v) => v.element === w.element || (v.elements && v.elements.indexOf(w.element) > 0),
      );
      const isElementValid = !customValidation && !validationWarning;
      return {
        element: w.element,
        weight: w.weight,
        isValid: isElementValid,
        customValidations: customValidation || {},
      };
    });

    this.logValidationWarnings(result.validationWarnings);
    this.logHeaderValidations(result.headerValidations || [], result.responseHeaders);

    // Log custom validations (e.g. origin trials) at the top level
    result.customValidations.forEach((v) => {
      v.warnings.forEach((warning) => {
        this.console.warn(`${this.options.loggingPrefix}${warning}`, v.element, v.payload || "");
      });
    });

    this.visualizeHead("Actual", headElement, headWeights);

    const sortedHeadWeights = [...headWeights].sort((a, b) => b.weight - a.weight);
    const sortedHeadElement = headElement ? headElement.cloneNode(false) : null;
    if (sortedHeadElement) {
      sortedHeadWeights.forEach(({ element }) => {
        if (element) {
          sortedHeadElement.appendChild(element.cloneNode(true));
        }
      });
    }
    this.visualizeHead("Sorted", sortedHeadElement, sortedHeadWeights);

    return headWeights;
  }

  /**
   * @param {Object} params
   * @param {number|string} params.weight
   * @param {string} params.selector
   * @param {string} params.html
   * @param {boolean} [params.isValid]
   * @param {Record<string, any>} [params.customValidations]
   */
  logElementFromSelector({ weight, selector, html, isValid, customValidations = {} }) {
    const numWeight = +weight;
    const viz = this.getElementVisualization(numWeight, isValid);
    let element = this.createElementFromSelector(selector);
    if (!element) {
      return;
    }
    const parser = new (this.document?.defaultView?.DOMParser || DOMParser)();
    const doc = parser.parseFromString(html || "", "text/html");
    const nodes = [...doc.head.childNodes, ...doc.body.childNodes];
    nodes.forEach((child) => element.appendChild(child.cloneNode(true)));
    element = this.getLoggableElement(element);

    this.logElement({ viz, weight: numWeight, element, isValid, customValidations });
  }

  /**
   * @param {Object} params
   * @param {ElementVisualization} params.viz
   * @param {number} params.weight
   * @param {any} params.element
   * @param {boolean} [params.isValid]
   * @param {Record<string, any>} [params.customValidations]
   * @param {boolean} [params.omitPrefix]
   */
  logElement({ viz, weight, element, isValid, customValidations = {}, omitPrefix = false }) {
    const visual = omitPrefix ? viz.visual : `${this.options.loggingPrefix}${viz.visual}`;

    let loggingLevel = "log";
    const args = [visual, viz.style, weight + 1, element];

    if (!this.options.isValidationEnabled()) {
      this.console[loggingLevel](...args);
      return;
    }

    const { payload, warnings } = customValidations;
    if (payload && Object.keys(payload).length > 0) {
      const logPayload =
        typeof payload.expiry === "string" ? { ...payload, expiry: new Date(payload.expiry) } : payload;
      args.push(logPayload);
    }

    if (warnings?.length) {
      // Element-specific warnings.
      loggingLevel = "warn";
      args.push("\n" + warnings.map((/** @type {string} */ warning) => `  ❌ ${warning}`).join("\n"));
    } else if (!isValid && (this.options.prefersDynamicAssessment() || this.isStaticHead)) {
      // General warnings.
      loggingLevel = "warn";
      args.push(`\n  ❌ invalid element (${element.tagName})`);
    }

    this.console[loggingLevel](...args);
  }

  /**
   * @param {Array<import('../analyzer.js').ValidationWarning>} warnings
   */
  logValidationWarnings(warnings) {
    if (!this.options.isValidationEnabled()) {
      return;
    }

    warnings.forEach(({ warning, elements = [], element }) => {
      elements = elements.map(this.getLoggableElement.bind(this));
      const loggableElement = element ? this.getLoggableElement(element) : "";
      this.console.warn(`${this.options.loggingPrefix}${warning}`, ...elements, loggableElement);
    });
  }

  /**
   * Log HTTP response header validation findings in a collapsed console group.
   * Passes the canonical header prefix (`"${header}:"`) as the first argument and
   * `"${value}\n  ❌ ..."` as the second argument so untrusted `%` sequences in header
   * values are never interpreted as DevTools printf/CSS format specifiers and standalone
   * numeric values (e.g. `"5"`) are never styled as weight badges by VirtualConsole.
   *
   * @param {Array<import('../lib/validations/http-headers.js').HeaderValidation>} headerValidations
   * @param {import('../lib/headers.js').NormalizedHeaders} [responseHeaders]
   */
  logHeaderValidations(headerValidations, responseHeaders) {
    if (!this.options.isValidationEnabled()) {
      return;
    }

    const hasWarnings = Array.isArray(headerValidations) && headerValidations.length > 0;
    const headerEntries = responseHeaders ? Object.entries(responseHeaders) : [];
    if (!hasWarnings && headerEntries.length === 0) {
      return;
    }

    const totalWarnings = hasWarnings ? headerValidations.reduce((sum, item) => sum + item.warnings.length, 0) : 0;
    this.console.groupCollapsed(
      `${this.options.loggingPrefix}HTTP response headers (${totalWarnings} ${totalWarnings === 1 ? "warning" : "warnings"})`,
    );
    if (hasWarnings) {
      headerValidations.forEach(({ header, value, warnings, payload }) => {
        const warningText = "\n" + warnings.map((warning) => `  ❌ ${warning}`).join("\n");
        const body = `${value}${warningText}`;
        if (payload && Object.keys(payload).length > 0) {
          const logPayload =
            typeof payload.expiry === "string" ? { ...payload, expiry: new Date(payload.expiry) } : payload;
          this.console.warn(`${header}:`, body, logPayload);
        } else {
          this.console.warn(`${header}:`, body);
        }
      });
    } else {
      headerEntries.forEach(([header, values]) => {
        values.forEach((value) => {
          this.console.log(`${header}: ${value}`);
        });
      });
    }
    this.console.groupEnd();
  }

  /**
   * @param {number} weight
   * @returns {string}
   */
  getColor(weight) {
    return this.options.palette[10 - weight];
  }

  /**
   * @param {HeadWeightInfo[]} elements
   * @returns {HeadVisualization}
   */
  getHeadVisualization(elements) {
    let visual = "";
    /** @type {string[]} */
    const styles = [];

    elements.forEach(({ weight, isValid }) => {
      visual += "%c ";

      const color = this.getColor(weight);
      let style = `padding: 5px; margin: 4px -1px 0; display: inline-block; `;

      if (isValid) {
        style += `background-color: ${color};`;
      } else {
        style += `background-image: ${getInvalidBackgroundColor(color)}`;
      }

      styles.push(style);
    });

    return { visual, styles };
  }

  /**
   * @param {number} weight
   * @param {boolean} [isValid=true]
   * @returns {ElementVisualization}
   */
  getElementVisualization(weight, isValid = true) {
    const visual = `%c${new Array(weight + 1).fill("█").join("")}`;
    const color = this.getColor(weight);
    let style = `color: ${color}`;

    return { visual, style };
  }

  /**
   * @param {string} groupName
   * @param {any} headElement
   * @param {HeadWeightInfo[]} headWeights
   */
  visualizeHead(groupName, headElement, headWeights) {
    const headViz = this.getHeadVisualization(headWeights);

    this.console.groupCollapsed(
      `${this.options.loggingPrefix}${groupName} %chead%c order\n${headViz.visual}`,
      "font-family: monospace",
      "font-family: inherit",
      ...headViz.styles,
    );

    headWeights.forEach(({ weight, element, isValid, customValidations }) => {
      const viz = this.getElementVisualization(weight, isValid);
      this.logElement({
        viz,
        weight,
        element,
        isValid,
        customValidations,
        omitPrefix: true,
      });
    });

    this.console.log(`${groupName} %chead%c element`, "font-family: monospace", "font-family: inherit", headElement);

    this.console.groupEnd();
  }
}
