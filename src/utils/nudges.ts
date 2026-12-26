import type { BrainState, CalendarEvent, Habit, NudgeSettings, Task } from "../types";
import { formatTime, isValidDate, isValidTime } from "./events";
import { getLocalDateString, wallNow } from "./habitStreaks";

/**
 * Reminders: what should tap the user on the shoulder right now. Plain rules, so they cost nothing and work offline.
 * The app (while it is open) and the server (over Telegram, when it isn't) both use these.
 */
export const TASK_LEAD_MINUTES = 120, EVENT_LEAD_MINUTES = 30, EVENING_HOUR = 19;
/** A reminder whose time passed while nothing was running still goes out within this long. */
export const LATE_MINUTES = 180;
const OPEN_LATE_MINUTES = 24 * 60, STREAK_WORTH_SAVING = 3;

/** A moment on the user's own clock, "YYYY-MM-DDTHH:MM", with no time zone: it means that time wherever they are. */
export const isRemindAt = (value: unknown): value is string => typeof value === "string" && value.length === 16 && value[10] === "T" && isValidDate(value.slice(0, 10)) && isValidTime(value.slice(11));
/** Minutes on a clock that only ever compares wall times with wall times. */
export function wallMinutes(date: string, time: string): number {
  const [y, mo, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) / 60_000;
}
export interface WallClock { date: string; hour: number; minutes: number }
export function deviceClock(now = wallNow()): WallClock {
  const date = getLocalDateString(now), pad = (n: number) => String(n).padStart(2, "0");
  return { date, hour: now.getHours(), minutes: wallMinutes(date, `${pad(now.getHours())}:${pad(now.getMinutes())}`) };
}
/** `minutes` from now on the user's clock, for "remind me again in an hour". */
export function remindIn(minutes: number, now = wallNow()): string {
  const at = new Date(now.getTime() + minutes * 60_000), pad = (n: number) => String(n).padStart(2, "0");
  return `${getLocalDateString(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
export const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** "today", "tomorrow", or "Mon, Dec 28". */
export const dayLabel = (date: string, today = getLocalDateString()) => date === today ? "today" : date === shiftDay(today, 1) ? "tomorrow"
  : new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
/** "Today at 5:00 PM", "Tomorrow at 9:00 AM", "Mon, Dec 28 at 9:00 AM". */
export function remindLabel(at: string, today = getLocalDateString()): string {
  const day = dayLabel(at.slice(0, 10), today);
  return `${day[0].toUpperCase()}${day.slice(1)} at ${formatTime(at.slice(11))}`;
}
export function untilLabel(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  const hours = Math.floor(minutes / 60), rest = Math.round(minutes % 60);
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export const isOpenTask = (t: Pick<Task, "status" | "completed">) => t.status !== "completed" && !t.completed;
export const nudgeSettings = (state: Pick<BrainState, "preferences">): NudgeSettings => ({ on: state.preferences?.nudges?.on !== false, evening: state.preferences?.nudges?.evening !== false });

/** Reminders the user asked for whose time has come. The key holds the time, so moving one makes it a new reminder. */
export function askedReminders(tasks: Task[], clock: WallClock, late = LATE_MINUTES): { key: string; task: Task }[] {
  return tasks.flatMap((task) => {
    if (!isOpenTask(task) || !isRemindAt(task.remindAt)) return [];
    const since = clock.minutes - wallMinutes(task.remindAt.slice(0, 10), task.remindAt.slice(11));
    return since >= 0 && since <= late ? [{ key: `remind:${task.id}:${task.remindAt}`, task }] : [];
  });
}

const names = (items: string[]) => { const shown = items.slice(0, 3).map((t) => (t.length > 60 ? `${t.slice(0, 59)}…` : t)); return items.length > 3 ? `${shown.join(", ")} and ${items.length - 3} more` : shown.join(", "); };
/** The evening look ahead: what is still open today, what tomorrow holds, and streaks about to end. Null when there is nothing. */
export function eveningLines(tasks: Task[], events: CalendarEvent[], habits: Habit[], date: string): string[] {
  const tomorrow = shiftDay(date, 1), open = tasks.filter(isOpenTask), day = new Date(`${date}T12:00:00Z`).getUTCDay(), weekend = day === 0 || day === 6;
  const left = open.filter((t) => t.dueDate === date), next = open.filter((t) => t.dueDate === tomorrow), ahead = events.filter((e) => e.date === tomorrow);
  const streaks = habits.filter((h) => h.streak >= STREAK_WORTH_SAVING && !h.history?.[date] && (h.frequency === "daily" || (h.frequency === "weekends") === weekend));
  return [
    left.length ? `Still open today: ${names(left.map((t) => t.title))}` : "",
    next.length ? `Due tomorrow: ${names(next.map((t) => (t.dueTime ? `${t.title} (${formatTime(t.dueTime)})` : t.title)))}` : "",
    ahead.length ? `Tomorrow: ${names(ahead.map((e) => (e.startTime ? `${e.title} at ${formatTime(e.startTime)}` : e.title)))}` : "",
    streaks.length ? `Streaks to keep: ${names(streaks.map((h) => `${h.name} (${h.streak} days)`))}` : "",
  ].filter(Boolean);
}

export interface Nudge { key: string; kind: "remind" | "task" | "event" | "evening"; title: string; lines: string[]; id?: string }
/** Everything due on this device now. The caller remembers which keys it has already shown. */
export function dueNudges(state: BrainState, now = wallNow()): Nudge[] {
  const settings = nudgeSettings(state), clock = deviceClock(now), nudges: Nudge[] = [];
  if (settings.on) {
    const asked = askedReminders(state.tasks, clock, OPEN_LATE_MINUTES), reminding = new Set(asked.map((a) => a.task.id));
    for (const { key, task } of asked) nudges.push({ key, kind: "remind", id: task.id, title: task.title, lines: [task.dueDate && task.dueDate !== clock.date ? `Due ${dayLabel(task.dueDate, clock.date)}` : "You asked to be reminded"] });
    for (const task of state.tasks) {
      if (!isOpenTask(task) || !task.dueTime || !isValidDate(task.dueDate) || reminding.has(task.id)) continue;
      const left = wallMinutes(task.dueDate, task.dueTime) - clock.minutes;
      if (left > 0 && left <= TASK_LEAD_MINUTES) nudges.push({ key: `task:${task.id}:${task.dueDate}:${task.dueTime}`, kind: "task", id: task.id, title: task.title, lines: [`Due in ${untilLabel(left)}, at ${formatTime(task.dueTime)}`] });
    }
    for (const event of state.events || []) {
      if (!event.startTime) continue;
      const left = wallMinutes(event.date, event.startTime) - clock.minutes;
      if (left > 0 && left <= EVENT_LEAD_MINUTES) nudges.push({ key: `event:${event.id}:${event.date}:${event.startTime}`, kind: "event", id: event.id, title: event.title, lines: [`Starts in ${untilLabel(left)}${event.location ? ` at ${event.location}` : ""}`] });
    }
  }
  if (settings.evening && clock.hour >= EVENING_HOUR) {
    const lines = eveningLines(state.tasks, state.events || [], state.habits, clock.date);
    if (lines.length) nudges.push({ key: `evening:${clock.date}`, kind: "evening", title: "Before the day ends", lines });
  }
  return nudges;
}
