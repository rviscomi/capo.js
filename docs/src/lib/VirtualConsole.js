const COLLAPSE_CONTENT_LENGTH = 100;

export class VirtualConsole extends HTMLElement {
  constructor() {
    super();
    this.group = null;
  }

  clear() {
    this.innerHTML = "";
    this.group = null;
  }

  highlightHTML(html) {
    return html.replace(/&lt;(\/?)([\w-]+)(.*?)&gt;/g, (match, slash, tag, attrs) => {
      const highlightedAttrs = attrs.replace(
        / ([\w-]+)=(&quot;.*?&quot;)/g,
        ' <span class="attr">$1</span>=<span class="val">$2</span>',
      );
      return `&lt;${slash}<span class="tag">${tag}</span>${highlightedAttrs}&gt;`;
    });
  }

  highlightJSON(json) {
    return json.replace(
      /(&quot;.*?&quot;(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g,
      (match) => {
        let cls = "number";
        if (/^&quot;/.test(match)) {
          if (/:$/.test(match)) {
            cls = "key";
          } else {
            cls = "string";
          }
        } else if (/true|false/.test(match)) {
          cls = "boolean";
        } else if (/null/.test(match)) {
          cls = "null";
        }
        return `<span class="${cls}">${match}</span>`;
      },
    );
  }

  renderLog(...args) {
    return this.renderLogArgs(args);
  }

  renderLogArgs(args, { collapsible = true } = {}) {
    let output = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === undefined || arg === null || arg === "") {
        continue;
      }

      if (typeof arg === "number" || (typeof arg === "string" && /^\d+$/.test(arg.trim()))) {
        output.push(this.renderNumber(arg));
        continue;
      }

      if (typeof arg === "object" && arg !== null) {
        if (arg instanceof HTMLElement) {
          output.push(this.renderElement(arg, { collapsible }));
        } else {
          output.push(this.renderObject(arg));
        }
        continue;
      }

      if (typeof arg == "string") {
        const { html, skipArgs } = this.renderConsoleStyle(arg, args, i);
        if (html) {
          output.push(html);
        }
        i += skipArgs;
      }
    }

    let result = "";
    for (let i = 0; i < output.length; i++) {
      const current = output[i];
      if (!current) continue;
      if (result.length === 0) {
        result += current;
      } else {
        const prev = output[i - 1];
        const isPrevBlock = /data-console-block="true"/i.test(prev);
        const isCurrBlock = /data-console-block="true"/i.test(current);
        if (isPrevBlock || isCurrBlock) {
          result += current;
        } else {
          result += " " + current;
        }
      }
    }
    return result;
  }

  renderNumber(arg) {
    return `<span class="weight">${escapeHTML(String(arg))}</span>`;
  }

  renderElement(arg, { collapsible = true } = {}) {
    const innerHTML = arg.innerHTML || "";
    const isLengthy =
      innerHTML.length > COLLAPSE_CONTENT_LENGTH || innerHTML.trim().includes("\n");

    if (!collapsible || !isLengthy) {
      const html = escapeHTML(arg.outerHTML);
      return `<span class="console-element" data-console-block="true">${this.highlightHTML(html)}</span>`;
    }

    const outerHTML = arg.outerHTML;
    const closingTag = `</${arg.tagName.toLowerCase()}>`;
    const openEnd = outerHTML.length - innerHTML.length - closingTag.length;
    const canSplit =
      openEnd > 0 &&
      outerHTML.endsWith(closingTag) &&
      outerHTML.slice(openEnd, outerHTML.length - closingTag.length) === innerHTML;

    if (!canSplit) {
      const tag = escapeHTML(`<${arg.tagName.toLowerCase()}>`);
      const close = escapeHTML(closingTag);
      const html = escapeHTML(outerHTML);
      return `<details class="console-element" data-console-block="true"><summary>${this.highlightHTML(tag)}<span class="console-element-ellipsis">…${this.highlightHTML(close)}</span></summary><span class="console-element-body">${this.highlightHTML(html)}</span></details>`;
    }

    const openTag = outerHTML.slice(0, openEnd);
    const trimmedInner = innerHTML.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
    const highlightedOpen = this.highlightHTML(escapeHTML(openTag));
    const highlightedClose = this.highlightHTML(escapeHTML(closingTag));
    const highlightedBody = this.highlightHTML(escapeHTML(trimmedInner));

    return `<details class="console-element" data-console-block="true"><summary>${highlightedOpen}<span class="console-element-ellipsis">…${highlightedClose}</span></summary><span class="console-element-body">${highlightedBody}</span><span class="console-element-close">${highlightedClose}</span></details>`;
  }

  renderObject(arg) {
    let json = escapeHTML(
      JSON.stringify(
        arg,
        (key, value) => {
          if (typeof HTMLElement !== "undefined" && value instanceof HTMLElement) {
            return value.outerHTML;
          }
          return value;
        },
        2,
      ),
    );
    return `<pre data-console-block="true">${this.highlightJSON(json)}</pre>`;
  }

  renderConsoleStyle(arg, args, index) {
    const fragments = arg.split("%c");
    if (fragments.length == 1) {
      return { html: linkifyURLs(escapeHTML(arg)), skipArgs: 0 };
    }

    let currentGroup = [];
    let result = [];
    result.push(linkifyURLs(nlToBr(escapeHTML(fragments[0]))));

    let skipArgs = 0;
    for (let j = 1; j < fragments.length; j++) {
      const fragment = fragments[j];
      const styleArg = args[index + 1 + skipArgs];
      if (typeof styleArg !== "string") {
        if (currentGroup.length > 0) {
          result.push(`<div class="color-bar" data-console-block="true">${currentGroup.join("")}</div>`);
          currentGroup = [];
        }
        result.push(linkifyURLs(nlToBr(escapeHTML(`%c${fragment}`))));
        continue;
      }
      if (styleArg === "") {
        if (currentGroup.length > 0) {
          result.push(`<div class="color-bar" data-console-block="true">${currentGroup.join("")}</div>`);
          currentGroup = [];
        }
        result.push(linkifyURLs(nlToBr(escapeHTML(fragment))));
        skipArgs++;
        continue;
      }
      const style =
        styleArg.split(";").find((s) => {
          return s.split(":")[0].trim() == "background-color" || s.split(":")[0].trim() == "background-image";
        }) || styleArg;
      const isColorBarSpan =
        style &&
        (style.includes("background-color") || style.includes("background-image")) &&
        (fragment === " " || fragment === "");
      const span = `<span class="color-bar-item" style="${escapeHTML(style)}">${linkifyURLs(nlToBr(escapeHTML(fragment)))}</span>`;

      if (isColorBarSpan) {
        currentGroup.push(span);
      } else {
        if (currentGroup.length > 0) {
          result.push(`<div class="color-bar" data-console-block="true">${currentGroup.join("")}</div>`);
          currentGroup = [];
        }
        result.push(span);
      }
      skipArgs++;
    }
    if (currentGroup.length > 0) {
      result.push(`<div class="color-bar" data-console-block="true">${currentGroup.join("")}</div>`);
    }

    return { html: result.join(""), skipArgs };
  }

  logAtLevel(level, ...args) {
    const div = document.createElement("div");
    div.classList.add(level);
    div.innerHTML = this.renderLog(...args);

    if (this.group) {
      this.group.appendChild(div);
    } else {
      this.appendChild(div);
    }
  }

  log(...args) {
    this.logAtLevel("log", ...args);
    console.log(...args);
  }

  warn(...args) {
    this.logAtLevel("warn", ...args);
    console.warn(...args);
  }

  error(...args) {
    this.logAtLevel("error", ...args);
    console.error(...args);
  }

  groupCollapsed(...args) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.innerHTML = this.renderLogArgs(args, { collapsible: false });
    details.appendChild(summary);

    if (this.group) {
      this.group.appendChild(details);
    } else {
      this.appendChild(details);
    }
    this.group = details;
    console.groupCollapsed(...args);
  }

  groupEnd(...args) {
    if (this.group) {
      // Move up one level if possible, or back to root
      const parent = this.group.parentElement;
      if (parent && parent.tagName === "DETAILS") {
        this.group = parent;
      } else {
        this.group = null;
      }
    }
    console.groupEnd(...args);
  }
}

export function nlToBr(str) {
  return str.replace(/\n/g, "<br>");
}

export function escapeHTML(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function linkifyURLs(str) {
  return str.replace(/(https?:\/\/[^\s<"']+)/g, (match) => {
    let url = match;
    let trailing = "";
    while (true) {
      const entityMatch = url.match(/(?:&gt;|&lt;|&quot;|&#039;)$/i);
      if (entityMatch) {
        trailing = entityMatch[0] + trailing;
        url = url.slice(0, -entityMatch[0].length);
        continue;
      }
      const puncMatch = url.match(/(?:[.,)\]]|(?<!&(?:[a-z0-9]+|#\d+|#x[0-9a-f]+));)+$/i);
      if (puncMatch) {
        trailing = puncMatch[0] + trailing;
        url = url.slice(0, -puncMatch[0].length);
        continue;
      }
      break;
    }
    if (!url || /^https?:\/\/$/i.test(url)) {
      return match;
    }
    const safeHref = url
      .replace(/"/g, "%22")
      .replace(/&amp;quot;/g, "%22")
      .replace(/&quot;/g, "%22");
    return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="vc-link">${url}</a>${trailing}`;
  });
}
