import type { Task } from "../types";
import { formatTime } from "./events";

// The phone's Today list: which group a task is in, what a swipe does, and the quick dates to move it to.

export type PhoneGroup = "overdue" | "today" | "week" | "later" | "none" | "done";
export const PHONE_GROUPS: { id: PhoneGroup; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "week", label: "Next 7 days" },
  { id: "later", label: "Later" },
  { id: "none", label: "No date" },
  { id: "done", label: "Completed" },
];

const DAY = 86_400_000;
const toUtc = (date: string) => { const [y, m, d] = date.split("-").map(Number); return Date.UTC(y, (m || 1) - 1, d || 1); };
export const addDays = (date: string, days: number) => new Date(toUtc(date) + days * DAY).toISOString().slice(0, 10);
const label = (date: string, options: Intl.DateTimeFormatOptions) => new Date(toUtc(date)).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

const isDone = (task: Task) => (task.status ? task.status === "completed" : !!task.completed);
export function phoneGroup(task: Task, today: string): PhoneGroup {
  if (isDone(task)) return "done";
  if (!task.dueDate) return "none";
  if (task.dueDate < today) return "overdue";
  if (task.dueDate === today) return "today";
  return task.dueDate <= addDays(today, 7) ? "week" : "later";
}

const RANK: Record<Task["priority"], number> = { urgent: 0, high: 1, medium: 2, low: 3 };
/** Soonest first; within a day, timed tasks by the clock, then by priority. Completed shows the latest first. */
export function groupPhoneTasks(tasks: Task[], today: string, section = "") {
  const groups: Record<PhoneGroup, Task[]> = { overdue: [], today: [], week: [], later: [], none: [], done: [] };
  for (const task of tasks) if (!section || (task.section || "Academic") === section) groups[phoneGroup(task, today)].push(task);
  const sort = (a: Task, b: Task) =>
    (a.dueDate || "").localeCompare(b.dueDate || "")
    || (a.dueTime || "99").localeCompare(b.dueTime || "99")
    || (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2)
    || a.title.localeCompare(b.title);
  for (const list of Object.values(groups)) list.sort(sort);
  groups.done.reverse();
  return groups;
}

/** What the row says about its date. Its group already says "Today", so there it's only the time. */
export function phoneDue(task: Task, group: PhoneGroup) {
  const time = task.dueTime ? formatTime(task.dueTime) : "";
  if (!task.dueDate || group === "none") return "";
  if (group === "today") return time;
  const day = group === "week" ? label(task.dueDate, { weekday: "short" }) : label(task.dueDate, { month: "short", day: "numeric" });
  return time ? `${day}, ${time}` : day;
}

export function rescheduleOptions(today: string) {
  const weekday = new Date(toUtc(today)).getUTCDay();
  const options = [
    { id: "today", label: "Today", date: today },
    { id: "tomorrow", label: "Tomorrow", date: addDays(today, 1) },
  ];
  // On a Friday or at the weekend, Saturday is already covered or has gone by.
  if (weekday >= 1 && weekday <= 4) options.push({ id: "weekend", label: "This weekend", date: addDays(today, 6 - weekday) });
  if (weekday !== 0) options.push({ id: "monday", label: "Next Monday", date: addDays(today, 8 - weekday) });
  return options.map(option => ({ ...option, detail: label(option.date, { weekday: "short", month: "short", day: "numeric" }) }));
}

export const SWIPE_ACTIONS = 168;
export const SWIPE_COMPLETE = 88;
/** Where a row settles once the finger lifts. `x` is how far the row sits from its resting place. */
export function swipeOutcome(x: number, wasOpen: boolean): "complete" | "open" | "closed" {
  if (x >= SWIPE_COMPLETE && !wasOpen) return "complete";
  // An open row closes on a short push back; a closed one opens on a short pull.
  return x <= (wasOpen ? -SWIPE_ACTIONS + 40 : -48) ? "open" : "closed";
}
