import { Extension, type Editor, type JSONContent } from "@tiptap/core";
import { Fragment, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import {
  AtSign, Bold, BookOpen, CalendarDays, Captions, CheckSquare, ChevronRight, CircleHelp, Clock3, Code, CopyPlus, EyeOff, FlaskConical, Heading1, Heading2, Heading3,
  Heading4, Highlighter, ImagePlus, IndentDecrease, IndentIncrease, Info, Italic, Keyboard, Lightbulb, Link2, List, ListOrdered, Minus, MoveDown, MoveUp,
  PaintBucket, PenTool, Quote, Redo2, RemoveFormatting, Scale, Sigma, SquareCode, Star, Strikethrough, Subscript, Superscript, Table, TriangleAlert, Type, Underline, Undo2, Users,
  type LucideIcon,
} from "lucide-react";
import { CALLOUTS } from "../utils/noteFormat";

/** What an action needs from the page around the editor. */
export interface NoteActionHost {
  openLink: () => void;
  openMath: () => void;
  pickImage: () => void;
  addWhiteboard: () => void;
  highlightColor: () => string;
  textColor: () => string;
  showShortcuts: () => void;
}
export interface NoteAction {
  id: string;
  label: string;
  group: "Text" | "Blocks" | "Insert" | "Callouts" | "Templates" | "Editing";
  icon: LucideIcon;
  /** Also registers the shortcut, so what's shown is always what works. */
  keys?: string;
  /** What to type for the same result. */
  typed?: string;
  /** Extra words that find it in the "/" menu. */
  words?: string;
  /** Listed in the "/" and Insert menus. */
  insert?: boolean;
  run: (editor: Editor, host: NoteActionHost) => boolean | void;
}

const chain = (editor: Editor) => editor.chain().focus();
const mark = (name: string) => (editor: Editor) => chain(editor).toggleMark(name).run();

/** Same color again removes it; another color replaces it. With no selection inside a colored run, changes that run. */
export function applyColor(editor: Editor, type: "highlight" | "textColor", color: string | null) {
  const stored = color === "yellow" && type === "highlight" ? null : color;
  const { empty, from, to } = editor.state.selection;
  const active = editor.isActive(type);
  const same = active && (editor.getAttributes(type).color ?? null) === stored;
  let run = chain(editor);
  if (empty && active) run = run.extendMarkRange(type);
  run = color === null || same ? run.unsetMark(type) : run.setMark(type, { color: stored });
  if (empty && active) run = run.setTextSelection({ from, to });
  return run.run();
}

export function setCallout(editor: Editor, kind: string) {
  if (editor.isActive("callout", { kind })) return chain(editor).lift("callout").run();
  if (editor.isActive("callout")) return chain(editor).updateAttributes("callout", { kind }).run();
  if (editor.isActive("table")) return false; // A Markdown table cell can't hold a box.
  return chain(editor).wrapIn("callout", { kind }).run();
}

const CONTAINERS = new Set(["doc", "callout", "blockquote", "bulletList", "orderedList", "taskList"]);
/** The paragraph, list item or block the selection is in, as siblings `from`…`to` of `parent`. */
function blockRange({ selection: { $from, $to } }: EditorState): { parent: PMNode; start: number; first: number; last: number } | null {
  const inside = ($pos: ResolvedPos, depth: number) => $pos.depth >= depth - 1 && $pos.start(depth - 1) === $from.start(depth - 1);
  for (let depth = $from.depth || 1; depth >= 1; depth--) {
    if (!CONTAINERS.has($from.node(depth - 1).type.name) || !inside($to, depth)) continue;
    const parent = $from.node(depth - 1);
    const first = $from.index(depth - 1);
    return { parent, start: $from.start(depth - 1), first, last: Math.max(first, $to.depth >= depth ? $to.index(depth - 1) : first) };
  }
  return null;
}
const offsetOf = (parent: PMNode, index: number) => { let at = 0; for (let i = 0; i < index; i++) at += parent.child(i).nodeSize; return at; };

export function moveBlock(editor: Editor, by: -1 | 1): boolean {
  return editor.commands.command(({ state, tr }) => {
    const range = blockRange(state);
    if (!range) return false;
    const { parent, start, first, last } = range;
    const other = by < 0 ? first - 1 : last + 1;
    if (other < 0 || other >= parent.childCount) return true;
    const moving: PMNode[] = [];
    for (let i = first; i <= last; i++) moving.push(parent.child(i));
    const passed = parent.child(other);
    const from = start + offsetOf(parent, Math.min(first, other));
    const to = start + offsetOf(parent, Math.max(last, other) + 1);
    const shift = by * passed.nodeSize;
    const { anchor, head } = state.selection;
    tr.replaceWith(from, to, Fragment.from(by < 0 ? [...moving, passed] : [passed, ...moving]));
    tr.setSelection(TextSelection.between(tr.doc.resolve(anchor + shift), tr.doc.resolve(head + shift))).scrollIntoView();
    return true;
  });
}

export function duplicateBlock(editor: Editor): boolean {
  return editor.commands.command(({ state, tr }) => {
    const range = blockRange(state);
    if (!range) return false;
    const { parent, start, first, last } = range;
    const copies: PMNode[] = [];
    for (let i = first; i <= last; i++) copies.push(parent.child(i));
    const end = start + offsetOf(parent, last + 1);
    const size = copies.reduce((n, c) => n + c.nodeSize, 0);
    const { anchor, head } = state.selection;
    tr.insert(end, copies);
    tr.setSelection(TextSelection.between(tr.doc.resolve(anchor + size), tr.doc.resolve(head + size))).scrollIntoView();
    return true;
  });
}

const now = (options: Intl.DateTimeFormatOptions) => new Date().toLocaleString([], options);
/** Templates are built as blocks: Markdown has no way to write an empty bullet that reads back as one. */
const heading = (text: string): JSONContent => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });
const blank: JSONContent = { type: "paragraph" };
const bullet: JSONContent = { type: "bulletList", content: [{ type: "listItem", content: [blank] }] };
const todo: JSONContent = { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [blank] }] };
const box = (kind: string, title: string): JSONContent => ({ type: "callout", attrs: { kind, title }, content: [blank] });
export const TEMPLATES: Record<"lecture" | "meeting", JSONContent[]> = {
  lecture: [heading("Key ideas"), bullet, heading("Notes"), bullet, box("definition", "New terms"), box("question", "Questions to ask"), heading("Summary"), blank],
  meeting: [heading("Agenda"), bullet, heading("Notes"), bullet, box("key", "Decisions"), heading("Next steps"), todo],
};
/** Adds the blocks and puts the cursor in the first empty spot. */
const template = (blocks: JSONContent[]) => (editor: Editor) => {
  const { $from } = editor.state.selection;
  const start = $from.parent.content.size ? $from.after(1) : $from.before(1);
  chain(editor).insertContentAt($from.parent.content.size ? start : { from: start, to: $from.after(1) }, blocks).run();
  let first = 0;
  editor.state.doc.nodesBetween(start, editor.state.doc.content.size, (node, pos) => { if (!first && node.type.name === "listItem") first = pos + 2; });
  if (first) editor.commands.setTextSelection(first);
};

const CALLOUT_LOOK: Record<string, LucideIcon> = { note: Info, tip: Lightbulb, key: Star, definition: BookOpen, example: FlaskConical, question: CircleHelp, warning: TriangleAlert, toggle: ChevronRight };
const CALLOUT_WORDS: Record<string, string> = { note: "info box callout", tip: "hint box callout", key: "important main point callout", definition: "term meaning callout", example: "sample callout",
  question: "ask callout", warning: "careful danger callout", toggle: "collapse fold hide dropdown details" };
const CALLOUT_KEYS: Record<string, string> = { note: "Mod-Alt-k", toggle: "Mod-Alt-j" };

export const NOTE_ACTIONS: NoteAction[] = [
  { id: "bold", label: "Bold", group: "Text", icon: Bold, keys: "Mod-b", typed: "**text**", run: mark("bold") },
  { id: "italic", label: "Italic", group: "Text", icon: Italic, keys: "Mod-i", typed: "*text*", run: mark("italic") },
  { id: "underline", label: "Underline", group: "Text", icon: Underline, keys: "Mod-u", run: mark("underline") },
  { id: "strike", label: "Strikethrough", group: "Text", icon: Strikethrough, keys: "Mod-Shift-s", typed: "~~text~~", run: mark("strike") },
  { id: "highlight", label: "Highlight", group: "Text", icon: Highlighter, keys: "Mod-Shift-h", typed: "==text==", run: (e, h) => applyColor(e, "highlight", h.highlightColor()) },
  { id: "textColor", label: "Text color", group: "Text", icon: PaintBucket, keys: "Mod-Shift-u", run: (e, h) => applyColor(e, "textColor", h.textColor()) },
  { id: "link", label: "Link", group: "Text", icon: Link2, keys: "Mod-k", run: (_e, h) => h.openLink() },
  { id: "code", label: "Inline code", group: "Text", icon: Code, keys: "Mod-e", typed: "`code`", run: mark("code") },
  { id: "hidden", label: "Hide to self-test", group: "Text", icon: EyeOff, keys: "Mod-Shift-e", run: mark("hiddenText") },
  { id: "superscript", label: "Superscript", group: "Text", icon: Superscript, keys: "Mod-Alt-.", run: mark("superscript") },
  { id: "subscript", label: "Subscript", group: "Text", icon: Subscript, keys: "Mod-Alt-,", run: mark("subscript") },
  { id: "clear", label: "Clear formatting", group: "Text", icon: RemoveFormatting, keys: "Mod-Alt-x", run: e => chain(e).unsetAllMarks().clearNodes().run() },

  { id: "text", label: "Text", group: "Blocks", icon: Type, keys: "Mod-Alt-0", words: "paragraph plain normal", insert: true, run: e => chain(e).setParagraph().run() },
  ...([Heading1, Heading2, Heading3, Heading4] as LucideIcon[]).map((icon, i): NoteAction => {
    const level = (i + 1) as 1 | 2 | 3 | 4;
    return { id: `h${level}`, label: `Heading ${level}`, group: "Blocks", icon, keys: `Mod-Alt-${level}`, typed: `${"#".repeat(level)} `, words: `h${level} title section`, insert: true, run: e => chain(e).toggleHeading({ level }).run() };
  }),
  { id: "bullet", label: "Bullet list", group: "Blocks", icon: List, keys: "Mod-Shift-8", typed: "- ", words: "unordered points", insert: true, run: e => chain(e).toggleBulletList().run() },
  { id: "ordered", label: "Numbered list", group: "Blocks", icon: ListOrdered, keys: "Mod-Shift-7", typed: "1. ", words: "ordered steps", insert: true, run: e => chain(e).toggleOrderedList().run() },
  { id: "task", label: "Checklist", group: "Blocks", icon: CheckSquare, keys: "Mod-Shift-9", typed: "[ ] ", words: "todo task checkbox", insert: true, run: e => chain(e).toggleTaskList().run() },
  { id: "quote", label: "Quote", group: "Blocks", icon: Quote, keys: "Mod-Shift-b", typed: "> ", words: "blockquote", insert: true, run: e => chain(e).toggleBlockquote().run() },
  { id: "codeBlock", label: "Code block", group: "Blocks", icon: SquareCode, keys: "Mod-Alt-c", typed: "```", words: "snippet program", insert: true, run: e => chain(e).toggleCodeBlock().run() },

  { id: "table", label: "Table", group: "Insert", icon: Table, words: "grid rows columns", insert: true, run: e => chain(e).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "image", label: "Image", group: "Insert", icon: ImagePlus, typed: "paste or drop", words: "picture photo upload", insert: true, run: (_e, h) => h.pickImage() },
  { id: "whiteboard", label: "Whiteboard", group: "Insert", icon: PenTool, words: "draw sketch pencil diagram", insert: true, run: (_e, h) => h.addWhiteboard() },
  { id: "math", label: "Math equation", group: "Insert", icon: Sigma, keys: "Mod-Alt-m", typed: "$x^2$", words: "latex formula", insert: true, run: (_e, h) => h.openMath() },
  { id: "mention", label: "Link a note or record", group: "Insert", icon: AtSign, typed: "@ or [[", words: "mention wiki task course event", insert: true,
    run: e => { const { $from } = e.state.selection; const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0"); chain(e).insertContent(before && !/[\s([{"']$/.test(before) ? " @" : "@").run(); } },
  { id: "divider", label: "Divider", group: "Insert", icon: Minus, typed: "---", words: "line rule separator", insert: true, run: e => chain(e).setHorizontalRule().run() },
  { id: "date", label: "Today’s date", group: "Insert", icon: CalendarDays, words: "today day", insert: true, run: e => chain(e).insertContent(now({ weekday: "long", month: "long", day: "numeric", year: "numeric" })).run() },
  { id: "time", label: "Current time", group: "Insert", icon: Clock3, words: "now timestamp", insert: true, run: e => chain(e).insertContent(now({ hour: "numeric", minute: "2-digit" })).run() },

  ...CALLOUTS.map((c): NoteAction => ({ id: `callout-${c.kind}`, label: c.label, group: "Callouts", icon: CALLOUT_LOOK[c.kind], keys: CALLOUT_KEYS[c.kind], words: CALLOUT_WORDS[c.kind], insert: true, run: e => setCallout(e, c.kind) })),

  { id: "tpl-lecture", label: "Lecture notes", group: "Templates", icon: Captions, words: "template class cornell study", insert: true,
    run: template(TEMPLATES.lecture) },
  { id: "tpl-meeting", label: "Meeting notes", group: "Templates", icon: Users, words: "template agenda actions", insert: true,
    run: template(TEMPLATES.meeting) },
  { id: "tpl-compare", label: "Pros and cons", group: "Templates", icon: Scale, words: "template compare decision", insert: true,
    run: e => chain(e).insertContent({ type: "table", content: [
      { type: "tableRow", content: ["Pros", "Cons"].map(text => ({ type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })) },
      ...Array.from({ length: 3 }, () => ({ type: "tableRow", content: [0, 1].map(() => ({ type: "tableCell", content: [blank] })) })),
    ] }).run() },

  { id: "indent", label: "Indent", group: "Editing", icon: IndentIncrease, typed: "Tab", run: e => { chain(e).indentNote().run(); } },
  { id: "outdent", label: "Outdent", group: "Editing", icon: IndentDecrease, typed: "Shift Tab", run: e => { chain(e).outdentNote().run(); } },
  { id: "moveUp", label: "Move line up", group: "Editing", icon: MoveUp, keys: "Alt-ArrowUp", run: e => moveBlock(e, -1) },
  { id: "moveDown", label: "Move line down", group: "Editing", icon: MoveDown, keys: "Alt-ArrowDown", run: e => moveBlock(e, 1) },
  { id: "duplicate", label: "Duplicate line", group: "Editing", icon: CopyPlus, keys: "Mod-d", run: e => duplicateBlock(e) },
  { id: "undo", label: "Undo", group: "Editing", icon: Undo2, keys: "Mod-z", run: e => chain(e).undo().run() },
  { id: "redo", label: "Redo", group: "Editing", icon: Redo2, keys: "Mod-Shift-z", run: e => chain(e).redo().run() },
  { id: "shortcuts", label: "All shortcuts", group: "Editing", icon: Keyboard, keys: "Mod-/", run: (_e, h) => h.showShortcuts() },
];
const byId = new Map(NOTE_ACTIONS.map(a => [a.id, a]));
export const noteAction = (id: string) => byId.get(id)!;

/** Registers every shortcut in the list above, ahead of the editor's own. */
export const noteShortcuts = (host: () => NoteActionHost) => Extension.create({
  name: "noteShortcuts",
  priority: 1000,
  addKeyboardShortcuts() {
    return Object.fromEntries(NOTE_ACTIONS.filter(a => a.keys).map(a => [a.keys!, () => {
      if (!this.editor.isEditable) return false;
      a.run(this.editor, host());
      return true; // Never let the browser's own shortcut run instead.
    }]));
  },
});

/** Actions for the "/" and Insert menus, best matches first. */
export function findInsertActions(query: string): NoteAction[] {
  const q = query.trim().toLowerCase();
  const all = NOTE_ACTIONS.filter(a => a.insert);
  if (!q) return all;
  const score = (a: NoteAction) => {
    const label = a.label.toLowerCase();
    if (label.startsWith(q)) return 0;
    const words = `${label} ${a.words || ""} ${a.group.toLowerCase()}`.split(/\s+/);
    return words.some(w => w.startsWith(q)) ? 1 : label.includes(q) ? 2 : 9;
  };
  return all.map(a => ({ a, s: score(a) })).filter(x => x.s < 9).sort((x, y) => x.s - y.s).map(x => x.a);
}
/** The "/word" being typed just before the cursor, if any. */
export function slashQuery(before: string): string | null {
  const m = /(?:^|\s)\/([a-z0-9][a-z0-9 ]{0,20})?$/i.exec(before);
  return m ? m[1] || "" : null;
}
