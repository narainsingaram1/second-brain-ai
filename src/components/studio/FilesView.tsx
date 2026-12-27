import { useMemo, useState } from "react";
import { Copy, Plus, Search, Trash2 } from "lucide-react";
import type { BrainState, StudioFile, StudioFileKind } from "../../types";
import { FILE_KIND_LABELS, FILE_KINDS, fileSummary } from "../../utils/studioFiles";
import { parseDocument, runText } from "../../utils/docBlocks";
import { computeSheets, parseSheets } from "../../utils/sheet";
import { parseSlides } from "../../utils/slides";
import { PageHeading } from "../workspace/PageHeading";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import { KindIcon, when } from "./fileKinds";
import { SlideStage } from "./SlideStage";
import { StudioCanvas } from "./StudioCanvas";
import "../../studio.css";

const STARTS: Record<StudioFileKind, { title: string; content: string; language?: string; theme?: string }> = {
  document: { title: "Untitled document", content: "# Untitled document\n\nStart writing here." }, sheet: { title: "Untitled spreadsheet", content: "Item,Amount\n,\nTotal,=SUM(B2:B2)" },
  slides: { title: "Untitled deck", content: "# Untitled deck\n\nA one-line summary\n\n---\n\n## First point\n\n- What to say", theme: "paper" },
  page: { title: "Untitled page", content: "<!doctype html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<style>body { font: 18px/1.5 system-ui; margin: 3rem; }</style>\n</head>\n<body>\n  <h1>Hello</h1>\n</body>\n</html>" },
  code: { title: "Untitled script", content: "print(\"Hello\")", language: "python" },
};

/** The start of a file, drawn small, so files are told apart by what is in them. */
function Preview({ file }: { file: StudioFile }) {
  const view = useMemo(() => {
    if (file.kind === "slides") { const slides = parseSlides(file.content); return slides[0] ? <SlideStage slide={slides[0]} theme={file.theme} index={0} total={slides.length} /> : null; }
    if (file.kind === "sheet") { const rows = computeSheets(parseSheets(file.content))[0]?.slice(0, 7) || []; return <table><tbody>{rows.map((r, i) => <tr key={i}>{r.slice(0, 4).map((c, k) => <td key={k} className={typeof c.value === "number" ? "is-number" : ""}>{c.text}</td>)}</tr>)}</tbody></table>; }
    if (file.kind === "document") return <>{parseDocument(file.content.slice(0, 1500)).slice(0, 8).map((b, i) => b.t === "heading" ? <strong key={i} className={`is-${b.level}`}>{runText(b.runs)}</strong> : b.t === "text" ? <p key={i}>{runText(b.runs)}</p> : b.t === "list" ? <p key={i}>{b.items.slice(0, 4).map(x => `• ${runText(x.runs)}`).join("\n")}</p> : null)}</>;
    return <pre>{file.content.slice(0, 700)}</pre>;
  }, [file]);
  return <div className={`studio-preview is-${file.kind}`} aria-hidden="true">{view}</div>;
}

export function FilesView({ state, fileId, onOpen, onChange, onSend }: { state: BrainState; fileId?: string | null; onOpen: (id: string | null) => void; onChange: (update: (state: BrainState) => BrainState) => void; onSend?: (text: string) => void }) {
  const files = state.studioFiles || [], open = fileId ? files.find(f => f.id === fileId) : undefined;
  const [query, setQuery] = useState(""), [kind, setKind] = useState<StudioFileKind | "all">("all"), [making, setMaking] = useState(false), [removing, setRemoving] = useState<StudioFile | null>(null);
  const kinds = FILE_KINDS.filter(k => files.some(f => f.kind === k)), term = query.trim().toLocaleLowerCase();
  const shown = [...files].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).filter(f => (kind === "all" || f.kind === kind) && (!term || f.title.toLocaleLowerCase().includes(term) || f.content.toLocaleLowerCase().includes(term)));
  const add = (file: StudioFile) => { onChange(s => ({ ...s, studioFiles: [...(s.studioFiles || []), file] })); onOpen(file.id); };
  const create = (k: StudioFileKind) => { const now = new Date().toISOString(); setMaking(false); add({ id: crypto.randomUUID(), kind: k, ...STARTS[k], createdAt: now, updatedAt: now, updatedBy: "you" }); };
  const copy = (file: StudioFile) => { const now = new Date().toISOString(), { versions: _, ...rest } = file; add({ ...rest, id: crypto.randomUUID(), title: `${file.title.slice(0, 150)} copy`, createdAt: now, updatedAt: now, updatedBy: "you" }); };

  if (open) return <div className="studio-files-open"><StudioCanvas file={open} state={state} onChange={onChange} onClose={() => onOpen(null)} closeLabel="Back to all files" onSend={onSend} /></div>;
  return <section className="studio-files" aria-label="Files">
    <PageHeading title="Files" description="Documents, spreadsheets, slides, interactive pages and code. Ask Iris for one, or start your own.">
      <div className="studio-menus"><button type="button" className="workspace-primary" aria-expanded={making} onClick={() => setMaking(!making)}><Plus size={16} /> New file</button>
        {making && <div className="studio-menu" role="menu" onKeyDown={e => { if (e.key === "Escape") setMaking(false); }}>{FILE_KINDS.map(k => <button key={k} type="button" role="menuitem" onClick={() => create(k)}><KindIcon kind={k} size={15} />{FILE_KIND_LABELS[k]}</button>)}</div>}</div>
    </PageHeading>
    {files.length > 0 && <div className="studio-files-bar">
      <label className="studio-search"><Search size={15} aria-hidden="true" /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search files" aria-label="Search files" /></label>
      {kinds.length > 1 && <div className="studio-filter" role="group" aria-label="Kind of file">{(["all", ...kinds] as const).map(k => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{k === "all" ? "All" : PLURAL[k]}</button>)}</div>}
    </div>}
    {shown.length ? <ul className="studio-files-grid">{shown.map(f => <li key={f.id} data-record-id={f.id}>
      <button type="button" className="studio-file" onClick={() => onOpen(f.id)}><Preview file={f} /><span className="studio-file-name"><KindIcon kind={f.kind} size={15} /><strong>{f.title}</strong></span><span className="studio-file-meta">{fileSummary(f)}, {when(f.updatedAt)}</span></button>
      <div className="studio-file-actions"><button type="button" className="studio-icon" aria-label={`Duplicate ${f.title}`} title="Duplicate" onClick={() => copy(f)}><Copy size={14} /></button><button type="button" className="studio-icon" aria-label={`Delete ${f.title}`} title="Delete" onClick={() => setRemoving(f)}><Trash2 size={14} /></button></div>
    </li>)}</ul>
      : files.length ? <p className="studio-empty">No files match.</p>
      : <div className="studio-empty"><p>Nothing here yet. In the chat, try one of these:</p>
          <ul>{["Make a study guide for my next exam", "Build a monthly budget spreadsheet with formulas", "Turn my notes on this topic into a slide deck", "Make an interactive page that shows how a hash table works"].map(t => <li key={t}>{onSend ? <button type="button" onClick={() => onSend(t)}>{t}</button> : t}</li>)}</ul></div>}
    {removing && <DialogBackdrop onClose={() => setRemoving(null)} label={`Delete ${removing.title}`} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
      <div className="studio-confirm"><h2>Delete “{removing.title}”?</h2><p>It stays in Recently deleted on this device for 30 days.</p>
        <div><button type="button" className="studio-button" autoFocus onClick={() => setRemoving(null)}>Keep it</button><button type="button" className="studio-button is-danger" onClick={() => { onChange(s => ({ ...s, studioFiles: (s.studioFiles || []).filter(f => f.id !== removing.id) })); setRemoving(null); }}>Delete</button></div></div>
    </DialogBackdrop>}
  </section>;
}
const PLURAL: Record<StudioFileKind, string> = { document: "Documents", sheet: "Spreadsheets", slides: "Slides", page: "Pages", code: "Code" };
