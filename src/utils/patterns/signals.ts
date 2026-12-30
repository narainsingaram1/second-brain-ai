import type { BrainState, HealthDay } from "../../types";
import { habitDueOn } from "../dayPlan";
import { isValidDate, isValidTime } from "../events";
import { getLocalDateString } from "../habitStreaks";
import { clock, computeDeepHealth } from "../healthInsights";
import { hm } from "../healthMetrics";
import { classesOn } from "../repeat";
import { isFinished } from "../training";
import { moodByDay } from "./checkIns";
import { dateOfDay, dayNumber } from "./stats";

/**
 * Everything the app knows about a day, as numbers that can be compared: one signal per thing, one value per date.
 *
 * What matters most here is telling "none" from "not known". No tasks finished on a day the app was used is a real
 * zero; on a day it was never opened it is missing, and counting it as zero would invent patterns. So anything logged by
 * hand only counts on days something was logged, and only from when that kind of logging began.
 */
export type SignalKind = "hm" | "clock" | "count" | "rating" | "score" | "yesno" | "percent" | "amount";
export type SignalArea = "sleep" | "body" | "mind" | "work" | "habits" | "food" | "schedule" | "yours";
export const AREAS: Record<SignalArea, string> = { sleep: "Sleep", body: "Movement", mind: "How you feel", work: "Work and study", habits: "Habits", food: "Food", schedule: "Your schedule", yours: "Things you note" };

export interface Signal {
  id: string;
  label: string;
  area: SignalArea;
  /** Signals that are largely the same thing. Never compared with each other. */
  family: string;
  kind: SignalKind;
  /** "night" is the night that ended on that date's morning, so it comes before the day. */
  when: "night" | "day";
  /** Something the user can change, or that happens to them. */
  lever: boolean;
  /** Something worth improving. */
  outcome: boolean;
  /** Which way is good, where one way is. */
  better?: "up" | "down";
  /** Logged by hand in the app. Two of these are compared only on days the app was used. */
  logged: boolean;
  /** Reads after "after" (night) or "on days" (day), for the higher side: "longer sleep", "you walk more". */
  more: string;
  /** Something that either happened or didn't, as a thing: "a workout". Reads after "on days with" and "the night after". */
  thing?: string;
  /** As an outcome, going up and going down: "You finish more tasks". */
  moves: [string, string];
  /** What a value is called when it has a unit of its own: "tasks". */
  unit?: string;
  values: Map<string, number>;
}

const one = (v: number) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? `${r}` : r.toFixed(1); };
export function formatSignal(s: Pick<Signal, "kind" | "unit">, v: number): string {
  switch (s.kind) {
    case "hm": return v < 59.5 ? `${Math.max(0, Math.round(v))} min` : hm(Math.round(v));
    case "clock": return clock(v);
    case "count": return `${one(v)}${s.unit ? ` ${Math.abs(v - 1) < 0.05 && s.unit.endsWith("s") ? s.unit.slice(0, -1) : s.unit}` : ""}`;
    case "rating": return `${v.toFixed(1)} of 5`;
    case "score": return `${Math.round(v)}`;
    case "yesno": return `${Math.round(v * 100)}%`;
    case "percent": return `${Math.round(v)}%`;
    case "amount": return `${Math.round(v).toLocaleString("en-US")}${s.unit ? ` ${s.unit}` : ""}`;
  }
}
/** A difference, without its sign: "35 min", "1.4 tasks", "0.6 points". */
export function formatGap(s: Pick<Signal, "kind" | "unit">, v: number): string {
  const gap = Math.abs(v);
  if (s.kind === "hm" || s.kind === "clock") return gap < 60 ? `${Math.round(gap)} min` : hm(Math.round(gap));
  if (s.kind === "rating") return `${one(gap)} points`;
  if (s.kind === "score") return `${one(gap)} points`;
  if (s.kind === "yesno" || s.kind === "percent") return `${Math.round(s.kind === "yesno" ? gap * 100 : gap)} points`;
  return formatSignal(s, gap);
}
/** Rounds a dividing line to something a person would say: 7h 30m, 11:15 PM, 8,000 steps. */
export function roundEdge(s: Pick<Signal, "kind">, v: number): number {
  if (s.kind === "hm") return Math.round(v / 10) * 10;
  if (s.kind === "clock") return Math.round(v / 15) * 15;
  if (s.kind === "amount") { const step = v >= 3000 ? 500 : v >= 500 ? 50 : v >= 100 ? 10 : v >= 30 ? 5 : 1; return Math.round(v / step) * step; }
  return Math.round(v * 10) / 10;
}

const FAMILY_WORDS: Array<[RegExp, string]> = [
  [/\b(gym|work ?out|lift(ing)?|exercise|train(ing)?|run(ning)?|cardio)\b/i, "training"],
  [/\b(steps?|walk(ing)?|daylight|outside|outdoors)\b/i, "movement"],
  [/\b(sleep|bed(time)?|nap|wake)\b/i, "sleep"],
  [/\b(leet ?code|coding problems?|practice problems?)\b/i, "practice"],
];
const familyOf = (name: string, fallback: string) => FAMILY_WORDS.find(([re]) => re.test(name))?.[1] || fallback;
const minutesOf = (stamp: string) => Number(stamp.slice(11, 13)) * 60 + Number(stamp.slice(14, 16));
/** 11 PM is 23:00 and 1 AM is 25:00, so late nights sort after early ones. */
const bedMinutes = (stamp: string) => { const m = minutesOf(stamp); return m < 18 * 60 ? m + 1440 : m; };
const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The day each finished task was done. Older tasks have no time of their own; the activity log covers the recent ones. */
export function finishedTasks(state: BrainState): { byDay: Map<string, number>; since?: string } {
  const byDay = new Map<string, number>(), add = (d: string) => byDay.set(d, (byDay.get(d) || 0) + 1), untimed = new Map<string, number>();
  for (const t of state.tasks) {
    if (!t.completed && t.status !== "completed") continue;
    if (t.completedAt) add(t.completedAt.slice(0, 10)); else untimed.set(t.title, (untimed.get(t.title) || 0) + 1);
  }
  let since = [...byDay.keys()].sort()[0];
  const log = state.auditLog || [];
  for (const e of log) {
    if (e.entityType !== "task" || e.action !== "Completed Task") continue;
    const left = untimed.get(e.entityTitle), at = new Date(e.timestamp);
    if (!left || !Number.isFinite(at.getTime())) continue;
    untimed.set(e.entityTitle, left - 1);
    const day = getLocalDateString(at);
    add(day);
    if (!since || day < since) since = day;
  }
  return { byDay, since };
}

/** Days the user logged something themselves. Only these can hold a real zero. */
export function activeDays(state: BrainState, finished = finishedTasks(state)): Set<string> {
  const days = new Set<string>(finished.byDay.keys());
  for (const h of state.habits) for (const [d, v] of Object.entries(h.history || {})) if (v) days.add(d);
  for (const e of state.journalEntries || []) days.add(e.date);
  for (const c of state.checkIns || []) days.add(c.date);
  for (const t of state.trackerItems || []) for (const [d, v] of Object.entries(t.history || {})) if (Number(v) > 0) days.add(d);
  for (const n of state.knowledgeItems) if (n.createdAt) { const at = new Date(n.createdAt); if (Number.isFinite(at.getTime())) days.add(getLocalDateString(at)); }
  return days;
}

export const SIGNAL_DAYS = 180;
/** Someone who stops ticking something for this long has stopped tracking it, not failed at it. */
const LAPSE_DAYS = 14;

export function collectSignals(state: BrainState, today = getLocalDateString(), windowDays = SIGNAL_DAYS): Signal[] {
  const last = dayNumber(today), first = last - windowDays + 1, dates = Array.from({ length: windowDays }, (_, i) => dateOfDay(first + i));
  const from = dates[0], inWindow = (d: string) => d >= from && d <= today;
  // Today isn't over: its counts would read as a bad day. The night before it is.
  const wholeDays = dates.slice(0, -1);
  const out: Signal[] = [];
  const add = (s: Omit<Signal, "lever" | "outcome" | "logged" | "moves"> & Partial<Pick<Signal, "lever" | "outcome" | "logged" | "moves">>) => {
    if (s.values.size) out.push({ lever: false, outcome: false, logged: false, moves: [`${s.label} is higher`, `${s.label} is lower`], ...s });
  };
  const collect = (over: string[], read: (date: string) => number | undefined) => {
    const m = new Map<string, number>();
    for (const d of over) { const v = read(d); if (v !== undefined && Number.isFinite(v)) m.set(d, v); }
    return m;
  };

  // ---- Sleep and body (Apple Health, or typed in) ----
  const health = new Map<string, HealthDay>((state.healthDays || []).filter(d => inWindow(d.date)).map(d => [d.date, d]));
  const metric = (key: string, min = 0) => (d: string) => { const v = health.get(d)?.metrics[key]; return v !== undefined && v > min ? v : undefined; };
  add({ id: "sleep", label: "Sleep", area: "sleep", family: "sleep", kind: "hm", when: "night", lever: true, outcome: true, better: "up", more: "longer sleep",
    moves: ["You sleep longer", "You sleep less"], values: collect(dates, metric("sleepMin", 60)) });
  add({ id: "bedtime", label: "Bedtime", area: "sleep", family: "sleep", kind: "clock", when: "night", lever: true, outcome: true, better: "down", more: "a later bedtime",
    moves: ["You fall asleep later", "You fall asleep earlier"], values: collect(dates, d => { const s = health.get(d)?.sleepStart; return s ? bedMinutes(s) : undefined; }) });
  if (health.size >= 14) {
    const profile = (state.workspaces || []).find(w => w.template === "health")?.health;
    const scores = new Map(computeDeepHealth(state.healthDays || [], profile, today).nights.map(n => [n.date, n.score]));
    add({ id: "sleep_score", label: "Sleep score", area: "sleep", family: "sleep", kind: "score", when: "night", outcome: true, better: "up", more: "better sleep",
      moves: ["You sleep better", "You sleep worse"], values: collect(dates, d => scores.get(d)) });
  }
  add({ id: "hrv", label: "Heart rate variability", area: "body", family: "heart", kind: "amount", unit: "ms", when: "night", outcome: true, better: "up", more: "a higher HRV",
    moves: ["Your HRV is higher", "Your HRV is lower"], values: collect(dates, metric("hrv")) });
  add({ id: "steps", label: "Steps", area: "body", family: "movement", kind: "amount", unit: "steps", when: "day", lever: true, better: "up", more: "you walk more", values: collect(wholeDays, metric("steps")) });
  add({ id: "daylight", label: "Time in daylight", area: "body", family: "movement", kind: "hm", when: "day", lever: true, better: "up", more: "you get more daylight", values: collect(wholeDays, metric("daylightMin", -1)) });
  add({ id: "water", label: "Water", area: "food", family: "food", kind: "amount", unit: "ml", when: "day", lever: true, better: "up", more: "you drink more water", values: collect(wholeDays, metric("waterMl")) });

  // ---- Training: the training log and the watch, whichever saw it ----
  const trained = new Set<string>();
  for (const w of state.workouts || []) if (isFinished(w) && inWindow(w.date)) trained.add(w.date);
  for (const d of health.values()) if (d.workouts?.some(w => w.minutes >= 10)) trained.add(d.date);
  if (trained.size) {
    const start = [...trained].sort()[0], logged = [...trained].sort();
    add({ id: "workout", label: "Workout", area: "body", family: "training", kind: "yesno", when: "day", lever: true, better: "up", more: "you work out", thing: "a workout",
      values: collect(wholeDays, d => d < start ? undefined : trained.has(d) ? 1 : near(logged, d, LAPSE_DAYS) ? 0 : undefined) });
  }

  // ---- What the user logs in the app ----
  const finished = finishedTasks(state), active = activeDays(state, finished);
  const onActive = (since: string | undefined, read: (d: string) => number) => collect(wholeDays, d => since && d >= since && active.has(d) ? read(d) : undefined);
  const mood = moodByDay(state);
  add({ id: "mood", label: "Mood", area: "mind", family: "mood", kind: "rating", when: "day", outcome: true, better: "up", logged: true, more: "your mood is good",
    moves: ["Your mood is better", "Your mood is lower"], values: collect(dates, d => mood.get(d)) });
  const checkIns = new Map((state.checkIns || []).filter(c => inWindow(c.date)).map(c => [c.date, c]));
  add({ id: "energy", label: "Energy", area: "mind", family: "energy", kind: "rating", when: "day", outcome: true, better: "up", logged: true, more: "you have more energy",
    moves: ["You have more energy", "You have less energy"], values: collect(dates, d => checkIns.get(d)?.energy) });
  add({ id: "focus", label: "Focus", area: "mind", family: "focus", kind: "rating", when: "day", outcome: true, better: "up", logged: true, more: "you're focused",
    moves: ["You focus better", "You focus less well"], values: collect(dates, d => checkIns.get(d)?.focus) });
  add({ id: "stress", label: "Stress", area: "mind", family: "stress", kind: "rating", when: "day", lever: true, outcome: true, better: "down", logged: true, more: "you're more stressed",
    moves: ["You're more stressed", "You're less stressed"], values: collect(dates, d => checkIns.get(d)?.stress) });
  add({ id: "tasks", label: "Tasks finished", area: "work", family: "tasks", kind: "count", unit: "tasks", when: "day", lever: true, outcome: true, better: "up", logged: true, more: "you finish more tasks",
    moves: ["You finish more tasks", "You finish fewer tasks"], values: onActive(finished.since, d => finished.byDay.get(d) || 0) });

  const practice = new Map<string, number>();
  for (const t of state.trackerItems || []) for (const [d, n] of Object.entries(t.history || {})) if (Number(n) > 0 && inWindow(d)) practice.set(d, (practice.get(d) || 0) + Number(n));
  if (practice.size) {
    const days = [...practice.keys()].sort();
    add({ id: "practice", label: "Problems practiced", area: "work", family: "practice", kind: "count", unit: "problems", when: "day", lever: true, outcome: true, better: "up", logged: true, more: "you practice more problems",
      moves: ["You practice more problems", "You practice fewer problems"], values: onActive(days[0], d => practice.get(d) ?? (near(days, d, LAPSE_DAYS) ? 0 : NaN)) });
  }
  const scores = new Map<string, number[]>();
  for (const q of state.study?.quizzes || []) for (const a of q.attempts) {
    const at = new Date(a.at);
    if (a.total > 0 && Number.isFinite(at.getTime())) { const d = getLocalDateString(at), list = scores.get(d); if (list) list.push(a.score / a.total * 100); else scores.set(d, [a.score / a.total * 100]); }
  }
  add({ id: "quiz", label: "Quiz score", area: "work", family: "quiz", kind: "percent", when: "day", outcome: true, better: "up", more: "you score higher on quizzes",
    moves: ["You score higher on quizzes", "You score lower on quizzes"], values: collect(dates, d => { const s = scores.get(d); return s && s.reduce((a, b) => a + b, 0) / s.length; }) });

  // ---- Habits ----
  const kept = new Map<string, [number, number]>();
  for (const habit of state.habits) {
    const ticks = Object.keys(habit.history || {}).filter(d => habit.history[d]).sort();
    if (!ticks.length) continue;
    const values = collect(wholeDays, d => {
      if (d < ticks[0] || !habitDueOn(habit, d) || !active.has(d) || !near(ticks, d, LAPSE_DAYS)) return undefined;
      return habit.history[d] ? 1 : 0;
    });
    for (const [d, v] of values) { const k = kept.get(d) || [0, 0]; kept.set(d, [k[0] + v, k[1] + 1]); }
    add({ id: `habit:${habit.id}`, label: habit.name, area: "habits", family: familyOf(habit.name, `habit:${habit.id}`), kind: "yesno", when: "day", lever: true, better: "up", logged: true,
      more: `you do “${habit.name}”`, thing: `“${habit.name}”`, values });
  }
  if (state.habits.length >= 3) add({ id: "habits_kept", label: "Habits kept", area: "habits", family: "habits", kind: "percent", when: "day", outcome: true, better: "up", logged: true, more: "you keep more habits",
    moves: ["You keep more of your habits", "You keep fewer of your habits"], values: collect(wholeDays, d => { const k = kept.get(d); return k && k[1] >= 2 ? k[0] / k[1] * 100 : undefined; }) });

  // ---- Food: only days logged fully enough to mean anything ----
  const eaten = new Map<string, { n: number; calories: number; proteinG: number; sugarG: number; caffeineMg: number; alcoholG: number }>();
  for (const f of state.nutritionLogs || []) {
    if (!inWindow(f.date)) continue;
    const e = eaten.get(f.date) || { n: 0, calories: 0, proteinG: 0, sugarG: 0, caffeineMg: 0, alcoholG: 0 };
    e.n++; for (const k of ["calories", "proteinG", "sugarG", "caffeineMg", "alcoholG"] as const) e[k] += f.nutrients[k] || 0;
    eaten.set(f.date, e);
  }
  const wholeFood = (key: "calories" | "proteinG" | "sugarG" | "caffeineMg" | "alcoholG") => collect(wholeDays, d => { const e = eaten.get(d); return e && e.n >= 2 && e.calories >= 800 ? e[key] : undefined; });
  const food = (id: string, label: string, unit: string, key: Parameters<typeof wholeFood>[0], more: string, better?: "up" | "down", family = "food") => {
    const values = wholeFood(key);
    if ([...values.values()].some(v => v > 0)) add({ id, label, area: "food", family, kind: "amount", unit, when: "day", lever: true, better, more, values });
  };
  food("calories", "Calories", "kcal", "calories", "you eat more");
  food("protein", "Protein", "g", "proteinG", "you eat more protein", "up");
  food("sugar", "Sugar", "g", "sugarG", "you eat more sugar", "down");
  food("caffeine", "Caffeine", "mg", "caffeineMg", "you have more caffeine", undefined, "caffeine");
  food("alcohol", "Alcohol", "g", "alcoholG", "you drink more alcohol", "down", "alcohol");

  // ---- The shape of the day ----
  const events = (state.events || []).filter(e => isValidDate(e.date)), starts = [...events.map(e => e.date), ...(state.study?.courses || []).filter(c => c.meetings?.length).map(c => c.startsOn || (c.createdAt || today).slice(0, 10))].sort();
  if (starts.length) {
    const spent = new Map<string, number>();
    for (const e of events) if (isValidTime(e.startTime) && isValidTime(e.endTime)) spent.set(e.date, (spent.get(e.date) || 0) + Math.max(0, toMinutes(e.endTime!) - toMinutes(e.startTime!)));
    add({ id: "busy", label: "Time in classes and events", area: "schedule", family: "busy", kind: "hm", when: "day", lever: true, more: "your calendar is fuller",
      values: collect(wholeDays, d => d < starts[0] ? undefined : (spent.get(d) || 0) + classesOn(state, d).reduce((n, c) => n + Math.max(0, toMinutes(c.end) - toMinutes(c.start)), 0)) });
  }
  const due = new Map<string, number>();
  for (const t of state.tasks) if (isValidDate(t.dueDate)) due.set(t.dueDate, (due.get(t.dueDate) || 0) + 1);
  if (due.size) { const since = [...due.keys()].sort()[0];
    add({ id: "deadlines", label: "Things due", area: "schedule", family: "tasks", kind: "count", unit: "things due", when: "day", lever: true, more: "more is due", values: onActive(since, d => due.get(d) || 0) }); }

  // ---- The user's own factors: check-in chips and Health day tags with the same name are one thing ----
  const factors = new Map<string, { label: string; on: Set<string> }>();
  const note = (label: string, d: string) => { const k = label.toLocaleLowerCase(), f = factors.get(k) || { label, on: new Set<string>() }; f.on.add(d); factors.set(k, f); };
  for (const c of checkIns.values()) for (const f of c.factors) note(f, c.date);
  for (const d of health.values()) for (const t of d.tags || []) note(t, d.date);
  for (const [key, f] of factors) {
    const since = [...f.on].sort()[0], tagged = [...health.values()].some(d => d.tags?.some(t => t.toLocaleLowerCase() === key));
    add({ id: `factor:${key}`, label: f.label, area: "yours", family: familyOf(f.label, /alcohol|drink|beer|wine/i.test(key) ? "alcohol" : /caffeine|coffee|energy drink/i.test(key) ? "caffeine" : `factor:${key}`), kind: "yesno", when: "day", lever: true, logged: true,
      // Without a check-in there is no saying it didn't happen, unless tags are how the user keeps track.
      more: `you note “${f.label}”`, thing: `“${f.label}”`, values: collect(dates, d => f.on.has(d) ? 1 : d >= since && (checkIns.has(d) || tagged && health.has(d)) ? 0 : undefined) });
  }
  return out;
}

/** Whether any of the sorted dates is within `days` of this one. */
function near(sorted: string[], date: string, days: number): boolean {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < date) lo = mid + 1; else hi = mid; }
  const at = dayNumber(date);
  return (lo < sorted.length && dayNumber(sorted[lo]) - at <= days) || (lo > 0 && at - dayNumber(sorted[lo - 1]) <= days);
}
