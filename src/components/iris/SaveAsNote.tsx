import { useEffect, useRef, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import type { BrainState, KnowledgeItem } from "../../types";
import { readFile, readLink } from "../../services/capture";
import { captureNote, linkIn, noteFromSource, type Captured } from "../../utils/captureText";
import { sessionFileBlob } from "../../utils/chatFiles";
import { navigateToRecord } from "../../utils/recordNavigation";
import type { ComposerDraft } from "../ChatComposer";

type Result = { id: string; title: string; detail: string };

/** With a link or a document in the message box: keeps everything it says as a note, word for word, without asking Iris. */
export function SaveAsNote({ draft, state, onSave }: { draft: ComposerDraft; state: BrainState; onSave: (note: KnowledgeItem) => void }) {
  const [reading, setReading] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Result[]>([]);
  const [duplicate, setDuplicate] = useState<KnowledgeItem | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const { text, files } = draft;
  const link = files.length ? null : linkIn(text);
  const source = files.map(f => f.id).join() || link?.url || "";
  // A new link or file starts over; clearing the box after saving keeps the result on screen.
  useEffect(() => { if (source) { setError(""); setDuplicate(null); setSaved([]); } }, [source]);
  const typing = !!text.trim();
  useEffect(() => { if (typing) setSaved([]); }, [typing]);

  const save = async (again = false) => {
    if (reading) return;
    if (link && !again) {
      const existing = noteFromSource(state.knowledgeItems, link.url);
      if (existing) { setDuplicate(existing); return; }
    }
    const controller = request.current = new AbortController();
    const progress = (message: string) => { if (!controller.signal.aborted) setReading(message); };
    const ai = { apiKey: state.openRouterKey, signal: controller.signal };
    setError(""); setDuplicate(null); setReading("Reading…");
    const results: Result[] = [];
    const keep = (captured: Captured) => {
      const note = captureNote(captured, { id: `note-${crypto.randomUUID()}`, comment: link ? link.comment : text.trim() });
      onSave(note);
      const words = captured.text.split(/\s+/).filter(Boolean).length;
      results.push({ id: note.id, title: note.title || note.subject, detail: note.source?.truncated ? "Very long, so only the first part was saved" : `${words.toLocaleString()} words saved` });
    };
    try {
      if (link) {
        const page = await readLink(link.url, controller.signal, progress, state.openRouterKey);
        if (controller.signal.aborted) return;
        keep(page);
      }
      for (const file of files) {
        progress(`Reading ${file.name}…`);
        const blob = sessionFileBlob(file.id);
        const read: Captured = blob ? await readFile(blob, progress, ai) : { title: file.name, text: file.text || "", kind: "file", file: file.name };
        if (controller.signal.aborted) return;
        keep(read);
      }
      draft.clear();
      setSaved(results);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "It couldn’t be read.");
    } finally { if (request.current === controller) setReading(""); }
  };

  if (reading) return <p className="iris-save" role="status"><Loader2 size={14} className="animate-spin" aria-hidden="true" /><span>{reading}</span></p>;
  if (duplicate) return <div className="iris-save" role="status"><span>You already saved this page.</span>
    <button type="button" onClick={() => navigateToRecord("knowledge", duplicate.id, duplicate.title, state)}>Open note</button>
    <button type="button" onClick={() => void save(true)}>Save again</button></div>;
  if (saved.length) return <>{saved.map(s => <div key={s.id} className="iris-save" role="status"><span><strong>{s.title}</strong> {s.detail}</span>
    <button type="button" onClick={() => navigateToRecord("knowledge", s.id, s.title)}>Open note</button></div>)}</>;
  if (!source) return null;
  return <div className="iris-save">
    {error && <span role="alert" className="is-error">{error}</span>}
    <button type="button" onClick={() => void save()}><FileText size={14} aria-hidden="true" />{error ? "Try again" : files.length > 1 ? `Save ${files.length} files as notes` : link ? "Save page as note" : "Save file as note"}</button>
  </div>;
}
