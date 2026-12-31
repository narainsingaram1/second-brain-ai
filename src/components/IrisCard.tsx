import "../iris-card.css";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Check, LayoutList, Minus, Plus, RotateCcw, X } from "lucide-react";
import type { BrainState, CalendarEvent, Habit, Task } from "../types";
import type { CardChange } from "../services/irisCards";
import { findRecord, referenceTitle } from "../utils/chatPresentation";
import { getLocalDateString } from "../utils/habitStreaks";
import { RecordIcon } from "./SourceReferences";
import { MarkdownView } from "./MarkdownView";
import { StudyText } from "./academic/StudyText";
import { ViewCard } from "./view/ViewCard";
import { studyFence } from "./academic/StudyDiagram";
import { habitWeeklyTarget, habitWeeks, parseIrisUi, type IrisCardState, type IrisUiSpec } from "../utils/irisUi";

export interface IrisCardActions {
  /** False while the reply is still streaming or Iris is busy; controls stay visible but can't be used. */
  interactive: boolean;
  onReply?: (text: string) => void;
  /** `path` places a checklist that sits inside a composed card. */
  onAddTasks?: (spec: Extract<IrisUiSpec, { type: "checklist" }>, indexes: number[], path?: string) => Promise<void>;
  onChange?: (next: IrisCardState) => void;
  onChangeRecords?: (changes: CardChange[]) => Promise<void>;
  onOpenRecord?: (type: string, id: string, title: string) => void;
}
interface CardProps<T> { spec: T; saved: IrisCardState; actions: IrisCardActions }

const clock = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};
const dueLabel = (date?: string, time?: string) => {
  if (!date) return "";
  const day = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return time ? `${day}, ${clock(time)}` : day;
};
const loud = (priority?: string) => priority === "urgent" || priority === "high" ? priority[0].toUpperCase() + priority.slice(1) : "";
type Spec<T extends IrisUiSpec["type"]> = Extract<IrisUiSpec, { type: T }>;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function Checklist({ spec, saved, actions }: CardProps<Extract<IrisUiSpec, { type: "checklist" }>>) {
  const added = saved.added || {};
  const [unticked, setUnticked] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const remaining = spec.items.map((_, i) => i).filter(i => added[i] === undefined);
  const selected = remaining.filter(i => !unticked.has(i));
  const addedCount = spec.items.length - remaining.length;
  const destination = [spec.section, spec.subsection].filter(Boolean).join(" · ");
  const toggle = (index: number) => setUnticked(previous => {
    const next = new Set(previous);
    if (!next.delete(index)) next.add(index);
    return next;
  });
  const add = async () => {
    if (!actions.onAddTasks || saving || !selected.length) return;
    setSaving(true);
    setError("");
    try { await actions.onAddTasks(spec, selected); }
    catch (err) { setError(err instanceof Error ? err.message : "Those tasks couldn't be added. Try again."); }
    finally { setSaving(false); }
  };
  return <section className="iris-card" aria-label={spec.title}>
    <header className="iris-card-head"><h3>{spec.title}</h3>{destination && <span>{destination}</span>}</header>
    <ul className="iris-rows">{spec.items.map((item, index) => {
      const meta = [dueLabel(item.dueDate, item.dueTime), item.priority === "urgent" || item.priority === "high" ? item.priority[0].toUpperCase() + item.priority.slice(1) : ""].filter(Boolean).join(" · ");
      const taskId = added[index];
      if (taskId !== undefined) return <li key={index}>
        <button type="button" className="iris-row is-added" onClick={() => actions.onOpenRecord?.("task", taskId, item.title)} aria-label={`Open task: ${item.title}`}>
          <span className="iris-tick is-on" aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span>
          <span className="iris-row-title">{item.title}</span>
          <span className="iris-row-meta">{meta}<ArrowUpRight size={12} aria-hidden="true" /></span>
        </button>
      </li>;
      const on = !unticked.has(index);
      return <li key={index}>
        <label className="iris-row">
          <input type="checkbox" className="iris-input" checked={on} disabled={!actions.interactive || saving} onChange={() => toggle(index)} />
          <span className={`iris-tick ${on ? "is-on" : ""}`} aria-hidden="true">{on && <Check size={12} strokeWidth={2.5} />}</span>
          <span className="iris-row-title">{item.title}</span>
          {meta && <span className="iris-row-meta">{meta}</span>}
        </label>
      </li>;
    })}</ul>
    <footer className="iris-card-foot">
      {error ? <p role="alert" className="iris-error">{error}</p>
        : !remaining.length ? <p role="status" className="iris-done"><Check size={14} aria-hidden="true" />{`Added ${plural(addedCount, "task")}`}</p>
        : <p className="iris-count">{addedCount ? `${addedCount} added, ${selected.length} selected` : `${selected.length} of ${spec.items.length} selected`}</p>}
      {remaining.length > 0 && <button type="button" className="iris-primary" disabled={!actions.interactive || saving || !selected.length || !actions.onAddTasks} onClick={add}>
        {saving ? "Adding…" : `Add ${selected.length ? plural(selected.length, "task") : "tasks"}`}
      </button>}
    </footer>
  </section>;
}

function Choices({ spec, saved, actions }: CardProps<Extract<IrisUiSpec, { type: "choices" }>>) {
  const pick = (option: string) => { actions.onChange?.({ picked: option }); actions.onReply?.(option); };
  return <section className="iris-choices" aria-label={spec.question || "Choose an option"}>
    {spec.question && <p>{spec.question}</p>}
    <div role="group">{spec.options.map(option => <button type="button" key={option} className={saved.picked === option ? "is-picked" : ""} aria-pressed={saved.picked === option}
      disabled={!actions.interactive || !!saved.picked || !actions.onReply} onClick={() => pick(option)}>{saved.picked === option && <Check size={14} aria-hidden="true" />}{option}</button>)}</div>
  </section>;
}

function Quiz({ spec, saved, actions }: CardProps<Extract<IrisUiSpec, { type: "quiz" }>>) {
  const answers = saved.answers || [];
  const total = spec.questions.length;
  // After a reload, resume on the first unanswered question; a just-answered one stays up until Next.
  const [step, setStep] = useState(Math.min(answers.length, total));
  const answered = answers[step] !== undefined;
  const question = spec.questions[step];
  const score = answers.filter((answer, i) => answer === spec.questions[i]?.answer).length;
  const answer = (option: number) => actions.onChange?.({ answers: [...answers.slice(0, step), option] });
  const retry = () => { actions.onChange?.({ answers: [] }); setStep(0); };
  const review = () => {
    const missed = spec.questions.filter((q, i) => answers[i] !== q.answer);
    actions.onReply?.(`Go over what I missed in "${spec.title}":\n${missed.map((q, i) => `${i + 1}. ${q.question} (correct: ${q.options[q.answer]})`).join("\n")}`);
  };
  return <section className="iris-card" aria-label={spec.title}>
    <header className="iris-card-head"><h3>{spec.title}</h3>{question && <span className="iris-tabular">{step + 1} of {total}</span>}</header>
    <div className="iris-progress" aria-hidden="true">{spec.questions.map((q, i) => <span key={i} className={answers[i] === undefined ? "" : answers[i] === q.answer ? "is-right" : "is-wrong"} />)}</div>
    {question ? <div className="iris-quiz-body">
      <p className="iris-question"><StudyText text={question.question} /></p>
      {question.exhibit && <div className="iris-exhibit"><MarkdownView content={question.exhibit} renderFence={studyFence} /></div>}
      <div className="iris-options">{question.options.map((option, index) => {
        const right = answered && index === question.answer, wrong = answered && index === answers[step] && !right;
        return <button type="button" key={index} className={`iris-option ${right ? "is-right" : ""} ${wrong ? "is-wrong" : ""}`} disabled={answered || !actions.interactive || !actions.onChange} onClick={() => answer(index)}>
          <span><StudyText text={option} /></span>{right ? <Check size={16} aria-label="Correct" /> : wrong ? <X size={16} aria-label="Your answer, incorrect" /> : null}
        </button>;
      })}</div>
      {answered && <div className="iris-quiz-after" aria-live="polite">
        {question.why && <p>{question.why}</p>}
        <button type="button" className="iris-primary" onClick={() => setStep(step + 1)}>{step + 1 === total ? "See results" : "Next"}<ArrowRight size={14} aria-hidden="true" /></button>
      </div>}
    </div> : <div className="iris-quiz-result" role="status">
      <p className="iris-score iris-tabular">{score}<span>/{total}</span></p>
      <p className="iris-count">{score === total ? "Every question right" : `${plural(total - score, "question")} to go back over`}</p>
      <div className="iris-result-actions">
        {score < total && actions.onReply && <button type="button" className="iris-primary" disabled={!actions.interactive} onClick={review}>Go over what I missed</button>}
        <button type="button" className="iris-secondary" disabled={!actions.interactive} onClick={retry}><RotateCcw size={14} aria-hidden="true" />Try again</button>
      </div>
    </div>}
  </section>;
}

function HabitChart({ spec, state }: { spec: Extract<IrisUiSpec, { type: "chart" }>; state?: BrainState | null }) {
  const habit = state?.habits.find(h => h.id === spec.habitId);
  if (!habit) return <Unavailable />;
  const target = habitWeeklyTarget(habit);
  const weeks = habitWeeks(habit, spec.weeks);
  const current = weeks[weeks.length - 1];
  return <section className="iris-card iris-chart" aria-label={`${habit.name}, weekly completions`}>
    <header className="iris-chart-head">
      <div><h3>{habit.name}</h3><p>{habit.streak}-day streak · best {habit.bestStreak}</p></div>
      <p className="iris-score iris-tabular">{current.done}<span>/{target} this week</span></p>
    </header>
    <div className="iris-bars" role="img" aria-label={weeks.map(w => `Week of ${w.label}: ${w.done} of ${target}`).join(". ")}>
      {weeks.map(week => <div key={week.label} className={`iris-bar ${week.current ? "is-current" : ""}`}>
        <div className="iris-bar-track"><span style={{ height: `${Math.min(100, week.done / target * 100)}%` }} /></div>
        <small>{week.label}</small>
      </div>)}
    </div>
  </section>;
}

/** The user's own records, read live: titles, dates and status are never the model's words. */
function Records({ spec, state, actions }: { spec: Spec<"records">; state?: BrainState | null; actions: IrisCardActions }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const rows = spec.items.map(item => ({ ...item, record: findRecord(state, item.ref.type, item.ref.id) })).filter(row => row.record);
  if (!rows.length) return <Unavailable />;
  const today = getLocalDateString();
  const canAct = actions.interactive && !!actions.onChangeRecords;
  const change = async (key: string, next: CardChange) => {
    if (!actions.onChangeRecords || busy) return;
    setBusy(key);
    setError("");
    try { await actions.onChangeRecords([next]); }
    catch (err) { setError(err instanceof Error ? err.message : "That change wasn’t saved. Try again."); }
    finally { setBusy(null); }
  };
  const tick = (key: string, label: string, done: boolean, next: CardChange | null) =>
    <button type="button" role="checkbox" aria-checked={done} aria-label={label} className="iris-tick-button" disabled={!canAct || !next || busy === key} onClick={() => next && change(key, next)}>
      <span className={`iris-tick ${done ? "is-on" : ""}`} aria-hidden="true">{done && <Check size={12} strokeWidth={2.5} />}</span>
    </button>;
  return <section className="iris-card" aria-label={spec.title || "Your records"}>
    {spec.title && <header className="iris-card-head"><h3>{spec.title}</h3></header>}
    <ul className={`iris-rows ${spec.title ? "" : "is-flush"}`}>{rows.map(({ ref, note, record }) => {
      const key = `${ref.type}:${ref.id}`, title = referenceTitle(ref.type, ref.id, undefined, state);
      let lead: ReactNode = <span className="iris-lead"><RecordIcon type={ref.type} className="h-4 w-4" /></span>, meta: ReactNode = null, done = false;
      if (ref.type === "task") {
        const task = record as Task;
        done = task.status === "completed";
        lead = tick(key, done ? `Mark ${title} not done` : `Mark ${title} done`, done, { tool: "update_task", args: { taskId: task.id, status: done ? "not_started" : "completed" } });
        meta = done ? "Done" : [dueLabel(task.dueDate, task.dueTime), loud(task.priority)].filter(Boolean).join(" · ");
      } else if (ref.type === "habit") {
        const habit = record as Habit;
        done = !!habit.history?.[today];
        lead = tick(key, done ? `${title} done today` : `Mark ${title} done today`, done, done ? null : { tool: "complete_habit", args: { habitId: habit.id } });
        meta = `${habit.streak}-day streak`;
      } else if (ref.type === "event") {
        const event = record as CalendarEvent;
        meta = dueLabel(event.date, event.startTime);
      }
      // Generated notes sometimes lead with the record title. Keep any context after it.
      const startsWithTitle = note?.slice(0, title.length).toLowerCase() === title.toLowerCase();
      const afterTitle = startsWithTitle ? note.slice(title.length) : null;
      const detail = afterTitle === "" || (afterTitle && /^\s*[-–—:]/.test(afterTitle))
        ? afterTitle.replace(/^\s*[-–—:]\s*/, "").trim()
        : note;
      return <li key={key}><div className={`iris-row iris-record-row is-static ${done ? "is-done" : ""}`}>
        {lead}
        <button type="button" className="iris-row-main" onClick={() => actions.onOpenRecord?.(ref.type, ref.id, title)}>
          <span className="iris-row-title">{title}</span>{detail && <span className="iris-row-note">{detail}</span>}
        </button>
        {meta && <span className="iris-row-meta">{meta}</span>}
      </div></li>;
    })}</ul>
    {error && <footer className="iris-card-foot"><p role="alert" className="iris-error">{error}</p></footer>}
  </section>;
}

function Stats({ spec }: { spec: Spec<"stats"> }) {
  return <section className="iris-card" aria-label="Key figures">
    <dl className="iris-stats">{spec.items.map(item => <div key={item.label}>
      <dt>{item.label}</dt><dd className="iris-stat-value iris-tabular">{item.value}</dd>{item.detail && <dd className="iris-stat-detail">{item.detail}</dd>}
    </div>)}</dl>
  </section>;
}

function Schedule({ spec, state, actions }: { spec: Spec<"schedule">; state?: BrainState | null; actions: IrisCardActions }) {
  return <section className="iris-card" aria-label={spec.title || "Schedule"}>
    {spec.title && <header className="iris-card-head"><h3>{spec.title}</h3></header>}
    <ol className={`iris-rows ${spec.title ? "" : "is-flush"}`}>{spec.items.map((item, index) => {
      const linked = item.ref && findRecord(state, item.ref.type, item.ref.id) ? item.ref : undefined;
      const body = <><span className="iris-row-title">{item.title}</span>{item.note && <span className="iris-row-note">{item.note}</span>}</>;
      return <li key={index}><div className="iris-row is-static is-top">
        <span className="iris-time iris-tabular">{item.time ? clock(item.time) : "Any time"}{item.end && <small>{clock(item.end)}</small>}</span>
        {linked ? <button type="button" className="iris-row-main" onClick={() => actions.onOpenRecord?.(linked.type, linked.id, referenceTitle(linked.type, linked.id, undefined, state))}>{body}</button>
          : <span className="iris-row-main">{body}</span>}
      </div></li>;
    })}</ol>
  </section>;
}

function Compare({ spec, saved, actions }: CardProps<Spec<"compare">>) {
  const pick = (title: string) => { actions.onChange?.({ picked: title }); actions.onReply?.(`Let’s go with ${title}.`); };
  return <section className="iris-card" aria-label={spec.title || "Options"}>
    {spec.title && <header className="iris-card-head"><h3>{spec.title}</h3></header>}
    <div className={`iris-compare ${spec.title ? "" : "is-flush"}`}>{spec.options.map((option, index) => {
      const recommended = index === spec.recommended, chosen = saved.picked === option.title;
      return <div key={option.title} className={`iris-compare-option ${recommended ? "is-recommended" : ""}`}>
        <div className="iris-compare-head"><h4>{option.title}</h4>{recommended && <span>Recommended</span>}</div>
        {option.summary && <p className="iris-compare-summary">{option.summary}</p>}
        {(option.pros.length > 0 || option.cons.length > 0) && <ul className="iris-points">
          {option.pros.map(point => <li key={`+${point}`}><Plus size={14} className="is-pro" aria-label="For" />{point}</li>)}
          {option.cons.map(point => <li key={`-${point}`}><Minus size={14} className="is-con" aria-label="Against" />{point}</li>)}
        </ul>}
        <button type="button" className={recommended ? "iris-primary" : "iris-secondary"} disabled={!actions.interactive || !!saved.picked || !actions.onReply} onClick={() => pick(option.title)}>
          {chosen ? <><Check size={14} aria-hidden="true" />Chosen</> : "Go with this"}
        </button>
      </div>;
    })}</div>
  </section>;
}

function Steps({ spec, saved, actions }: CardProps<Spec<"steps">>) {
  const done = new Set(saved.done || []);
  const toggle = (index: number) => {
    const next = new Set(done);
    if (!next.delete(index)) next.add(index);
    actions.onChange?.({ ...saved, done: [...next].sort((a, b) => a - b) });
  };
  return <section className="iris-card" aria-label={spec.title}>
    <header className="iris-card-head"><h3>{spec.title}</h3><span className="iris-tabular">{done.size} of {spec.items.length} done</span></header>
    <ol className="iris-rows">{spec.items.map((step, index) => <li key={index}>
      <button type="button" className={`iris-row is-top ${done.has(index) ? "is-done" : ""}`} aria-pressed={done.has(index)} disabled={!actions.interactive || !actions.onChange} onClick={() => toggle(index)}>
        <span className="iris-step-number iris-tabular" aria-hidden="true">{done.has(index) ? <Check size={12} strokeWidth={2.5} /> : index + 1}</span>
        <span className="iris-row-main"><span className="iris-row-title">{step.title}</span>{step.detail && <span className="iris-row-note">{step.detail}</span>}</span>
      </button>
    </li>)}</ol>
  </section>;
}

const Unavailable = () => <p className="iris-unavailable">This card couldn’t be displayed</p>;

function drawCard(spec: IrisUiSpec, saved: IrisCardState, actions: IrisCardActions, state: BrainState | null | undefined, writing = false): ReactNode {
  const cardProps = { saved, actions };
  switch (spec.type) {
    case "view": return <ViewCard view={spec} state={state} {...cardProps} writing={writing} card={(inner, innerSaved, innerActions) => drawCard(inner, innerSaved, innerActions, state, writing)} />;
    case "records": return <Records spec={spec} state={state} actions={actions} />;
    case "stats": return <Stats spec={spec} />;
    case "schedule": return <Schedule spec={spec} state={state} actions={actions} />;
    case "compare": return <Compare spec={spec} {...cardProps} />;
    case "steps": return <Steps spec={spec} {...cardProps} />;
    case "checklist": return <Checklist spec={spec} {...cardProps} />;
    case "choices": return <Choices spec={spec} {...cardProps} />;
    case "quiz": return <Quiz spec={spec} {...cardProps} />;
    case "chart": return <HabitChart spec={spec} state={state} />;
  }
}

const NO_STATE: IrisCardState = {};
/** Renders one card from the model's description, using only the components defined here. It fills in as it is written. */
export function IrisCard({ code, complete, state, saved, actions }: { code: string; complete: boolean; state?: BrainState | null; saved?: IrisCardState; actions: IrisCardActions }) {
  const spec = useMemo(() => parseIrisUi(code), [code]);
  // A quiz waits until it is whole: its answers come last, and half a question isn't one.
  if (!complete && (!spec || spec.type === "quiz" || spec.type === "records" && !state)) return <div className="iris-skeleton" role="status"><LayoutList size={15} aria-hidden="true" />Preparing card…</div>;
  return spec ? <>{drawCard(spec, saved || NO_STATE, actions, state, !complete)}</> : <Unavailable />;
}
