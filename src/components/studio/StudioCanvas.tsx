import { useEffect, useRef, useState } from "react";
import { ChevronDown, Code2, Download, Eye, History, Loader2, Maximize2, Minimize2, Pencil, RotateCw, X } from "lucide-react";
import type { BrainState, StudioFile } from "../../types";
import { EXPORTS, downloadFile, type ExportFormat } from "../../services/fileExport";
import { changeFile, FILE_KIND_LABELS, fileSummary, type FileChange } from "../../utils/studioFiles";
import type { FileDraft } from "../../utils/fileDraft";
import { CodeEditor, isPython, RunPanel } from "./CodePane";
import { DocumentPane } from "./DocumentPane";
import { KindIcon, when } from "./fileKinds";
import { PagePane, type PageProblem } from "./PagePane";
import { SheetPane } from "./SheetPane";
import { SlidesPane } from "./SlidesPane";
import "../../studio.css";

export interface StudioCanvasProps {
  file?: StudioFile;
  /** What Iris is writing right now, shown until it is saved. */
  draft?: FileDraft | null;
  state?: BrainState | null;
  onChange?: (update: (state: BrainState) => BrainState) => void;
  onClose?: () => void;
  /** Puts words in the message box, ready to send. */
  onAsk?: (text: string) => void;
  /** Sends a request right away. */
  onSend?: (text: string) => void;
  full?: boolean;
  onFull?: () => void;
  closeLabel?: string;
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null), closing = useRef(close);
  closing.current = close;
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) closing.current(); }, key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); closing.current(); } };
    document.addEventListener("pointerdown", press); document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", press); document.removeEventListener("keydown", key, true); };
  }, [open]);
  return ref;
}

/** A file open for reading, editing and download. The same surface serves the chat's side panel and the Files page. */
export function StudioCanvas({ file, draft, state, onChange, onClose, onAsk, onSend, full, onFull, closeLabel = "Close" }: StudioCanvasProps) {
  const shown = draft ?? file, writing = !!draft;
  const [editing, setEditing] = useState(false), [source, setSource] = useState(false), [menu, setMenu] = useState<"download" | "history" | null>(null);
  const [version, setVersion] = useState<number | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState<ExportFormat | null>(null);
  const [sheet, setSheet] = useState(0), [problems, setProblems] = useState<PageProblem[]>([]), [reload, setReload] = useState(0), [title, setTitle] = useState(shown?.title || "");
  const id = file?.id ?? draft?.id, menuRef = useOutsideClose(!!menu, () => setMenu(null)), naming = useRef(false);
  useEffect(() => { setEditing(false); setSource(false); setVersion(null); setError(""); setSheet(0); setMenu(null); }, [id]);
  useEffect(() => { setProblems([]); }, [id, file?.content, reload, version]);
  useEffect(() => { if (!naming.current) setTitle(shown?.title || ""); }, [shown?.title]);
  if (!shown) return null;

  const old = version !== null ? file?.versions?.[version] : undefined, content = old?.content ?? shown.content, locked = writing || !!old || !onChange || !file;
  const save = (change: FileChange, note?: string) => {
    if (!file || !onChange) return;
    setError("");
    try { changeFile(file, change, "you", note); } catch (e) { setError(e instanceof Error ? e.message : "This change could not be saved."); return; }
    onChange(current => ({ ...current, studioFiles: (current.studioFiles || []).map(f => f.id === file.id ? changeFile(f, change, "you", note) : f) }));
  };
  const saveContent = (text: string) => { if (text.trim()) save({ content: text }); else setError("A file can't be left empty."); };
  const download = async (format: ExportFormat) => {
    setMenu(null); setBusy(format); setError("");
    try { await downloadFile({ ...file!, content }, format, sheet); } catch (e) { console.error("Export failed.", e); setError(`The ${EXPORTS[shown.kind].find(x => x.format === format)?.label} file could not be made. ${e instanceof Error ? e.message : ""}`); } finally { setBusy(null); }
  };
  const fix = (problem: string) => onSend?.(`${shown.kind === "page" ? "The page" : "The script"} "${shown.title}" has a problem. Fix it:\n\n${problem}`);
  const formats = EXPORTS[shown.kind], versions = file?.versions || [];

  return <section className={`studio is-${shown.kind}`} aria-label={`${FILE_KIND_LABELS[shown.kind]}: ${shown.title}`}>
    <header className="studio-header">
      <KindIcon kind={shown.kind} size={17} />
      <div className="studio-title">
        <input value={title} readOnly={locked} aria-label="File name" size={Math.max(6, title.length)} onFocus={() => { naming.current = true; }} onChange={e => setTitle(e.target.value)}
          onBlur={() => { naming.current = false; if (title.trim() && title.trim() !== file?.title) save({ title }); else setTitle(shown.title); }} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setTitle(shown.title); e.stopPropagation(); requestAnimationFrame(() => (e.target as HTMLElement).blur()); } }} />
        <span className="studio-sub">{writing ? <><Loader2 size={12} className="is-spinning" aria-hidden="true" />Iris is writing</> : `${fileSummary({ ...shown, content })}${file ? `, ${file.updatedBy === "you" ? "edited" : "written by Iris"} ${lower(when(file.updatedAt))}` : ""}`}</span>
      </div>
      <div className="studio-tools">
        {shown.kind === "document" && !locked && <button type="button" className="studio-button" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? <><Eye size={14} />Read</> : <><Pencil size={13} />Edit</>}</button>}
        {shown.kind === "page" && !writing && <>
          {!source && <button type="button" className="studio-icon" aria-label="Start the page again" title="Start again" onClick={() => setReload(n => n + 1)}><RotateCw size={15} /></button>}
          <button type="button" className="studio-button" aria-pressed={source} onClick={() => setSource(!source)}>{source ? <><Eye size={14} />Preview</> : <><Code2 size={14} />Code</>}</button>
        </>}
        <div className="studio-menus" ref={menuRef}>
          {versions.length > 0 && <button type="button" className="studio-icon" aria-label="Version history" title="Version history" aria-expanded={menu === "history"} onClick={() => setMenu(menu === "history" ? null : "history")}><History size={16} /></button>}
          {file && !writing && (formats.length === 1
            ? <button type="button" className="studio-icon" aria-label={`Download as ${formats[0].label}`} title={`Download as ${formats[0].label}`} onClick={() => void download(formats[0].format)}><Download size={16} /></button>
            : <button type="button" className="studio-button" aria-expanded={menu === "download"} disabled={!!busy} onClick={() => setMenu(menu === "download" ? null : "download")}>{busy ? <Loader2 size={14} className="is-spinning" /> : <Download size={14} />}<span className="studio-word">Download</span><ChevronDown size={13} /></button>)}
          {menu === "download" && <div className="studio-menu" role="menu">{formats.map(f => <button key={f.format} type="button" role="menuitem" onClick={() => void download(f.format)}>{f.label}<small>{f.format === "pdf" ? "Save as PDF in the print window" : `.${f.extension}`}</small></button>)}</div>}
          {menu === "history" && <div className="studio-menu is-history" role="menu" aria-label="Versions">
            <button type="button" role="menuitem" aria-current={version === null} onClick={() => { setVersion(null); setMenu(null); }}>Current version<small>{file ? when(file.updatedAt) : ""}</small></button>
            {versions.map((v, i) => ({ v, i })).reverse().map(({ v, i }) => <button key={i} type="button" role="menuitem" aria-current={version === i} onClick={() => { setVersion(i); setEditing(false); setMenu(null); }}>
              {v.note ? `Before: ${v.note}` : v.by === "you" ? "Your edit" : "Written by Iris"}<small>{when(v.at)}</small></button>)}
          </div>}
        </div>
        {onFull && <button type="button" className="studio-icon studio-full" aria-label={full ? "Show the chat" : "Use the whole window"} title={full ? "Show the chat" : "Use the whole window"} onClick={onFull}>{full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>}
        {onClose && <button type="button" className="studio-icon" aria-label={closeLabel} title={closeLabel} onClick={onClose}><X size={17} /></button>}
      </div>
    </header>
    {old && <div className="studio-bar" role="status"><span>An earlier version, replaced {lower(when(old.at))}</span><button type="button" className="studio-button" onClick={() => setVersion(null)}>Back to current</button>
      <button type="button" className="studio-button is-main" onClick={() => { save({ content: old.content, title: old.title }, "Went back to an earlier version"); setVersion(null); }}>Use this version</button></div>}
    {error && <div className="studio-bar is-error" role="alert"><span>{error}</span><button type="button" className="studio-icon" aria-label="Dismiss" onClick={() => setError("")}><X size={14} /></button></div>}
    {problems.length > 0 && !writing && !source && <div className="studio-bar is-error" role="alert"><span title={problems.map(p => p.message).join("\n")}>{problems[0].message}{problems[0].line ? ` (line ${problems[0].line})` : ""}</span>
      {onSend && <button type="button" className="studio-button" onClick={() => fix(problems.map(p => `${p.message}${p.line ? ` (line ${p.line})` : ""}`).join("\n"))}>Ask Iris to fix it</button>}</div>}
    <div className="studio-body">
      {shown.kind === "document" && <DocumentPane key={`${id}-${version}`} content={content} state={state} editing={editing && !locked} onSave={saveContent} writing={writing} onAsk={!editing && !old ? onAsk : undefined} />}
      {shown.kind === "sheet" && <SheetPane key={`${id}-${version}`} content={content} sheet={sheet} onSheet={setSheet} onSave={text => save({ content: text })} readOnly={locked} />}
      {shown.kind === "slides" && <SlidesPane key={`${id}-${version}`} content={content} theme={shown.theme} onSave={saveContent} onTheme={theme => save({ theme })} readOnly={locked} follow={writing} />}
      {shown.kind === "page" && (writing || source ? <CodeEditor key={`${id}-${version}`} value={content} language="html" onSave={saveContent} readOnly={locked} label="Page source" />
        : <PagePane key={`${id}-${version}-${reload}-${file?.updatedAt}`} html={content} title={shown.title} onProblems={setProblems} />)}
      {shown.kind === "code" && <><CodeEditor key={`${id}-${version}`} value={content} language={shown.language} onSave={saveContent} readOnly={locked} label="Source code" />
        {isPython(shown.language) && !writing && <RunPanel key={id} code={content} onFix={onSend ? fix : undefined} />}</>}
    </div>
  </section>;
}
/** A time inside a sentence: "just now", "at 3:42 PM", "on Tuesday". */
const lower = (text: string) => text === "Just now" ? "just now" : /ago$/.test(text) ? text : /^\d/.test(text) ? `at ${text}` : `on ${text}`;
