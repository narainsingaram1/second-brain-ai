import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { BrainState, Experiment } from "../../types";
import { getLocalDateString } from "../../utils/habitStreaks";
import { checkInFor, isRated, RATINGS } from "../../utils/patterns/checkIns";
import { findPatterns, MIN_DAYS, WEEKDAY_NAMES, type Rhythm } from "../../utils/patterns/engine";
import { stageOf, type ExperimentIdea } from "../../utils/patterns/experiments";
import { sampleLife } from "../../utils/patterns/sample";
import { AREAS, formatSignal, type SignalArea } from "../../utils/patterns/signals";
import { PageHeading } from "../workspace/PageHeading";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import { CheckIn } from "./CheckIn";
import { ExperimentCard, ExperimentDialog } from "./Experiments";
import { FindingRow } from "./FindingRow";
import "../../patterns.css";

type Change = (update: (state: BrainState) => BrainState) => void;
const ORDER: Record<string, number> = { running: 0, upcoming: 1, finished: 2, stopped: 3 };

/** What goes with what across the user's days, and a way to find out whether it is real. */
export function PatternsView({ state: mine, onChange, onSend }: { state: BrainState; onChange: Change; onSend?: (text: string) => void }) {
  const today = getLocalDateString(), [example, setExample] = useState(false);
  const sample = useMemo(() => example ? { ...mine, ...sampleLife(today) } : null, [example, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = sample || mine, p = useMemo(() => findPatterns(state, today), [state, today]);
  const [about, setAbout] = useState("all"), [editing, setEditing] = useState(() => !isRated(checkInFor(mine, today))), [testing, setTesting] = useState<ExperimentIdea | "blank" | null>(null), [removing, setRemoving] = useState<Experiment | null>(null), [all, setAll] = useState(false);
  const check = checkInFor(state, today), rated = isRated(check), change: Change = example ? () => {} : onChange;
  const outcomes = [...new Map([...p.findings, ...p.hints].map(f => [f.outcome.id, f.outcome])).values()], on = outcomes.some(o => o.id === about) ? about : "all";
  const findings = p.findings.filter(f => on === "all" || f.outcome.id === on), hints = p.hints.filter(f => on === "all" || f.outcome.id === on), shown = all ? findings : findings.slice(0, 6);
  const experiments = [...(state.experiments || [])].sort((a, b) => ORDER[stageOf(a, today)] - ORDER[stageOf(b, today)] || b.startsOn.localeCompare(a.startsOn));
  const hidden = Object.keys(state.preferences?.hiddenPatterns || {}).length, closest = [...p.coverage].filter(c => c.outcome).sort((a, b) => b.days - a.days)[0], most = closest?.days || 0, any = p.findings.length + p.hints.length > 0;
  const hide = (id: string) => change(s => ({ ...s, preferences: { ...s.preferences, hiddenPatterns: { ...s.preferences?.hiddenPatterns, [id]: today } } }));
  const ask = example ? undefined : onSend, test = example ? undefined : (idea: ExperimentIdea) => setTesting(idea);
  const row = (f: typeof findings[number]) => <FindingRow key={f.id} finding={f} signals={p.signals} onTest={test} onAsk={ask} onHide={example ? undefined : () => hide(f.id)} />;

  return <section className="patterns" aria-label="Patterns">
    <PageHeading title="Patterns" description="What goes with what across your days, and a fair way to test it.">
      {!example && <button type="button" className="workspace-primary" onClick={() => setTesting("blank")}><Plus size={16} strokeWidth={1.5} />Test a change</button>}
    </PageHeading>
    {example && <div className="pt-example" role="status"><p>This is a made-up person, not you. Nothing here is saved.</p><button type="button" className="ws-button ws-secondary" onClick={() => setExample(false)}>Back to mine</button></div>}

    {!example && <section className="pt-section pt-check" aria-label="Check in">
      {rated && !editing ? <div className="pt-checked"><p><span>Today</span>{RATINGS.filter(r => check![r.key]).map(r => <span key={r.key}>{r.label} <b>{check![r.key]}</b></span>)}{check!.factors.map(f => <span key={f}>{f}</span>)}</p><button type="button" className="pt-quiet" onClick={() => setEditing(true)}>Edit</button></div>
        : <><h2>How was the day?</h2><CheckIn state={mine} onChange={onChange} />{rated && <button type="button" className="ws-button ws-secondary pt-done" onClick={() => setEditing(false)}>Done</button>}</>}
    </section>}

    {any ? <section className="pt-section" aria-labelledby="pt-found">
      <div className="pt-bar"><h2 id="pt-found">{p.findings.length ? "What goes together" : "Nothing certain yet"}</h2>
        {outcomes.length > 1 && <div className="pt-filter" role="group" aria-label="Show patterns about">{[{ id: "all", label: "Everything" }, ...outcomes].map(o => <button key={o.id} type="button" aria-pressed={on === o.id} onClick={() => setAbout(o.id)}>{o.label}</button>)}</div>}</div>
      {shown.length > 0 && <ul className="pt-findings">{shown.map(row)}</ul>}
      {findings.length > shown.length && <button type="button" className="pt-quiet pt-all" onClick={() => setAll(true)}>Show {findings.length - shown.length} more</button>}
      {hints.length > 0 && <div className="pt-hints"><h3>Worth testing</h3><p>These could be luck. {p.compared} pairs were compared, and chance alone can turn up as many as {p.byLuck} like them. An experiment settles it.</p><ul className="pt-findings">{hints.map(row)}</ul></div>}
      <p className="pt-foot">Things that go together, not proof that one causes the other.{hidden > 0 && !example && <> <button type="button" className="pt-link" onClick={() => change(s => { const { hiddenPatterns: _h, ...rest } = s.preferences || {}; return { ...s, preferences: rest }; })}>Show {hidden} hidden</button></>}</p>
    </section> : <section className="pt-section pt-empty"><h2>{most >= MIN_DAYS ? "No clear patterns" : "Patterns need about three weeks"}</h2>
      <p>{most >= MIN_DAYS ? `${p.compared} pairs were compared and none stood out from ordinary day-to-day change. That is an answer too. Testing a change directly can show smaller effects.` : `Check in each day, and what helps your energy, focus, mood and sleep will show here. ${most ? `Closest so far: ${closest.signal.label.toLocaleLowerCase()}, with ${most} of ${MIN_DAYS} days.` : "Tasks, habits, sleep and workouts you already track count too."}`}</p>
      <button type="button" className="ws-button ws-secondary" onClick={() => setExample(true)}>See an example</button></section>}

    {experiments.length > 0 && <section className="pt-section" aria-labelledby="pt-tests"><h2 id="pt-tests">Experiments</h2>
      <div className="pt-experiments">{experiments.map(e => <ExperimentCard key={e.id} experiment={e} signals={p.signals} onChange={change} onDelete={() => { if (!example) setRemoving(e); }} onAsk={ask} />)}</div></section>}

    {(p.changes.length > 0 || p.rhythms.length > 0) && <div className="pt-pair">
      {p.changes.length > 0 && <section className="pt-section" aria-labelledby="pt-lately"><h2 id="pt-lately">Different lately</h2><p className="pt-sub">The last two weeks against the eight before.</p>
        <ul className="pt-lately">{p.changes.map(c => <li key={c.signal.id}><span>{c.signal.label}</span><b>{formatSignal(c.signal, c.recent)}</b><small>{c.better === undefined ? "" : c.better ? "Better than " : "Worse than "}{c.better === undefined ? "was " : ""}{formatSignal(c.signal, c.before)}</small></li>)}</ul></section>}
      {p.rhythms.length > 0 && <section className="pt-section" aria-labelledby="pt-week"><h2 id="pt-week">Your week</h2><p className="pt-sub">Only where weekdays reliably differ.</p>{p.rhythms.map(r => <Week key={r.signal.id} rhythm={r} />)}</section>}
    </div>}

    <Known p={p} />
    {testing && <ExperimentDialog idea={testing === "blank" ? undefined : testing} signals={p.signals} onClose={() => setTesting(null)} onSave={e => { onChange(s => ({ ...s, experiments: [...(s.experiments || []), e] })); setTesting(null); }} />}
    {removing && <DialogBackdrop onClose={() => setRemoving(null)} label={`Delete ${removing.title}`} className="ws-overlay"><div className="ws-dialog pt-confirm"><h2>Delete “{removing.title}”?</h2><p>It stays in Recently deleted on this device for 30 days.</p>
      <div className="ws-dialog-actions"><button type="button" className="ws-button ws-secondary" autoFocus onClick={() => setRemoving(null)}>Keep it</button><button type="button" className="ws-button pt-danger" onClick={() => { onChange(s => ({ ...s, experiments: (s.experiments || []).filter(e => e.id !== removing.id) })); setRemoving(null); }}>Delete</button></div></div></DialogBackdrop>}
  </section>;
}

function Week({ rhythm: r }: { rhythm: Rhythm }) {
  const values = r.byDay.filter((v): v is number => v !== undefined), clocked = r.signal.kind === "rating", lo = clocked ? 1 : 0, hi = clocked ? 5 : Math.max(...values);
  // Monday first, the way a week is lived.
  return <div className="pt-week"><p><span>{r.signal.label}</span> {r.signal.better === "down" ? "lowest" : "best"} on {WEEKDAY_NAMES[r.best.weekday]}s, {formatSignal(r.signal, r.best.value)}</p>
    <ol>{[1, 2, 3, 4, 5, 6, 0].map(d => { const v = r.byDay[d], text = `${WEEKDAY_NAMES[d]}: ${v === undefined ? "not enough days" : formatSignal(r.signal, v)}`; return <li key={d} title={text} aria-label={text} className={d === r.best.weekday ? "is-best" : undefined}><i style={{ height: `${v === undefined ? 0 : Math.max(3, (v - lo) / (hi - lo || 1) * 100)}%` }} /><span aria-hidden="true">{WEEKDAY_NAMES[d][0]}</span></li>; })}</ol></div>;
}

/** What there is to go on, so a missing pattern can be told from a missing record. */
function Known({ p }: { p: ReturnType<typeof findPatterns> }) {
  const areas = (Object.keys(AREAS) as SignalArea[]).map(a => ({ a, items: p.coverage.filter(c => c.signal.area === a).sort((x, y) => y.days - x.days) })).filter(g => g.items.length);
  const without = RATINGS.filter(r => !p.coverage.some(c => c.signal.id === r.key));
  return <details className="pt-section pt-known"><summary>What this is based on</summary>
    <p className="pt-sub">Each needs {MIN_DAYS} days before it is compared with anything.{without.length ? ` ${without.map(r => r.label).join(", ")} ${without.length === 1 ? "has" : "have"} never been rated.` : ""}</p>
    <div>{areas.map(({ a, items }) => <section key={a}><h3>{AREAS[a]}</h3><ul>{items.map(c => <li key={c.signal.id} className={c.days >= c.needed ? "is-enough" : undefined}><span>{c.signal.label}</span><small>{c.days >= c.needed ? `${c.days} days` : `${c.days} of ${c.needed} days`}</small></li>)}</ul></section>)}</div>
  </details>;
}
