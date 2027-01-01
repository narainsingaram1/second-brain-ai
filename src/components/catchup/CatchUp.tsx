import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, BriefcaseBusiness, CalendarClock, Check, CircleAlert, ExternalLink, FileText, Flame, GitPullRequest, Hourglass, Loader2, Mail, MessageCircle, Mic, X, type LucideIcon } from "lucide-react";
import type { AppUpdate, BrainState, FollowUp, Task } from "../../types";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import { catchUpSummary } from "../../services/catchUpAI";
import { helpWith, needsYou, setUpdateStatus, useAppUpdates } from "../../services/appUpdates";
import { askForNotifications, canAskForNotifications } from "../../services/deviceNotifications";
import { fixedBlocks, isDone } from "../../utils/dayPlan";
import { formatTime } from "../../utils/events";
import { isOpenFollowUp, mailThreadLink } from "../../utils/followUps";
import { getLocalDateString, syncHabitStreaks } from "../../utils/habitStreaks";
import { lastLook, markLooked, undoOf } from "../../utils/catchUp";
import { dayLabel, remindIn, shiftDay } from "../../utils/nudges";
import { FOREVER, newReports, slipping, snoozeSlips, snoozeUntil, type Slip } from "../../utils/radar";
import { navigateToRecord } from "../../utils/recordNavigation";
import { rollRepeats } from "../../utils/repeat";
import { studyOf } from "../../utils/study";
import { normalizeTask, setTaskStatus } from "../../utils/taskState";
import "../../catchup.css";

const FIRST = 7;
const ICONS: Record<Slip["kind"], LucideIcon> = { overdue: CircleAlert, stale: CircleAlert, reminder: CircleAlert, start: CircleAlert, undated: CircleAlert, exam: CalendarClock, graded: BookOpen, promise: FileText, streak: Flame, habit: Flame, follow_up: BriefcaseBusiness, waiting: Hourglass, approval: MessageCircle, recording: Mic };
const TICKABLE = new Set<Slip["kind"]>(["overdue", "reminder", "start", "undated", "streak", "habit"]);
const SORT_OUT = "Help me get back on top of things. Call whats_slipping and look at my calendar, then tell me the one thing to do first and give me a short, realistic plan: what to do today, what to move and to when, and what I can let go of. Suggest the changes and wait for my yes before making them.";

type Update = (state: BrainState) => BrainState;
interface Props { state: BrainState; onChange: (update: Update) => void; onClose: () => void; onAsk: (prompt: string) => void; onOpenChat: (id: string) => void; onOpenTasks: () => void }

/** Where things stand: what is about to be forgotten, with a way to deal with each, then today and what came in. */
export default function CatchUp({ state, onChange, onClose, onAsk, onOpenChat, onOpenTasks }: Props) {
  const user = state.userId || "guest", today = getLocalDateString();
  const [since] = useState(() => lastLook(user));
  const slips = useMemo(() => slipping(state), [state]), reports = useMemo(() => newReports(state, since), [state.conversations, since]); // eslint-disable-line react-hooks/exhaustive-deps
  const news = useAppUpdates(user), needed = news.filter(needsYou), other = news.filter((u) => !needsYou(u));
  const [allNews, setAllNews] = useState(false), [newsError, setNewsError] = useState("");
  // Shown here, so it needs no alert card or text any more. Tried once each: a failed save puts it back.
  const shownNews = useRef(new Set<string>());
  useEffect(() => {
    const fresh = news.filter((u) => u.status === "new" && !shownNews.current.has(u.id)).map((u) => u.id);
    if (!fresh.length) return;
    fresh.forEach((id) => shownNews.current.add(id));
    void setUpdateStatus(fresh, "seen").catch(() => { /* Its card stays. */ });
  }, [news]);
  const clearNews = (list: AppUpdate[]) => { setNewsError(""); void setUpdateStatus(list.map((u) => u.id), "done").catch(() => setNewsError("That couldn't be saved. Try again.")); };
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<{ text: string; undo: Update } | null>(null);
  const [asking, setAsking] = useState(canAskForNotifications);
  const [summary, setSummary] = useState<{ text: string; loading: boolean }>({ text: "", loading: !!state.openRouterKey });
  useEffect(() => () => markLooked(user), [user]);

  // Written once for what was here when it opened: rewriting it after every tick would be distracting, and cost more.
  const opened = useRef({ state, slips, reports });
  useEffect(() => {
    const { state: s, slips: list, reports: news } = opened.current, request = new AbortController();
    if (!s.openRouterKey) return;
    catchUpSummary(s, list, news, s.openRouterKey, request.signal).then((text) => { if (!request.signal.aborted) setSummary({ text, loading: false }); })
      .catch(() => { if (!request.signal.aborted) setSummary({ text: "", loading: false }); });
    return () => request.abort();
  }, []);

  const act = (text: string, update: Update) => { const undo = undoOf(state, update(state)); onChange(update); setDone({ text, undo }); };
  const patchTask = (text: string, id: string, patch: (t: Task) => Task) => act(text, (s) => ({ ...s, tasks: rollRepeats(s.tasks.map((t) => (t.id === id ? patch(t) : t))) }));
  const moveTo = (slip: Slip, days: number, text: string) => patchTask(text, slip.id, (t) => { const { dueTime: _time, ...rest } = t; return { ...rest, dueDate: shiftDay(today, days) }; });
  const putOff = (slip: Slip, until: string, text: string) => act(text, (s) => snoozeSlips(s, { [slip.key]: until }));
  const addTask = (slip: Slip) => {
    const wanted = slip.task!, course = studyOf(state).courses.find((c) => c.id === wanted.courseId || (c.code && slip.title.toLocaleLowerCase().includes(c.code.toLocaleLowerCase())));
    const section = course && state.sections.includes("Academic") ? "Academic" : state.sections[0] || "Academic", subs = state.subsections[section] || [];
    const from = slip.type === "knowledge" ? `From [[knowledge:${slip.id}|${slip.why.match(/“(.+)”/)?.[1] || "a note"}]]` : undefined;
    const task = normalizeTask({ id: `task-${crypto.randomUUID()}`, title: wanted.title, dueDate: wanted.dueDate, priority: slip.kind === "exam" || slip.kind === "graded" ? "high" : "medium", section, subsection: course && subs.includes(course.code) ? course.code : subs[0] || "General", status: "not_started", estimate: wanted.estimate, description: from });
    act(`Added “${task.title}”, due ${dayLabel(wanted.dueDate, today)}`, (s) => ({ ...s, tasks: [task, ...s.tasks] }));
  };
  const tick = (slip: Slip) => slip.type === "habit"
    ? act(`${slip.title} done today`, (s) => ({ ...s, habits: s.habits.map((h) => (h.id === slip.id ? syncHabitStreaks({ ...h, history: { ...h.history, [today]: true } }) : h)) }))
    : patchTask(`Finished “${slip.title}”`, slip.id, (t) => setTaskStatus(t, "completed"));
  const patchFollowUp = (text: string, id: string, patch: Partial<FollowUp>) => act(text, (s) => ({ ...s, followUps: (s.followUps || []).map((f) => (f.id === id ? { ...f, ...patch, updatedAt: new Date().toISOString() } : f)) }));
  const open = (slip: Slip) => {
    if (slip.type === "follow_up") {
      const f = state.followUps?.find((x) => x.id === slip.id);
      if (f?.threadId) window.open(mailThreadLink(f.threadId), "_blank", "noopener"); else if (f?.taskId) { onClose(); navigateToRecord("task", f.taskId, undefined, state); }
      return;
    }
    onClose();
    if (slip.kind === "stale") onOpenTasks(); else if (slip.type === "chat") onOpenChat(slip.id); else navigateToRecord(slip.type, slip.id, undefined, state);
  };
  const clearStale = () => {
    const cutoff = shiftDay(today, -14);
    act("Took the dates off your old tasks", (s) => ({ ...s, tasks: s.tasks.map((t) => { if (isDone(t) || !t.dueDate || t.dueDate >= cutoff || t.repeat) return t; const { dueTime: _time, ...rest } = t; return { ...rest, dueDate: "" }; }) }));
  };
  const actions = (slip: Slip): [string, () => void][] => {
    switch (slip.kind) {
      case "overdue": return [["Today", () => moveTo(slip, 0, "Moved to today")], ["Tomorrow", () => moveTo(slip, 1, "Moved to tomorrow")]];
      case "undated": return [["Tomorrow", () => moveTo(slip, 1, "Due tomorrow")], ["Next week", () => moveTo(slip, 7, "Due next week")]];
      case "start": return [["I'm on it", () => patchTask("Marked as in progress", slip.id, (t) => setTaskStatus(t, "in_progress"))]];
      case "reminder": return [["In an hour", () => patchTask("You'll be reminded in an hour", slip.id, (t) => ({ ...t, remindAt: remindIn(60) }))]];
      case "stale": return [["Go through them", () => open(slip)], ["Remove their dates", clearStale]];
      case "exam": return [["Add prep", () => addTask(slip)]];
      case "graded": return [["Add task", () => addTask(slip)]];
      case "promise": return slip.task ? [["Add task", () => addTask(slip)]] : [["Open note", () => open(slip)]];
      case "follow_up": return [["Followed up", () => act("Next follow-up in a week", (s) => ({ ...s, trackerItems: s.trackerItems.map((t) => (t.id === slip.id ? { ...t, fields: { ...t.fields, followUpDate: shiftDay(today, 7) }, updatedAt: new Date().toISOString() } : t)) }))]];
      case "waiting": {
        const f = state.followUps?.find((x) => x.id === slip.id);
        return [...(f?.threadId && !f.draft ? [["Draft a nudge", () => { onClose(); onAsk(`I'm still waiting for a reply to an email. Find it with search_email (thread ID ${f.threadId}), check nobody has replied, then save a short, friendly follow-up draft in the same thread for me to check.`); }] as [string, () => void]] : []),
          ["Settled", () => patchFollowUp(`Settled “${slip.title}”`, slip.id, { status: "done" })]]; // "Later" moves its date.
      }
      case "approval": return [["Review", () => open(slip)]];
      case "recording": return [["Open note", () => open(slip)]];
      default: return [];
    }
  };

  const now = new Date(), minute = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const day = useMemo(() => {
    const { blocks, allDay } = fixedBlocks(state, today);
    return [...allDay.map((title) => ({ key: `all:${title}`, time: "", title, task: undefined as Task | undefined, detail: "All day" })),
      ...blocks.map((b) => ({ key: b.id, time: b.start, title: b.title, task: undefined as Task | undefined, detail: b.location || "" })),
      ...state.tasks.filter((t) => t.dueDate === today && !isDone(t)).map((t) => ({ key: t.id, time: t.dueTime || "", title: t.title, task: t as Task | undefined, detail: t.subsection || t.section }))]
      .sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));
  }, [state, today]);
  const waiting = (state.followUps || []).filter((f) => isOpenFollowUp(f) && f.checkOn > today).sort((a, b) => a.checkOn.localeCompare(b.checkOn)).slice(0, 20);
  const shown = all ? slips : slips.slice(0, FIRST);

  return <DialogBackdrop label="Catch up" onClose={onClose} className="ws-overlay">
    <div className="ws-dialog catch-dialog">
      <div className="ws-dialog-heading">
        <div><h2>Catch up</h2><p>{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p></div>
        <button className="ws-icon-button" type="button" aria-label="Close" onClick={onClose}><X size={19} /></button>
      </div>
      <div className="ws-form-body catch-body">
        {(summary.loading || summary.text) && <p className="catch-summary" aria-live="polite">{summary.loading ? <span className="catch-wait"><Loader2 size={14} className="animate-spin" aria-hidden="true" />Reading through everything…</span> : summary.text}</p>}

        {news.length > 0 && <section aria-labelledby="catch-news" data-iris-untrusted>
          <h3 id="catch-news">New in your apps</h3>
          <ul className="catch-list">{(allNews ? [...needed, ...other] : needed.slice(0, FIRST)).map((u) => { const help = helpWith(u), Icon = u.kind === "github" ? GitPullRequest : u.kind === "event" ? CalendarClock : Mail; return <li key={u.id} className={`catch-row${u.importance === "now" ? " is-pressing" : ""}`}>
            <span className="catch-icon"><Icon size={16} aria-hidden="true" /></span>
            <span className="catch-what"><strong>{u.title}</strong><small>{u.why || u.detail}</small></span>
            <span className="catch-actions">
              {help && <button type="button" onClick={() => { clearNews([u]); onClose(); onAsk(help.prompt); }}>{help.label}</button>}
              {u.link && <a href={u.link} target="_blank" rel="noopener noreferrer" aria-label={`Open: ${u.title}`} title="Open it there"><ExternalLink size={14} aria-hidden="true" /></a>}
              <button type="button" className="is-quiet catch-drop" title="Done with this" aria-label={`Clear: ${u.title}`} onClick={() => clearNews([u])}><X size={14} aria-hidden="true" /></button>
            </span>
          </li>; })}</ul>
          {!needed.length && !allNews && <p className="catch-empty">Nothing new needs you.</p>}
          {newsError && <p role="alert" className="catch-empty">{newsError}</p>}
          {!allNews && news.length > Math.min(needed.length, FIRST) && <button type="button" className="catch-more" onClick={() => setAllNews(true)}>Show {news.length - Math.min(needed.length, FIRST)} that can wait</button>}
          {allNews && <button type="button" className="catch-more" onClick={() => clearNews(news)}>Clear all</button>}
        </section>}

        <section aria-labelledby="catch-slipping">
          <h3 id="catch-slipping">Don't let these slip</h3>
          {!slips.length ? <p className="catch-empty">Nothing is slipping. You're on top of it.</p> : <ul className="catch-list">{shown.map((slip) => {
            const Icon = ICONS[slip.kind];
            return <li key={slip.key} className={`catch-row${slip.urgency >= 70 ? " is-pressing" : ""}`}>
              {TICKABLE.has(slip.kind) ? <button type="button" className="catch-tick" aria-label={`Done: ${slip.title}`} onClick={() => tick(slip)}><Check size={13} aria-hidden="true" /></button> : <span className="catch-icon"><Icon size={16} aria-hidden="true" /></span>}
              <button type="button" className="catch-what" onClick={() => open(slip)}><strong>{slip.title}</strong><small>{slip.why}</small></button>
              <span className="catch-actions">
                {actions(slip).map(([label, run]) => <button key={label} type="button" onClick={run}>{label}</button>)}
                <button type="button" className="is-quiet" title="Bring it back in 3 days" onClick={() => slip.type === "follow_up" ? patchFollowUp("Back in 3 days", slip.id, { checkOn: shiftDay(today, 3) }) : putOff(slip, snoozeUntil(3), "Back in 3 days")}>Later</button>
                <button type="button" className="is-quiet catch-drop" title="Don't show this again" aria-label={`Don't show again: ${slip.title}`} onClick={() => putOff(slip, FOREVER, "Won't come up again")}><X size={14} aria-hidden="true" /></button>
              </span>
            </li>;
          })}</ul>}
          {slips.length > shown.length && <button type="button" className="catch-more" onClick={() => setAll(true)}>Show {slips.length - shown.length} more</button>}
        </section>

        {waiting.length > 0 && <section aria-labelledby="catch-waiting"><h3 id="catch-waiting">Waiting on</h3><ul className="catch-list">{waiting.map((f) => <li key={f.id} className="catch-row">
          <span className="catch-icon"><Hourglass size={16} aria-hidden="true" /></span>
          <span className="catch-what"><strong>{f.title}</strong><small>{f.waitingOn ? `${f.waitingOn} · ` : ""}{f.draft ? "Draft not sent yet" : `Comes up ${dayLabel(f.checkOn, today)}`}</small></span>
          <span className="catch-actions"><button type="button" onClick={() => patchFollowUp(`Settled “${f.title}”`, f.id, { status: "done" })}>Settled</button></span>
        </li>)}</ul></section>}

        {day.length > 0 && <section aria-labelledby="catch-today"><h3 id="catch-today">Today</h3><ul className="catch-list">{day.map((item) => <li key={item.key} className={`catch-row is-day${!item.task && item.time && item.time < minute ? " is-past" : ""}`}>
          <time>{item.time ? formatTime(item.time) : item.task ? "Any time" : "All day"}</time>
          {item.task ? <button type="button" className="catch-what" onClick={() => { onClose(); navigateToRecord("task", item.task!.id, undefined, state); }}><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</button> : <span className="catch-what"><strong>{item.title}</strong>{item.detail && item.detail !== "All day" && <small>{item.detail}</small>}</span>}
          {item.task && <span className="catch-actions"><button type="button" onClick={() => patchTask(`Finished “${item.title}”`, item.task!.id, (t) => setTaskStatus(t, "completed"))}>Done</button></span>}
        </li>)}</ul></section>}

        {reports.length > 0 && <section aria-labelledby="catch-away"><h3 id="catch-away">While you were away</h3><ul className="catch-list">{reports.map((r) => <li key={r.id} className="catch-row">
          <span className="catch-icon"><MessageCircle size={16} aria-hidden="true" /></span>
          <button type="button" className="catch-what" onClick={() => { onClose(); onOpenChat(r.id); }}><strong>{r.title}</strong><small>{r.text}</small></button>
        </li>)}</ul></section>}

        {asking && <p className="catch-notify"><span>Get reminders even when Synapse is in the background.</span><button type="button" onClick={() => { void askForNotifications().then(() => setAsking(false)); }}>Turn on notifications</button></p>}
      </div>
      <div className="catch-foot">
        <span role="status">{done && <>{done.text}. <button type="button" onClick={() => { onChange(done.undo); setDone(null); }}>Undo</button></>}</span>
        {slips.length > 0 && <button type="button" className="ws-button ws-primary" onClick={() => { onClose(); onAsk(SORT_OUT); }}>Sort it out with Iris</button>}
      </div>
    </div>
  </DialogBackdrop>;
}
