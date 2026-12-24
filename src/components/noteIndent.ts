import {
  Extension,
  InputRule,
  findParentNode,
  getNodeType,
  type CommandProps,
  type JSONContent,
  type MarkdownTokenizer,
} from "@tiptap/core";
import BulletList from "@tiptap/extension-bullet-list";
import Heading from "@tiptap/extension-heading";
import OrderedList from "@tiptap/extension-ordered-list";
import Paragraph from "@tiptap/extension-paragraph";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Fragment, type Node as PMNode, type NodeType } from "@tiptap/pm/model";
import { liftEmptyBlock as pmLiftEmptyBlock } from "@tiptap/pm/commands";
import { liftListItem as pmLiftListItem } from "@tiptap/pm/schema-list";
import { TextSelection, Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { canJoin, findWrapping } from "@tiptap/pm/transform";

export const MAX_NOTE_INDENT = 8;
const INDENT_TOKEN = "\u2003";
const HEADING_INDENT_GUARD = "\u200B";
const CODE_INDENT = "  ";
const LIST_NODE_NAMES = new Set(["bulletList", "orderedList", "taskList"]);
const LIST_ITEM_NAMES = new Set(["listItem", "taskItem"]);
const INDENTABLE_BLOCK_NAMES = new Set(["paragraph", "heading"]);
const BULLET_LIST_INPUT_REGEX = /^\s*([-+*])\s$/;
const ORDERED_LIST_INPUT_REGEX = /^(\d+)\.\s$/;
const TASK_ITEM_INPUT_REGEX = /^\s*(\[([( |x])?\])\s$/;
const TASK_MARKER_RE = /^[-+*][ \t]+\[[ xX]\](?:[ \t]|$)/;
const BULLET_MARKER_RE = /^[-+*](?:[ \t]|$)/;
const ORDERED_MARKER_RE = /^\d+[.)](?:[ \t]|$)/;
const HORIZONTAL_RULE_RE = /^(?:(?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})$/;
const BLOCK_INTERRUPTER_RE = /^(?:#{1,6}(?:\s|$)|```|~~~|>\s?|\$\$)/;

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

function prefixMarkdownLines(body: string, indent: number): string {
  if (indent <= 0 || !body) return body;
  const prefix = INDENT_TOKEN.repeat(indent);
  return body
    .split("\n")
    .map(line => (line ? `${prefix}${line}` : ""))
    .join("\n");
}

function renderListMarkdown(
  node: JSONContent,
  h: { renderChildren: (nodes: JSONContent[], separator?: string) => string },
  ctx?: { parentType?: string | null },
): string {
  if (!node.content) return "";
  // "- " with nothing after it reads back as text. A bare "-" is an empty bullet; an empty number needs a marker
  // that withEmptyItems removes. (Item contents are indented, so only this list's own markers start a line.)
  const body = h.renderChildren(node.content, "\n").replace(/^- $/gm, "-").replace(/^(\d+\.) $/gm, "$1 &nbsp;");
  const indent = !ctx?.parentType || ctx.parentType === "doc" ? clampIndent(node.attrs?.indent) : 0;
  return prefixMarkdownLines(body, indent);
}

/** Empty nested items are saved as "&nbsp;"; read them back as empty instead of showing that text. */
function withEmptyItems(items: JSONContent[]): JSONContent[] {
  return items.map(item => {
    const [first, ...rest] = item.content || [];
    if (!first) return { ...item, content: [{ type: "paragraph", content: [] }] };
    const only = first?.type === "paragraph" && first.content?.length === 1 ? first.content[0] : undefined;
    return only?.type === "text" && (only.text === "&nbsp;" || only.text === "\u00A0") ? { ...item, content: [{ ...first, content: [] }, ...rest] } : item;
  });
}

function classifyListMarker(line: string): "task" | "bullet" | "ordered" | null {
  if (HORIZONTAL_RULE_RE.test(line)) return null;
  if (TASK_MARKER_RE.test(line)) return "task";
  if (BULLET_MARKER_RE.test(line)) return "bullet";
  if (ORDERED_MARKER_RE.test(line)) return "ordered";
  return null;
}

function collectIndentedListLines(src: string): { indent: number; prefix: string; collected: string[] } | null {
  const lines = src.split("\n");
  const firstMatch = lines[0]?.match(/^(\u2003{1,8})(.*)$/);
  if (!firstMatch) return null;
  const indent = clampIndent(firstMatch[1].length);
  const kind = classifyListMarker(firstMatch[2]);
  if (!kind || indent <= 0) return null;

  const prefix = INDENT_TOKEN.repeat(indent);
  const collected = [lines[0]];
  let i = 1;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") j++;
      if (j >= lines.length) break;
      const nextLine = lines[j];
      if (!nextLine.startsWith(prefix)) break;
      const nextRest = nextLine.slice(prefix.length);
      if (nextRest.startsWith(INDENT_TOKEN)) break;
      if (classifyListMarker(nextRest) !== kind && !/^[ \t]{2,}/.test(nextRest)) break;
      while (i < j) {
        collected.push(lines[i]);
        i++;
      }
      collected.push(lines[i]);
      i++;
      continue;
    }

    if (!line.startsWith(prefix)) break;
    const rest = line.slice(prefix.length);
    if (rest.startsWith(INDENT_TOKEN)) break;

    const lineKind = classifyListMarker(rest);
    if (lineKind !== null) {
      if (lineKind !== kind) break;
      collected.push(line);
      i++;
      continue;
    }

    if (/^[ \t]/.test(rest)) {
      collected.push(line);
      i++;
      continue;
    }

    if (HORIZONTAL_RULE_RE.test(rest) || BLOCK_INTERRUPTER_RE.test(rest)) break;
    collected.push(line);
    i++;
  }

  return { indent, prefix, collected };
}

function indentedWrappingInputRule(config: {
  find: RegExp;
  type: NodeType;
  listTypeName: "bulletList" | "orderedList" | "taskList";
  getAttributes?: (match: RegExpMatchArray) => Record<string, unknown>;
  joinPredicate?: (match: RegExpMatchArray, node: PMNode) => boolean;
}) {
  return new InputRule({
    find: config.find,
    handler: ({ state, range, match }) => {
      const $from = state.doc.resolve(range.from);
      const isTopLevelBlock = $from.depth === 1 && INDENTABLE_BLOCK_NAMES.has($from.parent.type.name);
      const blockIndent = isTopLevelBlock ? clampIndent($from.parent.attrs.indent) : 0;
      const attributes = config.getAttributes ? config.getAttributes(match) : {};

      const tr = state.tr.delete(range.from, range.to);
      if (blockIndent > 0) {
        const blockPos = tr.doc.resolve(range.from).before(1);
        const blockNode = tr.doc.nodeAt(blockPos);
        if (blockNode && INDENTABLE_BLOCK_NAMES.has(blockNode.type.name)) {
          tr.setNodeMarkup(blockPos, undefined, { ...blockNode.attrs, indent: 0 });
        }
      }

      const blockRange = tr.doc.resolve(range.from).blockRange();
      if (!blockRange) return null;
      const wrapping = findWrapping(blockRange, config.type, attributes);
      if (!wrapping) return null;

      if (blockIndent > 0 && wrapping[0]?.type.name === config.listTypeName) {
        wrapping[0] = {
          ...wrapping[0],
          attrs: { ...(wrapping[0].attrs || {}), indent: blockIndent },
        };
      }

      tr.wrap(blockRange, wrapping);

      const joinPos = range.from - 1;
      if (joinPos >= 0) {
        const $join = tr.doc.resolve(joinPos);
        const before = $join.nodeBefore;
        const after = $join.nodeAfter;
        if (
          before &&
          after &&
          before.type === after.type &&
          LIST_NODE_NAMES.has(before.type.name) &&
          clampIndent(before.attrs.indent) === clampIndent(after.attrs.indent) &&
          canJoin(tr.doc, joinPos) &&
          (!config.joinPredicate || config.joinPredicate(match, before))
        ) {
          tr.join(joinPos);
        }
      }
    },
  });
}

function areOrderedListsCompatible(a: PMNode, b: PMNode): boolean {
  if (a.type.name !== "orderedList" || b.type.name !== "orderedList") return true;
  const typeA = !a.attrs.type || a.attrs.type === "1" ? null : a.attrs.type;
  const typeB = !b.attrs.type || b.attrs.type === "1" ? null : b.attrs.type;
  return typeA === typeB;
}

function canJoinAdjacentLists(a: PMNode | null, b: PMNode | null): boolean {
  if (!a || !b || a.type !== b.type || !LIST_NODE_NAMES.has(a.type.name)) return false;
  if (clampIndent(a.attrs.indent) !== clampIndent(b.attrs.indent)) return false;
  return areOrderedListsCompatible(a, b);
}

function joinListWithNeighbors(tr: Transaction, listPos: number): void {
  const listNode = tr.doc.nodeAt(listPos);
  if (!listNode || !LIST_NODE_NAMES.has(listNode.type.name)) return;

  const afterPos = listPos + listNode.nodeSize;
  const $after = tr.doc.resolve(afterPos);
  if (canJoinAdjacentLists(listNode, $after.nodeAfter) && canJoin(tr.doc, afterPos)) {
    tr.join(afterPos);
  }

  const $before = tr.doc.resolve(listPos);
  const currentList = $before.nodeAfter;
  if (canJoinAdjacentLists($before.nodeBefore, currentList) && canJoin(tr.doc, listPos)) {
    tr.join(listPos);
  }
}

function toggleIndentedList(
  props: CommandProps,
  listTypeName: "bulletList" | "orderedList" | "taskList",
  itemTypeName: "listItem" | "taskItem",
  keepMarks: boolean,
): boolean {
  const { state, tr, commands } = props;
  const { selection } = state;
  const { $from, $to } = selection;
  const listType = getNodeType(listTypeName, state.schema);
  const itemType = getNodeType(itemTypeName, state.schema);
  const currentList = findParentNode(node => LIST_NODE_NAMES.has(node.type.name))(selection);

  if (currentList) {
    if (currentList.node.type === listType) {
      return commands.liftListItem(itemTypeName);
    }

    const listIndent = currentList.depth === 1 ? clampIndent(currentList.node.attrs.indent) : 0;
    const indentAttrs = listIndent > 0 ? { indent: listIndent } : {};

    if (listType.validContent(currentList.node.content)) {
      return commands.command(({ tr: cmdTr }) => {
        const nextAttrs =
          listTypeName === "orderedList"
            ? { start: 1, type: null, ...indentAttrs }
            : indentAttrs;
        cmdTr.setNodeMarkup(currentList.pos, listType, nextAttrs);
        joinListWithNeighbors(cmdTr, currentList.pos);
        return true;
      });
    }

    const convertedItems: PMNode[] = [];
    currentList.node.forEach(child => {
      if (child.type === itemType) {
        convertedItems.push(child);
        return;
      }
      const attrs = itemTypeName === "taskItem" ? { checked: false } : undefined;
      const converted = itemType.createAndFill(attrs, child.content);
      if (converted) convertedItems.push(converted);
    });
    const contentFragment = Fragment.from(convertedItems);
    if (!convertedItems.length || !listType.validContent(contentFragment)) {
      return commands.toggleList(listTypeName, itemTypeName, keepMarks, indentAttrs);
    }

    const anchorRel = Math.max(0, selection.anchor - (currentList.pos + 1));
    const headRel = Math.max(0, selection.head - (currentList.pos + 1));
    const newList = listType.create(indentAttrs, contentFragment);
    tr.replaceWith(currentList.pos, currentList.pos + currentList.node.nodeSize, newList);
    const maxPos = currentList.pos + 1 + newList.content.size;
    const nextAnchor = Math.min(maxPos, currentList.pos + 1 + anchorRel);
    const nextHead = Math.min(maxPos, currentList.pos + 1 + headRel);
    tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead));
    joinListWithNeighbors(tr, currentList.pos);
    return true;
  }

  const range = $from.blockRange($to);
  if (!range) return false;
  const isTopLevel = range.depth === 0;
  let blockIndent = 0;
  if (isTopLevel) {
    const firstBlock = range.parent.child(range.startIndex);
    if (INDENTABLE_BLOCK_NAMES.has(firstBlock.type.name)) {
      blockIndent = clampIndent(firstBlock.attrs.indent);
    }
  }
  const listAttrs = blockIndent > 0 ? { indent: blockIndent } : {};

  if (!props.can().wrapInList(listType, listAttrs)) {
    commands.clearNodes();
  }
  if (blockIndent > 0) {
    const curRange = tr.doc.resolve(tr.selection.from).blockRange(tr.doc.resolve(tr.selection.to));
    if (curRange) {
      tr.doc.nodesBetween(curRange.start, curRange.end, (node, pos) => {
        if (!INDENTABLE_BLOCK_NAMES.has(node.type.name)) return;
        if (clampIndent(node.attrs.indent) > 0) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: 0 });
        }
        return false;
      });
    }
  }
  if (!commands.wrapInList(listType, listAttrs)) return false;

  const wrappedList = findParentNode(node => node.type === listType)(tr.selection);
  if (wrappedList) {
    joinListWithNeighbors(tr, wrappedList.pos);
  }
  return true;
}

export const NoteBulletList = BulletList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: indentAttribute,
    };
  },

  parseMarkdown(token, helpers) {
    if (token.type !== "list" || token.ordered) return [];
    const indent = clampIndent((token as unknown as { indent?: unknown }).indent);
    const attrs = indent > 0 ? { indent } : undefined;
    return {
      type: "bulletList",
      ...(attrs ? { attrs } : {}),
      content: token.items ? withEmptyItems(helpers.parseChildren(token.items)) : [],
    };
  },

  renderMarkdown(node, h, ctx) {
    return renderListMarkdown(node, h, ctx);
  },

  addCommands() {
    return {
      toggleBulletList: () => props =>
        toggleIndentedList(props, "bulletList", this.options.itemTypeName as "listItem", this.options.keepMarks),
    };
  },

  addInputRules() {
    return [
      indentedWrappingInputRule({
        find: BULLET_LIST_INPUT_REGEX,
        type: this.type,
        listTypeName: "bulletList",
      }),
    ];
  },
});

const baseOrderedListTokenizer = (OrderedList.config as { markdownTokenizer?: MarkdownTokenizer }).markdownTokenizer;

export const NoteOrderedList = OrderedList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: indentAttribute,
    };
  },

  parseMarkdown(token, helpers) {
    if (token.type !== "list" || !token.ordered) return [];
    const parentParse = OrderedList.config.parseMarkdown as ((t: typeof token, h: typeof helpers) => JSONContent | JSONContent[]) | undefined;
    const parsed = parentParse ? parentParse.call(this, token, helpers) : [];
    if (!parsed || Array.isArray(parsed)) return parsed;
    if (parsed.content) parsed.content = withEmptyItems(parsed.content);
    const indent = clampIndent((token as unknown as { indent?: unknown }).indent);
    if (indent > 0) {
      return { ...parsed, attrs: { ...(parsed.attrs || {}), indent } };
    }
    return parsed;
  },

  renderMarkdown(node, h, ctx) {
    return renderListMarkdown(node, h, ctx);
  },

  markdownTokenizer: baseOrderedListTokenizer
    ? {
        ...baseOrderedListTokenizer,
        tokenize(src, tokens, lexer) {
          if (/^[ \t\r\n]*\u2003/.test(src)) return undefined;
          return baseOrderedListTokenizer.tokenize(src, tokens, lexer);
        },
      }
    : undefined,

  addCommands() {
    return {
      toggleOrderedList: () => props =>
        toggleIndentedList(props, "orderedList", this.options.itemTypeName as "listItem", this.options.keepMarks),
    };
  },

  addInputRules() {
    return [
      indentedWrappingInputRule({
        find: ORDERED_LIST_INPUT_REGEX,
        type: this.type,
        listTypeName: "orderedList",
        getAttributes: match => ({ start: +match[1] }),
        joinPredicate: (match, node) =>
          (!node.attrs.type || node.attrs.type === "1") && node.childCount + node.attrs.start === +match[1],
      }),
    ];
  },
});

const baseTaskListTokenizer = (TaskList.config as { markdownTokenizer?: MarkdownTokenizer }).markdownTokenizer;

export const NoteTaskList = TaskList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: indentAttribute,
    };
  },

  parseMarkdown(token, helpers) {
    const indent = clampIndent((token as unknown as { indent?: unknown }).indent);
    return helpers.createNode(
      "taskList",
      indent > 0 ? { indent } : {},
      withEmptyItems(helpers.parseChildren(token.items || [])),
    );
  },

  renderMarkdown(node, h, ctx) {
    return renderListMarkdown(node, h, ctx);
  },

  markdownTokenizer: baseTaskListTokenizer
    ? {
        ...baseTaskListTokenizer,
        start(src: string) {
          const match = src.match(/^[ \t]*[-+*][ \t]+\[([ xX])\][ \t]+/m);
          return match?.index !== undefined ? match.index : -1;
        },
        tokenize(src, tokens, lexer) {
          if (/^[ \t\r\n]*\u2003/.test(src)) return undefined;
          return baseTaskListTokenizer.tokenize(src, tokens, lexer);
        },
      }
    : undefined,

  addCommands() {
    return {
      toggleTaskList: () => props =>
        toggleIndentedList(props, "taskList", this.options.itemTypeName as "taskItem", false),
    };
  },
});

export const NoteTaskItem = TaskItem.extend({
  addInputRules() {
    return [
      indentedWrappingInputRule({
        find: TASK_ITEM_INPUT_REGEX,
        type: this.type,
        listTypeName: "taskList",
        getAttributes: match => ({ checked: match[match.length - 1] === "x" }),
      }),
    ];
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

interface TopLevelListContext {
  listNode: PMNode;
  listPos: number;
  isNested: boolean;
  innerItemType: string;
  startIndex: number;
  endIndex: number;
}

function findTopLevelListContext(state: EditorState): TopLevelListContext | null {
  const { $from, $to } = state.selection;
  let innerItemDepth = -1;
  let innerItemType = "";
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (LIST_ITEM_NAMES.has(name)) {
      innerItemDepth = d;
      innerItemType = name;
      break;
    }
  }
  if (innerItemDepth < 0) return null;

  let isNested = false;
  for (let d = innerItemDepth - 1; d > 0; d--) {
    if (LIST_ITEM_NAMES.has($from.node(d).type.name)) {
      isNested = true;
      break;
    }
  }

  const listNode = $from.node(1);
  if (!LIST_NODE_NAMES.has(listNode.type.name)) return null;
  const listPos = $from.before(1);
  if ($to.depth < 1 || $to.before(1) !== listPos) return null;

  return {
    listNode,
    listPos,
    isNested,
    innerItemType,
    startIndex: $from.index(1),
    endIndex: $to.index(1),
  };
}

function indentTopLevelList(
  state: EditorState,
  tr: Transaction,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const ctx = findTopLevelListContext(state);
  if (!ctx || ctx.isNested) return false;
  const currentIndent = clampIndent(ctx.listNode.attrs.indent);
  if (currentIndent >= MAX_NOTE_INDENT) return false;
  if (dispatch) {
    tr.setNodeMarkup(ctx.listPos, undefined, { ...ctx.listNode.attrs, indent: currentIndent + 1 });
    joinListWithNeighbors(tr, ctx.listPos);
  }
  return true;
}

function outdentTopLevelList(
  state: EditorState,
  tr: Transaction,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const ctx = findTopLevelListContext(state);
  if (!ctx || ctx.isNested) return false;
  const currentIndent = clampIndent(ctx.listNode.attrs.indent);
  if (currentIndent <= 0) return false;
  const nextIndent = currentIndent - 1;
  if (!dispatch) return true;

  if (ctx.startIndex === 0) {
    tr.setNodeMarkup(ctx.listPos, undefined, { ...ctx.listNode.attrs, indent: nextIndent });
    joinListWithNeighbors(tr, ctx.listPos);
    return true;
  }

  const children: PMNode[] = [];
  ctx.listNode.forEach(child => children.push(child));
  const beforeItems = children.slice(0, ctx.startIndex);
  const targetItems = children.slice(ctx.startIndex, ctx.endIndex + 1);
  const afterItems = children.slice(ctx.endIndex + 1);

  const listType = ctx.listNode.type;
  const beforeList = listType.create(ctx.listNode.attrs, Fragment.from(beforeItems));
  const targetList = listType.create({ ...ctx.listNode.attrs, indent: nextIndent }, Fragment.from(targetItems));
  const replacements = [beforeList, targetList];
  if (afterItems.length > 0) {
    replacements.push(listType.create(ctx.listNode.attrs, Fragment.from(afterItems)));
  }

  let beforeSize = 0;
  for (const item of beforeItems) beforeSize += item.nodeSize;
  const targetOrigStart = ctx.listPos + 1 + beforeSize;
  const anchorOffset = Math.max(0, state.selection.anchor - targetOrigStart);
  const headOffset = Math.max(0, state.selection.head - targetOrigStart);

  tr.replaceWith(ctx.listPos, ctx.listPos + ctx.listNode.nodeSize, replacements);
  const targetListPos = ctx.listPos + beforeList.nodeSize;
  const maxContentPos = targetListPos + 1 + targetList.content.size;
  const nextAnchor = Math.min(maxContentPos, targetListPos + 1 + anchorOffset);
  const nextHead = Math.min(maxContentPos, targetListPos + 1 + headOffset);
  tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead));
  joinListWithNeighbors(tr, targetListPos);
  return true;
}

function captureTopLevelListIndent(state: EditorState): number {
  const ctx = findTopLevelListContext(state);
  if (!ctx || ctx.isNested) return 0;
  return clampIndent(ctx.listNode.attrs.indent);
}

function applyIndentToLiftedBlocks(tr: Transaction, listIndent: number): void {
  if (listIndent <= 0) return;
  const { $from, $to } = tr.selection;
  if ($from.depth !== 1 || $to.depth !== 1) return;
  const seen = new Set<number>();
  tr.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
    if (!INDENTABLE_BLOCK_NAMES.has(node.type.name)) return;
    if (seen.has(pos)) return false;
    seen.add(pos);
    if (clampIndent(node.attrs.indent) === 0) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: listIndent });
    }
    return false;
  });
}

export const NoteIndent = Extension.create({
  name: "noteIndent",
  priority: 50,

  markdownTokenizer: {
    name: "indentedList",
    level: "block",
    start(src: string) {
      const match = src.match(/(?:^|\n)(\u2003{1,8}(?:[-+*](?:[ \t]+\[[ xX]\])?(?:[ \t]|$)|\d+[.)](?:[ \t]|$)))/);
      if (!match || match.index == null) return -1;
      return match[0].startsWith("\n") ? match.index + 1 : match.index;
    },
    tokenize(src, _tokens, helpers) {
      const match = collectIndentedListLines(src);
      if (!match) return undefined;
      const raw = match.collected.join("\n");
      const stripped = match.collected
        .map(line => (line.startsWith(match.prefix) ? line.slice(match.prefix.length) : line))
        .join("\n");
      const innerTokens = helpers.blockTokens(stripped);
      if (innerTokens.length !== 1) return undefined;
      const token = innerTokens[0];
      if (token.type !== "list" && token.type !== "taskList") return undefined;
      return {
        ...token,
        raw,
        indent: match.indent,
      };
    },
  },

  addExtensions() {
    return [
      Extension.create({
        name: "noteListIndentKeymap",
        priority: 110,
        addKeyboardShortcuts() {
          return {
            "Shift-Tab": () => {
              if (!this.editor.isEditable) return false;
              const ctx = findTopLevelListContext(this.editor.state);
              if (!ctx || ctx.isNested) return false;
              if (clampIndent(ctx.listNode.attrs.indent) <= 0) return false;
              return this.editor.commands.command(({ tr, state, dispatch }) =>
                outdentTopLevelList(state, tr, dispatch),
              );
            },
          };
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some(tr => tr.docChanged)) return null;
          let tr: Transaction | null = null;
          const resetIfIndented = (node: PMNode, pos: number) => {
            if (clampIndent(node.attrs.indent) <= 0) return;
            tr ??= newState.tr;
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: 0 });
          };
          newState.doc.descendants((node, pos, parent) => {
            if (parent === newState.doc) {
              return LIST_NODE_NAMES.has(node.type.name) || node.type.name === "blockquote" || node.type.name === "callout";
            }
            if (INDENTABLE_BLOCK_NAMES.has(node.type.name) || LIST_NODE_NAMES.has(node.type.name)) {
              resetIfIndented(node, pos);
            }
            return true;
          });
          return tr;
        },
      }),
    ];
  },

  addCommands() {
    return {
      liftListItem:
        typeOrName =>
        ({ state, dispatch }) => {
          const type = getNodeType(typeOrName, state.schema);
          const listIndent = captureTopLevelListIndent(state);
          const lifted = pmLiftListItem(type)(state, dispatch);
          if (lifted && dispatch && listIndent > 0) {
            applyIndentToLiftedBlocks(state.tr, listIndent);
          }
          return lifted;
        },

      liftEmptyBlock:
        () =>
        ({ state, dispatch }) => {
          const listIndent = captureTopLevelListIndent(state);
          const lifted = pmLiftEmptyBlock(state, dispatch);
          if (lifted && dispatch && listIndent > 0) {
            applyIndentToLiftedBlocks(state.tr, listIndent);
          }
          return lifted;
        },

      indentNote:
        () =>
        ({ commands, tr, state, dispatch }) => {
          const listCtx = findTopLevelListContext(state);
          if (listCtx) {
            if (commands.sinkListItem(listCtx.innerItemType)) return true;
            return indentTopLevelList(state, tr, dispatch);
          }
          if (state.selection.$from.parent.type.name === "codeBlock") {
            return indentCodeBlock(tr, false);
          }
          return adjustBlockIndent(tr, state.selection.from, state.selection.to, 1);
        },

      outdentNote:
        () =>
        ({ commands, tr, state, dispatch }) => {
          const listCtx = findTopLevelListContext(state);
          if (listCtx) {
            if (listCtx.isNested) {
              return commands.liftListItem(listCtx.innerItemType);
            }
            if (outdentTopLevelList(state, tr, dispatch)) return true;
            return commands.liftListItem(listCtx.innerItemType);
          }
          if (state.selection.$from.parent.type.name === "codeBlock") {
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
          // sinkListItem (priority 100) ran first and returned false; indent top-level lists or keep focus.
          this.editor.commands.command(({ tr, state, dispatch }) => {
            indentTopLevelList(state, tr, dispatch);
            return true;
          });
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
