import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { BrainState } from "../../types";
import { getLocalDateString } from "../../utils/habitStreaks";
import { shiftDate } from "../../utils/repeat";
import { checkInFor, factorChoices, isRated, RATINGS, withCheckIn } from "../../utils/patterns/checkIns";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../patterns.css";

type Change = (update: (state: BrainState) => BrainState) => void;
const LEVELS = [1, 2, 3, 4, 5];

/** How the day felt, in a few taps. Every tap saves; there is nothing to submit. */
export function CheckIn({ state, onChange }: { state: BrainState; onChange: Change }) {
  const today = getLocalDateString(), yesterday = shiftDate(today, -1);
  const [date, setDate] = useState(today), [adding, setAdding] = useState(false), [text, setText] = useState("");
  const saved = checkInFor(state, date), on = new Set((saved?.factors || []).map(f => f.toLocaleLowerCase()));
  const save = (change: Parameters<typeof withCheckIn>[2]) => onChange(s => withCheckIn(s, date, change));
  const toggle = (factor: string) => save({ factors: on.has(factor.toLocaleLowerCase()) ? (saved?.factors || []).filter(f => f.toLocaleLowerCase() !== factor.toLocaleLowerCase()) : [...(saved?.factors || []), factor] });
  const add = () => { const f = text.trim(); if (f && !on.has(f.toLocaleLowerCase())) toggle(f); setText(""); setAdding(false); };
  return <div className="checkin">
    <div className="checkin-day" role="group" aria-label="Day">
      {[[today, "Today"], [yesterday, "Yesterday"]].map(([d, label]) => <button key={d} type="button" aria-pressed={date === d} onClick={() => setDate(d)}>{label}</button>)}
    </div>
    <div className="checkin-ratings">
      {RATINGS.map(r => <div key={r.key} className="checkin-rating" role="radiogroup" aria-label={`${r.label}, 1 ${r.low} to 5 ${r.high}`}>
        <span className="checkin-name">{r.label}</span><small>{r.low}</small>
        <span className="checkin-scale">{LEVELS.map(n => <button key={n} type="button" role="radio" aria-checked={saved?.[r.key] === n} aria-label={`${r.label} ${n} of 5`} onClick={() => save({ [r.key]: saved?.[r.key] === n ? undefined : n })}>{n}</button>)}</span>
        <small>{r.high}</small>
      </div>)}
    </div>
    <small className="checkin-key">1 is low, 5 is high</small>
    <div className="checkin-factors" role="group" aria-label="What was true that day">
      <span>Anything that might matter?</span>
      {factorChoices(state, today).map(f => <button key={f.toLocaleLowerCase()} type="button" aria-pressed={on.has(f.toLocaleLowerCase())} onClick={() => toggle(f)}>{f}</button>)}
      {adding ? <form onSubmit={e => { e.preventDefault(); add(); }}><input autoFocus value={text} maxLength={40} aria-label="Something else" placeholder="Something else" onChange={e => setText(e.target.value)} onBlur={add} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setText(""); setAdding(false); } }} /></form>
        : <button type="button" className="checkin-add" onClick={() => setAdding(true)}><Plus size={13} aria-hidden="true" />Your own</button>}
    </div>
  </div>;
}

/** Whether to ask: once the user keeps check-ins, or has an experiment that needs one, and today has none. */
export function wantsCheckIn(state: BrainState, today = getLocalDateString()): boolean {
  if (isRated(checkInFor(state, today))) return false;
  return !!state.checkIns?.length || !!state.experiments?.some(e => !e.stoppedOn && RATINGS.some(r => r.key === e.outcome) && e.startsOn <= today && shiftDate(e.startsOn, e.plan.length) >= today);
}

export function CheckInDialog({ state, onChange, onClose }: { state: BrainState; onChange: Change; onClose: () => void }) {
  return <DialogBackdrop onClose={onClose} label="Check in" className="ws-overlay">
    <div className="ws-dialog checkin-dialog">
      <div className="ws-dialog-heading"><div><h2>How was the day?</h2><p>Each tap is saved. Patterns uses these to find what helps.</p></div><button type="button" className="ws-icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <div className="ws-form-body"><CheckIn state={state} onChange={onChange} /></div>
      <div className="ws-dialog-actions"><button type="button" className="ws-button ws-primary" onClick={onClose}>Done</button></div>
    </div>
  </DialogBackdrop>;
}
