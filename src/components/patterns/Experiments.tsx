import { useState } from "react";
import { Check, X } from "lucide-react";
import type { BrainState, Experiment } from "../../types";
import { formatGap, formatSignal, type Signal } from "../../utils/patterns/signals";
import { detectable, EXPERIMENT_WEEKS, lastDay, markDay, newExperiment, plannedFor, resultOf, STARTER_IDEAS, verdictText, type ExperimentIdea, type ExperimentResult, type Verdict } from "../../utils/patterns/experiments";
import { RATINGS } from "../../utils/patterns/checkIns";
import { getLocalDateString } from "../../utils/habitStreaks";
import { shiftDate } from "../../utils/repeat";
import { CustomDatePicker } from "../CustomDatePicker";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import { outcomeDomain, Sides } from "./DayDots";

type Change = (update: (state: BrainState) => BrainState) => void;
const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const VERDICTS: Record<Verdict, string> = { worked: "It made a difference", backfired: "It made things worse", no_difference: "No real difference", unclear: "Not clear", too_early: "" };
export const saveExperiment = (onChange: Change, next: Experiment) => onChange(s => ({ ...s, experiments: (s.experiments || []).map(e => e.id === next.id ? next : e) }));

/** The run of days: filled where the change was asked for, ringed today. */
function Days({ experiment: e, result, today }: { experiment: Experiment; result: ExperimentResult; today: string }) {
  return <ol className="pt-days" style={{ gridTemplateColumns: `repeat(${Math.min(14, result.days.length)}, 1fr)` }} aria-label={`${result.days.length} days, ${e.plan.replace(/0/g, "").length} with the change`}>
    {result.days.map(d => {
      const word = `${new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${d.skipped ? "left out" : d.future ? "still to come" : `${d.on ? "make the change" : "as usual"}${d.happened === undefined ? "" : d.happened ? ", done" : ", not done"}`}`;
      return <li key={d.date} title={word} aria-label={word} className={`${d.skipped ? "is-skipped" : d.future ? "is-future" : d.on ? "is-on" : "is-off"}${d.date === today ? " is-today" : ""}`}>{!d.future && !d.skipped && d.happened === d.on ? <Check size={11} strokeWidth={3} aria-hidden="true" /> : null}</li>;
    })}
  </ol>;
}

export function ExperimentCard({ experiment: e, signals, onChange, onDelete, onAsk }: { experiment: Experiment; signals: Signal[]; onChange: Change; onDelete: () => void; onAsk?: (text: string) => void }) {
  const today = getLocalDateString(), r = resultOf(e, signals, today), outcome = signals.find(s => s.id === e.outcome), planned = plannedFor(e, today), over = r.stage === "finished" || r.stage === "stopped";
  const said = e.done[today], known = r.days.find(d => d.date === today)?.happened, inRun = today >= e.startsOn && today <= lastDay(e) && !over;
  const mark = (change: Parameters<typeof markDay>[2]) => saveExperiment(onChange, markDay(e, today, change));
  return <article className={`pt-experiment is-${r.stage}`} data-record-id={e.id}>
    <header><h3>{e.title}</h3><small>{r.stage === "upcoming" ? `Starts ${day(e.startsOn)}` : r.stage === "running" ? `Day ${r.day} of ${r.days.length}` : r.stage === "stopped" ? `Ended early, ${day(e.stoppedOn!)}` : `${day(e.startsOn)} to ${day(lastDay(e))}`}</small></header>
    {inRun && <div className="pt-today">
      <p><span>{planned === undefined ? "Today is left out" : planned ? "Today, make the change" : "Today, no change"}</span>{planned !== undefined && <strong>{planned ? e.change : e.otherwise || "As usual"}</strong>}</p>
      {planned !== undefined && <div className="pt-did" role="group" aria-label="Did it happen today?">
        <button type="button" aria-pressed={(said ?? known) === true} onClick={() => mark({ done: said === true ? null : true })}>{planned ? "Did it" : "Did it anyway"}</button>
        <button type="button" aria-pressed={(said ?? known) === false} onClick={() => mark({ done: said === false ? null : false })}>{planned ? "Didn't" : "Left it"}</button>
      </div>}
    </div>}
    {over && <div className="pt-verdict"><strong>{VERDICTS[r.verdict]}</strong><p>{verdictText(e, r, outcome)}</p>
      {outcome && r.on !== undefined && r.off !== undefined && <Sides signal={{ ...outcome }} domain={outcomeDomain(outcome, [...outcome.values.values()], [r.on, r.off])} rows={[{ label: "With the change", value: r.on, days: r.onDays, main: true }, { label: "Without", value: r.off, days: r.offDays, main: false }]} />}</div>}
    <Days experiment={e} result={r} today={today} />
    <footer>
      <small>{over || r.stage === "upcoming" ? `The change: ${e.change}. Judged by ${e.outcomeLabel.toLocaleLowerCase()}.` : `Judged by ${e.outcomeLabel.toLocaleLowerCase()}${e.lag ? " the next day" : ""}. ${r.stage === "running" ? "The result comes at the end, so a lucky first week can't fool you." : ""}`}{over && r.followed !== undefined && r.followed < 0.7 ? ` The change was made on only ${Math.round(r.followed * 100)}% of its days, which hides some of any effect.` : ""}</small>
      <span>
        {inRun && <button type="button" className="pt-quiet" onClick={() => mark({ skipped: !e.skipped.includes(today) })}>{e.skipped.includes(today) ? "Count today" : "Leave today out"}</button>}
        {!over && <button type="button" className="pt-quiet" onClick={() => saveExperiment(onChange, { ...e, stoppedOn: today, updatedAt: new Date().toISOString() })}>End now</button>}
        {over && onAsk && r.verdict !== "too_early" && <button type="button" className="pt-quiet" onClick={() => onAsk(`My experiment “${e.title}” has ended. Use life_patterns to read its result, tell me what it does and doesn't show, and what I should do now.`)}>Ask Iris</button>}
        <button type="button" className="pt-quiet" onClick={onDelete}>Delete</button>
      </span>
    </footer>
  </article>;
}

/** Sets up an experiment. Says up front how big a difference it could show, before three weeks go into it. */
export function ExperimentDialog({ idea, signals, onSave, onClose }: { idea?: ExperimentIdea; signals: Signal[]; onSave: (e: Experiment) => void; onClose: () => void }) {
  const today = getLocalDateString();
  const [draft, setDraft] = useState<ExperimentIdea>(idea || { title: "", change: "", outcome: "energy", outcomeLabel: "Energy", lag: 0, weeks: 2 }), [startsOn, setStartsOn] = useState(shiftDate(today, 1)), [tried, setTried] = useState(false);
  const outcomes = [...RATINGS.map(r => ({ id: r.key as string, label: r.label as string })), ...signals.filter(s => s.outcome && !RATINGS.some(r => r.key === s.id)).map(s => ({ id: s.id, label: s.label }))];
  const outcome = signals.find(s => s.id === draft.outcome), night = outcome?.when === "night", least = detectable(outcome, draft.weeks), rated = RATINGS.some(r => r.key === draft.outcome);
  // Editing the change by hand means a tracked signal may no longer describe it.
  const set = (change: Partial<ExperimentIdea>) => setDraft(d => ({ ...d, ...change, ...(change.change !== undefined && change.change !== d.change ? { track: undefined } : {}) }));
  const save = () => {
    if (!draft.change.trim()) { setTried(true); return; }
    onSave(newExperiment({ ...draft, title: draft.title.trim() || `Does it change ${draft.outcomeLabel.toLocaleLowerCase()}?`, lag: night ? 1 : draft.lag }, startsOn < today ? today : startsOn));
  };
  return <DialogBackdrop onClose={onClose} label="New experiment" className="ws-overlay">
    <form className="ws-dialog pt-dialog" onSubmit={e => { e.preventDefault(); save(); }}>
      <div className="ws-dialog-heading"><div><h2>Test a change</h2><p>Each day you're told whether to make the change. Chance decides, and every weekday gets one of each, so the days with and without it can be compared fairly.</p></div><button type="button" className="ws-icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
      <div className="ws-form-body">
        {!idea && !draft.change && <div className="pt-ideas"><span>Good first ones</span>{STARTER_IDEAS.map(i => <button key={i.title} type="button" onClick={() => setDraft(i)}>{i.change}</button>)}</div>}
        <label>The change<input value={draft.change} maxLength={200} placeholder="Something you'll know you did, like “asleep by 11 PM”" aria-invalid={tried && !draft.change.trim()} onChange={e => set({ change: e.target.value })} /></label>
        {tried && !draft.change.trim() && <p className="ws-form-error" role="alert">Say what you'll change.</p>}
        <label>On the other days<input value={draft.otherwise || ""} maxLength={200} placeholder="As usual" onChange={e => set({ otherwise: e.target.value || undefined })} /></label>
        <div className="ws-form-grid">
          <label>Judge it by<select value={draft.outcome} onChange={e => { const o = outcomes.find(x => x.id === e.target.value)!; set({ outcome: o.id, outcomeLabel: o.label }); }}>{outcomes.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
          <label>It should show<select value={night ? "1" : String(draft.lag)} disabled={night} onChange={e => set({ lag: e.target.value === "1" ? 1 : 0 })}><option value="0">The same day</option><option value="1">{night ? "That night" : "The next day"}</option></select></label>
          <label>For<select value={draft.weeks} onChange={e => set({ weeks: Number(e.target.value) as 2 | 4 | 6 })}>{EXPERIMENT_WEEKS.map(w => <option key={w} value={w}>{w} weeks</option>)}</select></label>
          <div className="pt-field"><span>Starting</span><CustomDatePicker value={startsOn} onChange={d => setStartsOn(d && d >= today ? d : today)} placeholder="Choose a date" /></div>
        </div>
        <p className="pt-reach">{outcome && least ? <>In {draft.weeks} weeks this can show a difference of about <b>{formatGap(outcome, least)}</b> or more. {draft.weeks < 6 ? "A smaller one needs more weeks." : ""} Your {outcome.label.toLocaleLowerCase()} now averages {formatSignal(outcome, [...outcome.values.values()].reduce((a, b) => a + b, 0) / outcome.values.size)}.</> : <>There isn't enough {draft.outcomeLabel.toLocaleLowerCase()} recorded yet to say how small a difference this could show.</>}{rated ? ` It needs a ${draft.outcomeLabel.toLocaleLowerCase()} rating each day, from the check-in.` : ""}</p>
      </div>
      <div className="ws-dialog-actions"><button type="button" className="ws-button ws-secondary" onClick={onClose}>Cancel</button><button type="submit" className="ws-button ws-primary">Start</button></div>
    </form>
  </DialogBackdrop>;
}
