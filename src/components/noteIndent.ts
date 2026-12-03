import { Extension } from "@tiptap/core";
import Heading from "@tiptap/extension-heading";
import Paragraph from "@tiptap/extension-paragraph";
import type { JSONContent } from "@tiptap/core";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

export const MAX_NOTE_INDENT = 8;
const INDENT_TOKEN = "\u2003";
const HEADING_INDENT_GUARD = "\u200B";
const CODE_INDENT = "  ";

type MarkdownToken = {
  type?: string;
  raw?: string;
  text?: string;
  tokens?: MarkdownToken[];
  [key: string]: unknown;
};

function clampIndent(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_NOTE_INDENT, Math.floor(n));
}

function stripLeadingIndentTokens(tokens: MarkdownToken[]): { indent: number; tokens: MarkdownToken[] } {
  if (!tokens.length) return { indent: 0, tokens };
  const first = tokens[0];
  if (first?.type !== "text" || typeof first.text !== "string") {
    return { indent: 0, tokens };
  }
  let offset = first.text.startsWith(HEADING_INDENT_GUARD) ? 1 : 0;
  if (!first.text.startsWith(INDENT_TOKEN, offset)) {
    return { indent: 0, tokens };
  }
  let count = 0;
  while (count < MAX_NOTE_INDENT && first.text[offset + count] === INDENT_TOKEN) count++;
  if (count === 0) return { indent: 0, tokens };

  const totalPrefix = offset + count;
  const restText = first.text.slice(totalPrefix);
  const matchedPrefix = first.text.slice(0, totalPrefix);
  const restRaw = typeof first.raw === "string" && first.raw.startsWith(matchedPrefix)
    ? first.raw.slice(totalPrefix)
    : restText;
  const nextTokens = restText
    ? [{ ...first, text: restText, raw: restRaw }, ...tokens.slice(1)]
    : tokens.slice(1);
  return { indent: count, tokens: nextTokens };
}

const indentAttribute = {
  default: 0,
  parseHTML: (el: HTMLElement) => clampIndent(el.getAttribute("data-indent")),
  renderHTML: (attrs: Record<string, unknown>) => {
    const indent = clampIndent(attrs.indent);
    return indent > 0 ? { "data-indent": String(indent), style: `--note-indent: ${indent}` } : {};
  },
};

export const NoteParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: indentAttribute,
    };
  },

  parseMarkdown(token, helpers) {
    const rawTokens = (token.tokens || []) as MarkdownToken[];
    const { indent, tokens } = stripLeadingIndentTokens(rawTokens);

    if (tokens.length === 1 && tokens[0].type === "image") {
      return helpers.parseChildren([tokens[0]]);
    }

    const content = helpers.parseInline(tokens);
    const hasEmptyMarker =
      tokens.length === 1 &&
      tokens[0].type === "text" &&
      (tokens[0].raw === "&nbsp;" || tokens[0].text === "&nbsp;" || tokens[0].raw === "\u00A0" || tokens[0].text === "\u00A0");

    if (
      hasEmptyMarker &&
      content.length === 1 &&
      content[0].type === "text" &&
      (content[0].text === "&nbsp;" || content[0].text === "\u00A0")
    ) {
      return helpers.createNode("paragraph", indent > 0 ? { indent } : undefined, []);
    }

    return helpers.createNode("paragraph", indent > 0 ? { indent } : undefined, content);
  },

  renderMarkdown(node, h, ctx) {
    if (!node) return "";
    const indent = clampIndent(node.attrs?.indent);
    const prefix = indent > 0 ? INDENT_TOKEN.repeat(indent) : "";
    const content = Array.isArray(node.content) ? node.content : [];

    if (content.length === 0) {
      if (indent > 0) return `${prefix}&nbsp;`;
      const previousContent = Array.isArray(ctx?.previousNode?.content) ? ctx.previousNode.content : [];
      const prevIsEmpty = ctx?.previousNode?.type === "paragraph" && previousContent.length === 0;
      return prevIsEmpty ? "&nbsp;" : "";
    }

    return `${prefix}${h.renderChildren(content as JSONContent[])}`;
  },
});

export const NoteHeading = Heading.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: indentAttribute,
    };
  },

  parseMarkdown(token, helpers) {
    const level = (token.depth || 1) as 1 | 2 | 3 | 4 | 5 | 6;
    const rawTokens = (token.tokens || []) as MarkdownToken[];
    const { indent, tokens } = stripLeadingIndentTokens(rawTokens);
    const inline = helpers.parseInline(tokens);

    if (!this.options.levels.includes(level)) {
      return helpers.createNode("paragraph", indent > 0 ? { indent } : undefined, inline);
    }

    const attrs = indent > 0 ? { level, indent } : { level };
    return helpers.createNode("heading", attrs, inline);
  },

  renderMarkdown(node, h) {
    const level = node.attrs?.level ? parseInt(String(node.attrs.level), 10) : 1;
    const indent = clampIndent(node.attrs?.indent);
    const prefix = indent > 0 ? `${HEADING_INDENT_GUARD}${INDENT_TOKEN.repeat(indent)}` : "";
    const headingChars = "#".repeat(level);
    if (!node.content?.length) {
      return indent > 0 ? `${headingChars} ${prefix}` : "";
    }
    return `${headingChars} ${prefix}${h.renderChildren(node.content as JSONContent[])}`;
  },
});

function adjustBlockIndent(
  tr: Transaction,
  from: number,
  to: number,
  delta: 1 | -1,
): boolean {
  let changed = false;
  const seen = new Set<number>();
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
    if (seen.has(pos)) return false;
    seen.add(pos);
    const current = clampIndent(node.attrs.indent);
    const next = Math.max(0, Math.min(MAX_NOTE_INDENT, current + delta));
    if (next !== current) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
      changed = true;
    }
    return false;
  });
  return changed;
}

function indentCodeBlock(
  tr: Transaction,
  outdent: boolean,
): boolean {
  const { selection } = tr;
  const { $from, $to } = selection;
  if ($from.parent.type.name !== "codeBlock" || $from.parent !== $to.parent) return false;

  const blockStart = $from.start();
  const blockText = $from.parent.textContent;
  const relFrom = $from.pos - blockStart;
  const relTo = $to.pos - blockStart;

  const lineStart = blockText.lastIndexOf("\n", Math.max(0, relFrom - 1)) + 1;
  const lineEndIdx = blockText.indexOf("\n", relTo);
  const lineEnd = lineEndIdx === -1 ? blockText.length : lineEndIdx;
  const slice = blockText.slice(lineStart, lineEnd);

  const result = indentTextareaLines(slice, relFrom - lineStart, relTo - lineStart, outdent);
  if (result.value === slice && !outdent) return true;
  if (result.value === slice && outdent) return true;

  tr.insertText(result.value, blockStart + lineStart, blockStart + lineEnd);
  tr.setSelection(
    TextSelection.create(
      tr.doc,
      blockStart + lineStart + result.selectionStart,
      blockStart + lineStart + result.selectionEnd,
    ),
  );
  return true;
}

/** Indents or outdents selected lines in plain-text/Markdown textareas while preserving selection. */
export function indentTextareaLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  outdent: boolean,
): { value: string; selectionStart: number; selectionEnd: number } {
  const lineStart = value.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  const isSingleCursor = selectionStart === selectionEnd;

  if (!outdent && isSingleCursor) {
    const nextValue = value.slice(0, selectionStart) + CODE_INDENT + value.slice(selectionEnd);
    const nextPos = selectionStart + CODE_INDENT.length;
    return { value: nextValue, selectionStart: nextPos, selectionEnd: nextPos };
  }

  const endAnchor = !isSingleCursor && selectionEnd > selectionStart && value[selectionEnd - 1] === "\n"
    ? selectionEnd - 1
    : selectionEnd;
  const nextNewline = value.indexOf("\n", endAnchor);
  const blockEnd = nextNewline === -1 ? value.length : nextNewline;
  const lines = value.slice(lineStart, blockEnd).split("\n");

  let firstDelta = 0;
  let totalDelta = 0;
  const updated = lines.map((line, index) => {
    if (!outdent) {
      if (index === 0) firstDelta = CODE_INDENT.length;
      totalDelta += CODE_INDENT.length;
      return CODE_INDENT + line;
    }
    let removed = 0;
    if (line.startsWith("\t")) removed = 1;
    else if (line.startsWith(CODE_INDENT)) removed = CODE_INDENT.length;
    else if (line.startsWith(" ")) removed = 1;

    if (index === 0) firstDelta = -removed;
    totalDelta -= removed;
    return line.slice(removed);
  });

  const nextValue = value.slice(0, lineStart) + updated.join("\n") + value.slice(blockEnd);
  const nextStart = Math.max(lineStart, selectionStart + firstDelta);
  const nextEnd = Math.max(nextStart, selectionEnd + totalDelta);
  return { value: nextValue, selectionStart: nextStart, selectionEnd: nextEnd };
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    noteIndent: {
      indentNote: () => ReturnType;
      outdentNote: () => ReturnType;
    };
  }
}

export const NoteIndent = Extension.create({
  name: "noteIndent",
  priority: 50,

  addCommands() {
    return {
      indentNote:
        () =>
        ({ editor, tr, state }) => {
          if (editor.isActive("taskItem")) {
            return editor.commands.sinkListItem("taskItem");
          }
          if (editor.isActive("listItem")) {
            return editor.commands.sinkListItem("listItem");
          }
          if (editor.isActive("codeBlock")) {
            return indentCodeBlock(tr, false);
          }
          return adjustBlockIndent(tr, state.selection.from, state.selection.to, 1);
        },

      outdentNote:
        () =>
        ({ editor, tr, state }) => {
          if (editor.isActive("taskItem")) {
            return editor.commands.liftListItem("taskItem");
          }
          if (editor.isActive("listItem")) {
            return editor.commands.liftListItem("listItem");
          }
          if (editor.isActive("codeBlock")) {
            return indentCodeBlock(tr, true);
          }
          return adjustBlockIndent(tr, state.selection.from, state.selection.to, -1);
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (!this.editor.isEditable) return false;
        if (this.editor.isActive("listItem") || this.editor.isActive("taskItem")) {
          // Keep Tab inside lists even on the first item where sinkListItem cannot nest further.
          return true;
        }
        if (this.editor.isActive("codeBlock")) {
          return this.editor.commands.command(({ tr }) => indentCodeBlock(tr, false));
        }
        return this.editor.commands.command(({ tr, state }) => {
          const { from, to } = state.selection;
          adjustBlockIndent(tr, from, to, 1);
          return true;
        });
      },

      "Shift-Tab": () => {
        if (!this.editor.isEditable) return false;
        if (this.editor.isActive("listItem") || this.editor.isActive("taskItem")) {
          return true;
        }
        if (this.editor.isActive("codeBlock")) {
          return this.editor.commands.command(({ tr }) => indentCodeBlock(tr, true));
        }
        return this.editor.commands.command(({ tr, state }) => {
          const { from, to } = state.selection;
          adjustBlockIndent(tr, from, to, -1);
          return true;
        });
      },

      Backspace: () => {
        if (!this.editor.isEditable) return false;
        const { selection } = this.editor.state;
        if (!selection.empty || selection.$from.parentOffset !== 0) return false;
        const parent = selection.$from.parent;
        if (parent.type.name !== "paragraph" && parent.type.name !== "heading") return false;
        if (clampIndent(parent.attrs.indent) <= 0) return false;
        return this.editor.commands.command(({ tr, state }) =>
          adjustBlockIndent(tr, state.selection.from, state.selection.to, -1),
        );
      },
    };
  },
});
