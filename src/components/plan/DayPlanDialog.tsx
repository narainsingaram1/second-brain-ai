import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CalendarDays, Check, Dumbbell, Flame, GraduationCap, ListTodo, Loader2, Pin, RotateCw, Settings2, Utensils, X } from "lucide-react";
import type { BrainState, PlanBlockKind, PlanningSettings } from "../../types";
import { estimateTasks, readPlanRequest } from "../../services/planAI";
import { buildDay, isDone, liveBlocks, minutesLeft, pinBlock, planDay, planDrift, planningOf, savedPlan, toMinutes, tomorrowOf, withPlan, type LiveBlock, type PlanRequest } from "../../utils/dayPlan";
import { formatTime } from "../../utils/events";
import { getLocalDateString, syncHabitStreaks } from "../../utils/habitStreaks";
import { navigateToRecord } from "../../utils/recordNavigation";
import { minutesLabel, rollRepeats } from "../../utils/repeat";
import { setTaskStatus } from "../../utils/taskState";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import { useGoogleDay } from "./useGoogleDay";
import "../../plan.css";

const ICONS: Record<PlanBlockKind, typeof Check> = { class: GraduationCap, event: CalendarDays, task: ListTodo, habit: Flame, workout: Dumbbell, review: BookOpen, meal: Utensils, custom: Pin };
const LENGTHS = [10, 15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240];
const idOf = (ref: string) => ref.slice(ref.indexOf(":") + 1);
const length = (b: { start: string; end: string }) => toMinutes(b.end) - toMinutes(b.start);
const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

/** The day as a timeline. Opens already planned; every change re-fits the rest around it. */
export default function DayPlanDialog({ state, onChange, onClose }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void; onClose: () => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  const today = getLocalDateString(now);
  const [date, setDate] = useState(today);
  const google = useGoogleDay(date, true);
  const [picked, setPicked] = useState("");
  const [setup, setSetup] = useState(false);
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState<"" | "ask" | "estimate">("");
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const request = useRef<AbortController | null>(null), latest = useRef(state);
  latest.current = state;
  useEffect(() => () => request.current?.abort(), []);

  const plan = savedPlan(state, date), known = google.status !== "loading";
  /** Plans on the newest data and saves it. What the user already chose for the day is kept. */
  const replan = (change: Partial<PlanRequest> = {}, before: (s: BrainState) => BrainState = (s) => s) => onChange((prev) => {
    const next = before(prev);
    return withPlan(next, date, planDay(next, { date, now: new Date(), busy: google.events, ...change }, savedPlan(next, date)));
  });
  // The first look plans the day right away: there is nothing to fill in first.
  useEffect(() => { if (!plan && known) replan(); }, [plan, known, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const blocks = useMemo(() => (plan ? liveBlocks(state, plan, google.events, now) : []), [state, plan, google.events, now]);
  // What doesn't fit is worked out live, so it is right after anything changes.
  const rest = useMemo(() => {
    if (!plan) return { unplaced: [], allDay: [] };
    const fresh = buildDay(state, { date, now, busy: google.events, pins: plan.blocks.filter((b) => b.kind !== "class" && b.kind !== "event" && (date > today || toMinutes(b.end) > now.getHours() * 60 + now.getMinutes())), skip: plan.skip, first: plan.first, start: plan.start, end: plan.end });
    return { unplaced: fresh.unplaced, allDay: fresh.allDay };
  }, [state, plan, date, today, google.events, now]);
  const drift = planDrift(blocks), needsNew = drift.slipped.length + drift.clashes.length;
  const working = [...new Set(blocks.filter((b) => b.kind === "task" && !b.done).map((b) => idOf(b.ref)))].map((id) => state.tasks.find((t) => t.id === id)!).filter(Boolean);
  const guessed = working.filter((t) => !t.estimate), taskMinutes = blocks.filter((b) => b.kind === "task").reduce((n, b) => n + length(b), 0);
  const noTimes = (state.study?.courses || []).filter((c) => !c.meetings?.length && (!c.endsOn || c.endsOn >= today));

  const finish = (b: LiveBlock) => {
    const id = idOf(b.ref);
    onChange((prev) => b.kind === "task" ? { ...prev, tasks: rollRepeats(prev.tasks.map((t) => (t.id === id ? setTaskStatus(t, isDone(t) ? "not_started" : "completed") : t))) }
      : { ...prev, habits: prev.habits.map((h) => { if (h.id !== id) return h; const history = { ...h.history }; if (history[date]) delete history[date]; else history[date] = true; return syncHabitStreaks({ ...h, history }); }) });
  };
  const place = (b: LiveBlock, start: string, minutes: number) => {
    if (!/^\d\d:\d\d$/.test(start)) return;
    setPicked("");
    replan({ pins: [{ ...pinBlock(state, date, { ref: b.ref, title: b.title, start, minutes }) }] });
  };
  const run = async (kind: "ask" | "estimate", work: (signal: AbortSignal) => Promise<string>) => {
    if (busy) return;
    if (!state.openRouterKey) return setMessage({ text: "Connect an AI provider in Settings to use this.", bad: true });
    const controller = request.current = new AbortController();
    setBusy(kind); setMessage(null);
    try { const text = await work(controller.signal); if (!controller.signal.aborted) setMessage({ text }); }
    catch (error) { if (!controller.signal.aborted) setMessage({ text: error instanceof Error ? error.message : "That didn't work. Try again.", bad: true }); }
    finally { if (request.current === controller) setBusy(""); }
  };
  const send = (event: React.FormEvent) => {
    event.preventDefault();
    const text = ask.trim();
    if (text) void run("ask", async (signal) => {
      const { reply, pins, ...change } = await readPlanRequest(text, latest.current, blocks, { date, now: date === today ? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` : "the day before" }, state.openRouterKey, state.selectedModel, signal);
      if (signal.aborted) return "";
      const changed = pins.length || change.skip?.length || change.first?.length || change.start || change.end;
      if (changed) { replan({ ...change, pins: pins.map((p) => pinBlock(latest.current, date, p)) }); setAsk(""); }
      return reply;
    });
  };
  const estimate = () => void run("estimate", async (signal) => {
    const found = await estimateTasks(guessed, latest.current.tasks, state.openRouterKey, signal);
    if (signal.aborted) return "";
    if (!found.size) throw new Error("No estimates came back. Try again.");
    // A time the user set while this ran wins.
    replan({}, (s) => ({ ...s, tasks: s.tasks.map((t) => (found.has(t.id) && !t.estimate ? { ...t, estimate: found.get(t.id) } : t)) }));
    return `Estimated ${found.size} ${found.size === 1 ? "task" : "tasks"} and fitted the day again.`;
  });
  const settings = planningOf(state);
  const change = (patch: Partial<PlanningSettings>) => replan({}, (s) => ({ ...s, preferences: { ...s.preferences, planning: { ...planningOf(s), ...patch } } }));

  const minute = now.getHours() * 60 + now.getMinutes();
  const nowAt = date === today ? blocks.findIndex((b) => toMinutes(b.end) > minute) : -1;
  return (
    <DialogBackdrop label="Plan my day" onClose={onClose} className="ws-overlay">
      <div className="ws-dialog plan-dialog">
        <div className="ws-dialog-heading">
          <div><h2>{dayLabel(date)}</h2>
            <p>{!known ? "Checking your calendar…" : `${taskMinutes ? `${minutesLabel(taskMinutes)} of tasks` : "No tasks planned"}${google.status === "ready" ? " around your classes and calendars" : " around your classes and events"}`}</p></div>
          <button className="ws-icon-button" type="button" aria-label="Planning settings" aria-expanded={setup} onClick={() => setSetup(!setup)}><Settings2 size={18} /></button>
          <button className="ws-icon-button" type="button" aria-label="Close" onClick={onClose}><X size={19} /></button>
        </div>
        <div className="plan-bar">
          <div className="segmented" role="group" aria-label="Day">
            {([[today, "Today"], [tomorrowOf(today), "Tomorrow"]] as const).map(([d, label]) => <button key={label} type="button" aria-pressed={date === d} onClick={() => { setDate(d); setPicked(""); setMessage(null); }}>{label}</button>)}
          </div>
          <button type="button" className="ws-button ws-secondary" disabled={!known} onClick={() => replan()}><RotateCw size={14} />Plan again</button>
        </div>
        <div className="ws-form-body plan-body">
          {setup && <fieldset className="plan-setup"><legend className="sr-only">Planning settings</legend>
            <label>Start<input type="time" value={settings.start} onChange={(e) => e.target.value && change({ start: e.target.value })} /></label>
            <label>End<input type="time" value={settings.end} onChange={(e) => e.target.value && change({ end: e.target.value })} /></label>
            <label>Best focus<select value={settings.peak} onChange={(e) => change({ peak: e.target.value as PlanningSettings["peak"] })}><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select></label>
            <label>Longest stretch<select value={settings.focus} onChange={(e) => change({ focus: Number(e.target.value) })}>{[...new Set([25, 45, 60, 90, 120, settings.focus])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{minutesLabel(n)}</option>)}</select></label>
            <label>Most task time<select value={settings.maxWork} onChange={(e) => change({ maxWork: Number(e.target.value) })}>{[...new Set([120, 180, 240, 300, 360, 480, 600, settings.maxWork])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{minutesLabel(n)}</option>)}</select></label>
            <label>Time around classes<select value={settings.buffer} onChange={(e) => change({ buffer: Number(e.target.value) })}>{[...new Set([0, 5, 10, 15, 20, 30, settings.buffer])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n ? minutesLabel(n) : "None"}</option>)}</select></label>
            <label className="plan-check"><input type="checkbox" checked={settings.lunch} onChange={(e) => change({ lunch: e.target.checked })} />Keep time for lunch</label>
            <label className="plan-check"><input type="checkbox" checked={settings.dinner} onChange={(e) => change({ dinner: e.target.checked })} />Keep time for dinner</label>
          </fieldset>}
          {google.status === "failed" && <p className="plan-note is-bad" role="alert">Google Calendar couldn't be checked, so this plan may overlap something on it.</p>}
          {noTimes.length > 0 && <p className="plan-note">{noTimes.length === 1 ? `${noTimes[0].code || noTimes[0].name} has` : `${noTimes.length} courses have`} no class times yet, so this plan can't leave room for {noTimes.length === 1 ? "it" : "them"}.{" "}
            <button type="button" onClick={() => { onClose(); navigateToRecord("course", noTimes[0].id, undefined, state); }}>Add class times</button></p>}
          {needsNew > 0 && <p className="plan-note is-drift" role="status"><span>{[drift.slipped.length && `${drift.slipped.length === 1 ? `"${drift.slipped[0].title}" slipped` : `${drift.slipped.length} things slipped`}`, drift.clashes.length && `${drift.clashes.length === 1 ? `"${drift.clashes[0].title}" now clashes` : `${drift.clashes.length} things now clash`} with your calendar`].filter(Boolean).join(", and ")}.</span>
            <button type="button" onClick={() => replan()}>Find new times</button></p>}
          {rest.allDay.length > 0 && <p className="plan-allday"><span>All day</span>{rest.allDay.join(", ")}</p>}
          {!plan ? <p className="plan-empty" role="status"><Loader2 size={15} className="animate-spin" />Planning…</p> : !blocks.length ? <p className="plan-empty">Nothing to plan {date === today && minute >= toMinutes(settings.end) ? "this late. Look at tomorrow instead." : "yet. Add a task or a habit and it will show up here."}</p>
            : <ol className="plan-list">{blocks.map((b, i) => {
              const Icon = ICONS[b.kind], set = b.kind === "class" || b.kind === "event", open = picked === b.id, checkable = b.kind === "task" || b.kind === "habit";
              return <li key={b.id} className={`plan-row is-${b.kind}${b.done ? " is-done" : ""}${b.past && !b.done ? " is-past" : ""}${i === nowAt ? " is-now" : ""}`}>
                <time>{formatTime(b.start)}<small>{minutesLabel(length(b))}</small></time>
                {checkable && !(b.kind === "habit" && date > today) ? <button type="button" role="checkbox" aria-checked={b.done} aria-label={`Done: ${b.title}`} className="plan-tick" onClick={() => finish(b)}>{b.done && <Check size={13} />}</button> : <span className="plan-icon"><Icon size={15} aria-hidden="true" /></span>}
                {set ? <span className="plan-what"><strong>{b.title}</strong>{b.location && <small>{b.location}</small>}</span>
                  : <button type="button" className="plan-what" aria-expanded={open} onClick={() => setPicked(open ? "" : b.id)}><strong>{b.title}</strong>{b.pinned && <small>You set this time</small>}</button>}
                {open && <div className="plan-edit">
                  <label>Start<input type="time" defaultValue={b.start} step={300} onKeyDown={(e) => { if (e.key === "Enter") place(b, e.currentTarget.value, length(b)); }} onBlur={(e) => { if (e.target.value && e.target.value !== b.start) place(b, e.target.value, length(b)); }} /></label>
                  <label>Length<select value={length(b)} onChange={(e) => place(b, b.start, Number(e.target.value))}>{[...new Set([...LENGTHS, length(b)])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{minutesLabel(n)}</option>)}</select></label>
                  <button type="button" onClick={() => { setPicked(""); replan({ skip: [b.ref] }); }}>Not {date === today ? "today" : "tomorrow"}</button>
                  {b.kind === "task" && <button type="button" onClick={() => { onClose(); navigateToRecord("task", idOf(b.ref), undefined, state); }}>Open task</button>}
                </div>}
              </li>;
            })}</ol>}
          {rest.unplaced.length > 0 && <section className="plan-left"><h3>Doesn't fit</h3><ul>{rest.unplaced.map((u) => {
            const task = u.ref.startsWith("task:") ? state.tasks.find((t) => t.id === idOf(u.ref)) : undefined;
            return <li key={u.ref}><span><strong>{u.title}</strong><small>{minutesLabel(u.minutes)} more needed{u.due ? u.due < date ? ", overdue" : ", due today" : ""}</small></span>
              {task && <><button type="button" onClick={() => replan({ first: [u.ref, ...(plan?.first || []).filter((r) => r !== u.ref)] })}>Do it first</button>
                <button type="button" onClick={() => replan({}, (s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, dueDate: tomorrowOf(date), dueTime: undefined } : t)) }))}>Move to {date === today ? "tomorrow" : "the next day"}</button></>}</li>;
          })}</ul></section>}
          {guessed.length > 0 && <p className="plan-note">{guessed.length === 1 ? `The time for "${guessed[0].title}" is a guess (${minutesLabel(minutesLeft(guessed[0]))}).` : `Times for ${guessed.length} tasks are guesses.`}{" "}
            {busy === "estimate" ? <span role="status"><Loader2 size={13} className="animate-spin" /> Estimating…</span> : <button type="button" onClick={estimate}>Estimate with AI</button>}</p>}
          {message && <p className={`plan-note${message.bad ? " is-bad" : ""}`} role={message.bad ? "alert" : "status"}>{message.text}</p>}
        </div>
        <form className="plan-ask" onSubmit={send}>
          <input value={ask} maxLength={500} disabled={busy === "ask"} aria-label="Change the plan in your own words" placeholder="Gym at 6, skip reading, done by 9…" onChange={(e) => setAsk(e.target.value)} />
          <button type="submit" className="ws-button ws-primary" disabled={!ask.trim() || !!busy}>{busy === "ask" ? <Loader2 size={14} className="animate-spin" /> : null}{busy === "ask" ? "Changing…" : "Change"}</button>
        </form>
      </div>
    </DialogBackdrop>
  );
}
