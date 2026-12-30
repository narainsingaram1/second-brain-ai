import type { BrainState, Course, CourseMeeting, Task, TaskRepeat } from "../types";
import { isValidDate, isValidTime } from "./events";
import { getLocalDateString } from "./habitStreaks";

/** Things that happen again: repeating tasks and weekly class times. */
export const DAY_LETTERS = ["Su", "M", "Tu", "W", "Th", "F", "Sa"];
export const shiftDate = (date: string, days: number) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + days); return getLocalDateString(d); };
export const weekdayOf = (date: string) => new Date(`${date}T12:00:00`).getDay();
const cleanDays = (value: unknown): number[] => Array.isArray(value) ? [...new Set(value.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];

export const MAX_ESTIMATE = 24 * 60;
export function normalizeEstimate(value: unknown): number | undefined {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 5 ? Math.min(MAX_ESTIMATE, n) : undefined;
}

export function normalizeRepeat(value: any): TaskRepeat | undefined {
  if (!value || !["day", "week", "month"].includes(value.every)) return undefined;
  const interval = Math.min(52, Math.max(1, Math.round(Number(value.interval)) || 1)), days = value.every === "week" ? cleanDays(value.days) : [];
  const monthDay = value.every === "month" && Number.isInteger(value.monthDay) && value.monthDay >= 1 && value.monthDay <= 31 ? value.monthDay : undefined;
  return { every: value.every, ...(interval > 1 ? { interval } : {}), ...(days.length ? { days } : {}), ...(monthDay ? { monthDay } : {}), ...(isValidDate(value.until) ? { until: value.until } : {}) };
}

/** The first occurrence after `date` (and not before `notBefore`), or null once the repeat has ended. */
export function nextOccurrence(repeat: TaskRepeat, date: string, notBefore = date): string | null {
  const interval = repeat.interval || 1;
  let next = date;
  if (repeat.every === "month") {
    // Counted from the original day of the month, so the 31st comes back after a short month.
    const day = repeat.monthDay || Number(date.slice(8));
    for (let i = 1; i <= 600 && (next <= date || next < notBefore); i++) {
      const month = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 + interval * i, 1, 12);
      const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      month.setDate(Math.min(day, last));
      next = getLocalDateString(month);
    }
  } else if (repeat.every === "week" && repeat.days?.length) {
    const start = shiftDate(date, -weekdayOf(date));
    for (let i = 1; i <= 7 * 520; i++) {
      next = shiftDate(date, i);
      const week = Math.floor(Math.round((Date.parse(`${next}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000) / 7);
      if (next >= notBefore && week % interval === 0 && repeat.days.includes(weekdayOf(next))) break;
    }
  } else {
    const step = interval * (repeat.every === "week" ? 7 : 1);
    for (let i = 0; i < 4000 && (next <= date || next < notBefore); i++) next = shiftDate(next, step);
  }
  return repeat.until && next > repeat.until ? null : next;
}

/**
 * Finishing a repeating task creates its next occurrence and hands the repeat over to it. Works from the tasks alone,
 * so it holds wherever a task was finished (a list, the plan, chat, Telegram), and the new task's ID comes from the
 * finished one, so two devices doing this at once make the same task, not two.
 */
export function rollRepeats(tasks: Task[], today = getLocalDateString()): Task[] {
  if (!tasks.some((t) => t.repeat && t.status === "completed")) return tasks;
  const ids = new Set(tasks.map((t) => t.id)), added: Task[] = [];
  const kept = tasks.map((task) => {
    if (!task.repeat || task.status !== "completed") return task;
    const { repeat, ...done } = task, { completedAt: _finished, ...again } = task;
    const from = task.dueDate || today;
    const next = nextOccurrence(repeat, from, from < today ? shiftDate(today, 1) : from);
    const id = `${task.id.replace(/~\d{4}-\d{2}-\d{2}$/, "")}~${next}`;
    if (next && !ids.has(id)) added.push({ ...again, id, dueDate: next, status: "not_started", completed: false,
      // Its reminder keeps the same distance from the due date.
      ...(task.remindAt && task.dueDate ? { remindAt: `${shiftDate(task.remindAt.slice(0, 10), Math.round((Date.parse(`${next}T12:00:00Z`) - Date.parse(`${task.dueDate}T12:00:00Z`)) / 86_400_000))}${task.remindAt.slice(10)}` } : {}),
      repeat: repeat.every === "month" && !repeat.monthDay ? { ...repeat, monthDay: Number(from.slice(8)) } : repeat,
      ...(task.subtasks ? { subtasks: task.subtasks.map((s) => ({ ...s, completed: false })) } : {}) });
    return done;
  });
  return [...added, ...kept];
}

const list = (words: string[]) => words.join(", ").replace(/, ([^,]*)$/, " and $1");
export function repeatLabel(repeat?: TaskRepeat): string {
  if (!repeat) return "";
  const n = repeat.interval || 1, days = repeat.days || [];
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const base = repeat.every === "week" && days.length === 5 && !days.includes(0) && !days.includes(6) && n === 1 ? "Every weekday"
    : `${n === 1 ? "Every" : `Every ${n}`} ${n === 1 ? repeat.every : `${repeat.every}s`}${days.length ? ` on ${list(days.map((d) => names[d]))}` : ""}`;
  return `${base}${repeat.until ? ` until ${new Date(`${repeat.until}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}`;
}
export function minutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// ---- Class times ----
export function normalizeMeetings(value: unknown): CourseMeeting[] {
  return (Array.isArray(value) ? value : []).flatMap((m: any): CourseMeeting[] => {
    const days = cleanDays(m?.days);
    if (!days.length || !isValidTime(m.start) || !isValidTime(m.end) || m.end <= m.start) return [];
    const kind = typeof m.kind === "string" ? m.kind.trim().slice(0, 40) : "", location = typeof m.location === "string" ? m.location.trim().slice(0, 120) : "";
    return [{ days, start: m.start, end: m.end, ...(kind ? { kind } : {}), ...(location ? { location } : {}) }];
  }).slice(0, 12);
}
export interface ClassMeeting { id: string; courseId: string; title: string; code: string; name: string; start: string; end: string; location?: string }
/** The classes that meet on a date, in order. Outside a course's first and last day there are none. */
export function classesOn(state: Pick<BrainState, "study">, date: string): ClassMeeting[] {
  const day = weekdayOf(date);
  return (state.study?.courses || []).flatMap((c: Course) => (c.startsOn && date < c.startsOn) || (c.endsOn && date > c.endsOn) || c.noClass?.includes(date) ? []
    : (c.meetings || []).filter((m) => m.days.includes(day)).map((m) => ({ id: `class:${c.id}:${m.start}`, courseId: c.id, title: `${c.code || c.name}${m.kind ? ` ${m.kind}` : ""}`, code: c.code, name: c.name, start: m.start, end: m.end, ...(m.location ? { location: m.location } : {}) })))
    .sort((a, b) => a.start.localeCompare(b.start));
}
export const meetingLabel = (m: CourseMeeting) => `${m.days.map((d) => DAY_LETTERS[d]).join("")} ${m.start}–${m.end}`;
