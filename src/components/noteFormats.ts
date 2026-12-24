import { Mark, Node, mergeAttributes, type JSONContent, type MarkdownTokenizer } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import { TextSelection } from "@tiptap/pm/state";
import { HIGHLIGHT_COLORS, TEXT_COLORS, calloutOf } from "../utils/noteFormat";

const known = (colors: readonly string[], value: unknown) => (typeof value === "string" && colors.includes(value) ? value : null);

/** Reads `<tag …>text</tag>` at the start of `src`, skipping escapes and code, and matching nested tags of the same name. */
function readTag(src: string, open: RegExp, tag: string): { raw: string; text: string; opening: string } | null {
  const first = open.exec(src);
  if (!first) return null;
  const scan = new RegExp(`\\\\[\\s\\S]|(\`+)[^\`][\\s\\S]*?\\1|<${tag}(?:\\s[^>]*)?>|</${tag}>`, "gi");
  scan.lastIndex = first[0].length;
  let depth = 1;
  for (let m = scan.exec(src); m; m = scan.exec(src)) {
    if (m[0][0] !== "<") continue;
    depth += m[0][1] === "/" ? -1 : 1;
    if (depth === 0) {
      const text = src.slice(first[0].length, m.index);
      return text ? { raw: src.slice(0, scan.lastIndex), text, opening: first[0] } : null;
    }
  }
  return null;
}

const attr = (opening: string, name: string) => new RegExp(`${name}="([^"]*)"`, "i").exec(opening)?.[1] ?? null;

function tagTokenizer(name: string, tag: string, open: RegExp, colored = false): MarkdownTokenizer {
  const anywhere = new RegExp(open.source.replace(/^\^/, ""), "i");
  return {
    name, level: "inline",
    start: src => src.search(anywhere),
    tokenize(src, _tokens, lexer) {
      const found = readTag(src, open, tag);
      if (!found) return undefined;
      return { type: name, raw: found.raw, text: found.text, tokens: lexer.inlineTokens(found.text), ...(colored ? { color: attr(found.opening, "data-color") } : {}) };
    },
  };
}

const baseHighlight = (Highlight.config as { markdownTokenizer: MarkdownTokenizer }).markdownTokenizer;
const markTag = tagTokenizer("highlight", "mark", /^<mark(?:\s[^>]*)?>/i, true);
const startOf = (tokenizer: MarkdownTokenizer, src: string) => (typeof tokenizer.start === "function" ? tokenizer.start(src) : -1);

export const NoteHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: el => known(HIGHLIGHT_COLORS, el.getAttribute("data-color")),
        renderHTML: attrs => (attrs.color ? { "data-color": attrs.color } : {}),
      },
    };
  },
  // Plain yellow stays `==text==`. A color, or text containing "=", needs the tag to survive a reload.
  renderMarkdown(node, h, ctx) {
    const color = known(HIGHLIGHT_COLORS, node.attrs?.color);
    const text = (ctx as { meta?: { markText?: string } } | undefined)?.meta?.markText;
    if (color && color !== "yellow") return `<mark data-color="${color}">${h.renderChildren(node)}</mark>`;
    return text?.includes("=") ? `<mark>${h.renderChildren(node)}</mark>` : `==${h.renderChildren(node)}==`;
  },
  parseMarkdown(token, h) {
    const color = known(HIGHLIGHT_COLORS, token.color);
    return h.applyMark("highlight", h.parseInline(token.tokens || []), color && color !== "yellow" ? { color } : undefined);
  },
  markdownTokenizer: {
    name: "highlight", level: "inline",
    start(src: string) {
      const found = [startOf(baseHighlight, src), startOf(markTag, src)].filter(i => i >= 0);
      return found.length ? Math.min(...found) : -1;
    },
    tokenize: (src, tokens, lexer) => markTag.tokenize(src, tokens, lexer) || baseHighlight.tokenize(src, tokens, lexer),
  },
  addKeyboardShortcuts: () => ({}), // NoteShortcuts applies the color used last.
});

export const NoteTextColor = Mark.create({
  name: "textColor",
  addAttributes() {
    return { color: { default: null, parseHTML: el => known(TEXT_COLORS, el.getAttribute("data-color")), renderHTML: attrs => ({ "data-color": attrs.color }) } };
  },
  parseHTML: () => [{ tag: "span[data-color]", getAttrs: el => (known(TEXT_COLORS, (el as HTMLElement).getAttribute("data-color")) ? null : false) }],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
  renderMarkdown: (node, h) => `<span data-color="${known(TEXT_COLORS, node.attrs?.color) || "gray"}">${h.renderChildren(node)}</span>`,
  parseMarkdown(token, h) { return h.applyMark("textColor", h.parseInline(token.tokens || []), { color: known(TEXT_COLORS, token.color) || "gray" }); },
  markdownTokenizer: tagTokenizer("textColor", "span", /^<span data-color="[a-z]+">/i, true),
});

/** Blurred until hovered or tapped, for testing yourself on your own notes. */
export const NoteHidden = Mark.create({
  name: "hiddenText",
  parseHTML: () => [{ tag: "span[data-hide]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-hide": "" }), 0],
  renderMarkdown: (node, h) => `<span data-hide>${h.renderChildren(node)}</span>`,
  parseMarkdown: (token, h) => h.applyMark("hiddenText", h.parseInline(token.tokens || [])),
  markdownTokenizer: tagTokenizer("hiddenText", "span", /^<span data-hide(?:="")?>/i),
});

const script = (name: string, tag: "sub" | "sup", excludes: string) => Mark.create({
  name, excludes: `${name} ${excludes}`,
  parseHTML: () => [{ tag }],
  renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  renderMarkdown: (node, h) => `<${tag}>${h.renderChildren(node)}</${tag}>`,
  parseMarkdown: (token, h) => h.applyMark(name, h.parseInline(token.tokens || [])),
  markdownTokenizer: tagTokenizer(name, tag, new RegExp(`^<${tag}>`, "i")),
});
export const NoteSubscript = script("subscript", "sub", "superscript");
export const NoteSuperscript = script("superscript", "sup", "subscript");

/**
 * The Markdown writer follows formatting by kind, not color, so two colors touching each other would merge into
 * the first. An empty unformatted run between them makes it close one and open the next.
 */
export function separateColors(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const content: JSONContent[] = [];
  for (const child of node.content) {
    const before = content[content.length - 1];
    if (before?.marks && child.marks && child.marks.some(m => before.marks!.some(b => b.type === m.type && JSON.stringify(b.attrs) !== JSON.stringify(m.attrs)))) {
      content.push({ type: "text", text: "" });
    }
    content.push(separateColors(child));
  }
  return { ...node, content };
}
export const noteMarkdown = (editor: Editor): string => editor.markdown ? editor.markdown.serialize(separateColors(editor.getJSON())) : editor.getMarkdown();

// ---- Callouts ------------------------------------------------------------------------------------------
const svg = (body: string) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const CHEVRON = '<path d="m9 18 6-6-6-6"/>';
export const CALLOUT_ICONS: Record<string, string> = {
  note: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4"/>',
  key: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2L5.8 21 7 14.2 2 9.3l6.9-1z"/>',
  definition: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  example: '<path d="M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9"/>',
  question: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  warning: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  toggle: CHEVRON,
};
export const CALLOUT_MENU_EVENT = "note-callout-menu";
export interface CalloutMenuDetail { pos: number; anchor: HTMLElement }
const CALLOUT_LINE = /^ {0,3}> ?\[!([a-z][\w-]*)\]([-+]?)[ \t]*(.*)$/i;

export const NoteCallout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      kind: { default: "note", parseHTML: el => el.getAttribute("data-callout") || "note", renderHTML: a => ({ "data-callout": a.kind }) },
      title: { default: "", parseHTML: el => el.getAttribute("data-title") || "", renderHTML: a => (a.title ? { "data-title": a.title } : {}) },
      folded: { default: false, parseHTML: el => el.hasAttribute("data-folded"), renderHTML: a => (a.folded ? { "data-folded": "" } : {}) },
    };
  },
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, 0],

  markdownTokenizer: {
    name: "callout", level: "block",
    start(src: string) {
      const m = /(?:^|\n) {0,3}> ?\[![a-z]/i.exec(src);
      return m ? m.index + (m[0][0] === "\n" ? 1 : 0) : -1;
    },
    tokenize(src, _tokens, lexer) {
      const lines = src.split("\n");
      const head = CALLOUT_LINE.exec(lines[0]);
      if (!head) return undefined;
      let end = 1;
      while (end < lines.length && /^ {0,3}>/.test(lines[end])) end++;
      const body = lines.slice(1, end).map(line => line.replace(/^ {0,3}> ?/, "")).join("\n");
      return { type: "callout", raw: lines.slice(0, end).join("\n"), kind: head[1].toLowerCase(), folded: head[2] === "-", title: head[3].trim(),
        tokens: body.trim() ? lexer.blockTokens(body) : [] };
    },
  },
  parseMarkdown(token, h) {
    const content = (h.parseBlockChildren ?? h.parseChildren)(token.tokens || []);
    return h.createNode("callout", { kind: token.kind, title: token.title, folded: token.folded }, content.length ? content : [{ type: "paragraph" }]);
  },
  renderMarkdown(node, h) {
    const { kind = "note", title = "", folded } = node.attrs || {};
    const head = `> [!${kind}]${folded ? "-" : ""}${title ? ` ${String(title).replace(/\s+/g, " ")}` : ""}`;
    const body = (node.content || []).map((child, i) => (h.renderChild?.(child, i) ?? h.renderChildren([child]))
      .split("\n").map(line => (line.trim() ? `> ${line}` : ">")).join("\n")).join("\n>\n");
    return body.replace(/[>\s]/g, "") ? `${head}\n${body}` : head;
  },

  addKeyboardShortcuts() {
    return {
      // At the very start of a callout, Backspace takes the box away and keeps the text.
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from } = selection;
        if (!selection.empty || $from.parentOffset !== 0 || $from.depth < 2) return false;
        if ($from.node(-1).type.name !== this.name || $from.index(-1) !== 0) return false;
        return this.editor.commands.lift(this.name);
      },
    };
  },

  addNodeView() {
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const dom = document.createElement("div");
      const head = document.createElement("div");
      head.className = "note-callout-head";
      head.contentEditable = "false";
      const icon = document.createElement("button");
      icon.type = "button";
      icon.className = "note-callout-icon";
      const title = document.createElement("input");
      title.className = "note-callout-title";
      title.setAttribute("aria-label", "Callout title");
      const fold = document.createElement("button");
      fold.type = "button";
      fold.className = "note-callout-fold";
      fold.innerHTML = svg(CHEVRON);
      head.append(icon, title, fold);
      const body = document.createElement("div");
      body.className = "note-callout-body";
      dom.append(head, body);

      const set = (attrs: Record<string, unknown>) => {
        const pos = getPos();
        if (typeof pos === "number") editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
      };
      const toggle = () => {
        if (editor.isEditable) set({ folded: !node.attrs.folded });
        else dom.toggleAttribute("data-folded"); // Reading: open it without changing the note.
      };
      const intoBody = () => {
        const pos = getPos();
        if (typeof pos !== "number") return;
        if (node.attrs.folded) set({ folded: false });
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos + 1))));
        editor.view.focus();
      };
      icon.addEventListener("click", () => {
        const pos = getPos();
        if (node.attrs.kind === "toggle" || !editor.isEditable) toggle();
        else if (typeof pos === "number") dom.dispatchEvent(new CustomEvent<CalloutMenuDetail>(CALLOUT_MENU_EVENT, { bubbles: true, detail: { pos, anchor: icon } }));
      });
      fold.addEventListener("click", toggle);
      title.addEventListener("input", () => set({ title: title.value }));
      title.addEventListener("keydown", e => {
        if ((e.key === "Enter" && !e.isComposing) || e.key === "ArrowDown") { e.preventDefault(); intoBody(); }
      });

      const apply = () => {
        const look = calloutOf(node.attrs.kind);
        dom.className = `note-callout note-c-${look.color}`;
        dom.setAttribute("data-callout", look.kind);
        dom.toggleAttribute("data-folded", !!node.attrs.folded);
        icon.innerHTML = svg(CALLOUT_ICONS[look.kind]);
        const folds = look.kind === "toggle";
        icon.setAttribute("aria-label", folds ? "Open or close" : `${look.label}. Change type`);
        icon.title = folds ? "Open or close" : "Change type";
        fold.hidden = folds;
        fold.setAttribute("aria-label", node.attrs.folded ? "Expand" : "Collapse");
        fold.setAttribute("aria-expanded", String(!node.attrs.folded));
        title.placeholder = look.label;
        title.readOnly = !editor.isEditable;
        if (title.value !== node.attrs.title) title.value = node.attrs.title;
      };
      apply();
      return {
        dom, contentDOM: body,
        update(next) {
          if (next.type !== node.type) return false;
          node = next;
          apply();
          return true;
        },
        stopEvent: event => head.contains(event.target as globalThis.Node),
        ignoreMutation: mutation => mutation.type !== "selection" && !body.contains(mutation.target),
      };
    };
  },
});
