import { useEffect, useRef, useState } from "react";
import { FolderInput, X } from "lucide-react";
import type { BrainState, KnowledgeItem } from "../types";
import { suggestFiling } from "../services/filingAI";
import { applyFiling, folderExists, folderLabel, hasSuggestion, isNoteOpen, noteToFile, undoFiling } from "../utils/noteFiling";
import { navigateToRecord } from "../utils/recordNavigation";
import "../capture.css";

const CHECK_MS = 20_000, RETRY_MS = 10 * 60_000;

/** Files new notes in the background, one at a time, and says where each one went, with a way back. */
export function NoteFiler({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [filed, setFiled] = useState<{ id: string; title: string; detail: string; before: Pick<KnowledgeItem, "folderId" | "tags"> } | null>(null);
  const latest = useRef(state);
  latest.current = state;
  const busy = useRef(false), pausedUntil = useRef(0), tried = useRef(new Set<string>());
  const mode = state.preferences?.noteFiling || "auto";
  const newest = state.knowledgeItems[0]?.id;

  useEffect(() => {
    if (mode === "off") return;
    const controller = new AbortController();
    const check = async () => {
      if (busy.current || document.hidden || Date.now() < pausedUntil.current) return;
      const note = noteToFile(latest.current, Date.now(), tried.current);
      if (!note) return;
      busy.current = true;
      tried.current.add(note.id);
      try {
        const filing = await suggestFiling(latest.current, note, latest.current.openRouterKey, { signal: controller.signal });
        const now = latest.current.knowledgeItems.find((n) => n.id === note.id);
        // Changed, opened, filed or deleted meanwhile: leave it, and look again later.
        if (controller.signal.aborted || !now) return;
        if (now.filing || isNoteOpen(note.id) || now.content !== note.content || folderExists(latest.current, now.folderId)) { if (!now.filing) tried.current.delete(note.id); return; }
        const automatic = mode === "auto" && !latest.current.preferences?.askBeforeChanges && (!!filing.folderId || filing.tags.length > 0);
        onChange((prev) => automatic ? applyFiling(prev, note.id, filing) : { ...prev, knowledgeItems: prev.knowledgeItems.map((n) => (n.id === note.id && !n.filing ? { ...n, filing } : n)) });
        const clash = filing.related.find((r) => r.kind === "contradicts" || r.kind === "repeats"), other = clash && latest.current.knowledgeItems.find((n) => n.id === clash.id);
        const where = [filing.folderId && folderLabel(latest.current, filing.folderId), filing.tags.map((t) => `#${t}`).join(" ")].filter(Boolean).join(", ");
        if (automatic || (hasSuggestion(filing) && other)) setFiled({ id: note.id, title: note.title || note.subject, before: { folderId: note.folderId, tags: note.tags },
          detail: [automatic && (filing.folderId ? `Filed in ${where}` : `Tagged ${where}`), other && `${clash!.kind === "contradicts" ? "Disagrees with" : "Repeats"} "${other.title || other.subject}"`].filter(Boolean).join(". ") });
      } catch { tried.current.delete(note.id); pausedUntil.current = Date.now() + RETRY_MS; /* No connection or the provider is busy. */ }
      finally { busy.current = false; }
    };
    // A saved page is filed right away; a note being written waits until it has settled.
    const soon = setTimeout(() => void check(), 1500), timer = setInterval(() => void check(), CHECK_MS);
    return () => { controller.abort(); clearTimeout(soon); clearInterval(timer); };
  }, [mode, newest, onChange]);
  useEffect(() => {
    if (!filed) return;
    const timer = setTimeout(() => setFiled(null), 12_000);
    return () => clearTimeout(timer);
  }, [filed]);

  if (!filed) return null;
  const applied = state.knowledgeItems.find((n) => n.id === filed.id)?.filing?.status === "applied";
  return <div className="capture-notices is-filing" role="status"><div className="capture-notice">
    <FolderInput size={16} aria-hidden="true" />
    <span><strong>{filed.title}</strong><small>{filed.detail}</small></span>
    <button type="button" onClick={() => { setFiled(null); navigateToRecord("knowledge", filed.id, filed.title); }}>Open</button>
    {applied && <button type="button" onClick={() => { onChange((prev) => undoFiling(prev, filed.id, filed.before)); setFiled(null); }}>Undo</button>}
    <button type="button" aria-label="Dismiss" onClick={() => setFiled(null)}><X size={14} /></button>
  </div></div>;
}
