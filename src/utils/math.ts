/**
 * Shared LaTeX math detection, conversion, and clipboard HTML extraction utilities.
 * Handles Markdown (`$...$`, `$$...$$`), standard LaTeX (`\(...\)`, `\[...\]`),
 * standalone math environments (`\begin{align}...\end{align}`), and copied DOM HTML
 * from ChatGPT, Gemini, Claude, KaTeX, and MathJax.
 */

export type MathDelimiterStyle = "dollar" | "latex";

export interface MathMatch {
  kind: "inline" | "block";
  latex: string;
  start: number;
  end: number;
  raw: string;
  delimiter: "$" | "$$" | "\\(" | "\\[" | "env";
}

export type InlineSegment =
  | { type: "text"; value: string }
  | { type: "code"; raw: string; value: string }
  | { type: "math"; latex: string; display: boolean; raw: string };

const MATH_ENV_LIST = [
  "align",
  "align*",
  "equation",
  "equation*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "flalign",
  "flalign*",
  "alignat",
  "alignat*",
  "split",
  "cases",
  "dcases",
  "rcases",
  "matrix",
  "pmatrix",
  "bmatrix",
  "Bmatrix",
  "vmatrix",
  "Vmatrix",
  "smallmatrix",
] as const;

const MATH_ENV_SET = new Set<string>(MATH_ENV_LIST);
const MATH_SIGNAL_REGEX = /[\\^_{}=+\-*/<>|]/;
const LATEX_SIGNAL_REGEX = /[\\^_{}=]/;
const STANDALONE_ENV_START = /^\\begin\{([a-zA-Z*]+)\}/;
const RECORD_REF_ONLY_REGEX = /^(?:task|habit|journal|knowledge|event|tracker|course|document|deck|quiz|health|workout|workout_plan|progress_photo|nutrition_log|custom_food|file):[^\s\]]+$/;

/** Returns true when `src[index]` is preceded by an odd number of backslashes. */
export function isEscaped(src: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && src[i] === "\\"; i--) backslashes++;
  return backslashes % 2 === 1;
}

function cleanLatexBody(latex: string, display: boolean): string {
  const trimmed = display
    ? latex.replace(/^\s*\n|\n\s*$/g, "").trim()
    : latex.trim();
  return trimmed;
}

/** Matches `\(...\)` starting cleanly at `index`. */
export function matchParenMathAt(src: string, index: number): MathMatch | null {
  if (!src.startsWith("\\(", index) || isEscaped(src, index)) return null;
  let i = index + 2;
  while (i < src.length) {
    if (src[i] === "\n" && /^\s*\n/.test(src.slice(i + 1))) return null;
    if (src.startsWith("\\)", i) && !isEscaped(src, i)) {
      const inner = src.slice(index + 2, i);
      if (!inner.trim()) return null;
      return {
        kind: "inline",
        latex: cleanLatexBody(inner, false),
        start: index,
        end: i + 2,
        raw: src.slice(index, i + 2),
        delimiter: "\\(",
      };
    }
    i++;
  }
  return null;
}

/** Matches `\[...\]` starting cleanly at `index` (ignoring Markdown-escaped Synapse refs like `\[knowledge:id\]`). */
export function matchBracketMathAt(src: string, index: number): MathMatch | null {
  if (!src.startsWith("\\[", index) || isEscaped(src, index)) return null;
  let i = index + 2;
  while (i < src.length) {
    if (src.startsWith("\\]", i) && !isEscaped(src, i)) {
      const inner = src.slice(index + 2, i);
      const cleaned = cleanLatexBody(inner, true);
      if (!cleaned || RECORD_REF_ONLY_REGEX.test(cleaned)) return null;
      return {
        kind: "block",
        latex: cleaned,
        start: index,
        end: i + 2,
        raw: src.slice(index, i + 2),
        delimiter: "\\[",
      };
    }
    i++;
  }
  return null;
}

/** Matches `$$...$$` starting cleanly at `index`. */
export function matchDoubleDollarAt(src: string, index: number): MathMatch | null {
  if (!src.startsWith("$$", index) || isEscaped(src, index)) return null;
  let i = index + 2;
  while (i < src.length) {
    if (src.startsWith("$$", i) && !isEscaped(src, i)) {
      const inner = src.slice(index + 2, i);
      if (!inner.trim()) return null;
      return {
        kind: "block",
        latex: cleanLatexBody(inner, true),
        start: index,
        end: i + 2,
        raw: src.slice(index, i + 2),
        delimiter: "$$",
      };
    }
    i++;
  }
  return null;
}

function isValidSingleDollarInner(inner: string, nextChar: string): boolean {
  if (!inner || !inner.trim()) return false;
  // Standard Pandoc/GFM inline math rule: opening `$` cannot precede space, closing `$` cannot follow space or precede a digit.
  if (/^\s|\s$/.test(inner)) return false;
  if (nextChar && /\d/.test(nextChar)) return false;
  // Guard bare currency prose spans if somehow unspaced at edges (e.g. "$5,$10" handled above, "$5/day" rejected).
  if (/^\d[\d,.]*(?:\s+[a-zA-Z]|$)/.test(inner) && !MATH_SIGNAL_REGEX.test(inner)) return false;
  return true;
}

/** Matches single-line inline `$...$` starting cleanly at `index`, avoiding currency and code-span false positives. */
export function matchSingleDollarAt(src: string, index: number): MathMatch | null {
  if (src[index] !== "$" || src[index + 1] === "$" || isEscaped(src, index)) return null;
  // Wait to match currency inside prose if opening `$` is followed by whitespace without strong TeX signals.
  for (let i = index + 1; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\n" || ch === "\r") return null;
    // Never cross into an inline backtick code span (e.g. "Costs $5, use `$x$`").
    if (ch === "`" && !isEscaped(src, i)) return null;
    if (ch === "$" && src[i + 1] !== "$" && !isEscaped(src, i)) {
      const inner = src.slice(index + 1, i);
      const nextChar = src[i + 1] || "";
      if (!isValidSingleDollarInner(inner, nextChar)) return null;
      // Reject accidental span swallowing an earlier currency `$5 ... $x$` where prose preceded math.
      if (/^\d[\d,.\s]+\b/.test(inner) && inner.includes(" ") && !LATEX_SIGNAL_REGEX.test(inner)) return null;
      return {
        kind: "inline",
        latex: cleanLatexBody(inner, false),
        start: index,
        end: i + 1,
        raw: src.slice(index, i + 1),
        delimiter: "$",
      };
    }
  }
  return null;
}

/** Matches standalone `\begin{env}...\end{env}` for standard KaTeX/LaTeX display math environments. */
export function matchMathEnvAt(src: string, index: number): MathMatch | null {
  const head = STANDALONE_ENV_START.exec(src.slice(index));
  if (!head || isEscaped(src, index)) return null;
  const envName = head[1];
  if (!MATH_ENV_SET.has(envName)) return null;
  const endTag = `\\end{${envName}}`;
  const closeIdx = src.indexOf(endTag, index + head[0].length);
  if (closeIdx < 0) return null;
  const end = closeIdx + endTag.length;
  const raw = src.slice(index, end);
  return {
    kind: "block",
    latex: raw.trim(),
    start: index,
    end,
    raw,
    delimiter: "env",
  };
}

/**
 * Matches an opening block math expression (`$$...$$`, `\[...\]`, or `\begin{env}...\end{env}`)
 * at the very beginning of `src` (after optional horizontal whitespace), ending cleanly at a line boundary or end of string.
 */
export function matchBlockMathAtStart(src: string): MathMatch | null {
  const leading = /^[ \t]*/.exec(src)?.[0] || "";
  const start = leading.length;
  const match =
    matchDoubleDollarAt(src, start) ||
    matchBracketMathAt(src, start) ||
    matchMathEnvAt(src, start);
  if (!match) return null;
  const tail = src.slice(match.end);
  const afterLine = /^[ \t]*(?:\r?\n|$)/.exec(tail);
  if (!afterLine) return null;
  // Require multi-line, explicit block delimiters on their own line(s), or standalone env.
  const isStandaloneLine = !src.slice(0, start).includes("\n") && afterLine[0].length >= 0;
  if (!isStandaloneLine) return null;
  return {
    ...match,
    start: 0,
    end: match.end + afterLine[0].length,
    raw: src.slice(0, match.end + afterLine[0].length),
  };
}

/** Finds the first inline or display math match at `index` (checking block delimiters before single `$`). */
export function matchAnyMathAt(src: string, index: number): MathMatch | null {
  return (
    matchDoubleDollarAt(src, index) ||
    matchBracketMathAt(src, index) ||
    matchParenMathAt(src, index) ||
    matchSingleDollarAt(src, index) ||
    matchMathEnvAt(src, index)
  );
}

/** Measures a backtick inline code span starting at `src[index] === "`"`, or returns -1 if unclosed. */
function matchCodeSpanEnd(src: string, index: number): number {
  let ticks = 0;
  while (src[index + ticks] === "`") ticks++;
  if (!ticks) return -1;
  let i = index + ticks;
  while (i < src.length) {
    if (src[i] === "`") {
      let run = 0;
      while (src[i + run] === "`") run++;
      if (run === ticks) return i + run;
      i += run;
    } else {
      i++;
    }
  }
  return -1;
}

/** Splits a single line/prose fragment into inline `text`, `code`, and `math` segments cleanly. */
export function splitInlineMathAndCode(src: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let textStart = 0;
  let i = 0;

  const flushText = (end: number) => {
    if (end > textStart) segments.push({ type: "text", value: src.slice(textStart, end) });
  };

  while (i < src.length) {
    if (src[i] === "`" && !isEscaped(src, i)) {
      const codeEnd = matchCodeSpanEnd(src, i);
      if (codeEnd > 0) {
        flushText(i);
        const raw = src.slice(i, codeEnd);
        let tickCount = 0;
        while (raw[tickCount] === "`") tickCount++;
        let inner = raw.slice(tickCount, raw.length - tickCount);
        if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.trim().length > 0) {
          inner = inner.slice(1, -1);
        }
        segments.push({ type: "code", raw, value: inner });
        i = codeEnd;
        textStart = i;
        continue;
      }
    }

    if ((src[i] === "$" || src[i] === "\\") && !isEscaped(src, i)) {
      const math = matchAnyMathAt(src, i);
      if (math) {
        flushText(i);
        segments.push({
          type: "math",
          latex: math.latex,
          display: math.kind === "block",
          raw: math.raw,
        });
        i = math.end;
        textStart = i;
        continue;
      }
    }

    i++;
  }

  flushText(src.length);
  return segments;
}

/** Splits Markdown document into fenced code sections vs prose sections so code fences are never modified. */
function transformOutsideCodeFences(text: string, transformProse: (prose: string) => string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let proseBuf: string[] = [];
  let fenceChar = "";
  let fenceLen = 0;

  const flushProse = () => {
    if (!proseBuf.length) return;
    out.push(transformProse(proseBuf.join("\n")));
    proseBuf = [];
  };

  for (const line of lines) {
    if (!fenceChar) {
      const open = /^[ \t]*(`{3,}|~{3,})/.exec(line);
      if (open) {
        flushProse();
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        out.push(line);
        continue;
      }
      proseBuf.push(line);
    } else {
      out.push(line);
      const closeRe = new RegExp(`^[ \\t]*${fenceChar === "`" ? "`" : "~"}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }
  flushProse();
  return out.join("\n");
}

/** Formats one LaTeX equation string into Markdown `$...$` / `$$...$$`, standard LaTeX `\(...\)` / `\[...\]`, or `raw`. */
export function formatMathEquation(
  latex: string,
  display: boolean,
  style: MathDelimiterStyle | "raw" = "dollar",
): string {
  const cleaned = cleanLatexBody(latex, display);
  if (!cleaned) return "";
  if (style === "raw") return cleaned;
  if (style === "latex") {
    if (!display) return `\\(${cleaned}\\)`;
    return cleaned.includes("\n") ? `\\[\n${cleaned}\n\\]` : `\\[${cleaned}\\]`;
  }
  if (!display) return `$${cleaned}$`;
  return cleaned.includes("\n") ? `$$\n${cleaned}\n$$` : `$$${cleaned}$$`;
}

/** Fast check for whether text appears to contain math formulas (avoids loading KaTeX unnecessarily). */
export function containsMath(text: string): boolean {
  if (!text) return false;
  if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[") && !text.includes("\\begin{")) {
    return false;
  }
  let found = false;
  transformOutsideCodeFences(text, prose => {
    if (found) return prose;
    for (const seg of splitInlineMathAndCode(prose)) {
      if (seg.type === "math") {
        found = true;
        break;
      }
    }
    return prose;
  });
  return found;
}

/**
 * Converts all math expressions outside fenced code blocks & inline code spans
 * cleanly to either Markdown delimiters (`$...$` / `$$...$$`) or standard LaTeX
 * delimiters (`\(...\)` / `\[...\]`), without altering currency amounts or code.
 */
export function convertMathFormat(text: string, style: MathDelimiterStyle): string {
  if (!text) return text;
  if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[") && !text.includes("\\begin{")) {
    return text;
  }
  return transformOutsideCodeFences(text, prose => {
    const segments = splitInlineMathAndCode(prose);
    return segments
      .map(seg => {
        if (seg.type === "text") return seg.value;
        if (seg.type === "code") return seg.raw;
        return formatMathEquation(seg.latex, seg.display, style);
      })
      .join("");
  });
}

/** Normalizes ChatGPT / Gemini / Overleaf math delimiters (`\(...\)`, `\[...\]`, standalone math envs) to Markdown `$...$` / `$$...$$`. */
export function normalizeMathMarkdown(text: string): string {
  return convertMathFormat(text, "dollar");
}

// ---- Clipboard HTML Extraction (ChatGPT, Gemini, Claude, MathJax, Synapse) ----

interface HtmlNode {
  kind: "text" | "element";
  value?: string;
  tag?: string;
  attrs?: Record<string, string>;
  children?: HtmlNode[];
}

const ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  minus: "-",
  times: "×",
  divide: "÷",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, code: string) => {
    if (code.startsWith("#x") || code.startsWith("#X")) {
      const n = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : full;
    }
    if (code.startsWith("#")) {
      const n = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : full;
    }
    return ENTITY_MAP[code] ?? full;
  });
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rawAttrs)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/** Lightweight fallback HTML tokenizer/tree builder for non-DOM runtimes (Node tests). */
function parseHtmlFallback(html: string): HtmlNode {
  const root: HtmlNode = { kind: "element", tag: "body", attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9:-]+)\s*>|<([a-zA-Z0-9:-]+)((?:\s+[^<>]*?)?)(\/?)\s*>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html)) !== null) {
    const parent = stack[stack.length - 1];
    if (match[5] !== undefined) {
      parent.children!.push({ kind: "text", value: decodeEntities(match[5]) });
      continue;
    }
    if (match[1]) {
      const closing = match[1].toLowerCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closing) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (match[2]) {
      const tag = match[2].toLowerCase();
      const attrs = parseAttributes(match[3] || "");
      const node: HtmlNode = { kind: "element", tag, attrs, children: [] };
      parent.children!.push(node);
      const selfClosing = Boolean(match[4]) || VOID_TAGS.has(tag);
      if (!selfClosing) {
        if (tag === "script" || tag === "style") {
          const closeIdx = html.toLowerCase().indexOf(`</${tag}`, tokenRe.lastIndex);
          if (closeIdx >= 0) {
            const inner = html.slice(tokenRe.lastIndex, closeIdx);
            if (inner) node.children!.push({ kind: "text", value: inner });
            const gt = html.indexOf(">", closeIdx);
            tokenRe.lastIndex = gt >= 0 ? gt + 1 : closeIdx + tag.length + 3;
          }
        } else {
          stack.push(node);
        }
      }
    }
  }
  return root;
}

function domElementToHtmlNode(node: Node): HtmlNode | null {
  if (node.nodeType === 3) return { kind: "text", value: node.nodeValue || "" };
  if (node.nodeType !== 1) return null;
  const el = node as Element;
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    attrs[attr.name.toLowerCase()] = attr.value;
  }
  const children: HtmlNode[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = domElementToHtmlNode(el.childNodes[i]);
    if (child) children.push(child);
  }
  return { kind: "element", tag: el.tagName.toLowerCase(), attrs, children };
}

function parseHtmlTree(html: string): HtmlNode {
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      if (doc?.body) return domElementToHtmlNode(doc.body) || { kind: "element", tag: "body", attrs: {}, children: [] };
    } catch {
      // Fall through to pure parser.
    }
  }
  return parseHtmlFallback(html);
}

function getText(node: HtmlNode): string {
  if (node.kind === "text") return node.value || "";
  return (node.children || []).map(getText).join("");
}

function hasClass(node: HtmlNode, cls: string): boolean {
  const raw = node.attrs?.class;
  if (!raw) return false;
  return raw.split(/\s+/).includes(cls);
}

function findFirst(node: HtmlNode, predicate: (n: HtmlNode) => boolean): HtmlNode | null {
  for (const child of node.children || []) {
    if (predicate(child)) return child;
    const nested = findFirst(child, predicate);
    if (nested) return nested;
  }
  return null;
}

function extractLatexFromElement(node: HtmlNode): { latex: string; display: boolean } | null {
  if (node.kind !== "element") return null;
  const attrs = node.attrs || {};
  const tag = node.tag || "";

  // Explicit Synapse / TipTap / Gemini / Markdown math containers
  const directAttr = attrs["data-latex"] || attrs["data-math"] || attrs["data-tex"];
  if (directAttr !== undefined && directAttr.trim()) {
    const display =
      attrs["data-type"] === "block-math" ||
      attrs["data-display"] === "true" ||
      attrs.display === "block" ||
      attrs.display === "true" ||
      hasClass(node, "math-block") ||
      hasClass(node, "katex-display") ||
      hasClass(node, "nx-math-block") ||
      tag === "div" ||
      tag === "figure";
    return { latex: directAttr.trim(), display };
  }

  if (tag === "script" && attrs.type && /^math\/tex/i.test(attrs.type)) {
    const latex = getText(node).trim();
    if (!latex) return null;
    return { latex, display: /mode\s*=\s*display/i.test(attrs.type) };
  }

  const isKatexDisplay = hasClass(node, "katex-display");
  const isKatex = isKatexDisplay || hasClass(node, "katex") || hasClass(node, "math-inline") || hasClass(node, "math-block");
  if (isKatex || tag === "math" || tag === "mjx-container") {
    const ann = findFirst(
      node,
      n => n.kind === "element" && n.tag === "annotation" && (n.attrs?.encoding === "application/x-tex" || n.attrs?.encoding === "TeX"),
    );
    if (ann) {
      const latex = getText(ann).trim();
      if (latex) {
        const display =
          isKatexDisplay ||
          hasClass(node, "math-block") ||
          attrs.display === "block" ||
          attrs.display === "true" ||
          Boolean(findFirst(node, n => n.kind === "element" && (hasClass(n, "katex-display") || n.attrs?.display === "block")));
        return { latex, display };
      }
    }
    const scriptChild = findFirst(node, n => n.kind === "element" && n.tag === "script" && /^math\/tex/i.test(n.attrs?.type || ""));
    if (scriptChild) {
      const latex = getText(scriptChild).trim();
      if (latex) return { latex, display: attrs.display === "true" || /mode\s*=\s*display/i.test(scriptChild.attrs?.type || "") };
    }
    // Strip KaTeX visual duplicate if annotation was missing, else give up so normal text handles it.
    if (hasClass(node, "katex-mathml")) return null;
  }

  return null;
}

/** Fast pre-check before parsing clipboard HTML. */
export function htmlHasMath(html: string): boolean {
  if (!html) return false;
  return /application\/x-tex|katex|data-math|data-latex|data-tex|math-inline|math-block|mjx-container|math\/tex|inline-math|block-math/i.test(html);
}

function renderHtmlChildren(nodes: HtmlNode[], listDepth = 0): string {
  return nodes.map(n => htmlNodeToMarkdown(n, listDepth)).join("");
}

function htmlNodeToMarkdown(node: HtmlNode, listDepth = 0): string {
  if (node.kind === "text") return (node.value || "").replace(/\s+/g, " ");
  const tag = node.tag || "";
  if (tag === "style" || tag === "meta" || tag === "link" || tag === "button") return "";
  if (hasClass(node, "katex-html")) return "";

  const math = extractLatexFromElement(node);
  if (math) {
    return math.display
      ? `\n\n${formatMathEquation(math.latex, true, "dollar")}\n\n`
      : formatMathEquation(math.latex, false, "dollar");
  }

  if (tag === "annotation") return "";
  if (tag === "br") return "\n";
  if (tag === "hr") return "\n\n---\n\n";

  const children = node.children || [];
  if (tag === "pre") {
    const codeChild = findFirst(node, n => n.kind === "element" && n.tag === "code");
    const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(codeChild?.attrs?.class || "");
    const rawCode = getText(codeChild || node).replace(/\n$/, "");
    return `\n\n\`\`\`${langMatch?.[1] || ""}\n${rawCode}\n\`\`\`\n\n`;
  }
  if (tag === "code") {
    const raw = getText(node);
    if (!raw) return "";
    return raw.includes("`") ? `\`\` ${raw} \`\`` : `\`${raw}\``;
  }

  const inner = renderHtmlChildren(children, listDepth).replace(/^[ \t]+|[ \t]+$/g, m => (m.length ? " " : ""));
  switch (tag) {
    case "strong":
    case "b":
      return inner.trim() ? `**${inner.trim()}**` : inner;
    case "em":
    case "i":
      return inner.trim() ? `*${inner.trim()}*` : inner;
    case "del":
    case "s":
      return inner.trim() ? `~~${inner.trim()}~~` : inner;
    case "mark":
      return inner.trim() ? `==${inner.trim()}==` : inner;
    case "a": {
      const href = node.attrs?.href;
      return href ? `[${inner || href}](${href})` : inner;
    }
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const level = Number(tag[1]);
      return `\n\n${"#".repeat(level)} ${inner.trim()}\n\n`;
    }
    case "blockquote": {
      const lines = inner.trim().split("\n").map(line => `> ${line}`).join("\n");
      return lines ? `\n\n${lines}\n\n` : "";
    }
    case "ul":
    case "ol": {
      let idx = 1;
      const items = children
        .filter(c => c.kind === "element" && c.tag === "li")
        .map(li => {
          const prefix = tag === "ol" ? `${idx++}. ` : "- ";
          const body = renderHtmlChildren(li.children || [], listDepth + 1).trim().replace(/\n{2,}/g, "\n");
          const indent = "  ".repeat(listDepth);
          return `${indent}${prefix}${body.replace(/\n/g, `\n${indent}  `)}`;
        })
        .join("\n");
      return items ? (listDepth === 0 ? `\n\n${items}\n\n` : `\n${items}`) : "";
    }
    case "li":
      return inner;
    case "p":
    case "div":
    case "section":
    case "article":
    case "figure": {
      const trimmed = inner.trim();
      if (!trimmed) return "";
      if (tag === "div" && !children.some(c => c.kind === "element" && /^(p|div|h[1-6]|ul|ol|pre|blockquote|table|math)$/.test(c.tag || ""))) {
        return inner;
      }
      return `\n\n${trimmed}\n\n`;
    }
    case "table": {
      const rows: string[][] = [];
      const collectRows = (n: HtmlNode) => {
        if (n.kind !== "element") return;
        if (n.tag === "tr") {
          const cells = (n.children || [])
            .filter(c => c.kind === "element" && (c.tag === "td" || c.tag === "th"))
            .map(c => renderHtmlChildren(c.children || []).trim().replace(/\|/g, "\\|").replace(/\n+/g, " "));
          if (cells.length) rows.push(cells);
          return;
        }
        for (const c of n.children || []) collectRows(c);
      };
      collectRows(node);
      if (!rows.length) return "";
      const cols = Math.max(...rows.map(r => r.length));
      const pad = (r: string[]) => Array.from({ length: cols }, (_, i) => r[i] || "");
      const header = `| ${pad(rows[0]).join(" | ")} |`;
      const sep = `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`;
      const body = rows.slice(1).map(r => `| ${pad(r).join(" | ")} |`).join("\n");
      return `\n\n${header}\n${sep}${body ? `\n${body}` : ""}\n\n`;
    }
    default:
      return inner;
  }
}

/**
 * Converts copied `text/html` from ChatGPT, Gemini, Claude, MathJax, or Synapse into clean
 * Markdown with `$...$` / `$$...$$` LaTeX equations. Returns `null` when the HTML has no math.
 */
export function extractMarkdownFromClipboardHtml(html: string): string | null {
  if (!htmlHasMath(html)) return null;
  const tree = parseHtmlTree(html);
  const raw = htmlNodeToMarkdown(tree)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const normalized = normalizeMathMarkdown(raw);
  return containsMath(normalized) ? normalized : null;
}

/**
 * Extracts clean LaTeX Markdown from clipboard HTML if present (e.g. copied rendered formulas from ChatGPT/Gemini/Claude).
 */
export function clipboardMathText(clipboard: DataTransfer | null | undefined): string | null {
  const html = clipboard?.getData("text/html");
  if (!html) return null;
  return extractMarkdownFromClipboardHtml(html);
}

/** Inserts `text` at a textarea's current selection range and returns the updated string & cursor offset. */
export function replaceTextareaSelection(
  currentValue: string,
  selectionStart: number | null,
  selectionEnd: number | null,
  inserted: string,
): { value: string; cursor: number } {
  const start = selectionStart ?? currentValue.length;
  const end = selectionEnd ?? start;
  return {
    value: `${currentValue.slice(0, start)}${inserted}${currentValue.slice(end)}`,
    cursor: start + inserted.length,
  };
}

/**
 * Extracts selected text from a rendered container (`MarkdownView` / chat bubble),
 * substituting any rendered math elements (`[data-latex]`, `.katex`, `.katex-display`)
 * back into clean `$...$` / `$$...$$` LaTeX syntax so Ctrl/Cmd+C & Quote never copy garbled KaTeX DOM text.
 */
export function extractSelectionTextWithMath(root: HTMLElement | null, selection: Selection | null): string {
  if (!root || !selection || selection.isCollapsed || !selection.rangeCount) return "";
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return "";

  const fragment = range.cloneContents();
  const host = document.createElement("div");
  host.appendChild(fragment);
  // If user selected *inside* a single rendered formula, climb to its enclosing `[data-latex]`.
  const commonEl = range.commonAncestorContainer.nodeType === 1
    ? (range.commonAncestorContainer as Element)
    : range.commonAncestorContainer.parentElement;
  const enclosingMath = commonEl?.closest?.("[data-latex], .katex-display, .katex");
  if (enclosingMath && !host.querySelector("[data-latex], .katex-display, .katex")) {
    const tex = enclosingMath.getAttribute("data-latex")
      || enclosingMath.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (tex?.trim()) {
      const display = enclosingMath.getAttribute("data-display") === "true" || enclosingMath.classList.contains("katex-display");
      return formatMathEquation(tex.trim(), display, "dollar");
    }
  }

  const mathEls = Array.from(host.querySelectorAll("[data-latex], .katex-display, .katex"));
  for (const el of mathEls) {
    if (!host.contains(el)) continue;
    const tex = el.getAttribute("data-latex")
      || el.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (!tex?.trim()) continue;
    const display = el.getAttribute("data-display") === "true" || el.classList.contains("katex-display");
    el.replaceWith(document.createTextNode(formatMathEquation(tex.trim(), display, "dollar")));
  }

  return (host.textContent || "").trim();
}
