/**
 * @file Browser DOM adapter
 *
 * Wraps native DOM Element APIs to implement the HTMLAdapter interface.
 * This adapter is used in browser environments where capo.js operates
 * on actual DOM elements.
 */

import { AdapterInterface } from "./adapter.js";

/**
 * Browser DOM adapter
 *
 * Wraps native DOM Element APIs for use with capo.js core logic.
 *
 * @extends AdapterInterface
 * @example
 * import { BrowserAdapter } from './adapters/browser.js';
 * import { analyzeHead } from '../analyzer.js';
 *
 * const adapter = new BrowserAdapter();
 * const head = document.querySelector('head');
 * const result = analyzeHead(head, adapter);
 */
export class BrowserAdapter extends AdapterInterface {
  /** @type {WeakMap<object, { content: string, children: any[] }>} */
  #noscriptCache = new WeakMap();
  /**
   * Check if node is an Element (not text, comment, etc.)
   * @override
   * @param {any} node - The node to check
   * @returns {boolean}
   */
  isElement(node) {
    if (!node) return false;
    // Node.ELEMENT_NODE === 1
    return node.nodeType === 1;
  }

  /**
   * Get the tag name of an element (lowercase)
   * @override
   * @param {any} node - Element node
   * @returns {string} - Tag name like 'meta', 'link', 'script'
   */
  getTagName(node) {
    if (!node || !node.tagName) {
      return "";
    }
    const name = node.tagName.toLowerCase();
    if (name === "static-head") return "head";
    return name;
  }

  /**
   * Get attribute value from element
   * @override
   * @param {any} node - Element node
   * @param {string} attrName - Attribute name (case-insensitive)
   * @returns {string | null} - Attribute value or null if not found
   */
  getAttribute(node, attrName) {
    if (!node || typeof node.getAttribute !== "function") {
      return null;
    }
    return node.getAttribute(attrName);
  }

  /**
   * Check if element has a specific attribute
   * @override
   * @param {any} node - Element node
   * @param {string} attrName - Attribute name (case-insensitive)
   * @returns {boolean} - True if attribute exists
   */
  hasAttribute(node, attrName) {
    if (!node || typeof node.hasAttribute !== "function") {
      return false;
    }
    return node.hasAttribute(attrName);
  }

  /**
   * Get all attribute names for an element
   * @override
   * @param {any} node - Element node
   * @returns {string[]} - Array of attribute names
   */
  getAttributeNames(node) {
    if (!node || typeof node.getAttributeNames !== "function") {
      return [];
    }
    return node.getAttributeNames();
  }

  /**
   * Get text content of a node (for inline scripts/styles)
   * @override
   * @param {any} node - Element node
   * @returns {string} - Text content
   */
  getTextContent(node) {
    if (!node) {
      return "";
    }
    return node.textContent || "";
  }

  /**
   * Get child elements of a node
   * @override
   * @param {any} node - Parent node
   * @returns {any[]} - Array of child element nodes (excluding text/comment nodes)
   */
  getChildren(node) {
    if (!node) {
      return [];
    }
    if (this.getTagName(node) === "noscript") {
      if (node.children && node.children.length > 0) {
        return Array.from(node.children);
      }
      const content = node.innerHTML || "";
      if (content.trim()) {
        const cached = this.#noscriptCache.get(node);
        if (cached && cached.content === content) {
          return cached.children;
        }
        const doc = node.ownerDocument || (typeof document !== "undefined" ? document : null);
        if (doc?.implementation?.createHTMLDocument) {
          try {
            const inertDoc = doc.implementation.createHTMLDocument("");
            const temp = inertDoc.createElement("div");
            temp.innerHTML = content;
            const children = Array.from(temp.children);
            this.#noscriptCache.set(node, { content, children });
            return children;
          } catch {
            return [];
          }
        }
      }
      return [];
    }
    if (!node.children) {
      return [];
    }
    return Array.from(node.children);
  }

  /**
   * Get parent element of a node
   * @override
   * @param {any} node - Child node
   * @returns {any | null} - Parent element node, or null if no parent
   */
  getParent(node) {
    if (!node) {
      return null;
    }
    return node.parentElement || null;
  }

  /**
   * Get sibling elements of a node
   * @override
   * @param {any} node - Element node
   * @returns {any[]} - Array of sibling element nodes (excluding the node itself)
   */
  getSiblings(node) {
    if (!node) {
      return [];
    }
    const parent = node.parentElement;
    if (!parent) {
      return [];
    }
    return Array.from(parent.children).filter((child) => child !== node);
  }

  /**
   * Get source location for a node (optional, for linting)
   *
   * Browser DOM elements don't have source location information,
   * so this always returns null.
   *
   * @override
   * @param {any} node - Element node
   * @returns {null}
   */
  getLocation(node) {
    // Not available in browser DOM
    return null;
  }

  /**
   * Get character position for a node (optional, for validation)
   * @override
   * @param {any} node - Element node
   * @returns {number | null}
   */
  getCharacterPosition(node) {
    if (
      !node ||
      !node.ownerDocument ||
      !node.ownerDocument.documentElement ||
      (typeof node.ownerDocument.documentElement.contains === "function" &&
        !node.ownerDocument.documentElement.contains(node))
    ) {
      return null;
    }
    const outerHTML = node.ownerDocument.documentElement.outerHTML;
    const targetHTML = node.outerHTML;
    if (outerHTML && targetHTML) {
      let occurrence = 0;
      if (node.tagName && typeof node.ownerDocument.querySelectorAll === "function") {
        for (const el of node.ownerDocument.querySelectorAll(node.tagName)) {
          if (el === node) {
            break;
          }
          if (el.outerHTML === targetHTML) {
            occurrence++;
          }
        }
      }

      let searchFrom = 0;
      let idx = -1;
      for (let i = 0; i <= occurrence; i++) {
        idx = outerHTML.indexOf(targetHTML, searchFrom);
        if (idx === -1) {
          return null;
        }
        searchFrom = idx + targetHTML.length;
      }

      const doctype = node.ownerDocument.doctype;
      const doctypePrefix = doctype ? `<!DOCTYPE ${doctype.name}>` : "";
      let prefix = doctypePrefix + outerHTML.slice(0, idx + targetHTML.length);
      if (typeof node.ownerDocument.querySelector === "function" && node.ownerDocument.querySelector("static-head")) {
        prefix = prefix
          .replace(/<head>([\s\S]*?)<\/head><body(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>(?=<static-head[\s>/])/i, "$1")
          .replace(/(<\/?)static-head(?=[\s>/])/gi, "$1head");
      }
      return new TextEncoder().encode(prefix).byteLength;
    }
    return null;
  }

  /**
   * Stringify element for logging/debugging
   * @override
   * @param {any} node - Element node
   * @returns {string} - String representation like "<meta charset='utf-8'>"
   */
  stringify(node) {
    if (!node || !node.nodeName) {
      return "[invalid node]";
    }

    const tagName = this.getTagName(node);
    const attrNames = this.getAttributeNames(node);

    if (attrNames.length === 0) {
      return `<${tagName}>`;
    }

    // Build attribute string
    const attrs = attrNames
      .map((attr) => {
        const value = this.getAttribute(node, attr);
        // Escape value for display
        const escapedValue = value ? value.replace(/"/g, "&quot;") : "";
        return `${attr}="${escapedValue}"`;
      })
      .join(" ");

    return `<${tagName} ${attrs}>`;
  }
}
