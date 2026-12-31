import type { BrainState } from "../types";
import { getLocalDateString } from "./habitStreaks";
import { sessionSets, sessionVolume } from "./training";
import type { Scalar } from "./viewExpr";

/**
 * Live figures for a card, worked out from the user's own records on their device. The model describes the question
 * ("completed tasks by week"); the numbers are never its own, and they change as the records do.
 */
export type Row = Record<string, Scalar | string[] | undefined>;
export type Condition = Scalar | Scalar[] | { gt?: Scalar; gte?: Scalar; lt?: Scalar; lte?: Scalar; not?: Scalar | Scalar[]; contains?: string };
export type Bucket = "day" | "week" | "month" | "year" | "weekday" | "hour";
export interface LiveQuery {
  from: string;
  /** Group by a field, or a stretch of time on `date`. */
  by?: string;
  dateField?: string;
  split?: string;
  measure: "count" | "sum" | "avg" | "min" | "max" | "median" | "last";
  /** The number each measure reads. Several fields make several series. */
  fields: string[];
  where: Record<string, Condition>;
  /** Only the last N days, counting today; `next` looks ahead. */
  last?: number;
  next?: number;
  sort?: "asc" | "desc" | "label";
  limit?: number;
  cumulative?: boolean;
}
export interface LiveResult { labels: string[]; keys: string[]; series: Array<{ name: string; values: Array<number | null> }>; time: boolean; records: number }

export const BUCKETS: readonly string[] = ["day", "week", "month", "year", "weekday", "hour"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MOODS: Record<string, number> = { stressed: 1, tired: 2, neutral: 3, great: 4, ecstatic: 5 };
const words = (v: string) => v.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
/** A stored time as a local date: an ISO time in UTC may fall on another day here. */
const day = (v: unknown): string | null => {
  if (typeof v !== "string" || !v) return null;
  if (/T.*(Z|[+-]\d\d:?\d\d)$/.test(v)) { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : getLocalDateString(d); }
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
};
const numbers = (o: Record<string, unknown> | undefined): Row => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => typeof v === "number")) as Row;

type Source = { label: string; fields: string; rows: (s: BrainState, today: string) => Row[] };
export const SOURCES: Record<string, Source> = {
  tasks: { label: "tasks", fields: "title, section, subsection, status (not_started, in_progress, completed), priority, tags, date (due), completedAt, estimate (minutes), open, overdue",
    rows: (s, today) => s.tasks.map(t => ({ id: `task:${t.id}`, title: t.title, section: t.section, subsection: t.subsection || "None", status: t.status, priority: t.priority, tags: t.tags || [],
      date: day(t.dueDate), dueDate: day(t.dueDate), completedAt: day(t.completedAt), estimate: t.estimate ?? null, hour: t.dueTime?.slice(0, 2) ?? null, open: t.status !== "completed", overdue: t.status !== "completed" && !!t.dueDate && t.dueDate < today })) },
  habits: { label: "habits", fields: "name, frequency, streak, best, doneToday, total",
    rows: (s, today) => s.habits.map(h => ({ id: `habit:${h.id}`, name: h.name, title: h.name, frequency: h.frequency, streak: h.streak, best: h.bestStreak, doneToday: !!h.history?.[today], total: Object.values(h.history || {}).filter(Boolean).length })) },
  habit_days: { label: "habits", fields: "one row per day a habit was done: name, date",
    rows: s => s.habits.flatMap(h => Object.keys(h.history || {}).filter(d => h.history[d]).map(d => ({ id: `habit:${h.id}`, name: h.name, title: h.name, date: day(d) }))) },
  events: { label: "calendar", fields: "title, kind, date, hour, minutes",
    rows: s => (s.events || []).map(e => { const at = (t?: string) => t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null, a = at(e.startTime), b = at((e as { endTime?: string }).endTime); return { id: `event:${e.id}`, title: e.title, kind: e.kind, date: day(e.date), hour: e.startTime?.slice(0, 2) ?? null, minutes: a !== null && b !== null && b > a ? b - a : null }; }) },
  journal: { label: "journal", fields: "title, date, mood (word), moodScore (1 to 5), tags, wins, challenges",
    rows: s => s.journalEntries.map(j => ({ id: `journal:${j.id}`, title: j.title, date: day(j.date), mood: j.mood, moodScore: MOODS[j.mood] ?? null, tags: j.tags || [], wins: j.wins?.length || 0, challenges: j.challenges?.length || 0 })) },
  notes: { label: "notes", fields: "title, folder, tags, status, date (created), updated, words",
    rows: s => { const folders = new Map((s.noteFolders || []).map(f => [f.id, f.name])); return s.knowledgeItems.map(n => ({ id: `knowledge:${n.id}`, title: n.title || n.subject, folder: n.folderId && folders.get(n.folderId) || "Unfiled", tags: n.tags || [], status: n.status, date: day(n.createdAt || n.startDate), updated: day(n.updatedAt), words: (n.content || "").split(/\s+/).filter(Boolean).length })); } },
  health: { label: "Health", fields: "one row per day: date, tags, steps, sleepMin, sleepHours, deepMin, remMin, restingHr, hrv, exerciseMin, activeKcal, distanceKm, weightKg, weight (their unit), bodyFatPct, vo2max, waterMl, daylightMin",
    rows: s => { const lb = s.workspaces?.some(w => w.health?.weightUnit === "lb"); return (s.healthDays || []).map(d => ({ ...numbers(d.metrics), id: `health:${d.id}`, title: d.date, date: day(d.date), tags: d.tags || [], sleepHours: d.metrics?.sleepMin ? d.metrics.sleepMin / 60 : null, weight: d.metrics?.weightKg ? d.metrics.weightKg * (lb ? 2.20462 : 1) : null })); } },
  check_ins: { label: "check-ins", fields: "date, mood, energy, focus, stress (each 1 to 5), factors",
    rows: s => (s.checkIns || []).map(c => ({ id: `checkin:${c.id}`, title: c.date, date: day(c.date), mood: c.mood ?? null, energy: c.energy ?? null, focus: c.focus ?? null, stress: c.stress ?? null, factors: c.factors || [] })) },
  workouts: { label: "workouts", fields: "name, date, minutes, sets, volumeKg, exercises",
    rows: s => (s.workouts || []).map(w => ({ id: `workout:${w.id}`, name: w.name, title: w.name, date: day(w.date), minutes: w.durationMin ?? null, sets: sessionSets(w), volumeKg: sessionVolume(w), exercises: w.exercises.length })) },
  sets: { label: "workouts", fields: "one row per set lifted: exercise, date, reps, weightKg, weight (their unit), rpe",
    rows: s => { const lb = s.workspaces?.some(w => w.health?.weightUnit === "lb"); return (s.workouts || []).flatMap(w => w.exercises.flatMap(e => e.sets.map(x => ({ id: `workout:${w.id}`, exercise: e.name, title: e.name, date: day(w.date), reps: x.reps ?? null, weightKg: x.weightKg ?? null, weight: x.weightKg === undefined ? null : x.weightKg * (lb ? 2.20462 : 1), rpe: x.rpe ?? null })))); } },
  food: { label: "Nutrition", fields: "one row per food logged: name, meal, date, grams, calories, protein, carbs, fat, fiber, sugar, sodium",
    rows: s => (s.nutritionLogs || []).map(n => ({ ...numbers(n.nutrients as Record<string, unknown>), id: `nutrition_log:${n.id}`, name: n.name, title: n.name, meal: n.meal, date: day(n.date), grams: n.grams, hour: n.time?.slice(0, 2) ?? null })) },
  applications: { label: "applications", fields: "title (role), company, status, date (applied), followUpDate, location, jobType, tags",
    rows: s => (s.trackerItems || []).filter(t => t.kind === "job_application").map(t => ({ ...text(t.fields), id: `tracker:${t.id}`, title: t.title, company: t.subject, status: t.status, tags: t.tags || [], date: day(t.fields?.appliedDate) || day(t.createdAt) })) },
  problems: { label: "coding practice", fields: "title, topic, difficulty, status, date (last practiced), nextReview, tags",
    rows: s => (s.trackerItems || []).filter(t => t.kind === "leetcode").map(t => ({ ...text(t.fields), id: `tracker:${t.id}`, title: t.title, status: t.status, tags: t.tags || [], topic: typeof t.fields?.topic === "string" ? t.fields.topic.split(",").map(x => x.trim()).filter(Boolean) : t.subject || null, date: day(t.fields?.lastPractice) })) },
  quiz_attempts: { label: "quizzes", fields: "one row per attempt: quiz, course, date, percent, score, total",
    rows: s => { const courses = new Map((s.study?.courses || []).map(c => [c.id, c.code || c.name])); return (s.study?.quizzes || []).flatMap(q => (q.attempts || []).map(a => ({ id: `quiz:${q.id}`, quiz: q.title, title: q.title, course: courses.get(q.courseId) || "None", date: day(a.at), percent: a.total ? a.score / a.total * 100 : null, score: a.score, total: a.total }))); } },
  flashcards: { label: "flashcards", fields: "one row per card: deck, course, date (due), reps, lapses, interval (days)",
    rows: s => { const courses = new Map((s.study?.courses || []).map(c => [c.id, c.code || c.name])); return (s.study?.decks || []).flatMap(d => d.cards.map(c => ({ id: `deck:${d.id}`, deck: d.title, title: d.title, course: courses.get(d.courseId) || "None", date: day(c.due), reps: c.reps, lapses: c.lapses, interval: c.interval }))); } },
};
function text(fields: Record<string, unknown> | undefined): Row { return Object.fromEntries(Object.entries(fields || {}).filter(([, v]) => typeof v === "string" || typeof v === "number")) as Row; }
const ALIASES: Record<string, string> = { task: "tasks", todos: "tasks", habit: "habits", habit_history: "habit_days", habit_completions: "habit_days", habithistory: "habit_days", event: "events", calendar: "events", journalentries: "journal", journal_entries: "journal", knowledge: "notes", note: "notes", knowledgeitems: "notes",
  healthdays: "health", health_days: "health", sleep: "health", checkins: "check_ins", checkin: "check_ins", workout: "workouts", nutrition: "food", nutritionlogs: "food", nutrition_logs: "food", jobs: "applications", job_applications: "applications", tracker: "applications", leetcode: "problems", quizzes: "quiz_attempts", quiz: "quiz_attempts", cards: "flashcards", decks: "flashcards" };
export const sourceName = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_"), name = ALIASES[key] || key;
  return Object.prototype.hasOwnProperty.call(SOURCES, name) ? name : undefined;
};

// The rows of a source, kept until the records they came from change. State is immutable, so identity is enough.
const kept = new Map<string, { from: unknown[]; today: string; rows: Row[] }>();
const FROM: Record<string, (s: BrainState) => unknown[]> = {
  tasks: s => [s.tasks], habits: s => [s.habits], habit_days: s => [s.habits], events: s => [s.events], journal: s => [s.journalEntries], notes: s => [s.knowledgeItems, s.noteFolders], health: s => [s.healthDays, s.workspaces],
  check_ins: s => [s.checkIns], workouts: s => [s.workouts], sets: s => [s.workouts, s.workspaces], food: s => [s.nutritionLogs], applications: s => [s.trackerItems], problems: s => [s.trackerItems], quiz_attempts: s => [s.study], flashcards: s => [s.study],
};
export function sourceRows(state: BrainState, source: string, today = getLocalDateString()): Row[] {
  const from = FROM[source](state), had = kept.get(source);
  if (had && had.today === today && had.from.every((x, i) => x === from[i])) return had.rows;
  const rows = SOURCES[source].rows(state, today);
  kept.set(source, { from, today, rows });
  return rows;
}

const at = (date: string) => new Date(`${date}T12:00:00`);
const shift = (date: string, days: number) => { const d = at(date); d.setDate(d.getDate() + days); return getLocalDateString(d); };
const monday = (date: string) => shift(date, -((at(date).getDay() + 6) % 7));
function bucketOf(date: string, bucket: Bucket): string {
  return bucket === "day" ? date : bucket === "week" ? monday(date) : bucket === "month" ? date.slice(0, 7) : bucket === "year" ? date.slice(0, 4) : String((at(date).getDay() + 6) % 7);
}
function bucketLabel(key: string, bucket: Bucket, years: boolean): string {
  if (bucket === "weekday") return WEEKDAYS[Number(key)];
  if (bucket === "hour") return new Date(2000, 0, 1, Number(key)).toLocaleTimeString([], { hour: "numeric" });
  if (bucket === "year") return key;
  if (bucket === "month") return at(`${key}-01`).toLocaleDateString(undefined, { month: "short", ...(years ? { year: "2-digit" } : {}) });
  return at(key).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(years ? { year: "2-digit" } : {}) });
}
/** Every step of time between two keys, so a quiet week shows as a gap or a zero instead of vanishing. */
function everyKey(first: string, last: string, bucket: Bucket): string[] {
  if (bucket === "weekday") return WEEKDAYS.map((_, i) => String(i));
  if (bucket === "hour") return Array.from({ length: Number(last) - Number(first) + 1 }, (_, i) => String(Number(first) + i).padStart(2, "0"));
  const out: string[] = [];
  for (let key = first; key <= last && out.length < 800;) {
    out.push(key);
    if (bucket === "year") key = String(Number(key) + 1);
    else if (bucket === "month") { const d = at(`${key}-01`); d.setMonth(d.getMonth() + 1); key = getLocalDateString(d).slice(0, 7); }
    else key = shift(key, bucket === "week" ? 7 : 1);
  }
  return out;
}

const same = (a: Scalar, b: Scalar) => a === b || a !== null && b !== null && String(a).toLowerCase() === String(b).toLowerCase();
const inList = (value: Row[string], wanted: Scalar[]) => Array.isArray(value) ? value.some(v => wanted.some(w => same(v, w))) : wanted.some(w => same(value ?? null, w));
/** "today", "+7d" and "-2w" stand for dates, so a saved card keeps meaning the same thing tomorrow. */
function limitValue(v: Scalar, today: string): Scalar {
  if (typeof v !== "string") return v;
  if (v === "today") return today;
  const m = /^([+-])(\d{1,4})([dwm])$/.exec(v);
  return m ? shift(today, (m[1] === "-" ? -1 : 1) * Number(m[2]) * (m[3] === "d" ? 1 : m[3] === "w" ? 7 : 30)) : v;
}
function passes(row: Row, where: LiveQuery["where"], today: string): boolean {
  return Object.entries(where).every(([field, rule]) => {
    const value = row[field];
    if (rule === null || typeof rule !== "object") return inList(value, [limitValue(rule, today)]);
    if (Array.isArray(rule)) return !rule.length || inList(value, rule);
    if (rule.not !== undefined && inList(value, Array.isArray(rule.not) ? rule.not : [rule.not])) return false;
    if (rule.contains !== undefined && !(Array.isArray(value) ? value.join(" ") : String(value ?? "")).toLowerCase().includes(rule.contains.toLowerCase())) return false;
    const test = (limit: Scalar | undefined, ok: (order: number) => boolean) => {
      if (limit === undefined) return true;
      const to = limitValue(limit, today);
      if (value === null || value === undefined || Array.isArray(value) || to === null) return false;
      return ok(typeof value === "number" || typeof to === "number" ? Number(value) - Number(to) : String(value) < String(to) ? -1 : String(value) > String(to) ? 1 : 0);
    };
    return test(rule.gt, o => o > 0) && test(rule.gte, o => o >= 0) && test(rule.lt, o => o < 0) && test(rule.lte, o => o <= 0);
  });
}

/** The records a query is about, newest or soonest rules aside: what a live table lists. */
export function liveRows(state: BrainState, q: Pick<LiveQuery, "from" | "where" | "last" | "next" | "dateField">, today = getLocalDateString()): Row[] {
  const field = q.dateField || "date", from = q.last ? shift(today, 1 - q.last) : q.next ? today : undefined, to = q.next ? shift(today, q.next) : q.last ? today : undefined;
  return sourceRows(state, q.from, today).filter(row => {
    if (from) { const d = row[field]; if (typeof d !== "string" || d < from || d > to!) return false; }
    return passes(row, q.where, today);
  });
}

const middle = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export function runLive(state: BrainState, q: LiveQuery, today = getLocalDateString()): LiveResult {
  const rows = liveRows(state, q, today), bucket = q.by && BUCKETS.includes(q.by) ? q.by as Bucket : undefined, dateField = q.dateField || "date";
  const groupOf = (row: Row): string[] => {
    if (!q.by) return ["All"];
    if (bucket === "hour") return typeof row.hour === "string" ? [row.hour] : [];
    if (bucket) { const d = row[dateField]; return typeof d === "string" ? [bucketOf(d, bucket)] : []; }
    const v = row[q.by];
    return Array.isArray(v) ? v : v === null || v === undefined || v === "" ? ["None"] : [String(v)];
  };
  const splitOf = (row: Row): string[] => { if (!q.split) return [""]; const v = row[q.split]; return Array.isArray(v) ? v : [v === null || v === undefined || v === "" ? "None" : String(v)]; };
  const fields = q.fields.length ? q.fields : [""], groups = new Map<string, Map<string, Row[]>>(), sizes = new Map<string, number>();
  for (const row of rows) for (const key of groupOf(row)) {
    const parts = groups.get(key) || new Map<string, Row[]>();
    groups.set(key, parts);
    for (const part of splitOf(row)) { const list = parts.get(part); if (list) list.push(row); else parts.set(part, [row]); sizes.set(part, (sizes.get(part) || 0) + 1); }
  }
  let keys = [...groups.keys()];
  if (bucket) {
    keys.sort();
    if (keys.length) {
      // The whole stretch asked for, not just the part that has records.
      const spans = bucket !== "weekday" && bucket !== "hour", first = spans && q.last ? bucketOf(shift(today, 1 - q.last), bucket) : keys[0], last = spans && q.next ? bucketOf(shift(today, q.next), bucket) : spans && q.last ? bucketOf(today, bucket) : keys[keys.length - 1];
      keys = everyKey(first < keys[0] ? first : keys[0], last > keys[keys.length - 1] ? last : keys[keys.length - 1], bucket);
    }
  }
  // Rows are in stored order; "last" means the latest by date.
  const measure = (list: Row[] | undefined, field: string): number | null => {
    if (q.measure === "count" && !field) return list?.length || 0;
    const values = (list || []).filter(r => typeof r[field] === "number" || typeof r[field] === "boolean");
    if (q.measure === "count") return values.length;
    if (!values.length) return q.measure === "sum" ? 0 : null;
    if (q.measure === "last") return Number(values.reduce((a, b) => String(b[dateField] ?? "") >= String(a[dateField] ?? "") ? b : a)[field]);
    const v = values.map(r => Number(r[field]));
    return q.measure === "sum" ? v.reduce((a, b) => a + b, 0) : q.measure === "avg" ? v.reduce((a, b) => a + b, 0) / v.length : q.measure === "median" ? middle(v) : v.reduce((a, b) => q.measure === "min" ? Math.min(a, b) : Math.max(a, b));
  };
  const parts = q.split ? [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 8).map(p => p[0]) : [""];
  let series = parts.flatMap(part => fields.map(field => ({ name: part ? words(part) : field ? words(field) : words(SOURCES[q.from].label), values: keys.map(key => measure(groups.get(key)?.get(part), field)) })));
  if (!bucket) {
    const total = keys.map((_, i) => series.reduce((n, s) => n + (s.values[i] || 0), 0)), order = keys.map((_, i) => i);
    if (q.sort === "label") order.sort((a, b) => keys[a].localeCompare(keys[b], undefined, { numeric: true })); else order.sort((a, b) => q.sort === "asc" ? total[a] - total[b] : total[b] - total[a]);
    const top = order.slice(0, q.limit || 24);
    keys = top.map(i => keys[i]); series = series.map(s => ({ ...s, values: top.map(i => s.values[i]) }));
  } else if (q.limit && keys.length > q.limit) { keys = keys.slice(-q.limit); series = series.map(s => ({ ...s, values: s.values.slice(-q.limit!) })); }
  if (q.cumulative) series = series.map(s => { let n = 0; return { ...s, values: s.values.map(v => n += v || 0) }; });
  const years = new Set(keys.map(k => k.slice(0, 4))).size > 1 && bucket !== "weekday" && bucket !== "hour";
  return { labels: keys.map(k => bucket ? bucketLabel(k, bucket, years) : q.by && q.by !== "title" && q.by !== "name" && /^[a-z_]+$/.test(k) ? words(k) : k), keys, series, time: bucket === "day" || bucket === "week" || bucket === "month" || bucket === "year", records: rows.length };
}
