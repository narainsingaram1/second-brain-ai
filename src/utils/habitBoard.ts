import type { Habit } from "../types";
import { getLocalDateString, habitDueOn } from "./habitStreaks";

const parse = (date: string) => { const [y, m, d] = date.split("-").map(Number); return new Date(y, m - 1, d, 12); };
/** The calendar day some days before or after another. Steps by date, so a clock change never skips or repeats a day. */
export function addDays(date: string, days: number): string {
  const d = parse(date);
  d.setDate(d.getDate() + days);
  return getLocalDateString(d);
}
/** That many days in a row, oldest first, ending on `end`. */
export const daysEnding = (end: string, count: number): string[] => Array.from({ length: count }, (_, i) => addDays(end, i - count + 1));

export interface HabitDay {
  date: string;
  done: boolean;
  /** The habit is scheduled that day. */
  due: boolean;
  /** Joined to a done day before or after it, looking past days off. A day off between two done days is joined both ways. */
  before: boolean;
  after: boolean;
}

/** One day of a habit's chain. */
export function habitDay(habit: Habit, date: string): HabitDay {
  const done = !!habit.history?.[date], due = habitDueOn(habit, date);
  const joins = (step: 1 | -1) => {
    // No schedule has more than five days off in a row.
    for (let i = 1, at = addDays(date, step); i <= 6; i++, at = addDays(at, step)) {
      if (habit.history?.[at]) return true;
      if (habitDueOn(habit, at)) return false;
    }
    return false;
  };
  const open = done || !due, before = open && joins(-1), after = open && joins(1);
  return done ? { date, done, due, before, after } : { date, done, due, before: before && after, after: before && after };
}

/** Scheduled days done over the last `days`, counted from the first check-in. Today only counts once it is done. */
export function habitRate(habit: Habit, today: string, days: number): { done: number; of: number } {
  const first = Object.keys(habit.history || {}).filter((d) => habit.history[d]).sort()[0];
  if (!first) return { done: 0, of: 0 };
  const counted = daysEnding(today, days).filter((d) => d >= first && habitDueOn(habit, d) && (d !== today || habit.history[d]));
  return { done: counted.filter((d) => habit.history[d]).length, of: counted.length };
}

export type HabitPart = "morning" | "afternoon" | "evening" | "anytime" | "off";
const PARTS: { id: HabitPart; label: string }[] = [
  { id: "morning", label: "Morning" }, { id: "afternoon", label: "Afternoon" }, { id: "evening", label: "Evening" },
  { id: "anytime", label: "Any time" }, { id: "off", label: "Not today" },
];
/** Habits in the order the day runs, with those not scheduled today last. */
export function habitsByPart(habits: Habit[], today: string): { id: HabitPart; label: string; habits: Habit[] }[] {
  const part = (h: Habit): HabitPart => (!habitDueOn(h, today) ? "off" : h.timeOfDay || "anytime");
  return PARTS.map((p) => ({ ...p, habits: habits.filter((h) => part(h) === p.id) })).filter((p) => p.habits.length);
}

/** How many of today's habits are done. */
export function habitsToday(habits: Habit[], today: string): { done: number; due: number } {
  const due = habits.filter((h) => habitDueOn(h, today));
  return { done: due.filter((h) => h.history?.[today]).length, due: due.length };
}
