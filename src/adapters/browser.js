/**
 * @file Browser DOM adapter
 *
 * Wraps native DOM Element APIs to implement the HTMLAdapter interface.
 * This adapter is used in browser environments where capo.js operates
 * on actual DOM elements.
 */

import { AdapterInterface } from "./adapter.js";
import { scanHTMLTokens } from "../lib/html-tokens.js";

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
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const HEAD_RAW_SCAN_TAGS = new Set(["script", "style", "title", "textarea", "xmp", "noscript"]);
const TEXT_ENCODER = new TextEncoder();

/**
 * Locate the exact UTF-8 byte offset of the end of the `targetOccurrence`-th direct
 * `<targetTag>` child of `<head>` inside the original raw HTML string.
 * Returns `null` if raw HTML structure is ambiguous (e.g. unclosed tags), allowing
 * DOM serialization fallback.
 *
 * @param {string} rawHTML
 * @param {string} targetTag
 * @param {number} targetOccurrence
 * @returns {number | null}
 */
function findRawHeadChildByteOffset(rawHTML, targetTag, targetOccurrence) {
  let hasExplicitHead = false;
  scanHTMLTokens(rawHTML, HEAD_RAW_SCAN_TAGS, (token) => {
    if (token.type === "open" && token.tagLower === "head") {
      hasExplicitHead = true;
      return false;
    }
  });

  let inHead = !hasExplicitHead;
  let enteredHead = !hasExplicitHead;
  let containerDepth = 0;
  let templateDepth = 0;
  let seen = 0;
  /** @type {number | null} */
  let foundByteOffset = null;

  scanHTMLTokens(rawHTML, HEAD_RAW_SCAN_TAGS, (token) => {
    if (token.type === "raw") {
      if (inHead && templateDepth === 0 && containerDepth === 0 && token.tagLower === targetTag) {
        if (seen === targetOccurrence) {
          foundByteOffset = TEXT_ENCODER.encode(rawHTML.slice(0, token.end)).byteLength;
          return false;
        }
        seen++;
      }
      return;
    }

    if (token.type === "close") {
      if (token.tagLower === "template") {
        if (inHead && templateDepth > 0) {
          templateDepth--;
          if (templateDepth === 0 && containerDepth === 0 && targetTag === "template") {
            if (seen === targetOccurrence) {
              foundByteOffset = TEXT_ENCODER.encode(rawHTML.slice(0, token.end)).byteLength;
              return false;
            }
            seen++;
          }
        }
        return;
      }
      if (templateDepth > 0) {
        return;
      }
      if (hasExplicitHead && enteredHead && token.tagLower === "head") {
        return false;
      }
      if (!hasExplicitHead && token.tagLower === "html") {
        return;
      }
      if (inHead && !VOID_ELEMENTS.has(token.tagLower) && containerDepth > 0) {
        containerDepth--;
      }
      return;
    }

    if (hasExplicitHead && !enteredHead && token.tagLower === "head") {
      enteredHead = true;
      inHead = true;
      return;
    }

    if (!inHead) {
      return;
    }

    if (token.tagLower === "template") {
      templateDepth++;
      return;
    }

    if (templateDepth > 0) {
      return;
    }

    if (!hasExplicitHead && containerDepth === 0) {
      if (token.tagLower === "html") {
        return;
      }
      if (token.tagLower === "body") {
        return false;
      }
    }

    if (containerDepth === 0 && token.tagLower === targetTag && VOID_ELEMENTS.has(token.tagLower)) {
      if (seen === targetOccurrence) {
        foundByteOffset = TEXT_ENCODER.encode(rawHTML.slice(0, token.end)).byteLength;
        return false;
      }
      seen++;
    }

    if (
      !VOID_ELEMENTS.has(token.tagLower) &&
      !(token.selfClosing && (token.tagLower === "svg" || token.tagLower === "math"))
    ) {
      containerDepth++;
    }
  });

  return foundByteOffset;
}

/**
 * Serialize document-level nodes (DOCTYPE and comments) that precede `<html>`.
 * @param {Document} doc
 * @returns {string}
 */
function serializePreDocumentPrefix(doc) {
  if (!doc.childNodes) {
    const doctype = doc.doctype;
    return doctype ? `<!DOCTYPE ${doctype.name}>` : "";
  }
  let prefix = "";
  for (const child of Array.from(doc.childNodes)) {
    if (child === doc.documentElement) {
      break;
    }
    if (child.nodeType === 10) {
      prefix += `<!DOCTYPE ${/** @type {DocumentType} */ (child).name}>`;
    } else if (child.nodeType === 8) {
      prefix += `<!--${/** @type {Comment} */ (child).data}-->`;
    }
  }
  return prefix;
}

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

    const doc = node.ownerDocument;
    const staticHead = typeof doc.querySelector === "function" ? doc.querySelector("static-head") : null;
    const rawHTML = /** @type {any} */ (doc).__capoRawHTML;
    if (typeof rawHTML === "string" && staticHead && node.parentElement === staticHead && node.tagName) {
      const targetTag = this.getTagName(node);
      let directOccurrence = 0;
      for (const child of Array.from(staticHead.children)) {
        if (child === node) {
          break;
        }
        if (this.getTagName(child) === targetTag) {
          directOccurrence++;
        }
      }
      const rawOffset = findRawHeadChildByteOffset(rawHTML, targetTag, directOccurrence);
      if (rawOffset !== null) {
        return rawOffset;
      }
    }

    const targetHTML = node.outerHTML;
    if (!targetHTML) {
      return null;
    }

    const preDocPrefix = serializePreDocumentPrefix(doc);
    const headContainer = staticHead || doc.head;

    // Fast O(|head|) path: avoid serializing potentially multi-megabyte <body> trees
    if (
      headContainer &&
      node !== headContainer &&
      typeof headContainer.contains === "function" &&
      headContainer.contains(node) &&
      typeof doc.documentElement.cloneNode === "function"
    ) {
      const headOuter = headContainer.outerHTML;
      if (headOuter) {
        let occurrence = 0;
        if (node.tagName && typeof headContainer.querySelectorAll === "function") {
          for (const el of headContainer.querySelectorAll(node.tagName)) {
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
          idx = headOuter.indexOf(targetHTML, searchFrom);
          if (idx === -1) {
            break;
          }
          searchFrom = idx + targetHTML.length;
        }

        if (idx !== -1) {
          const htmlOpen = doc.documentElement.cloneNode(false).outerHTML.replace(/<\/html\s*>$/i, "");
          let betweenHtmlAndHead = "";
          if (doc.documentElement.childNodes) {
            for (const child of Array.from(doc.documentElement.childNodes)) {
              if (child === doc.head || child === headContainer) {
                break;
              }
              if (child.nodeType === 8) {
                betweenHtmlAndHead += `<!--${/** @type {Comment} */ (child).data}-->`;
              } else if (child.nodeType === 3) {
                betweenHtmlAndHead += child.nodeValue || "";
              }
            }
          }
          if (staticHead && doc.head) {
            betweenHtmlAndHead += doc.head.innerHTML;
          }
          let headSlice = headOuter.slice(0, idx + targetHTML.length);
          if (staticHead) {
            headSlice = headSlice.replace(/(<\/?)static-head(?=[\s>/])/gi, "$1head");
          }
          return TEXT_ENCODER.encode(preDocPrefix + htmlOpen + betweenHtmlAndHead + headSlice).byteLength;
        }
      }
    }

    const outerHTML = doc.documentElement.outerHTML;
    if (outerHTML) {
      let occurrence = 0;
      if (node.tagName && typeof doc.querySelectorAll === "function") {
        for (const el of doc.querySelectorAll(node.tagName)) {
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

      let prefix = preDocPrefix + outerHTML.slice(0, idx + targetHTML.length);
      if (staticHead) {
        prefix = prefix
          .replace(/<head>([\s\S]*?)<\/head><body(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>(?=<static-head[\s>/])/i, "$1")
          .replace(/(<\/?)static-head(?=[\s>/])/gi, "$1head");
      }
      return TEXT_ENCODER.encode(prefix).byteLength;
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
