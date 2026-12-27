import { useCallback, useEffect, useRef, useState } from "react";
import { BookmarkCheck, X } from "lucide-react";
import type { KnowledgeItem } from "../types";
import { browserBridge } from "../services/browserAgent";
import { nativeBrowserLink } from "../services/browserLink";
import { readBrowserCapture, type BrowserCapture } from "../services/capture";
import { hasNativeApproval } from "../services/nativeApproval";
import { captureNote, noteFromSource } from "../utils/captureText";
import { navigateToRecord } from "../utils/recordNavigation";
import "../capture.css";

interface Notice { id: string; noteId: string; text: string; detail?: string }
/** Asks again this often, for the desktop app (which isn't told) and for saves another window took but didn't finish. */
const POLL_MS = 45_000;

/** Turns what the user saves with the browser extension into notes, and says so. */
export function BrowserCaptures({ notes, apiKey, onSave }: { notes: KnowledgeItem[]; apiKey?: string; onSave: (note: KnowledgeItem) => void }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const latest = useRef({ notes, onSave, apiKey });
  latest.current = { notes, onSave, apiKey };
  const busy = useRef(false);
  const again = useRef(false);

  const collect = useCallback(async (signal: AbortSignal) => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try {
      const link = hasNativeApproval() ? nativeBrowserLink() : browserBridge();
      if (!link || (await link.status()) !== "ready") return;
      const call = <T,>(request: Record<string, unknown> & { type: string }) => link.call<T>(request);
      for (let more = true; more && !signal.aborted;) {
        const batch = await call<{ items: BrowserCapture[]; more: boolean }>({ type: "captures" });
        for (const item of batch.items) {
          if (signal.aborted) return;
          const existing = item.kind === "selection" ? undefined : noteFromSource(latest.current.notes, item.url);
          let notice: Notice;
          if (existing) notice = { id: item.id, noteId: existing.id, text: existing.title || existing.subject, detail: "Already in your notes" };
          else {
            let detail = "Saved from your browser";
            let captured;
            try { captured = await readBrowserCapture(item, call, signal, latest.current.apiKey); }
            catch (error) {
              if (signal.aborted) return; // Offered again to the next window, or after a minute.
              // Never lose what the user saved: keep the link and say why the text is missing.
              captured = { title: item.title, text: "", kind: "web" as const, url: item.url };
              detail = `Saved the link only. ${error instanceof Error ? error.message : "The page couldn't be read."}`;
            }
            // The ID comes from the save itself, so picking it up twice can't make two notes.
            const note = captureNote(captured, { id: `note-saved-${item.id}` });
            if (note.source?.truncated) detail = "Saved the first part; the page is very long";
            latest.current.onSave(note);
            notice = { id: item.id, noteId: note.id, text: note.title || note.subject, detail };
          }
          setNotices((prev) => [...prev.filter((n) => n.id !== notice.id), notice].slice(-3));
          await call({ type: "captures_done", ids: [item.id] });
        }
        more = batch.more && batch.items.length > 0;
      }
    } catch { /* The extension went away or was reloaded. What was saved is still there and comes with the next check. */ }
    finally {
      busy.current = false;
      if (again.current && !signal.aborted) { again.current = false; void collect(signal); }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const check = () => { if (!document.hidden) void collect(controller.signal); };
    const bridge = hasNativeApproval() ? null : browserBridge();
    // Told by the extension: pick it up even while this tab is in the background.
    const told = () => void collect(controller.signal);
    if (bridge) bridge.onCaptures = told;
    void collect(controller.signal);
    const timer = window.setInterval(check, POLL_MS);
    window.addEventListener("focus", check);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", check); if (bridge?.onCaptures === told) bridge.onCaptures = null; };
  }, [collect]);
  const last = notices[notices.length - 1]?.id;
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setNotices([]), 9000);
    return () => clearTimeout(timer);
  }, [last]);

  if (!notices.length) return null;
  return <div className="capture-notices" role="status" data-iris-untrusted>
    {notices.map((n) => <div key={n.id} className="capture-notice">
      <BookmarkCheck size={16} aria-hidden="true" />
      <span><strong>{n.text}</strong><small>{n.detail}</small></span>
      <button type="button" onClick={() => { setNotices([]); navigateToRecord("knowledge", n.noteId, n.text); }}>Open</button>
      <button type="button" aria-label="Dismiss" onClick={() => setNotices((prev) => prev.filter((x) => x.id !== n.id))}><X size={14} /></button>
    </div>)}
  </div>;
}
