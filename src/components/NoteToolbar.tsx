import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEditorState, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { CellSelection } from "@tiptap/pm/tables";
import { ALargeSmall, Ban, Check, ChevronDown, ExternalLink, Highlighter, ListTree, MoreHorizontal, Pencil, Plus, Table as TableIcon, Trash2, Unlink, X } from "lucide-react";
import { CALLOUTS, HIGHLIGHT_COLORS, TEXT_COLORS, normalizeLinkUrl } from "../utils/noteFormat";
import { normalizeMathMarkdown } from "../utils/math";
import { CALLOUT_MENU_EVENT, type CalloutMenuDetail } from "./noteFormats";
import { NOTE_ACTIONS, applyColor, findInsertActions, noteAction, slashQuery, type NoteAction, type NoteActionHost } from "./noteActions";
import { Keys, holdKey, keyCaps, keyText } from "./noteKeys";

type Rect = { top: number; bottom: number; left: number; right: number };
type PopKind = "style" | "highlight" | "textColor" | "more" | "insert" | "table" | "tableTools" | "outline" | "link" | "math" | "callout" | "format";
interface Pop { kind: PopKind; anchor: () => Rect; from?: Element; pos?: number }

const keep = (e: React.MouseEvent) => e.preventDefault(); // Buttons never take the cursor out of the note.
const saved = (key: string, fallback: string) => { try { return localStorage.getItem(`synapse.notes.${key}`) || fallback; } catch { return fallback; } };
const save = (key: string, value: string) => { try { localStorage.setItem(`synapse.notes.${key}`, value); } catch { /* storage unavailable */ } };

/** The part of the screen menus can use. On a phone that ends at the typing bar, which sits on top of the keyboard. */
const menuArea = () => {
  const view = window.visualViewport;
  if (!view || !document.documentElement.classList.contains("is-phone")) return { top: 0, bottom: innerHeight, phone: false };
  const bar = document.querySelector(".note-typing-bar")?.getBoundingClientRect();
  return { top: view.offsetTop, bottom: bar ? bar.top : view.offsetTop + view.height, phone: true };
};

/** A menu or small form beside its button, drawn above everything so nothing can cut it off. */
function Popover({ pop, onClose, label, className = "", children }: { pop: Pop; onClose: () => void; label: string; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const at = pop.anchor();
      const area = menuArea();
      if (area.phone) el.style.maxHeight = `${area.bottom - area.top - 16}px`;
      const { offsetWidth: w, offsetHeight: h } = el;
      const below = at.bottom + 6;
      const top = below + h <= area.bottom - 8 ? below : at.top - h - 6 >= area.top + 8 ? at.top - h - 6 : Math.max(area.top + 8, area.bottom - h - 8);
      el.style.top = `${top}px`;
      el.style.left = `${Math.max(8, Math.min(at.left, innerWidth - w - 8))}px`;
    };
    place();
    const resized = new ResizeObserver(place);
    if (ref.current) resized.observe(ref.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    return () => { resized.disconnect(); window.visualViewport?.removeEventListener("resize", place); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [pop]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !pop.from?.contains(target)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || (e.target as Element)?.matches?.(".note-pop input, .note-pop textarea")) return;
      const items = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") || [])];
      if (!items.length) return;
      e.preventDefault();
      e.stopPropagation();
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1) + items.length) % items.length].focus();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("pointerdown", onDown, true); window.removeEventListener("keydown", onKey, true); };
  }, [pop]);
  return createPortal(<div ref={ref} className={`note-pop ${className}`} role="dialog" aria-label={label}>{children}</div>, document.body);
}

function MenuRow({ action, on, onRun }: { action: NoteAction; on?: boolean; onRun: (a: NoteAction) => void }) {
  return (
    <button type="button" className="note-pop-row" aria-pressed={on} onMouseDown={keep} onClick={() => onRun(action)}>
      <action.icon size={15} /><span>{action.label}</span>
      {action.keys ? <Keys keys={action.keys} /> : action.typed ? <code>{action.typed}</code> : null}
    </button>
  );
}

function Swatches({ type, current, onPick }: { type: "highlight" | "textColor"; current: string | null; onPick: (color: string | null) => void }) {
  const colors = type === "highlight" ? HIGHLIGHT_COLORS : TEXT_COLORS;
  return (
    <div className="note-swatches" role="group" aria-label={type === "highlight" ? "Highlight color" : "Text color"}>
      {colors.map(c => (
        <button key={c} type="button" className={`note-swatch is-${type} note-c-${c}`} aria-label={c} title={c[0].toUpperCase() + c.slice(1)} aria-pressed={current === c}
          onMouseDown={keep} onClick={() => onPick(c)}>{type === "textColor" ? "A" : current === c ? <Check size={13} /> : null}</button>
      ))}
      <button type="button" className="note-swatch is-none" aria-label="No color" title="No color" onMouseDown={keep} onClick={() => onPick(null)}><Ban size={14} /></button>
    </div>
  );
}

const readState = ({ editor: e }: { editor: Editor | null }) => {
  if (!e || e.isDestroyed) return null;
  const block = e.isActive("codeBlock") ? "Code" : e.isActive("heading") ? `Heading ${e.getAttributes("heading").level}` : e.isActive("bulletList") ? "Bullets"
    : e.isActive("taskList") ? "Checklist" : e.isActive("orderedList") ? "Numbers" : e.isActive("blockquote") ? "Quote" : "Text";
  return {
    block, bold: e.isActive("bold"), italic: e.isActive("italic"), underline: e.isActive("underline"), strike: e.isActive("strike"), code: e.isActive("code"),
    hidden: e.isActive("hiddenText"), superscript: e.isActive("superscript"), subscript: e.isActive("subscript"),
    highlight: e.isActive("highlight") ? (e.getAttributes("highlight").color as string) || "yellow" : null,
    textColor: e.isActive("textColor") ? (e.getAttributes("textColor").color as string) : null,
    link: e.isActive("link") ? String(e.getAttributes("link").href || "") : null,
    bullet: e.isActive("bulletList"), ordered: e.isActive("orderedList"), task: e.isActive("taskList"), quote: e.isActive("blockquote"), codeBlock: e.isActive("codeBlock"),
    table: e.isActive("table"), undo: e.can().undo(), redo: e.can().redo(),
  };
};
type BarState = NonNullable<ReturnType<typeof readState>>;
const sameState = (a: BarState | null, b: BarState | null) => a === b || (!!a && !!b && (Object.keys(a) as (keyof BarState)[]).every(k => a[k] === b[k]));

const showOnSelection = ({ editor, state, element }: { editor: Editor; state: Editor["state"]; element: HTMLElement }) =>
  editor.isEditable && (editor.view.hasFocus() || element.contains(document.activeElement)) && !state.selection.empty && !(state.selection instanceof CellSelection)
  && !!state.doc.textBetween(state.selection.from, state.selection.to, " ").trim() && !editor.isActive("codeBlock");
const showOnLink = ({ editor, state }: { editor: Editor; state: Editor["state"] }) => editor.isEditable && editor.view.hasFocus() && state.selection.empty && editor.isActive("link");
/** Under the text, so it never covers the bar when the first lines are selected. */
const UNDER = { placement: "bottom" as const, offset: 8 };
const BELOW = { placement: "bottom-start" as const, offset: 6 };

interface Props {
  editor: Editor;
  /** Filled in here; the editor's keyboard shortcuts call through it. */
  hostRef: React.MutableRefObject<NoteActionHost>;
  onPickImage: () => void;
  onAddWhiteboard: () => void;
  /** Phone layout: one row of tools on top of the keyboard, there only while typing. */
  phone?: boolean;
  typing?: boolean;
}

export const NoteToolbar = memo(function NoteToolbar({ editor, hostRef, onPickImage, onAddWhiteboard, phone = false, typing = false }: Props) {
  const state = useEditorState({ editor, selector: readState, equalityFn: sameState });
  const [pop, setPop] = useState<Pop | null>(null);
  const [highlight, setHighlight] = useState(() => saved("highlight", "yellow"));
  const [textColor, setTextColor] = useState(() => saved("textColor", "red"));
  const [pen, setPen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const touch = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(hover: none)").matches, []);

  const close = useCallback(() => setPop(null), []);
  useEffect(() => { if (phone && !typing) setPop(null); }, [phone, typing]);
  const openFrom = (kind: PopKind) => (e: React.MouseEvent<HTMLElement>) => {
    const button = e.currentTarget;
    setPop(p => (p?.kind === kind && p.from === button ? null : { kind, from: button, anchor: () => button.getBoundingClientRect() }));
  };
  /** Beside the text the form is about, wherever it was opened from. */
  const openAtText = (kind: PopKind) => setPop({ kind, anchor: () => {
    const { from, to } = editor.state.selection;
    const a = editor.view.coordsAtPos(from), b = editor.view.coordsAtPos(to);
    return { top: a.top, bottom: b.bottom, left: a.left, right: b.right };
  } });
  hostRef.current = {
    openLink: () => openAtText("link"), openMath: () => openAtText("math"), pickImage: onPickImage, addWhiteboard: onAddWhiteboard,
    highlightColor: () => highlight, textColor: () => textColor, showShortcuts: () => { setPop(null); setSheet(s => !s); },
  };
  const run = (action: NoteAction) => { setPop(null); action.run(editor, hostRef.current); };
  const pick = (type: "highlight" | "textColor", color: string | null) => {
    if (color) {
      (type === "highlight" ? setHighlight : setTextColor)(color);
      save(type, color);
    }
    // Choosing a color for the pen shouldn't also touch what's selected.
    if (!(pen && type === "highlight" && editor.state.selection.empty)) applyColor(editor, type, color);
    setPop(null);
  };

  // Callout icons in the note open their type menu here.
  useEffect(() => {
    const dom = editor.view.dom;
    const open = (e: Event) => {
      const { pos, anchor } = (e as CustomEvent<CalloutMenuDetail>).detail;
      setPop({ kind: "callout", pos, from: anchor, anchor: () => anchor.getBoundingClientRect() });
    };
    dom.addEventListener(CALLOUT_MENU_EVENT, open);
    return () => dom.removeEventListener(CALLOUT_MENU_EVENT, open);
  }, [editor]);

  // Highlighter pen: every selection you make is highlighted until you turn it off.
  useEffect(() => {
    if (!pen) return;
    const dom = editor.view.dom;
    dom.classList.add("is-pen");
    const up = () => window.setTimeout(() => {
      const { selection, doc } = editor.state;
      if (editor.isDestroyed || selection.empty || selection instanceof CellSelection || !doc.textBetween(selection.from, selection.to).trim()) return;
      editor.chain().setMark("highlight", { color: highlight === "yellow" ? null : highlight }).setTextSelection(selection.to).run();
    });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setPen(false); } };
    dom.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
    return () => { dom.classList.remove("is-pen"); dom.removeEventListener("pointerup", up); window.removeEventListener("keydown", key, true); };
  }, [pen, highlight, editor]);

  // Holding ⌘ (or Ctrl) on its own labels each tool with the key to press.
  useEffect(() => {
    let timer = 0;
    const off = () => { window.clearTimeout(timer); setShowKeys(false); };
    const down = (e: KeyboardEvent) => {
      window.clearTimeout(timer);
      if (e.key === holdKey && !e.shiftKey && !e.altKey) { if (!e.repeat) timer = window.setTimeout(() => setShowKeys(true), 450); }
      else if (e.key !== "Shift" && e.key !== "Alt") setShowKeys(false);
    };
    const up = (e: KeyboardEvent) => { if (e.key === holdKey) off(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", off);
    window.addEventListener("pointerdown", off, true);
    return () => { off(); window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", up, true); window.removeEventListener("blur", off); window.removeEventListener("pointerdown", off, true); };
  }, []);

  if (!state) return null;
  const tool = (id: string, on = false, disabled = false) => {
    const action = noteAction(id);
    return (
      <button key={id} type="button" className="note-tool" aria-label={action.label} aria-keyshortcuts={action.keys?.replace("Mod", holdKey).replace(/-/g, "+")} aria-pressed={on} disabled={disabled}
        data-tip={action.label} data-keys={keyText(action.keys)} data-hold={action.keys ? keyText(action.keys.replace("Mod-", "")) : undefined} onMouseDown={keep} onClick={() => run(action)}>
        <action.icon size={15} strokeWidth={1.9} />
      </button>
    );
  };
  const opener = (kind: PopKind, label: string, children: React.ReactNode, className = "") => (
    <button type="button" className={`note-tool ${className}`} aria-label={label} data-tip={label} aria-haspopup="dialog" aria-expanded={pop?.kind === kind} onMouseDown={keep} onClick={openFrom(kind)}>{children}</button>
  );
  const colorTool = (type: "highlight" | "textColor", color: string, active: string | null) => (
    <span className={`note-split note-c-${active || color}`}>
      {tool(type, !!active)}
      <span className="note-ink" aria-hidden="true" />
      {opener(type, type === "highlight" ? "Highlight colors" : "Text colors", <ChevronDown size={11} />, "is-caret")}
    </span>
  );
  const divider = <span className="note-tool-divider" aria-hidden="true" />;
  const marks = <>
    {tool("bold", state.bold)}{tool("italic", state.italic)}{tool("underline", state.underline)}
    {colorTool("highlight", highlight, state.highlight)}
    {colorTool("textColor", textColor, state.textColor)}
    {tool("link", state.link !== null)}
  </>;
  const tableTool = (label: string, action: () => boolean, danger = false) => (
    <button type="button" className={`note-pop-row ${danger ? "is-danger" : ""}`} onMouseDown={keep} onClick={() => { action(); setPop(null); }}>{danger && <Trash2 size={15} />}<span>{label}</span></button>
  );
  const chain = () => editor.chain().focus();
  const on: Record<string, boolean> = { strike: state.strike, code: state.code, hidden: state.hidden, superscript: state.superscript, subscript: state.subscript,
    text: state.block === "Text", h1: state.block === "Heading 1", h2: state.block === "Heading 2", h3: state.block === "Heading 3", h4: state.block === "Heading 4",
    bullet: state.bullet, ordered: state.ordered, task: state.task, quote: state.quote, codeBlock: state.codeBlock };
  const rows = (ids: string[]) => ids.map(id => <MenuRow key={id} action={noteAction(id)} on={on[id]} onRun={run} />);

  return <>
    {phone ? typing && createPortal(
      <div className="note-typing-bar" role="toolbar" aria-label="Text formatting">
        {opener("format", "Text style", <ALargeSmall size={22} />)}
        {tool("bold", state.bold)}
        {state.table ? opener("tableTools", "Table rows and columns", <TableIcon size={20} />) : tool("task", state.task)}
        {tool("bullet", state.bullet)}
        {tool("highlight", !!state.highlight)}
        {opener("insert", "Insert", <Plus size={22} />)}
        {tool("undo", false, !state.undo)}{tool("redo", false, !state.redo)}
      </div>, document.body)
    : <div className={`note-format-bar ${showKeys ? "is-showing-keys" : ""}`} role="toolbar" aria-label="Text formatting">
      {opener("style", "Paragraph style", <><span className="note-style-name">{state.block}</span><ChevronDown size={12} /></>, "is-wide note-style")}
      {divider}
      {marks}
      {opener("more", "More text styles", <MoreHorizontal size={15} />)}
      {divider}
      {state.table
        ? opener("tableTools", "Table rows and columns", <><TableIcon size={15} /><span>Table</span><ChevronDown size={12} /></>, "is-wide")
        : <>{tool("bullet", state.bullet)}{tool("ordered", state.ordered)}{tool("task", state.task)}</>}
      {divider}
      {opener("insert", "Insert a block (or type /)", <><Plus size={15} /><span>Insert</span></>, "is-wide")}
      <span className="note-bar-spacer" />
      {pen && <button type="button" className={`note-pen-on note-c-${highlight}`} onMouseDown={keep} onClick={() => setPen(false)}><Highlighter size={13} />Pen on<X size={12} /></button>}
      {opener("outline", "Outline", <ListTree size={15} />)}
      {tool("shortcuts", sheet)}
      <span className="note-history">{tool("undo", false, !state.undo)}{tool("redo", false, !state.redo)}</span>
    </div>}

    {!touch && <BubbleMenu editor={editor} pluginKey="noteSelection" className="note-bubble" options={UNDER} updateDelay={120} shouldShow={showOnSelection} role="toolbar" aria-label="Format selection">
      {marks}{tool("hidden", state.hidden)}{opener("style", "Turn into", <><span className="note-style-name">{state.block}</span><ChevronDown size={12} /></>, "is-wide")}
    </BubbleMenu>}
    <BubbleMenu editor={editor} pluginKey="noteLink" className="note-bubble is-link" options={BELOW} shouldShow={showOnLink}>
      <a href={/^(https?:|mailto:)/i.test(state.link || "") ? state.link! : undefined} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /><span>{state.link?.replace(/^(https?:\/\/|mailto:)/, "")}</span></a>
      <button type="button" className="note-tool" aria-label="Edit link" data-tip="Edit link" onMouseDown={keep} onClick={() => openAtText("link")}><Pencil size={13} /></button>
      <button type="button" className="note-tool" aria-label="Remove link" data-tip="Remove link" onMouseDown={keep} onClick={() => { const { from, to } = editor.state.selection; chain().extendMarkRange("link").unsetLink().setTextSelection({ from, to }).run(); }}><Unlink size={13} /></button>
    </BubbleMenu>

    {pop?.kind === "style" && <Popover pop={pop} onClose={close} label="Paragraph style">{rows(["text", "h1", "h2", "h3", "h4"])}<hr />{rows(["bullet", "ordered", "task", "quote", "codeBlock"])}</Popover>}
    {pop?.kind === "format" && <Popover pop={pop} onClose={close} label="Text style" className="is-format">
      <div className="note-format-marks">{tool("bold", state.bold)}{tool("italic", state.italic)}{tool("underline", state.underline)}{tool("strike", state.strike)}{tool("code", state.code)}{tool("link", state.link !== null)}</div>
      <h4>Highlight</h4>
      <Swatches type="highlight" current={state.highlight} onPick={c => pick("highlight", c)} />
      <h4>Text color</h4>
      <Swatches type="textColor" current={state.textColor} onPick={c => pick("textColor", c)} />
      <hr />
      {rows(["text", "h1", "h2", "h3", "h4", "bullet", "ordered", "task", "quote", "codeBlock"])}<hr />
      {rows(["indent", "outdent", "moveUp", "moveDown", "duplicate", "hidden", "superscript", "subscript", "clear"])}<hr />
      <button type="button" className="note-pop-row" onMouseDown={keep} onClick={() => setPop({ ...pop, kind: "outline" })}><ListTree size={15} /><span>Jump to a heading</span></button>
    </Popover>}
    {pop?.kind === "more" && <Popover pop={pop} onClose={close} label="More text styles">{rows(["strike", "code", "hidden", "superscript", "subscript"])}<hr />{rows(["indent", "outdent", "moveUp", "moveDown", "duplicate"])}<hr />{rows(["clear"])}</Popover>}
    {(pop?.kind === "highlight" || pop?.kind === "textColor") && <Popover pop={pop} onClose={close} label={pop.kind === "highlight" ? "Highlight colors" : "Text colors"} className="is-colors">
      <Swatches type={pop.kind} current={pop.kind === "highlight" ? state.highlight : state.textColor} onPick={c => pick(pop.kind as "highlight" | "textColor", c)} />
      {pop.kind === "highlight" && <button type="button" className="note-pop-row" aria-pressed={pen} onMouseDown={keep} onClick={() => { setPen(p => !p); setPop(null); }}>
        <Highlighter size={15} /><span>Highlighter pen<small>Highlights whatever you select</small></span>{pen && <Check size={14} />}
      </button>}
      <p className="note-pop-hint"><Keys keys={noteAction(pop.kind).keys} /> uses the last color again</p>
    </Popover>}
    {pop?.kind === "insert" && <Popover pop={pop} onClose={close} label="Insert" className="is-tall">
      <InsertList items={findInsertActions("").filter(a => a.group !== "Blocks")} active={-1} onRun={a => (a.id === "table" ? setPop({ ...pop, kind: "table" }) : run(a))} />
    </Popover>}
    {pop?.kind === "table" && <Popover pop={pop} onClose={close} label="Table size"><TableGrid onPick={(r, c) => { chain().insertTable({ rows: r, cols: c, withHeaderRow: true }).run(); setPop(null); }} /></Popover>}
    {pop?.kind === "tableTools" && <Popover pop={pop} onClose={close} label="Table">
      {tableTool("Add row above", () => chain().addRowBefore().run())}{tableTool("Add row below", () => chain().addRowAfter().run())}
      {tableTool("Add column left", () => chain().addColumnBefore().run())}{tableTool("Add column right", () => chain().addColumnAfter().run())}<hr />
      {tableTool("Delete row", () => chain().deleteRow().run())}{tableTool("Delete column", () => chain().deleteColumn().run())}<hr />
      {tableTool("Delete table", () => chain().deleteTable().run(), true)}
    </Popover>}
    {pop?.kind === "callout" && <Popover pop={pop} onClose={close} label="Callout type">
      {CALLOUTS.map(c => { const action = noteAction(`callout-${c.kind}`); return <MenuRow key={c.kind} action={{ ...action, keys: undefined }} on={editor.state.doc.nodeAt(pop.pos!)?.attrs.kind === c.kind} onRun={() => {
        const node = editor.state.doc.nodeAt(pop.pos!);
        if (node?.type.name === "callout") editor.view.dispatch(editor.state.tr.setNodeMarkup(pop.pos!, undefined, { ...node.attrs, kind: c.kind }));
        setPop(null);
      }} />; })}
    </Popover>}
    {pop?.kind === "outline" && <Popover pop={pop} onClose={close} label="Outline" className="is-tall"><Outline editor={editor} onDone={close} /></Popover>}
    {pop?.kind === "link" && <Popover pop={pop} onClose={() => { close(); editor.commands.focus(); }} label="Link" className="is-form"><LinkForm editor={editor} onDone={close} /></Popover>}
    {pop?.kind === "math" && <Popover pop={pop} onClose={() => { close(); editor.commands.focus(); }} label="Math equation" className="is-form"><MathForm editor={editor} onDone={close} /></Popover>}
    {sheet && <ShortcutSheet onClose={() => { setSheet(false); editor.commands.focus(); }} onRun={a => { setSheet(false); run(a); }} />}
    <SlashMenu editor={editor} hostRef={hostRef} />
  </>;
});

function InsertList({ items, active, onRun, onHover }: { items: NoteAction[]; active: number; onRun: (a: NoteAction) => void; onHover?: (index: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" }); }, [active]);
  return (
    <div ref={ref} className="note-insert-list">
      {items.map((a, i) => (
        <React.Fragment key={a.id}>
          {items[i - 1]?.group !== a.group && <h4>{a.group}</h4>}
          <button type="button" className={`note-pop-row ${i === active ? "is-active" : ""} ${a.group === "Callouts" ? `is-callout note-c-${CALLOUTS.find(c => a.id === `callout-${c.kind}`)?.color}` : ""}`}
            onMouseDown={keep} onMouseMove={() => onHover?.(i)} onClick={() => onRun(a)}>
            <a.icon size={15} /><span>{a.label}</span>{a.keys ? <Keys keys={a.keys} /> : a.typed ? <code>{a.typed}</code> : null}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

/** Typing "/" lists every block; keep typing to filter, Enter to add it. */
function SlashMenu({ editor, hostRef }: { editor: Editor; hostRef: React.MutableRefObject<NoteActionHost> }) {
  const [open, setOpen] = useState<{ query: string; from: number; to: number } | null>(null);
  const [active, setActive] = useState(0);
  const openRef = useRef(open);
  openRef.current = open;
  const dismissed = useRef(-1);
  useEffect(() => {
    const read = () => {
      const { selection } = editor.state;
      const { $from } = selection;
      if (!editor.isEditable || !selection.empty || $from.parent.type.spec.code || editor.isActive("code")) return null;
      const query = slashQuery($from.parent.textBetween(0, $from.parentOffset, "\n", "\0"));
      if (query === null) return null;
      const from = $from.pos - query.length - 1;
      return from === dismissed.current || !findInsertActions(query).length ? null : { query, from, to: $from.pos };
    };
    const show = (next: typeof open) => { if (next || openRef.current) { setOpen(next); setActive(0); } };
    const update = () => {
      // Once the "/" that was dismissed is gone, a new one there opens the menu again.
      if (dismissed.current >= 0 && editor.state.doc.textBetween(Math.min(dismissed.current, editor.state.doc.content.size), Math.min(dismissed.current + 1, editor.state.doc.content.size)) !== "/") dismissed.current = -1;
      show(read());
    };
    const moved = () => { if (openRef.current) { const next = read(); if (!next || next.from !== openRef.current.from) show(null); } }; // Moving the cursor never opens it.
    const blur = () => show(null);
    editor.on("update", update);
    editor.on("selectionUpdate", moved);
    editor.on("blur", blur);
    return () => { editor.off("update", update); editor.off("selectionUpdate", moved); editor.off("blur", blur); };
  }, [editor]);
  const items = useMemo(() => (open ? findInsertActions(open.query) : []), [open]);
  const choose = (action: NoteAction) => {
    if (!open) return;
    setOpen(null);
    editor.chain().focus().deleteRange({ from: open.from, to: open.to }).run();
    action.run(editor, hostRef.current);
  };
  const pop = useMemo<Pop | null>(() => (open ? { kind: "insert", from: editor.view.dom, anchor: () => editor.view.coordsAtPos(Math.min(open.from, editor.state.doc.content.size)) } : null), [open?.from, !!open, editor]);
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive(i => (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
      else if (e.key === "Enter" || e.key === "Tab") chooseRef.current(items[Math.min(active, items.length - 1)]);
      else if (e.key === "Escape") { dismissed.current = open.from; setOpen(null); }
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, items, active]);
  if (!open || !pop) return null;
  return <Popover pop={pop} onClose={() => setOpen(null)} label="Insert a block" className="is-tall">
    <InsertList items={items} active={active} onRun={choose} onHover={setActive} />
  </Popover>;
}

function TableGrid({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  return <>
    <div className="note-table-popover-head"><span>Table size</span><em>{size.rows} × {size.cols}</em></div>
    <div className="note-table-grid">
      {Array.from({ length: 36 }, (_, i) => { const r = Math.floor(i / 6) + 1, c = (i % 6) + 1; return (
        <button key={i} type="button" aria-label={`${r} rows, ${c} columns`} className={`note-table-cell-pick ${r <= size.rows && c <= size.cols ? "is-active" : ""}`}
          onMouseEnter={() => setSize({ rows: r, cols: c })} onFocus={() => setSize({ rows: r, cols: c })} onMouseDown={keep} onClick={() => onPick(r, c)} />
      ); })}
    </div>
  </>;
}

function Outline({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const headings: { text: string; level: number; pos: number }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading" && node.textContent.trim()) headings.push({ text: node.textContent, level: node.attrs.level, pos });
    return !node.isTextblock;
  });
  if (!headings.length) return <p className="note-pop-hint">Add headings and they’ll be listed here, so you can jump between sections.</p>;
  const top = Math.min(...headings.map(h => h.level));
  return <>{headings.map(h => (
    <button key={h.pos} type="button" className="note-pop-row" style={{ paddingLeft: 10 + (h.level - top) * 14 }} onMouseDown={keep} onClick={() => {
      onDone();
      editor.chain().setTextSelection(h.pos + 1).focus(undefined, { scrollIntoView: false }).run();
      (editor.view.nodeDOM(h.pos) as HTMLElement | null)?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }}><span>{h.text}</span></button>
  ))}</>;
}

function LinkForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const [url, setUrl] = useState(() => String(editor.getAttributes("link").href || ""));
  const [error, setError] = useState(false);
  return (
    <form onSubmit={e => {
      e.preventDefault();
      const href = normalizeLinkUrl(url);
      if (!href) { setError(true); return; }
      const { empty, from, to } = editor.state.selection;
      const chain = editor.chain().focus();
      if (editor.isActive("link")) chain.extendMarkRange("link").setLink({ href }).setTextSelection({ from, to }).run();
      else if (empty) chain.insertContent([{ type: "text", text: url.trim(), marks: [{ type: "link", attrs: { href } }] }, { type: "text", text: " " }]).run();
      else chain.setLink({ href }).run();
      onDone();
    }}>
      <input autoFocus type="text" inputMode="url" aria-label="Link address" aria-invalid={error} placeholder="Paste or type a link" value={url} onFocus={e => e.target.select()} onChange={e => { setUrl(e.target.value); setError(false); }} />
      <button type="submit" className="is-primary">Save link</button>
      {error && <p role="alert">That isn’t a web address or email. Try something like example.com.</p>}
    </form>
  );
}

function MathForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const [latex, setLatex] = useState(() => { const { from, to } = editor.state.selection; return editor.state.doc.textBetween(from, to, "\n").trim(); });
  const [block, setBlock] = useState(latex.includes("\n"));
  return (
    <form onSubmit={e => {
      e.preventDefault();
      const tex = normalizeMathMarkdown(latex.trim()).replace(/^\$\$|\$\$$/g, "").replace(/^\$|\$$/g, "").trim();
      onDone();
      if (tex) editor.chain().focus().insertContent({ type: block ? "blockMath" : "inlineMath", attrs: { latex: tex } }).run();
      else editor.commands.focus();
    }}>
      <input autoFocus type="text" className="is-code" aria-label="LaTeX equation" placeholder="\frac{a}{b}" value={latex} onChange={e => setLatex(e.target.value)} />
      <button type="submit" className="is-primary">Add math</button>
      <label><input type="checkbox" checked={block} onChange={e => setBlock(e.target.checked)} /> On its own line</label>
    </form>
  );
}

function ShortcutSheet({ onClose, onRun }: { onClose: () => void; onRun: (a: NoteAction) => void }) {
  const [query, setQuery] = useState("");
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && !(e.key === "/" && (e.metaKey || e.ctrlKey))) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const q = query.trim().toLowerCase();
  const shown = NOTE_ACTIONS.filter(a => (a.keys || a.typed) && a.id !== "shortcuts" && (!q || `${a.label} ${a.words || ""} ${a.typed || ""}`.toLowerCase().includes(q)));
  const groups = ["Text", "Blocks", "Editing", "Insert", "Callouts"].map(g => ({ g, items: shown.filter(a => a.group === g) })).filter(x => x.items.length);
  return createPortal(
    <div className="note-sheet-back" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="note-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header>
          <h2>Shortcuts</h2>
          <input autoFocus type="search" aria-label="Find a shortcut" placeholder="Find a shortcut" value={query} onChange={e => setQuery(e.target.value)} />
          <button type="button" className="note-tool" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="note-sheet-groups">
          {groups.map(({ g, items }) => <section key={g}><h3>{g}</h3>{items.map(a => (
            <button key={a.id} type="button" className="note-pop-row" onClick={() => onRun(a)}><a.icon size={15} /><span>{a.label}</span>{a.typed && <code>{a.typed}</code>}<Keys keys={a.keys} /></button>
          ))}</section>)}
          {!groups.length && <p className="note-pop-hint">No shortcut matches “{query}”.</p>}
        </div>
        <footer><span className="note-keys"><kbd>/</kbd></span> adds any block. Hold <span className="note-keys"><kbd>{keyCaps("Mod")[0]}</kbd></span> to see keys on the toolbar. Click a row to use it.</footer>
      </div>
    </div>, document.body);
}

