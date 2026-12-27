import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Code2, Copy, Play, Plus, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { DECK_THEMES, parseSlides, slideSources } from "../../utils/slides";
import { SlideStage } from "./SlideStage";
import { useSavedText } from "./useSavedText";

/** Full screen, with the arrow keys, a tap on either side, and N for the speaker notes. */
function Presenter({ content, theme, start, onClose }: { content: string; theme?: string; start: number; onClose: (at: number) => void }) {
  const slides = useMemo(() => parseSlides(content), [content]), [at, setAt] = useState(start), [notes, setNotes] = useState(false), root = useRef<HTMLDivElement>(null);
  const position = useRef(at); position.current = at;
  const go = useCallback((by: number) => setAt(n => Math.max(0, Math.min(slides.length - 1, n + by))), [slides.length]);
  useEffect(() => {
    const element = root.current!, before = document.activeElement as HTMLElement | null;
    element.focus();
    let wasFull = false;
    element.requestFullscreen?.().then(() => { wasFull = true; }).catch(() => {});
    const left = () => { if (wasFull && !document.fullscreenElement) onClose(position.current); };
    document.addEventListener("fullscreenchange", left);
    return () => { document.removeEventListener("fullscreenchange", left); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); before?.focus?.(); };
  }, []);
  const slide = slides[at];
  return createPortal(<div ref={root} className="studio-present" tabIndex={-1} role="dialog" aria-modal="true" aria-label="Presentation"
    onKeyDown={e => {
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); go(1); }
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); go(-1); }
      else if (e.key === "Home") setAt(0); else if (e.key === "End") setAt(slides.length - 1);
      else if (e.key.toLowerCase() === "n") setNotes(v => !v);
      else if (e.key === "Escape") { e.stopPropagation(); onClose(at); }
    }} onClick={e => { if ((e.target as Element).closest("button,a,.studio-present-notes")) return; go(e.clientX < innerWidth / 3 ? -1 : 1); }}>
    {slide && <SlideStage slide={slide} theme={theme} index={at} total={slides.length} fit="both" label={`Slide ${at + 1} of ${slides.length}`} />}
    {notes && slide?.notes && <p className="studio-present-notes">{slide.notes}</p>}
    <button type="button" className="studio-present-close" aria-label="Stop presenting" onClick={() => onClose(at)}><X size={18} /></button>
  </div>, document.body);
}

const joinSlides = (sources: string[]) => sources.map(s => s.replace(/^\n+|\s+$/g, "")).join("\n\n---\n\n");
export function SlidesPane({ content, theme, onSave, onTheme, readOnly, follow }: { content: string; theme?: string; onSave: (content: string) => void; onTheme: (theme: string) => void; readOnly?: boolean; /** Keep to the newest slide while the deck is written. */ follow?: boolean }) {
  const sources = useMemo(() => slideSources(content), [content]), slides = useMemo(() => parseSlides(content), [content]);
  const [chosen, setChosen] = useState(0), [presenting, setPresenting] = useState(false), [editing, setEditing] = useState(false);
  const at = follow ? slides.length - 1 : Math.min(chosen, slides.length - 1), strip = useRef<HTMLDivElement>(null);
  useEffect(() => { const list = strip.current, one = list?.children[at] as HTMLElement | undefined; if (list && one) list.scrollTo({ left: one.offsetLeft - list.clientWidth / 2 + one.clientWidth / 2, behavior: "smooth" }); }, [at]);
  const { text, change, flush } = useSavedText((sources[at] ?? "").replace(/^\n+|\s+$/g, ""), next => onSave(joinSlides(sources.map((s, i) => i === at ? next : s).filter(s => s.trim()))), 500);
  const reorder = (next: string[], to: number) => { onSave(joinSlides(next)); setChosen(to); };
  const swap = (to: number) => { const next = [...sources]; [next[at], next[to]] = [next[to], next[at]]; reorder(next, to); };
  // While a slide is edited it redraws with each keystroke, before it is saved.
  const slide = useMemo(() => editing && !readOnly ? parseSlides(joinSlides(sources.map((s, i) => i === at ? text.replace(/^\s*-{3,}\s*$/gm, "") || " \u200b" : s)))[at] ?? slides[at] : slides[at], [editing, readOnly, sources, slides, at, text]);
  if (!slides.length) return <p className="studio-note">This deck has no slides yet.</p>;
  return <div className="studio-slides" onKeyDown={e => { if ((e.target as Element).closest("textarea,input,select")) return; if (e.key === "ArrowRight") setChosen(Math.min(slides.length - 1, at + 1)); else if (e.key === "ArrowLeft") setChosen(Math.max(0, at - 1)); }}>
    <div className="studio-slides-bar">
      <button type="button" className="studio-button is-main" onClick={() => setPresenting(true)}><Play size={13} fill="currentColor" />Present</button>
      {!readOnly && <>
        <button type="button" className="studio-button" aria-pressed={editing} onClick={() => { flush(); setEditing(!editing); }}><Code2 size={14} />Edit text</button>
        <label className="studio-select">Theme<select value={theme && DECK_THEMES[theme] ? theme : "paper"} onChange={e => onTheme(e.target.value)}>{Object.entries(DECK_THEMES).map(([id, t]) => <option key={id} value={id}>{t.name}</option>)}</select></label>
        <span className="studio-spacer" />
        <button type="button" className="studio-icon" aria-label="Move slide earlier" title="Move earlier" disabled={at === 0} onClick={() => swap(at - 1)}><ArrowLeft size={15} /></button>
        <button type="button" className="studio-icon" aria-label="Move slide later" title="Move later" disabled={at === slides.length - 1} onClick={() => swap(at + 1)}><ArrowRight size={15} /></button>
        <button type="button" className="studio-icon" aria-label="Duplicate slide" title="Duplicate" onClick={() => reorder([...sources.slice(0, at + 1), sources[at], ...sources.slice(at + 1)], at + 1)}><Copy size={14} /></button>
        <button type="button" className="studio-icon" aria-label="Add a slide after this one" title="Add a slide" onClick={() => { reorder([...sources.slice(0, at + 1), "## New slide\n\n- First point", ...sources.slice(at + 1)], at + 1); setEditing(true); }}><Plus size={15} /></button>
        <button type="button" className="studio-icon" aria-label="Delete slide" title="Delete (the earlier version is kept)" disabled={slides.length < 2} onClick={() => reorder(sources.filter((_, i) => i !== at), Math.max(0, at - 1))}><Trash2 size={14} /></button>
      </>}
    </div>
    <div className="studio-slides-main">
      {slide && <SlideStage slide={slide} theme={theme} index={at} total={slides.length} label={`Slide ${at + 1} of ${slides.length}`} />}
      {editing && !readOnly && <textarea className="studio-slide-source" value={text} onChange={e => change(e.target.value)} onBlur={flush} aria-label={`Text of slide ${at + 1}`} spellCheck />}
      {slides[at]?.notes && !editing && <div className="studio-speaker"><strong>Speaker notes</strong><p>{slides[at].notes}</p></div>}
    </div>
    <div ref={strip} className="studio-strip" role="tablist" aria-label="Slides">
      {slides.map((s, i) => <button key={i} type="button" role="tab" aria-selected={i === at} aria-label={`Slide ${i + 1}${s.title ? `: ${s.title}` : ""}`} onClick={() => { flush(); setChosen(i); }}>
        <SlideStage slide={s} theme={theme} index={i} total={slides.length} /></button>)}
    </div>
    {presenting && <Presenter content={content} theme={theme} start={at} onClose={i => { setPresenting(false); setChosen(i); }} />}
  </div>;
}
