import { forwardRef, lazy, memo, Suspense, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { noteExtensions } from "./noteExtensions";
import { noteAutocomplete, noteAutocompleteKey } from "./noteAutocomplete";
import { completeNote, NoteCompletionError, type NoteCompletionFailure } from "../services/noteAutocomplete";
import { ANNOTATE_EVENT, type AnnotateDetail } from "./noteImage";
import { OPEN_WHITEBOARD_EVENT, type OpenWhiteboardDetail } from "./noteWhiteboard";
import { imageFilesFrom } from "../utils/imageInput";
import { prepareNoteImage } from "../utils/noteImages";
import { storeNoteImage } from "../services/noteImageStore";
import { createEmptyWhiteboardScene, createWhiteboardId, WHITEBOARD_BLANK_SRC } from "../utils/whiteboard";
import { ImagePlus, PenTool, Bold, Italic, Strikethrough, Highlighter, Code, SquareCode, List, ListOrdered, CheckSquare, IndentIncrease, IndentDecrease, Table, Quote, Minus, Undo2, Redo2, Link2, Unlink, RemoveFormatting, AtSign, Sigma, Trash2, MoreHorizontal, ChevronDown } from "lucide-react";
import type { BrainState, WhiteboardScene } from "../types";
import { detectMentionTrigger, type LinkCandidate, type LinkTargetType } from "../utils/noteLinks";
import { containsMath, extractMarkdownFromClipboardHtml, normalizeMathMarkdown } from "../utils/math";
import { RecordMentionMenu } from "./RecordMentionMenu";

const PAUSE_MS = 600, MAX_UNSAVED_MS = 5000;
const whenIdle = (run: () => void): number => typeof requestIdleCallback === "function"
  ? requestIdleCallback(run, { timeout: 400 }) : window.setTimeout(run, 0);
const cancelIdle = (handle: number) => { if (typeof cancelIdleCallback === "function") cancelIdleCallback(handle); else clearTimeout(handle); };

const ImageAnnotator = lazy(() => import("./ImageAnnotator").then(m => ({ default: m.ImageAnnotator })));
const WhiteboardModal = lazy(() => import("./WhiteboardModal").then(m => ({ default: m.WhiteboardModal })));

/** Compresses pasted/dropped/picked images and inserts them at `pos` (or the selection) as one undo step. */
async function insertImages(view: EditorView, files: File[], onError: (message: string) => void, pos?: number) {
  const refs = await Promise.all(files.slice(0, 12).map(file => prepareNoteImage(file).then(storeNoteImage)
    .catch((err: Error) => { onError(err.message || "That image couldn’t be saved."); return null; })));
  const type = view.state.schema.nodes.image;
  const nodes = refs.filter(Boolean).map(src => type.create({ src, alt: null }));
  if (!nodes.length || view.isDestroyed) return;
  const tr = pos == null ? view.state.tr.replaceSelectionWith(nodes[0]) : view.state.tr.insert(Math.min(pos, view.state.doc.content.size), nodes[0]);
  let at = tr.mapping.map(pos ?? view.state.selection.from);
  for (const node of nodes.slice(1)) { tr.insert(at, node); at += node.nodeSize; }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/** Moves inline `data:` images (older notes, assistant edits, pasted HTML) into the image store. */
async function externalizeImages(editor: Editor) {
  const inline = new Set<string>();
  editor.state.doc.descendants(node => { if (node.type.name === "image" && /^data:image\//.test(node.attrs.src || "")) inline.add(node.attrs.src); });
  if (!inline.size) return;
  const refs = new Map<string, string>();
  for (const src of inline) {
    try { refs.set(src, await storeNoteImage(await (await fetch(src)).blob())); } catch { /* Leave it inline. */ }
  }
  if (!refs.size || editor.isDestroyed) return;
  const tr = editor.state.tr;
  editor.state.doc.descendants((node, pos) => {
    const ref = node.type.name === "image" && refs.get(node.attrs.src);
    if (ref) tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: ref });
  });
  // Not an edit the user should undo; it still marks the note changed so the smaller text is saved.
  editor.view.dispatch(tr.setMeta("addToHistory", false));
}

interface Props {
  content: string;
  onChange: (markdown: string) => void;
  readOnly?: boolean;
  brainState?: BrainState | null;
  noteId?: string;
  autocomplete?: {
    apiKey: string;
    title: string;
    tags: string[];
    onStatus: (status: NoteAutocompleteStatus) => void;
  };
  whiteboards?: Record<string, WhiteboardScene>;
  onSaveWhiteboard?: (boardId: string, scene: WhiteboardScene) => void;
  onOpenRecordLink?: (link: { type: LinkTargetType; id: string | null; label: string; syntax: "wiki" | "mention" }) => void;
}

export interface NoteRichTextHandle {
  flush: () => string;
  insertRecordLink: (candidate: Pick<LinkCandidate, "type" | "id" | "label" | "syntax">) => void;
}

export type NoteAutocompleteStatus = "idle" | "loading" | "ready" | "empty" | NoteCompletionFailure;

export const NoteRichText = memo(forwardRef<NoteRichTextHandle, Props>(function NoteRichText(
  { content, onChange, readOnly = false, brainState, noteId, autocomplete, whiteboards, onSaveWhiteboard, onOpenRecordLink },
  ref,
) {
  const autocompleteRef = useRef({ autocomplete, brainState, noteId, readOnly });
  autocompleteRef.current = { autocomplete, brainState, noteId, readOnly };
  const extensions = useMemo(() => [...noteExtensions(), noteAutocomplete(
    () => Boolean(autocompleteRef.current.autocomplete && !autocompleteRef.current.readOnly),
    async (cursor, signal) => {
      const { autocomplete: config, brainState: state, noteId: id } = autocompleteRef.current;
      if (!config) return "";
      const reset = () => config.onStatus("idle");
      signal.addEventListener("abort", reset, { once: true });
      config.onStatus("loading");
      try {
        const text = await completeNote(cursor, { id: id || "", title: config.title, tags: config.tags },
          state, config.apiKey, signal);
        if (!signal.aborted && !text) config.onStatus("empty");
        return text;
      } catch (error) {
        if (!signal.aborted) config.onStatus(error instanceof NoteCompletionError ? error.reason : "error");
        return "";
      } finally {
        signal.removeEventListener("abort", reset);
      }
    },
    visible => autocompleteRef.current.autocomplete?.onStatus(visible ? "ready" : "idle"),
  )], []);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const publishedRef = useRef(content);
  const dirtyRef = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleHandle = useRef<number | null>(null);
  const clearTimers = () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (maxTimer.current) clearTimeout(maxTimer.current);
    if (idleHandle.current != null) cancelIdle(idleHandle.current);
    idleTimer.current = maxTimer.current = idleHandle.current = null;
  };
  // Serializing and saving run in a gap between keystrokes, never inside one.
  const publishWhenIdle = (instance: Editor) => {
    if (idleHandle.current != null) return;
    idleHandle.current = whenIdle(() => { idleHandle.current = null; publish(instance); });
  };
  const publish = (instance: Editor) => {
    clearTimers();
    if (!dirtyRef.current) return publishedRef.current;
    dirtyRef.current = false;
    const markdown = instance.getMarkdown();
    if (markdown.includes("data:image/")) void externalizeImages(instance); // e.g. images inside pasted HTML
    if (markdown !== publishedRef.current) {
      publishedRef.current = markdown;
      onChangeRef.current(markdown);
    }
    return markdown;
  };
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState("");
  const [mathOpen, setMathOpen] = useState(false);
  const [mathLatex, setMathLatex] = useState("");
  const [mathDisplay, setMathDisplay] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number }>({ rows: 3, cols: 3 });
  const editorRef = useRef<Editor | null>(null);
  const [annotating, setAnnotating] = useState<AnnotateDetail | null>(null);
  const [activeBoard, setActiveBoard] = useState<OpenWhiteboardDetail | null>(null);
  const [imageError, setImageError] = useState("");
  const mentionOpenRef = useRef(false);
  const [mentionState, setMentionState] = useState<{
    trigger: "[[" | "@";
    query: string;
    from: number;
    to: number;
    position: { top: number; left: number; caretTop?: number };
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const showImageError = (message: string) => { setImageError(message); setTimeout(() => setImageError(""), 5000); };
  const errorRef = useRef(showImageError);
  errorRef.current = showImageError;
  const openLinkRef = useRef(onOpenRecordLink);
  openLinkRef.current = onOpenRecordLink;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  const updateMentionFromEditor = (instance: Editor) => {
    const clear = () => {
      if (mentionOpenRef.current) {
        mentionOpenRef.current = false;
        setMentionState(null);
      }
    };
    if (readOnlyRef.current || !instance.isEditable) { clear(); return; }
    const { selection } = instance.state;
    if (!selection.empty) { clear(); return; }
    const { $from } = selection;
    if ($from.parent.type.spec.code || instance.isActive("code")) { clear(); return; }
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0");
    const detected = detectMentionTrigger(textBefore);
    if (!detected) { clear(); return; }
    const coords = instance.view.coordsAtPos($from.pos);
    mentionOpenRef.current = true;
    setMentionState({
      trigger: detected.trigger,
      query: detected.query,
      from: $from.pos - detected.offsetFromEnd,
      to: $from.pos,
      position: { top: coords.bottom + 8, left: coords.left, caretTop: coords.top },
    });
  };
  const editor = useEditor({
    extensions,
    content,
    contentType: "markdown",
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editable: !readOnly,
    editorProps: {
      attributes: { class: "note-prose", role: "textbox", "aria-label": "Note content", "aria-multiline": "true" },
      handlePaste: (view, event) => {
        if (!view.editable) return false;
        const files = imageFilesFrom(event.clipboardData);
        if (files.length) {
          event.preventDefault();
          void insertImages(view, files, m => errorRef.current(m));
          return true;
        }
        const activeEditor = editorRef.current;
        const clipboard = event.clipboardData;
        if (!activeEditor || !clipboard) return false;
        // Preserve raw literal syntax when pasting inside a code block or inline code.
        if (activeEditor.isActive("codeBlock") || activeEditor.isActive("code")) return false;

        const html = clipboard.getData("text/html");
        const plain = clipboard.getData("text/plain");
        const extractedHtml = html ? extractMarkdownFromClipboardHtml(html) : null;
        const markdownToInsert = extractedHtml || (plain && containsMath(plain) ? normalizeMathMarkdown(plain) : null);
        if (!markdownToInsert || !activeEditor.markdown) return false;

        const parsed = activeEditor.markdown.parse(markdownToInsert);
        if (!parsed?.content?.length) return false;
        event.preventDefault();
        const nodes = parsed.content.length === 1 && parsed.content[0].type === "paragraph" && parsed.content[0].content?.length
          ? parsed.content[0].content
          : parsed.content;
        activeEditor.chain().focus().insertContent(nodes).run();
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = moved ? [] : imageFilesFrom(event.dataTransfer);
        if (!files.length || !view.editable) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void insertImages(view, files, m => errorRef.current(m), pos);
        return true;
      },
      handleDoubleClickOn: (view, pos, node) => {
        if (!view.editable) return false;
        if (node.type.name === "image") {
          setAnnotating({ pos, src: node.attrs.src });
          return true;
        }
        if (node.type.name === "whiteboard" && node.attrs.boardId) {
          setActiveBoard({ pos, boardId: String(node.attrs.boardId), title: String(node.attrs.title || "Whiteboard") });
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        click: (_view, event) => {
          const pill = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-record-link="true"]');
          if (!pill) return false;
          event.preventDefault();
          openLinkRef.current?.({
            type: (pill.dataset.linkType || "knowledge") as LinkTargetType,
            id: pill.dataset.linkId || null,
            label: pill.dataset.linkLabel || pill.textContent || "Untitled",
            syntax: pill.dataset.linkSyntax === "mention" ? "mention" : "wiki",
          });
          return true;
        },
      },
    },
    onSelectionUpdate: ({ editor }) => {
      updateMentionFromEditor(editor);
    },
    onUpdate: ({ editor }) => {
      updateMentionFromEditor(editor);
      // Editing stays in ProseMirror. Convert the full document only after a pause,
      // with a bounded interval for long uninterrupted writing sessions.
      // Each publish is one save, so it waits for a pause in typing (or at most a few seconds).
      dirtyRef.current = true;
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => publishWhenIdle(editor), PAUSE_MS);
      if (!maxTimer.current) maxTimer.current = setTimeout(() => publishWhenIdle(editor), MAX_UNSAVED_MS);
    },
  });
  editorRef.current = editor;
  const insertRecordLink = (candidate: Pick<LinkCandidate, "type" | "id" | "label" | "syntax">, replaceRange?: { from: number; to: number }) => {
    if (!editor) return;
    const nodeAttrs = {
      targetType: candidate.type,
      targetId: candidate.id || null,
      label: candidate.label,
      syntax: candidate.type === "knowledge" && candidate.syntax === "wiki" ? "wiki" : "mention",
    };
    const chain = editor.chain().focus();
    if (replaceRange) {
      chain.insertContentAt({ from: replaceRange.from, to: replaceRange.to }, [{ type: "recordLink", attrs: nodeAttrs }, { type: "text", text: " " }]).run();
    } else {
      chain.insertContent([{ type: "recordLink", attrs: nodeAttrs }, { type: "text", text: " " }]).run();
    }
    mentionOpenRef.current = false;
    setMentionState(null);
  };
  useImperativeHandle(ref, () => ({
    flush: () => editor ? publish(editor) : publishedRef.current,
    insertRecordLink: candidate => insertRecordLink(candidate),
  }), [editor]);
  useEffect(() => () => clearTimers(), []);
  useEffect(() => { if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly); }, [editor, readOnly]);
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(noteAutocompleteKey, null));
  }, [editor, readOnly, noteId, autocomplete?.apiKey, brainState?.userId]);
  useEffect(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    const openAnnotator = (e: Event) => setAnnotating((e as CustomEvent<AnnotateDetail>).detail);
    const openWhiteboard = (e: Event) => setActiveBoard((e as CustomEvent<OpenWhiteboardDetail>).detail);
    dom.addEventListener(ANNOTATE_EVENT, openAnnotator);
    dom.addEventListener(OPEN_WHITEBOARD_EVENT, openWhiteboard);
    return () => {
      dom.removeEventListener(ANNOTATE_EVENT, openAnnotator);
      dom.removeEventListener(OPEN_WHITEBOARD_EVENT, openWhiteboard);
    };
  }, [editor]);
  useEffect(() => {
    if (!tableOpen && !moreToolsOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") { setTableOpen(false); setMoreToolsOpen(false); }
      } else {
        const el = event.target as Element | null;
        if (!el?.closest?.("[data-table-picker]")) setTableOpen(false);
        if (!el?.closest?.("[data-more-tools]")) setMoreToolsOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [tableOpen, moreToolsOpen]);
  useEffect(() => {
    // Echoes of our own autosave never reparse the document or move the cursor.
    if (editor && content !== publishedRef.current) {
      clearTimers();
      dirtyRef.current = false;
      publishedRef.current = content;
      editor.commands.setContent(content, { contentType: "markdown", emitUpdate: false });
    }
    if (editor && content.includes("data:image/")) void externalizeImages(editor);
  }, [editor, content]);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => e ? {
      bold: e.isActive("bold"), italic: e.isActive("italic"), strike: e.isActive("strike"), highlight: e.isActive("highlight"),
      code: e.isActive("code"), codeBlock: e.isActive("codeBlock"), bullet: e.isActive("bulletList"), ordered: e.isActive("orderedList"),
      task: e.isActive("taskList"), quote: e.isActive("blockquote"), link: e.isActive("link"), table: e.isActive("table"),
      heading: [1, 2, 3].find(level => e.isActive("heading", { level })) || 0,
      undo: e.can().undo(), redo: e.can().redo(),
    } : null,
    equalityFn: (a, b) => {
      if (a === b) return true;
      if (!a || !b) return false;
      return a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.highlight === b.highlight
        && a.code === b.code && a.codeBlock === b.codeBlock && a.bullet === b.bullet && a.ordered === b.ordered
        && a.task === b.task && a.quote === b.quote && a.link === b.link && a.table === b.table
        && a.heading === b.heading && a.undo === b.undo && a.redo === b.redo;
    },
  });
  if (!editor) return <div className="min-h-[420px]" />;
  const tool = (label: string, Icon: typeof Bold, action: () => void, active = false, disabled = false) => (
    <button key={label} type="button" title={label} aria-label={label} aria-pressed={active} disabled={disabled}
      onMouseDown={e => e.preventDefault()} onClick={action} className="note-tool">
      <Icon size={14.5} strokeWidth={1.85} />
    </button>
  );
  const insertWhiteboard = () => {
    if (!editor || readOnly) return;
    const boardId = createWhiteboardId();
    const pos = editor.state.selection.from;
    editor
      .chain()
      .focus()
      .insertContent({
        type: "whiteboard",
        attrs: { boardId, title: "Whiteboard", src: WHITEBOARD_BLANK_SRC },
      })
      .run();
    const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
    onSaveWhiteboard?.(boardId, createEmptyWhiteboardScene(theme, "Whiteboard"));
    setActiveBoard({ pos, boardId, title: "Whiteboard" });
  };
  const insertTableSize = (rows: number, cols: number) => {
    editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
    setTableOpen(false);
  };
  const divider = <span className="note-tool-divider" aria-hidden="true" />;
  return <div className="note-rich-text">
    {!readOnly && <>
      <div className="note-format-shell">
        <div className="note-format-bar" role="toolbar" aria-label="Text formatting">
          <label className="note-style-wrap">
            <span className="note-style-label">
              {state?.heading === 1 ? "H1" : state?.heading === 2 ? "H2" : state?.heading === 3 ? "H3" : "Text"}
              <ChevronDown size={12} aria-hidden="true" />
            </span>
            <select aria-label="Text style" value={state?.heading || 0} onChange={e => {
              const level = Number(e.target.value) as 0 | 1 | 2 | 3;
              if (level) editor.chain().focus().setHeading({ level }).run();
              else editor.chain().focus().setParagraph().run();
            }} className="note-style-select">
              <option value="0">Text</option><option value="1">Heading 1</option><option value="2">Heading 2</option><option value="3">Heading 3</option>
            </select>
          </label>
          {divider}
          {tool("Bold (⌘/Ctrl+B)", Bold, () => { editor.chain().focus().toggleBold().run(); }, state?.bold)}
          {tool("Italic (⌘/Ctrl+I)", Italic, () => { editor.chain().focus().toggleItalic().run(); }, state?.italic)}
          {tool("Strikethrough", Strikethrough, () => { editor.chain().focus().toggleStrike().run(); }, state?.strike)}
          {tool("Highlight (⌘/Ctrl+Shift+H)", Highlighter, () => { editor.chain().focus().toggleHighlight().run(); }, state?.highlight)}
          {tool("Inline code", Code, () => { editor.chain().focus().toggleCode().run(); }, state?.code)}
          {tool("Add or edit link", Link2, () => { setMathOpen(false); setTableOpen(false); setMoreToolsOpen(false); setLinkUrl(editor.getAttributes("link").href || ""); setLinkError(""); setLinkOpen(!linkOpen); }, state?.link)}
          {state?.link && tool("Remove link", Unlink, () => { editor.chain().focus().extendMarkRange("link").unsetLink().run(); })}
          {divider}
          {tool("Bullet list", List, () => { editor.chain().focus().toggleBulletList().run(); }, state?.bullet)}
          {tool("Numbered list", ListOrdered, () => { editor.chain().focus().toggleOrderedList().run(); }, state?.ordered)}
          {tool("Checklist", CheckSquare, () => { editor.chain().focus().toggleTaskList().run(); }, state?.task)}
          {divider}
          <div className="relative" data-table-picker>
            <button
              type="button"
              title="Insert table"
              aria-label="Insert table"
              aria-expanded={tableOpen}
              aria-pressed={Boolean(state?.table || tableOpen)}
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                setLinkOpen(false);
                setMathOpen(false);
                setMoreToolsOpen(false);
                setTableHover({ rows: 3, cols: 3 });
                setTableOpen(!tableOpen);
              }}
              className="note-tool"
            >
              <Table size={14.5} strokeWidth={1.85} />
            </button>
            {tableOpen && (
              <div className="note-table-popover" role="dialog" aria-label="Insert table">
                <div className="note-table-popover-head">
                  <span>Insert table</span>
                  <em>{tableHover.rows} × {tableHover.cols}</em>
                </div>
                <div className="note-table-grid" onMouseLeave={() => setTableHover({ rows: 3, cols: 3 })}>
                  {Array.from({ length: 6 }, (_, rIdx) =>
                    Array.from({ length: 6 }, (_, cIdx) => {
                      const r = rIdx + 1;
                      const c = cIdx + 1;
                      const active = r <= tableHover.rows && c <= tableHover.cols;
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          aria-label={`Insert ${r} by ${c} table`}
                          className={`note-table-cell-pick ${active ? "is-active" : ""}`}
                          onMouseEnter={() => setTableHover({ rows: r, cols: c })}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => insertTableSize(r, c)}
                        />
                      );
                    }),
                  )}
                </div>
              </div>
            )}
          </div>
          {tool("Insert image (or paste / drop one)", ImagePlus, () => fileInput.current?.click())}
          {tool("Insert whiteboard (Apple Pencil / drawing)", PenTool, insertWhiteboard)}
          {tool("Insert LaTeX math equation ($...$ / $$...$$)", Sigma, () => {
            const { from, to, empty } = editor.state.selection;
            const selected = empty ? "" : editor.state.doc.textBetween(from, to, "\n").trim();
            setLinkOpen(false);
            setTableOpen(false);
            setMoreToolsOpen(false);
            setMathLatex(selected);
            setMathDisplay(selected.includes("\n"));
            setMathOpen(!mathOpen);
          }, mathOpen)}
          {tool("Link a note or mention record (@ / [[)", AtSign, () => {
            const { selection } = editor.state;
            const textBefore = selection.$from.parent.textBetween(0, selection.$from.parentOffset, "\n", "\0");
            const needSpace = textBefore.length > 0 && !/[\s(\[{"']$/.test(textBefore);
            editor.chain().focus().insertContent(needSpace ? " @" : "@").run();
          })}
          <div className="relative" data-more-tools>
            <button
              type="button"
              title="More formatting"
              aria-label="More formatting"
              aria-expanded={moreToolsOpen}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { setTableOpen(false); setLinkOpen(false); setMathOpen(false); setMoreToolsOpen(v => !v); }}
              className="note-tool"
            >
              <MoreHorizontal size={15} strokeWidth={1.85} />
            </button>
            {moreToolsOpen && (
              <div className="note-more-tools-pop" role="menu">
                <button type="button" role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => { editor.chain().focus().toggleBlockquote().run(); setMoreToolsOpen(false); }}>
                  <Quote size={14} /><span>Quote</span>
                </button>
                <button type="button" role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => { editor.chain().focus().toggleCodeBlock().run(); setMoreToolsOpen(false); }}>
                  <SquareCode size={14} /><span>Code block</span>
                </button>
                <button type="button" role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => { editor.chain().focus().setHorizontalRule().run(); setMoreToolsOpen(false); }}>
                  <Minus size={14} /><span>Divider</span>
                </button>
                <div className="note-menu-sep" />
                <button type="button" role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => { editor.chain().focus().indentNote().run(); setMoreToolsOpen(false); }}>
                  <IndentIncrease size={14} /><span>Indent</span>
                </button>
                <button type="button" role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => { editor.chain().focus().outdentNote().run(); setMoreToolsOpen(false); }}>
                  <IndentDecrease size={14} /><span>Outdent</span>
                </button>
                <div className="note-menu-sep" />
                <button type="button" role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => { editor.chain().focus().unsetAllMarks().clearNodes().run(); setMoreToolsOpen(false); }}>
                  <RemoveFormatting size={14} /><span>Clear formatting</span>
                </button>
              </div>
            )}
          </div>
          {divider}
          {tool("Undo", Undo2, () => { editor.chain().focus().undo().run(); }, false, !state?.undo)}
          {tool("Redo", Redo2, () => { editor.chain().focus().redo().run(); }, false, !state?.redo)}
        </div>

        {state?.table && (
          <div className="note-table-bar" role="toolbar" aria-label="Table controls">
            <span className="note-table-bar-label">Table</span>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().addRowBefore().run()}>+ Row above</button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().addRowAfter().run()}>+ Row below</button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().deleteRow().run()}>− Row</button>
            <span className="note-tool-divider" aria-hidden="true" />
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().addColumnBefore().run()}>+ Col left</button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().addColumnAfter().run()}>+ Col right</button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().deleteColumn().run()}>− Col</button>
            <span className="note-tool-divider" aria-hidden="true" />
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleHeaderRow().run()}>Header</button>
            <button type="button" className="is-danger" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().deleteTable().run()} title="Delete table" aria-label="Delete table">
              <Trash2 size={13} />
            </button>
          </div>
        )}
      </div>
      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={e => {
        const files = Array.from(e.target.files || []);
        e.target.value = "";
        if (files.length) void insertImages(editor.view, files, showImageError);
      }} />
      {imageError && <p className="note-image-error" role="alert">{imageError}</p>}
      {linkOpen && <form className="note-link-form" onSubmit={e => {
        e.preventDefault();
        const url = linkUrl.trim();
        if (!/^(https?:\/\/|mailto:)/i.test(url)) { setLinkError("Use an https://, http://, or mailto: link."); return; }
        editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run(); setLinkOpen(false);
      }}>
        <input autoFocus aria-label="Link URL" placeholder="https://example.com" value={linkUrl} onChange={e => setLinkUrl(e.target.value)} />
        <button type="submit" className="is-primary">Apply link</button><button type="button" onClick={() => { setLinkOpen(false); editor.commands.focus(); }}>Cancel</button>
        {linkError && <span role="alert">{linkError}</span>}
      </form>}
      {mathOpen && <form className="note-link-form" onSubmit={e => {
        e.preventDefault();
        const tex = normalizeMathMarkdown(mathLatex.trim()).replace(/^\$\$|\$\$$/g, "").replace(/^\$|\$$/g, "").trim();
        if (!tex) { setMathOpen(false); editor.commands.focus(); return; }
        editor.chain().focus().insertContent({ type: mathDisplay ? "blockMath" : "inlineMath", attrs: { latex: tex } }).run();
        setMathLatex("");
        setMathOpen(false);
      }}>
        <input autoFocus aria-label="LaTeX equation" placeholder="e.g. \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}" value={mathLatex} onChange={e => setMathLatex(e.target.value)} className="font-mono" />
        <label className="note-link-check">
          <input type="checkbox" checked={mathDisplay} onChange={e => setMathDisplay(e.target.checked)} />
          <span>Block</span>
        </label>
        <button type="submit" className="is-primary">Insert math</button><button type="button" onClick={() => { setMathOpen(false); editor.commands.focus(); }}>Cancel</button>
      </form>}
    </>}
    <EditorContent editor={editor} />
    {!readOnly && <p className="note-writing-hint">Tab to indent · -&gt; for → · -- for — · [[ to link · @ to mention</p>}
    <RecordMentionMenu
      open={!!mentionState && !readOnly}
      trigger={mentionState?.trigger || "[["}
      query={mentionState?.query || ""}
      position={mentionState?.position || { top: 0, left: 0 }}
      state={brainState}
      excludeNoteId={noteId}
      onSelect={candidate => insertRecordLink(candidate, mentionState ? { from: mentionState.from, to: mentionState.to } : undefined)}
      onClose={() => setMentionState(null)}
    />
    {annotating && <Suspense fallback={null}><ImageAnnotator src={annotating.src} onClose={() => { setAnnotating(null); editor.commands.focus(); }} onSave={async blob => {
      const src = await storeNoteImage(blob);
      let pos = annotating.pos, node = editor.state.doc.nodeAt(pos);
      if (node?.type.name !== "image" || node.attrs.src !== annotating.src) { // Find it again if the note changed meanwhile.
        node = null;
        editor.state.doc.descendants((n, p) => { if (!node && n.type.name === "image" && n.attrs.src === annotating.src) { node = n; pos = p; } return !node; });
      }
      if (node) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src }));
      else showImageError("The image moved while you were drawing, so the drawing wasn’t applied.");
      setAnnotating(null);
    }} /></Suspense>}
    {activeBoard && <Suspense fallback={null}><WhiteboardModal
      initialScene={
        whiteboards?.[activeBoard.boardId] ||
        createEmptyWhiteboardScene(
          document.documentElement.classList.contains("dark") ? "dark" : "light",
          activeBoard.title || "Whiteboard",
        )
      }
      onClose={() => { setActiveBoard(null); editor.commands.focus(); }}
      onSave={async (scene, previewBlob) => {
        const src = previewBlob ? await storeNoteImage(previewBlob) : WHITEBOARD_BLANK_SRC;
        onSaveWhiteboard?.(activeBoard.boardId, scene);
        let pos = activeBoard.pos;
        let node = editor.state.doc.nodeAt(pos);
        if (node?.type.name !== "whiteboard" || node.attrs.boardId !== activeBoard.boardId) {
          node = null;
          editor.state.doc.descendants((n, p) => {
            if (!node && n.type.name === "whiteboard" && n.attrs.boardId === activeBoard.boardId) {
              node = n;
              pos = p;
            }
            return !node;
          });
        }
        if (node) {
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              src,
              title: scene.title || "Whiteboard",
            }),
          );
          publish(editor);
        }
        setActiveBoard(null);
        editor.commands.focus();
      }}
    /></Suspense>}
  </div>;
}));
