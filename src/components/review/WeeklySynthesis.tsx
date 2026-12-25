import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { BrainState } from "../../types";
import { draftSynthesis } from "../../services/studyAI";
import { MIN_WEEK_NOTES, synthesisNote, synthesisTitle, weekMaterial } from "../../utils/synthesis";
import { navigateToRecord } from "../../utils/recordNavigation";
import { MarkdownView } from "../MarkdownView";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../review.css";

/** Drafts what this week's notes add up to. The user picks the notes, reads the draft, and decides whether to keep it. */
export default function WeeklySynthesis({ state, onChange, onClose }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void; onClose: () => void }) {
  // The week's notes as they were when this opened, so the list doesn't shift while it is read.
  const [week] = useState(() => weekMaterial(state));
  const [leaveOut, setLeaveOut] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState("");
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const picked = week.notes.length - leaveOut.size;
  // Reading a draft shows titles; the links work once it is a note.
  const readable = useMemo(() => draft.replace(/\[\[knowledge:[^|\]]+\|([^\]]+)\]\]/g, "**$1**"), [draft]);

  const write = async () => {
    if (!state.openRouterKey) return setError("Connect an AI provider in Settings to write a synthesis.");
    const controller = request.current = new AbortController();
    setError(""); setDraft(""); setWriting(true);
    try {
      const text = await draftSynthesis(weekMaterial(state, week.to, leaveOut), state.openRouterKey, state.selectedModel, controller.signal, (soFar) => { if (!controller.signal.aborted) setDraft(soFar); });
      if (!controller.signal.aborted) setDraft(text);
    } catch (err) {
      if (!controller.signal.aborted) { setDraft(""); setError(err instanceof Error ? err.message : "Couldn't write it. Try again."); }
    } finally { if (request.current === controller) setWriting(false); }
  };
  const save = () => {
    const note = synthesisNote(draft, week, { id: `note-${crypto.randomUUID()}` });
    onChange((prev) => ({ ...prev, knowledgeItems: [note, ...prev.knowledgeItems] }));
    onClose();
    navigateToRecord("knowledge", note.id, note.title);
  };
  const close = () => { if (!draft || confirm("Close without saving this synthesis?")) onClose(); };

  return (
    <DialogBackdrop label="Weekly synthesis" onClose={close} className="ws-overlay">
      <div className="ws-dialog learn-dialog">
        <div className="ws-dialog-heading">
          <div><h2>{synthesisTitle(week.from, week.to)}</h2><p>{draft || writing ? "Check it against what you remember. You can edit it once it's a note." : "Finds the thread between your notes, links them to older ones, and points out what's still unclear."}</p></div>
          <button className="ws-icon-button" type="button" aria-label="Close" onClick={close}><X size={19} /></button>
        </div>
        <div className="ws-form-body">
          {draft ? <div className="synthesis-draft" aria-busy={writing}><MarkdownView content={readable} /></div>
            : writing ? <p className="learn-status" role="status"><Loader2 size={15} className="animate-spin" />Reading {picked} notes…</p>
            : <fieldset className="synthesis-notes"><legend>Notes from this week</legend>{week.notes.map((n) => (
              <label key={n.id}><input type="checkbox" checked={!leaveOut.has(n.id)} onChange={() => setLeaveOut((prev) => { const next = new Set(prev); if (!next.delete(n.id)) next.add(n.id); return next; })} /><span>{n.title}</span></label>
            ))}</fieldset>}
          {error && <p className="learn-error" role="alert">{error}</p>}
        </div>
        <div className="ws-dialog-actions">
          {draft && !writing ? <>
            <button type="button" className="ws-button ws-secondary" onClick={() => void write()}>Write it again</button>
            <button type="button" className="ws-button ws-primary" onClick={save}>Save as a note</button>
          </> : <>
            {picked < MIN_WEEK_NOTES && !writing && <span className="learn-hint">Pick at least {MIN_WEEK_NOTES} notes.</span>}
            <button type="button" className="ws-button ws-secondary" onClick={close}>Cancel</button>
            <button type="button" className="ws-button ws-primary" disabled={writing || picked < MIN_WEEK_NOTES} onClick={() => void write()}>{writing ? "Writing…" : "Write synthesis"}</button>
          </>}
        </div>
      </div>
    </DialogBackdrop>
  );
}
