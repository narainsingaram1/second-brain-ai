import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { BrainState } from "../../types";
import { documentOutline, parseDocument } from "../../utils/docBlocks";
import { DocumentView } from "./DocumentView";
import { useSavedText } from "./useSavedText";

const RichText = lazy(async () => { await import("../../note-editor.css"); return import("../NoteRichText").then(m => ({ default: m.NoteRichText })); });

/** A document to read, or to edit in place. Selecting a passage offers to have Iris change just that. */
export function DocumentPane({ content, state, editing, onSave, writing, onAsk }: { content: string; state?: BrainState | null; editing: boolean; onSave: (text: string) => void; writing?: boolean; onAsk?: (passage: string) => void }) {
  const root = useRef<HTMLDivElement>(null), { text, change, flush } = useSavedText(content, onSave), [picked, setPicked] = useState<{ text: string; top: number; left: number } | null>(null);
  useEffect(() => { if (!editing) flush(); }, [editing, flush]);
  const outline = useMemo(() => documentOutline(parseDocument(content)), [content]);
  // While it is being written, stay with the newest lines unless the reader scrolled up.
  const stay = useRef(true);
  useEffect(() => { const el = root.current; if (writing && el && stay.current) el.scrollTop = el.scrollHeight; }, [content, writing]);
  useEffect(() => {
    if (!onAsk || writing) return;
    const look = () => {
      const selection = getSelection(), el = root.current;
      if (!el || !selection || selection.isCollapsed || !selection.rangeCount || !el.contains(selection.getRangeAt(0).commonAncestorContainer) || selection.toString().trim().length < 3) { setPicked(null); return; }
      const box = selection.getRangeAt(0).getBoundingClientRect(), frame = el.getBoundingClientRect();
      setPicked({ text: selection.toString().trim(), top: Math.max(8, box.top - frame.top + el.scrollTop - 40), left: Math.min(Math.max(80, box.left + box.width / 2 - frame.left), frame.width - 80) });
    };
    let frame = 0;
    const queue = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(look); };
    document.addEventListener("selectionchange", queue);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("selectionchange", queue); };
  }, [onAsk, writing]);
  return <div className="studio-document">
    {!editing && outline.length > 3 && !writing && <nav className="studio-outline" aria-label="Sections">{outline.map(h => <button key={h.index} type="button" className={`is-${h.level}`} onClick={() => root.current?.querySelector(`[data-block="${h.index}"]`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })}>{h.text}</button>)}</nav>}
    <div ref={root} className="studio-scroll" tabIndex={0} aria-label="Document" onScroll={e => { const el = e.currentTarget; stay.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
      {editing ? <div className="note-editor studio-doc-editor" onBlur={flush}><Suspense fallback={<DocumentView content={content} state={state} />}><RichText content={text} onChange={change} brainState={state} /></Suspense></div>
        : <DocumentView content={content} state={state} writing={writing} />}
      {picked && onAsk && <button type="button" className="studio-ask" style={{ top: picked.top, left: picked.left }} onMouseDown={e => e.preventDefault()} onClick={() => { onAsk(picked.text); setPicked(null); getSelection()?.removeAllRanges(); }}>Ask Iris to change this</button>}
    </div>
  </div>;
}
