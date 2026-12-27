import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Loader2, Mail, X } from "lucide-react";
import type { BrainState, EmailSuggestion } from "../../types";
import { checkEmail } from "../../services/emailTasks";
import { googleStatus, serverFeatures } from "../../services/serverApi";
import { acceptSuggestion, checkDue, groupFor, inboxOf, mailLink, withInbox } from "../../utils/emailInbox";
import { formatTime } from "../../utils/events";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../review.css";

type Change = (update: (state: BrainState) => BrainState) => void;
let gmail: Promise<boolean> | undefined;
/** Whether Gmail is connected, asked once per visit. */
const gmailConnected = () => (gmail ??= serverFeatures().then(async (f) => f.google && !!(await googleStatus()).gmail).catch(() => { gmail = undefined; return false; }));

/** Checks new mail once it is turned on in Settings, and offers what it asks of the user, to add or drop. */
export function EmailSuggestions({ state, onChange }: { state: BrainState; onChange: Change }) {
  const [connected, setConnected] = useState(false);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const inbox = inboxOf(state), latest = useRef(state), running = useRef(false), request = useRef<AbortController | null>(null), failedAt = useRef(0);
  latest.current = state;
  useEffect(() => { let live = true; void gmailConnected().then((yes) => { if (live) setConnected(yes); }); return () => { live = false; request.current?.abort(); }; }, []);

  const check = useCallback(async () => {
    if (running.current || !latest.current.openRouterKey) return;
    running.current = true;
    const controller = request.current = new AbortController();
    setChecking(true); setError("");
    try {
      const found = await checkEmail(latest.current, controller.signal);
      if (!controller.signal.aborted) onChange((prev) => withInbox(prev, (i) => i.on ? { ...i, checkedAt: new Date().toISOString(), seen: [...new Set([...i.seen, ...found.seen])],
        suggestions: [...i.suggestions, ...found.suggestions.filter((s) => !i.suggestions.some((x) => x.id === s.id) && !i.seen.includes(s.emailId))] } : i));
    } catch (e) { failedAt.current = Date.now(); if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Your email couldn't be checked."); }
    finally { running.current = false; if (request.current === controller) setChecking(false); }
  }, [onChange]);
  const due = checkDue(inbox);
  useEffect(() => { if (connected && due && Date.now() - failedAt.current > 10 * 60_000) void check(); }, [connected, due, check]);

  const count = inbox?.suggestions.length || 0;
  // Turned on in Settings, where what it reads is explained. Here it only speaks up when there is something to look at.
  if (!open && (!inbox?.on || (!count && !error))) return null;
  return <>
    <button type="button" onClick={() => setOpen(true)} title={count ? inbox!.suggestions.map((s) => s.title).join(", ") : error}>
      <Mail size={15} aria-hidden="true" /><span>{count ? `${count} from email` : "Email not checked"}</span></button>
    {open && <Dialog state={state} onChange={onChange} checking={checking} error={error} onCheck={() => void check()} onClose={() => setOpen(false)} />}
  </>;
}

function Dialog({ state, onChange, checking, error, onCheck, onClose }: { state: BrainState; onChange: Change; checking: boolean; error: string; onCheck: () => void; onClose: () => void }) {
  const inbox = inboxOf(state), suggestions = inbox?.suggestions || [];
  const [edits, setEdits] = useState<Record<string, Partial<EmailSuggestion>>>({});
  const edited = (s: EmailSuggestion): EmailSuggestion => { const e = { ...s, ...edits[s.id] }; return { ...e, title: e.title.trim() || s.title, date: e.date || undefined }; };
  const drop = (id: string) => onChange((prev) => withInbox(prev, (i) => ({ ...i, suggestions: i.suggestions.filter((s) => s.id !== id) })));
  const add = (s: EmailSuggestion) => onChange((prev) => acceptSuggestion(prev, edited(s), groupFor(prev, s)));
  const stop = () => { onChange((prev) => withInbox(prev, (i) => ({ ...i, on: false, suggestions: [] }))); onClose(); };
  return <DialogBackdrop label="From your email" onClose={onClose} className="ws-overlay">
    <div className="ws-dialog learn-dialog" data-iris-untrusted>
      <div className="ws-dialog-heading">
        <div><h2>From your email</h2>
          <p>Nothing is added until you add it. Your email itself is never changed.</p></div>
        <button className="ws-icon-button" type="button" aria-label="Close" onClick={onClose}><X size={19} /></button>
      </div>
      <div className="ws-form-body">
          {suggestions.map((s) => { const e = { ...s, ...edits[s.id] }, set = (change: Partial<EmailSuggestion>) => setEdits((prev) => ({ ...prev, [s.id]: { ...prev[s.id], ...change } })); return <article key={s.id} className="email-item">
            <input aria-label="Title" value={e.title} maxLength={160} onChange={(x) => set({ title: x.target.value })} />
            <blockquote>{s.quote}</blockquote>
            <a href={mailLink(s)} target="_blank" rel="noopener noreferrer">{s.from}: {s.subject || "(no subject)"}<ArrowUpRight size={12} aria-hidden="true" /></a>
            <div><label>{s.kind === "event" ? "On" : "Due"}<input type="date" required={s.kind === "event"} value={e.date || ""} onChange={(x) => set({ date: x.target.value, ...(x.target.value ? {} : { startTime: undefined, endTime: undefined }) })} /></label>
              {e.startTime && <span>{formatTime(e.startTime)}{e.endTime ? `–${formatTime(e.endTime)}` : ""}</span>}
              <span className="email-choices"><button type="button" className="ws-button ws-secondary" onClick={() => drop(s.id)}>Not needed</button>
              <button type="button" className="ws-button ws-primary" disabled={s.kind === "event" && !e.date} onClick={() => add(s)}>Add {s.kind}</button></span></div>
          </article>; })}
          {!suggestions.length && !checking && !error && <p className="learn-status">Nothing in your recent email needs you.</p>}
          {checking && <p className="learn-status" role="status"><Loader2 size={15} className="animate-spin" />Reading new email…</p>}
          {error && <p className="learn-error" role="alert">{error}</p>}
      </div>
      <div className="ws-dialog-actions">
        <button type="button" className="ws-button ws-secondary email-off" onClick={stop}>Stop checking email</button>
        <button type="button" className="ws-button ws-secondary" disabled={checking} onClick={onCheck}>Check now</button>
      </div>
    </div>
  </DialogBackdrop>;
}
