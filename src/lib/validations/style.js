/**
 * @typedef {import('../../adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('../validation.js').CustomValidationResult} CustomValidationResult
 */

/**
 * Scan CSS text for `@import` at-rules (ignoring comments, strings, escapes, and
 * parenthesized/bracketed tokens) and check if any `@import` is misplaced (after other
 * rules besides `@charset` / empty `@layer` statements, or nested inside `{ ... }`).
 *
 * @param {string} cssText
 * @returns {{ hasImport: boolean, hasIgnoredImport: boolean }}
 */
export function inspectCssImports(cssText) {
  let hasImport = false;
  let hasIgnoredImport = false;
  if (!cssText || !/@import/i.test(cssText)) {
    return { hasImport, hasIgnoredImport };
  }

  const len = cssText.length;
  let i = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let atStatementStart = true;
  let seenDisallowingRule = false;
  /** @type {"charset" | "layer" | "import" | null} */
  let pendingTopAt = null;

  const consumeStatementStart = () => {
    if (atStatementStart) {
      if (braceDepth === 0) {
        seenDisallowingRule = true;
        pendingTopAt = null;
      }
      atStatementStart = false;
    }
  };

  while (i < len) {
    const ch = cssText[i];

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      i++;
      continue;
    }

    if (ch === "/" && cssText[i + 1] === "*") {
      const end = cssText.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }

    if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      if (ch === "<" && cssText.startsWith("<!--", i)) {
        i += 4;
        continue;
      }
      if (ch === "-" && cssText.startsWith("-->", i)) {
        i += 3;
        continue;
      }
    }

    if (ch === "\\") {
      consumeStatementStart();
      i += cssText[i + 1] === "\r" && cssText[i + 2] === "\n" ? 3 : 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      consumeStatementStart();
      i++;
      while (i < len) {
        const sc = cssText[i];
        if (sc === "\\") {
          i += cssText[i + 1] === "\r" && cssText[i + 2] === "\n" ? 3 : 2;
          continue;
        }
        i++;
        if (sc === ch || sc === "\n" || sc === "\r" || sc === "\f") break;
      }
      continue;
    }

    if (ch === "(" || ch === "[") {
      consumeStatementStart();
      if (ch === "(") parenDepth++;
      else bracketDepth++;
      i++;
      continue;
    }

    if (ch === ")" || ch === "]") {
      if (ch === ")" && parenDepth > 0) parenDepth--;
      else if (ch === "]" && bracketDepth > 0) bracketDepth--;
      i++;
      continue;
    }

    if (parenDepth === 0 && bracketDepth === 0) {
      if (ch === ";") {
        if (braceDepth === 0) pendingTopAt = null;
        atStatementStart = true;
        i++;
        continue;
      }

      if (ch === "{") {
        if (braceDepth === 0) {
          if (pendingTopAt === "import") hasIgnoredImport = true;
          seenDisallowingRule = true;
          pendingTopAt = null;
        }
        braceDepth++;
        atStatementStart = true;
        i++;
        continue;
      }

      if (ch === "}") {
        if (braceDepth > 0) braceDepth--;
        atStatementStart = true;
        i++;
        continue;
      }

      if (ch === "@" && atStatementStart) {
        const match = cssText.slice(i + 1).match(/^[a-zA-Z_-][a-zA-Z0-9_-]*/);
        const atName = match ? match[0].toLowerCase() : "";
        i += 1 + (match ? match[0].length : 0);
        atStatementStart = false;

        if (atName === "import") {
          hasImport = true;
          if (braceDepth > 0 || seenDisallowingRule) hasIgnoredImport = true;
          if (braceDepth === 0) pendingTopAt = "import";
        } else if (braceDepth === 0) {
          if ((atName === "charset" || atName === "layer") && !seenDisallowingRule) {
            pendingTopAt = atName;
          } else {
            seenDisallowingRule = true;
            pendingTopAt = null;
          }
        }
        continue;
      }
    }

    consumeStatementStart();
    i++;
  }

  return { hasImport, hasIgnoredImport };
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {boolean}
 */
export function isStyle(element, adapter) {
  return adapter.getTagName(element) === "style";
}

/**
 * @param {any} element
 * @param {AdapterInterface} adapter
 * @returns {CustomValidationResult}
 */
export function validateStyle(element, adapter) {
  /** @type {string[]} */
  const warnings = [];
  let isNonCssType = false;

  if (adapter.hasAttribute(element, "type")) {
    const rawType = adapter.getAttribute(element, "type") || "";
    const normalizedType = rawType.trim().toLowerCase();
    if (normalizedType === "text/css") {
      warnings.push('The type="text/css" attribute on <style> is unnecessary and obsolete.');
    } else {
      warnings.push(`The type="${rawType}" attribute on <style> is obsolete and non-conforming.`);
      if (normalizedType !== "") {
        isNonCssType = true;
      }
    }
  }

  if (!isNonCssType) {
    const { hasImport, hasIgnoredImport } = inspectCssImports(adapter.getTextContent(element));
    if (hasImport) {
      warnings.push(
        'Avoid using @import in <style> elements; use <link rel="stylesheet"> instead so stylesheets can be discovered and downloaded in parallel.',
      );
    }
    if (hasIgnoredImport) {
      warnings.push(
        "CSS @import rules must precede all other rules (except @charset and empty @layer statements) and cannot be nested; misplaced @import rules are ignored by browsers.",
      );
    }
  }

  return { ruleId: "valid-style", warnings, payload: null };
}
