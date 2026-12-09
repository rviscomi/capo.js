/**
 * Lightweight linear-time HTML token scanner following WHATWG HTML tokenization
 * states for comments, rawtext/RCDATA blocks, and tag attribute lists (§13.2.5).
 *
 * Avoids regex backtracking (ReDoS) and ensures quotes only open quoted attribute
 * values immediately after `=`, so unquoted apostrophes (e.g. `content=it's`)
 * cannot swallow `>` or `</head>`.
 */

/**
 * @param {string} ch
 * @returns {boolean}
 */
export function isTagWhitespace(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

/**
 * @param {number} code
 * @returns {boolean}
 */
function isAsciiAlpha(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Scan a tag's attribute list starting right after the tag name and locate its closing `>`.
 *
 * @param {string} html
 * @param {number} start - Index immediately after the tag name
 * @returns {{ tagGt: number, selfClosing: boolean } | null}
 */
export function findTagEnd(html, start) {
  const len = html.length;
  // 0 = before attr name, 1 = attr name, 2 = after attr name, 3 = before attr value, 4 = unquoted value
  let state = 0;
  let selfClosing = false;

  for (let i = start; i < len; i++) {
    const ch = html[i];
    if (state === 0) {
      if (ch === ">") return { tagGt: i, selfClosing };
      if (ch === "/") {
        selfClosing = true;
      } else if (isTagWhitespace(ch)) {
        selfClosing = false;
      } else {
        selfClosing = false;
        state = 1;
      }
    } else if (state === 1) {
      if (ch === ">") return { tagGt: i, selfClosing: false };
      if (ch === "=") {
        state = 3;
      } else if (ch === "/") {
        selfClosing = true;
        state = 2;
      } else if (isTagWhitespace(ch)) {
        state = 2;
      }
    } else if (state === 2) {
      if (ch === ">") return { tagGt: i, selfClosing };
      if (ch === "=") {
        selfClosing = false;
        state = 3;
      } else if (ch === "/") {
        selfClosing = true;
      } else if (isTagWhitespace(ch)) {
        selfClosing = false;
      } else {
        selfClosing = false;
        state = 1;
      }
    } else if (state === 3) {
      if (ch === ">") return { tagGt: i, selfClosing: false };
      if (ch === '"' || ch === "'") {
        const closeQuote = html.indexOf(ch, i + 1);
        if (closeQuote === -1) return null;
        i = closeQuote;
        state = 0;
      } else if (!isTagWhitespace(ch)) {
        state = 4;
      }
    } else {
      if (ch === ">") return { tagGt: i, selfClosing: false };
      if (isTagWhitespace(ch)) {
        state = 0;
      }
    }
  }

  return null;
}

/**
 * Locate the closing `</tagLower...>` tag for a rawtext or RCDATA element.
 *
 * @param {string} html
 * @param {number} contentStart - Index immediately after the opening tag's `>`
 * @param {string} tagLower - Lowercase tag name
 * @returns {{ closeStart: number, closeEnd: number } | null}
 */
export function findRawTextEnd(html, contentStart, tagLower) {
  const len = html.length;
  const nameLen = tagLower.length;
  let searchFrom = contentStart;

  while (searchFrom < len) {
    const closeStart = html.indexOf("</", searchFrom);
    if (closeStart === -1) return null;
    const nameStart = closeStart + 2;
    const afterName = nameStart + nameLen;
    if (afterName < len && html.slice(nameStart, afterName).toLowerCase() === tagLower) {
      const boundary = html[afterName];
      if (boundary === ">" || boundary === "/" || isTagWhitespace(boundary)) {
        if (boundary === ">") {
          return { closeStart, closeEnd: afterName + 1 };
        }
        const closeTag = findTagEnd(html, afterName);
        if (!closeTag) return null;
        return { closeStart, closeEnd: closeTag.tagGt + 1 };
      }
    }
    searchFrom = nameStart;
  }

  return null;
}

/**
 * Locate the end of an HTML comment (`-->` or `--!>` per WHATWG §13.2.5.52) starting at `from`.
 * Returns the index immediately after `>`, or `-1` if unclosed.
 *
 * @param {string} html
 * @param {number} from
 * @returns {number}
 */
function findCommentEnd(html, from) {
  const len = html.length;
  let searchFrom = from;
  while (searchFrom < len) {
    const idx = html.indexOf("--", searchFrom);
    if (idx === -1) return -1;
    if (idx + 2 < len && html[idx + 2] === ">") {
      return idx + 3;
    }
    if (idx + 3 < len && html[idx + 2] === "!" && html[idx + 3] === ">") {
      return idx + 4;
    }
    searchFrom = idx + 1;
  }
  return -1;
}

/**
 * @typedef {Object} HTMLTagToken
 * @property {"open" | "close" | "raw"} type
 * @property {string} tagLower
 * @property {number} start
 * @property {number} end
 * @property {number} nameStart
 * @property {number} nameEnd
 * @property {boolean} selfClosing
 */

/**
 * Scan HTML tags in a single linear pass, skipping HTML comments (`<!-- ... -->`,
 * `<!-->`, `<!--->`) and consuming rawtext/RCDATA elements in `rawTextTags` as `"raw"` tokens.
 * Return `false` from `onToken` to stop scanning early.
 *
 * @param {string} html
 * @param {Set<string>} rawTextTags
 * @param {(token: HTMLTagToken) => boolean | void} onToken
 */
export function scanHTMLTokens(html, rawTextTags, onToken) {
  const len = html.length;
  let pos = 0;

  while (pos < len) {
    const lt = html.indexOf("<", pos);
    if (lt === -1 || lt + 1 >= len) break;

    const next = html[lt + 1];

    // Comments (`<!-- ... -->` / `--!>`, including abrupt `<!-->` and `<!--->`) and declarations (`<!DOCTYPE ...>`)
    if (next === "!") {
      if (html.startsWith("<!--", lt)) {
        if (html[lt + 4] === ">") {
          pos = lt + 5;
          continue;
        }
        if (html[lt + 4] === "-" && html[lt + 5] === ">") {
          pos = lt + 6;
          continue;
        }
        const commentEnd = findCommentEnd(html, lt + 4);
        if (commentEnd === -1) break;
        pos = commentEnd;
        continue;
      }
      const declGt = html.indexOf(">", lt + 2);
      if (declGt === -1) break;
      pos = declGt + 1;
      continue;
    }

    // Processing instructions / bogus comments (`<? ... >`)
    if (next === "?") {
      const piGt = html.indexOf(">", lt + 2);
      if (piGt === -1) break;
      pos = piGt + 1;
      continue;
    }

    const isClose = next === "/";
    const nameStart = isClose ? lt + 2 : lt + 1;
    if (nameStart >= len || !isAsciiAlpha(html.charCodeAt(nameStart))) {
      pos = lt + 1;
      continue;
    }

    let nameEnd = nameStart + 1;
    while (nameEnd < len) {
      const c = html[nameEnd];
      if (c === ">" || c === "/" || isTagWhitespace(c)) break;
      nameEnd++;
    }

    const tagLower = html.slice(nameStart, nameEnd).toLowerCase();
    const tagEnd = findTagEnd(html, nameEnd);
    if (!tagEnd) break;
    const openEnd = tagEnd.tagGt + 1;

    if (!isClose && rawTextTags.has(tagLower)) {
      const rawEnd = findRawTextEnd(html, openEnd, tagLower);
      if (!rawEnd) break;
      const keepGoing = onToken({
        type: "raw",
        tagLower,
        start: lt,
        end: rawEnd.closeEnd,
        nameStart,
        nameEnd,
        selfClosing: false,
      });
      if (keepGoing === false) return;
      pos = rawEnd.closeEnd;
      continue;
    }

    const keepGoing = onToken({
      type: isClose ? "close" : "open",
      tagLower,
      start: lt,
      end: openEnd,
      nameStart,
      nameEnd,
      selfClosing: !isClose && tagEnd.selfClosing,
    });
    if (keepGoing === false) return;
    pos = openEnd;
  }
}
