import { stripNoteFormatting } from "../utils/noteFormat";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, CalendarClock, CheckSquare, ChevronDown, FileText, Globe, LibraryBig, X } from "lucide-react";
import { AIMessage, BrainState } from "../types";
import { ChatSource, findRecord, mentionsRecordTitle, referenceTitle } from "../utils/chatPresentation";
import { MarkdownView } from "./MarkdownView";
import { RecordUiPreview } from "./RecordUiPreview";
import { navigateToRecord } from "../utils/recordNavigation";

export function RecordIcon({ type, className = "h-3.5 w-3.5 shrink-0" }: { type: string; className?: string }) {
  const Icon = type === "task" ? CheckSquare : type === "event" ? CalendarClock : FileText;
  return <Icon className={className} aria-hidden="true" />;
}
export function RecordPreview({ source, state, onClose }: { source: ChatSource; state?: BrainState | null; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close.current(); }
      if (event.key === "Tab") {
        const elements = dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex="0"]');
        if (!elements?.length) return;
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => { document.removeEventListener("keydown", handleKey); if (previous?.isConnected) previous.focus(); };
  }, []);
  const record = findRecord(state, source.type, source.id);
  const title = referenceTitle(source.type, source.id, [source], state);
  const content = record && "content" in record ? record.content || ("summary" in record ? record.summary : "") : record && "description" in record ? record.description || "" : record && source.type === "event" && "notes" in record ? record.notes || "" : record && "summary" in record ? record.summary || "" : "";
  const event = source.type === "event" ? state?.events?.find(e => e.id === source.id) : undefined;

  const handleGoTo = () => {
    onClose();
    navigateToRecord(source.type, source.id, title, state);
  };

  return createPortal(<div className="record-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="record-preview-title" className="record-dialog record-dialog-enhanced">
      <div className="record-dialog-header">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-muted capitalize mb-1">
            <RecordIcon type={source.type} />
            <span>{source.type === "knowledge" ? "Note" : source.type === "deck" ? "Flashcards" : event ? event.kind : source.type}</span>
          </div>
          <h2 id="record-preview-title" className="text-lg font-semibold leading-snug break-words">{title}</h2>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="record-popup-goto-btn"
            onClick={handleGoTo}
            title="Go directly to this record in the application"
          >
            <span>Open record</span>
            <ArrowUpRight size={13} />
          </button>
          <button ref={closeButton} type="button" onClick={onClose} className="chat-icon-button shrink-0" aria-label="Close source"><X size={18} /></button>
        </div>
      </div>
      <div className="record-dialog-body">
        {!record ? <p className="text-sm text-slate-500">This record is no longer available in your workspace.</p> : <>
          <RecordUiPreview
            type={source.type}
            id={source.id}
            title={title}
            state={state}
            showActions={false}
          />
          {content && (
            <div className="record-content-section mt-4 pt-4 border-t border-[var(--workspace-line)]">
              <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-2">Detailed Notes</h3>
              <MarkdownView className="chat-prose" content={stripNoteFormatting(expanded ? content : content.slice(0, 16000))} />
              {content.length > 16000 && !expanded && <button type="button" className="text-sm text-muted mt-3" onClick={() => setExpanded(true)}>Read full note</button>}
            </div>
          )}
          {"subtasks" in record && !!record.subtasks?.length && <ul className="mt-5 space-y-3">{record.subtasks.map(s => <li key={s.id} className="text-sm flex gap-2"><span>{s.completed ? "✓" : "○"}</span>{s.title}</li>)}</ul>}
        </>}
      </div>
    </div>
  </div>, document.body);
}
export function InlineRecordReference({ type, id, before, sources, state, onSelect }: {
  type: string;
  id: string;
  before: string;
  sources?: AIMessage["sources"];
  state?: BrainState | null;
  onSelect: (source: ChatSource) => void;
}) {
  const title = referenceTitle(type, id, sources, state);
  const recordedSource = sources?.find(source => source.type === type && source.id === id);
  const compact = mentionsRecordTitle(before, title)
    || Boolean(recordedSource?.title && recordedSource.title !== title && mentionsRecordTitle(before, recordedSource.title));
  const label = `Open ${type === "knowledge" ? "note" : type.replace(/_/g, " ")}: ${title}`;
  return <button type="button" className={`chat-inline-reference ${compact ? "is-citation" : ""}`}
    aria-label={label} title={label} onClick={() => onSelect(recordedSource || { type, id, title })}>
    {compact ? <ArrowUpRight size={12} aria-hidden="true" /> : <>
      <RecordIcon type={type} />
      <span>{title}</span>
    </>}
  </button>;
}

const VISIBLE_WEB = 6;
const hostOf = (url?: string) => { try { return new URL(url || "").hostname.replace(/^www\./, ""); } catch { return ""; } };

/** Keep web citations visible and group workspace references behind a single disclosure. */
export function SourceReferences({ sources, state, onSelect }: {
  sources?: AIMessage["sources"];
  state?: BrainState | null;
  onSelect: (source: ChatSource) => void;
}) {
  const [showRecords, setShowRecords] = useState(false);
  const [showWeb, setShowWeb] = useState(false);
  const recordListId = useId();
  if (!sources?.length) return null;

  const unique = new Map<string, ChatSource>();
  for (const source of sources) {
    const key = `${source.type}:${source.id}`;
    if (!unique.has(key)) unique.set(key, source);
  }
  const web = [...unique.values()].filter(source => source.type === "web" && source.url);
  const records = [...unique.values()].filter(source => source.type !== "web" || !source.url);

  return <div className="chat-sources" aria-label="Sources">
    {web.length > 0 && <>
      <div className="chat-sources-head">Web sources <span>{web.length}</span></div>
      <ul className="chat-sources-list">
        {(showWeb ? web : web.slice(0, VISIBLE_WEB)).map(source =>
          <li key={source.id}>
            <a className="chat-source-chip is-web" href={source.url} target="_blank" rel="noreferrer noopener" title={source.url}>
              <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{source.title}</span>
              <span className="chat-source-host">{hostOf(source.url)}</span>
              <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
            </a>
          </li>)}
      </ul>
      {web.length > VISIBLE_WEB && <button type="button" className="chat-sources-more" aria-expanded={showWeb} onClick={() => setShowWeb(value => !value)}>
        {showWeb ? "Show fewer web sources" : `${web.length - VISIBLE_WEB} more web sources`}
      </button>}
    </>}
    {records.length > 0 && <>
      <button type="button" className="chat-sources-more chat-record-sources" aria-expanded={showRecords} aria-controls={recordListId}
        onClick={() => setShowRecords(value => !value)}>
        <LibraryBig size={14} aria-hidden="true" />
        <span>{records.length} workspace {records.length === 1 ? "source" : "sources"}</span>
        <ChevronDown size={13} className="chat-source-chevron" aria-hidden="true" />
      </button>
      <ul id={recordListId} className="chat-sources-list" hidden={!showRecords}>
        {showRecords && records.map(source => <li key={`${source.type}:${source.id}`}>
          <button type="button" className="chat-source-chip" onClick={() => onSelect(source)}>
            <RecordIcon type={source.type} />
            <span>{referenceTitle(source.type, source.id, [source], state)}</span>
            <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
          </button>
        </li>)}
      </ul>
    </>}
  </div>;
}
