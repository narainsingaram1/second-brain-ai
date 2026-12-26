import type { BrainState, DayPlan, Habit, PlanBlock, PlanningSettings, Task } from "../types";
import { eventTimeLabel, isValidTime } from "./events";
import { getLocalDateString, wallNow } from "./habitStreaks";
import { classesOn, normalizeEstimate, shiftDate, weekdayOf } from "./repeat";
import { reviewSummary } from "./review";

/**
 * Plan my day. Everything with a set time (classes, events, Google Calendar) goes in first; meals, habits, the planned
 * workout, reviews and tasks are fitted around it. Plain rules, so a plan is instant, free and never double-books. AI is
 * only used beside it: to estimate how long tasks take and to turn "gym at 6, leave by 3" into changes this follows.
 */
export const DEFAULT_PLANNING: PlanningSettings = { start: "08:00", end: "22:00", peak: "morning", focus: 60, maxWork: 360, buffer: 10, lunch: true, dinner: true };
export const HABIT_MINUTES = 15;
const WORKOUT_MINUTES = 60, MIN_CHUNK = 20, STEP = 5, BREAK = 10, AHEAD_DAYS = 14;

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const toTime = (n: number) => { const m = Math.max(0, Math.min(1439, Math.round(n))); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const clamp = (value: unknown, min: number, max: number, fallback: number) => { const n = Math.round(Number(value)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };

export function normalizePlanning(value: any): PlanningSettings {
  const d = DEFAULT_PLANNING, v = value && typeof value === "object" ? value : {};
  const start = isValidTime(v.start) ? v.start : d.start, end = isValidTime(v.end) ? v.end : d.end;
  return { ...(toMinutes(end) - toMinutes(start) >= 60 ? { start, end } : { start: d.start, end: d.end }),
    peak: ["morning", "afternoon", "evening"].includes(v.peak) ? v.peak : d.peak, focus: clamp(v.focus, 25, 120, d.focus), maxWork: clamp(v.maxWork, 30, 960, d.maxWork),
    buffer: clamp(v.buffer, 0, 60, d.buffer), lunch: v.lunch !== false, dinner: v.dinner !== false };
}
export const planningOf = (state: Pick<BrainState, "preferences">) => normalizePlanning(state.preferences?.planning);

const GUESSES: [RegExp, number][] = [
  [/\b(essay|paper|project|report|presentation|thesis|portfolio)\b/i, 120],
  [/\b(midterm|final|exam|test)\b/i, 120],
  [/\b(homework|hw|lab|problem set|pset|assignment|study|worksheet)\b/i, 90],
  [/\b(read|chapter|review|quiz|watch|lecture|practice|draft|outline|write|prep|prepare|research)\b/i, 45],
  [/\b(email|call|text|reply|respond|book|pay|submit|print|sign|register|renew|order|buy|schedule|rsvp|send|ask|check)\b/i, 15],
];
/** How long a task probably takes, from its words and steps, when the user hasn't said. */
export function guessMinutes(task: Pick<Task, "title" | "subtasks">): number {
  const quick = GUESSES[GUESSES.length - 1][0];
  // "Submit lab 3" is quick even though labs aren't.
  if (quick.test(task.title.trim().split(/\s+/)[0] || "")) return 15;
  const word = GUESSES.find(([re]) => re.test(task.title))?.[1] ?? 30;
  return Math.max(word, Math.min(180, (task.subtasks?.length || 0) * 20));
}
export const isDone = (t: Task) => t.status === "completed" || t.completed;
/** What's left of a task, less for steps already ticked off. */
export function minutesLeft(task: Task): number {
  const total = task.estimate || guessMinutes(task), steps = task.subtasks || [];
  const left = steps.length ? total * (1 - steps.filter((s) => s.completed).length / steps.length) : total;
  return Math.max(10, Math.ceil(left / STEP) * STEP);
}

export function habitDueOn(habit: Habit, date: string): boolean {
  const day = weekdayOf(date), weekend = day === 0 || day === 6;
  return habit.frequency === "daily" || (habit.frequency === "weekends") === weekend;
}
const EXERCISE = /\b(gym|work ?out|lift(ing)?|exercise|training|train)\b/i;

export interface BusyTime { id: string; title: string; date?: string; endDate?: string; startTime?: string; endTime?: string; location?: string }
export interface PlanRequest {
  date: string;
  now?: Date;
  /** Events from outside the app (Google Calendar). */
  busy?: BusyTime[];
  /** Blocks the user placed or moved, kept where they are. */
  pins?: PlanBlock[];
  /** Block references left out today, e.g. "habit:ID". */
  skip?: string[];
  /** Task references to do first. */
  first?: string[];
  /** Today only: a different window. */
  start?: string;
  end?: string;
}
export interface Unplaced { ref: string; title: string; minutes: number; due?: string; must: boolean }
export interface PlannedDay { blocks: PlanBlock[]; unplaced: Unplaced[]; allDay: string[]; workMinutes: number }

type Span = { start: number; end: number };
const overlap = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const words = (s: string) => new Set(s.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

/** Set times on a day: classes, saved events and outside events. The same thing in two places is listed once. */
export function fixedBlocks(state: BrainState, date: string, busy: BusyTime[] = []): { blocks: PlanBlock[]; allDay: string[] } {
  const blocks: PlanBlock[] = [], allDay: string[] = [];
  const same = (a: PlanBlock, title: string, span: Span) => {
    if (!overlap({ start: toMinutes(a.start), end: toMinutes(a.end) }, span) || Math.abs(toMinutes(a.start) - span.start) > 15) return false;
    const x = words(a.title), y = words(title), common = [...x].filter((w) => y.has(w)).length;
    return common > 0 && common >= Math.min(x.size, y.size) * 0.5;
  };
  const add = (kind: PlanBlock["kind"], ref: string, title: string, start: string, end: string, location?: string) => {
    const span = { start: toMinutes(start), end: toMinutes(end) };
    if (span.end <= span.start || blocks.some((b) => same(b, title, span))) return;
    blocks.push({ id: ref, kind, ref, title, start, end, ...(location ? { location } : {}) });
  };
  for (const c of classesOn(state, date)) add("class", c.id, c.title, c.start, c.end, c.location);
  for (const [prefix, events] of [["event", state.events || []], ["google", busy]] as [string, BusyTime[]][]) for (const e of events) {
    const from = e.date || date, to = e.endDate || from;
    if (date < from || date > to) continue;
    if (!e.startTime) { if (!allDay.includes(e.title)) allDay.push(e.title); continue; }
    const start = date > from ? "00:00" : e.startTime;
    // No end time: assume an hour, and never past midnight.
    const end = date < to ? "23:59" : e.endTime || toTime(Math.min(1439, toMinutes(start) + 60));
    add("event", `${prefix}:${e.id}`, e.title, start, end, e.location);
  }
  return { blocks: blocks.sort((a, b) => a.start.localeCompare(b.start)), allDay };
}

const RANK = { urgent: 0, high: 1, medium: 2, low: 3 } as const;
const daysUntil = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
interface Work { task: Task; minutes: number; must: boolean; latest: number; order: number }
/** Today's share of each open task: all of what's due or overdue, and a steady piece of bigger things due later. */
function workFor(state: BrainState, date: string, first: string[], from: number): Work[] {
  return state.tasks.filter((t) => !isDone(t)).flatMap((task): Work[] => {
    const left = minutesLeft(task), picked = first.indexOf(`task:${task.id}`), until = task.dueDate ? daysUntil(date, task.dueDate) : Infinity;
    const must = until <= 0 || picked >= 0;
    if (!must && until > AHEAD_DAYS && !(until === Infinity && (task.priority === "urgent" || task.priority === "high" || task.status === "in_progress"))) return [];
    // Finish the day before it's due when there's room, so the last day is slack.
    const share = must || until === Infinity ? left : Math.min(left, Math.max(MIN_CHUNK + 10, Math.ceil(left / Math.max(1, until) / STEP) * STEP));
    const urgency = picked >= 0 ? -1000 + picked : until < 0 ? -20 + RANK[task.priority] : until === Infinity ? 40 + RANK[task.priority] * 5 : until * 4 + RANK[task.priority] * 5 - (task.status === "in_progress" ? 6 : 0) - Math.min(8, left / 60);
    return [{ task, minutes: share, must, latest: until === 0 && task.dueTime && toMinutes(task.dueTime) > from ? toMinutes(task.dueTime) : 1440, order: urgency }];
  }).sort((a, b) => Number(b.must) - Number(a.must) || (a.must && b.must && a.latest !== b.latest && a.order > -500 && b.order > -500 ? a.latest - b.latest : a.order - b.order));
}

/** The day's free time, kept as a sorted list of gaps. */
class Gaps {
  constructor(private gaps: Span[]) {}
  take(span: Span) { this.gaps = this.gaps.flatMap((g) => (overlap(g, span) ? [{ start: g.start, end: span.start }, { start: span.end, end: g.end }] : [g])).filter((g) => g.end - g.start >= STEP); }
  /** Gaps inside a window, clipped to it. */
  within(from: number, to: number) { return this.gaps.map((g) => ({ start: Math.max(g.start, from), end: Math.min(g.end, to) })).filter((g) => g.end - g.start >= STEP); }
  /** The first place `length` fits in the window, at the time closest to `near` when given. */
  find(length: number, from: number, to: number, near?: number): Span | null {
    const fits = this.within(from, to).filter((g) => g.end - g.start >= length);
    if (near === undefined) return fits[0] ? { start: fits[0].start, end: fits[0].start + length } : null;
    const at = fits.map((g) => Math.min(Math.max(near, g.start), g.end - length)).sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0];
    return at === undefined ? null : { start: at, end: at + length };
  }
}
const PARTS = { morning: [0, 720], afternoon: [720, 1020], evening: [1020, 1440] } as const;

export function buildDay(state: BrainState, request: PlanRequest): PlannedDay {
  const { date, now = wallNow(), pins = [], skip = [], first = [] } = request, settings = planningOf(state);
  const today = getLocalDateString(now), skipped = new Set(skip);
  const { blocks: fixed, allDay } = fixedBlocks(state, date, request.busy);
  const set = fixed.filter((b) => !skipped.has(b.ref));
  const kept = pins.filter((p) => !skipped.has(p.ref));
  const start = toMinutes(isValidTime(request.start) ? request.start : settings.start), end = toMinutes(isValidTime(request.end) ? request.end : settings.end);
  const from = date === today ? Math.max(start, Math.ceil((now.getHours() * 60 + now.getMinutes()) / STEP) * STEP) : start;

  const attempt = (tasksFirst: boolean): PlannedDay => {
    const gaps = new Gaps(from < end ? [{ start: from, end }] : []);
    // Time to get to and from things at a set place and hour.
    for (const b of set) gaps.take({ start: toMinutes(b.start) - settings.buffer, end: toMinutes(b.end) + settings.buffer });
    for (const b of kept) gaps.take({ start: toMinutes(b.start), end: toMinutes(b.end) });
    const blocks: PlanBlock[] = [...set, ...kept], unplaced: Unplaced[] = [];
    const placed = new Set(blocks.map((b) => b.ref));
    const put = (block: Omit<PlanBlock, "start" | "end" | "id">, span: Span) => {
      blocks.push({ ...block, id: `${block.ref}@${toTime(span.start)}`, start: toTime(span.start), end: toTime(span.end) });
      gaps.take(span);
    };
    const open = (ref: string) => !skipped.has(ref) && !placed.has(ref);

    // Meals hold their time, but only if the day still has it and nothing set already covers it.
    for (const [on, ref, title, a, b, near] of [[settings.lunch, "meal:lunch", "Lunch", 690, 840, 735], [settings.dinner, "meal:dinner", "Dinner", 1050, 1200, 1100]] as const) {
      const span = on && open(ref) ? gaps.find(30, a, b, near) : null;
      if (span) put({ kind: "meal", ref, title }, span);
    }

    const around = () => {
      const exercise = state.habits.find((h) => EXERCISE.test(h.name));
      const plan = state.workoutPlans?.find((p) => p.active)?.days.find((d) => d.weekdays?.includes(weekdayOf(date)));
      const trained = (state.workouts || []).some((w) => w.date === date) || !!exercise?.history[date];
      for (const h of state.habits) {
        if (!habitDueOn(h, date) || h.history[date] || !open(`habit:${h.id}`)) continue;
        // The gym habit and today's training day are the same hour.
        const training = h === exercise && plan && !trained, length = normalizeEstimate(h.minutes) || (h === exercise ? WORKOUT_MINUTES : HABIT_MINUTES);
        const [a, b] = PARTS[h.timeOfDay || "morning"], ref = `habit:${h.id}`, title = training ? `${h.name}: ${plan.name}` : h.name;
        // Its own part of the day first, then anywhere left: a habit done late beats a broken streak.
        // Evening habits belong later on, and bedtime ones at the end of the day.
        const near = /\b(bed(time)?|sleep|night)\b/i.test(h.name) ? 1440 : h.timeOfDay === "evening" ? 1170 : undefined;
        const span = gaps.find(length, a, b, near) || gaps.find(length, a, 1440, near) || gaps.find(length, 0, 1440, near);
        if (span) put({ kind: "habit", ref, title }, span); else unplaced.push({ ref, title, minutes: length, must: false });
      }
      if (plan && !exercise && !trained && open(`workout:${plan.id}`)) {
        const span = gaps.find(WORKOUT_MINUTES, 900, 1260) || gaps.find(WORKOUT_MINUTES, 0, 1440);
        if (span) put({ kind: "workout", ref: `workout:${plan.id}`, title: plan.name }, span);
        else unplaced.push({ ref: `workout:${plan.id}`, title: plan.name, minutes: WORKOUT_MINUTES, must: false });
      }
      const due = reviewSummary(state, date);
      if (date >= today && due.cards + due.problems > 0 && open("review")) {
        const length = Math.max(10, Math.ceil(((due.cards ? due.minutes : 0) + due.problems * 25) / STEP) * STEP);
        for (const size of [length, 10]) { // A short sitting is better than none.
          const span = gaps.find(size, 0, 1440, 720);
          if (span) { put({ kind: "review", ref: "review", title: "Daily review" }, span); break; }
        }
      }
    };
    if (!tasksFirst) around();

    let budget = settings.maxWork - kept.filter((b) => b.kind === "task").reduce((n, b) => n + toMinutes(b.end) - toMinutes(b.start), 0), work = settings.maxWork - budget;
    const peak = PARTS[settings.peak];
    for (const item of workFor(state, date, first, from)) {
      const ref = `task:${item.task.id}`;
      if (!open(ref)) continue;
      let left = item.minutes;
      const wanted = item.must ? left : Math.min(left, budget);
      left = wanted;
      const heavy = item.minutes >= 45;
      while (left >= STEP) {
        const size = Math.min(left, settings.focus), least = Math.min(size, MIN_CHUNK);
        const options = gaps.within(0, item.latest).filter((g) => g.end - g.start >= least);
        if (!options.length) break;
        // Long work goes where the user is sharpest; quick things and deadlines go wherever comes first.
        const best = heavy && item.latest === 1440 ? options.find((g) => g.start < peak[1] && g.end > peak[0] && Math.min(g.end, peak[1]) - Math.max(g.start, peak[0]) >= least) : undefined;
        const gap = best ? { start: Math.max(best.start, peak[0]), end: best.end } : options[0];
        let length = Math.min(size, gap.end - gap.start);
        const scrap = left - length; // No five-minute leftovers: take it all now, or leave enough for a real sitting.
        if (scrap > 0 && scrap < MIN_CHUNK) { if (gap.end - gap.start >= left) length = left; else if (length - (MIN_CHUNK - scrap) >= MIN_CHUNK) length -= MIN_CHUNK - scrap; else if (scrap <= 10) left = length; /* Estimates are never that exact. */ }
        put({ kind: "task", ref, title: item.task.title }, { start: gap.start, end: gap.start + length });
        if (length >= 45) gaps.take({ start: gap.start + length, end: gap.start + length + BREAK });
        left -= length; work += length; budget -= length;
      }
      if (left >= STEP && item.must) unplaced.push({ ref, title: item.task.title, minutes: left, must: true, ...(item.task.dueDate ? { due: item.task.dueDate } : {}) });
    }
    if (tasksFirst) around();
    return { blocks: blocks.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end)), unplaced, allDay, workMinutes: work };
  };
  const plan = attempt(false), missed = (p: PlannedDay) => p.unplaced.filter((u) => u.must).reduce((n, u) => n + u.minutes, 0);
  if (!missed(plan)) return plan;
  // Something due today didn't fit: it goes in before habits and reviews.
  const urgent = attempt(true);
  return missed(urgent) < missed(plan) ? urgent : plan;
}

/** A saved plan as it stands: blocks for things finished, deleted or no longer on the calendar are marked or dropped. */
export interface LiveBlock extends PlanBlock { done: boolean; past: boolean }
export function liveBlocks(state: BrainState, plan: DayPlan, busy: BusyTime[] | undefined, now = wallNow()): LiveBlock[] {
  const today = getLocalDateString(now), minute = plan.date < today ? 1440 : plan.date > today ? -1 : now.getHours() * 60 + now.getMinutes();
  // Calendars change after a plan is made, so set times always come from the calendar as it is now.
  const fixed = fixedBlocks(state, plan.date, busy).blocks.filter((b) => !plan.skip.includes(b.ref));
  const own = plan.blocks.filter((b) => b.kind !== "class" && b.kind !== "event" || (busy === undefined && b.ref.startsWith("google:")));
  return [...fixed, ...own].flatMap((b): LiveBlock[] => {
    const id = b.ref.slice(b.ref.indexOf(":") + 1);
    let done = false;
    if (b.kind === "task") { const t = state.tasks.find((x) => x.id === id); if (!t) return []; done = isDone(t); b = { ...b, title: t.title }; }
    else if (b.kind === "habit") { const h = state.habits.find((x) => x.id === id); if (!h) return []; done = !!h.history[plan.date]; }
    else if (b.kind === "workout") done = (state.workouts || []).some((w) => w.date === plan.date);
    else if (b.kind === "review") { const due = reviewSummary(state, plan.date); done = due.cards + due.problems === 0; }
    return [{ ...b, done, past: toMinutes(b.end) <= minute }];
  }).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}
/** Why the rest of the day should be planned again: work that slipped past its time, or something new on top of it. */
export function planDrift(blocks: LiveBlock[]): { slipped: LiveBlock[]; clashes: LiveBlock[] } {
  const later = blocks.filter((b) => !b.past && !b.done), set = later.filter((b) => b.kind === "class" || b.kind === "event");
  const slipped = blocks.filter((b) => b.past && !b.done && ["task", "habit", "review", "workout"].includes(b.kind) && !later.some((l) => l.ref === b.ref));
  const clashes = later.filter((b) => b.kind !== "class" && b.kind !== "event" && set.some((s) => overlap({ start: toMinutes(b.start), end: toMinutes(b.end) }, { start: toMinutes(s.start), end: toMinutes(s.end) })));
  return { slipped: slipped.filter((b, i) => slipped.findIndex((x) => x.ref === b.ref) === i), clashes };
}

/** Plans a day, or the rest of one: what already happened stays, and so do blocks the user placed. */
export function planDay(state: BrainState, request: PlanRequest, previous?: DayPlan): DayPlan & { unplaced: Unplaced[]; allDay: string[] } {
  const now = request.now || wallNow(), before = previous?.date === request.date ? previous : undefined;
  const live = before ? liveBlocks(state, before, request.busy, now) : [];
  const history = live.filter((b) => b.past && b.done && b.kind !== "class" && b.kind !== "event").map(({ done: _d, past: _p, ...b }) => b);
  const pins = [...(request.pins || []), ...live.filter((b) => b.pinned && !b.past && !b.done && !request.pins?.some((p) => p.ref === b.ref)).map(({ done: _d, past: _p, ...b }) => b)];
  const skip = [...new Set([...(before?.skip || []), ...(request.skip || [])])].filter((ref) => !request.pins?.some((p) => p.ref === ref));
  const first = request.first?.length ? request.first : before?.first || [], start = request.start || before?.start, end = request.end || before?.end;
  const day = buildDay(state, { ...request, now, pins, skip, first, start, end });
  return { date: request.date, madeAt: now.toISOString(), blocks: [...history, ...day.blocks.filter((b) => !history.some((h) => h.id === b.id))], skip,
    ...(first.length ? { first } : {}), ...(start ? { start } : {}), ...(end ? { end } : {}), unplaced: day.unplaced, allDay: day.allDay };
}
const plansOf = (state: Pick<BrainState, "preferences">): DayPlan[] => (Array.isArray(state.preferences?.dayPlans) ? state.preferences.dayPlans : []).filter((p) => p && typeof p.date === "string" && Array.isArray(p.blocks) && Array.isArray(p.skip));
export const savedPlan = (state: Pick<BrainState, "preferences">, date: string): DayPlan | undefined => plansOf(state).find((p) => p.date === date);
/** Saves a day's plan, or removes it. Plans for days that are over go too. */
export function withPlan(state: BrainState, date: string, plan: DayPlan | undefined, today = getLocalDateString()): BrainState {
  const { dayPlans: _old, ...rest } = state.preferences || {}, others = plansOf(state).filter((p) => p.date !== date && p.date >= today).slice(-6);
  if (!plan) return { ...state, preferences: { ...rest, ...(others.length ? { dayPlans: others } : {}) } };
  const { madeAt, blocks, skip, first, start, end } = plan;
  return { ...state, preferences: { ...rest, dayPlans: [...others, { date, madeAt, blocks, skip, ...(first?.length ? { first } : {}), ...(start ? { start } : {}), ...(end ? { end } : {}) }] } };
}
/** A block the user (or the assistant, for them) wants at a set time: one of their records, or anything else by name. */
export function pinBlock(state: BrainState, date: string, pin: { ref?: string; title?: string; start: string; minutes?: number }): PlanBlock {
  if (!isValidTime(pin.start)) throw new Error("Give the start time as 24-hour HH:MM.");
  const [kind, id] = [pin.ref?.slice(0, pin.ref.indexOf(":")) || "", pin.ref?.slice(pin.ref.indexOf(":") + 1) || ""];
  const task = kind === "task" ? state.tasks.find((t) => t.id === id) : undefined, habit = kind === "habit" ? state.habits.find((h) => h.id === id) : undefined;
  const plan = kind === "workout" ? state.workoutPlans?.find((p) => p.id === id)?.days.find((d) => d.weekdays?.includes(weekdayOf(date))) : undefined;
  if (pin.ref && pin.ref !== "review" && !pin.ref.startsWith("meal:") && !pin.ref.startsWith("custom:") && !task && !habit && !plan) throw new Error(`Nothing matches ${pin.ref}. Use a task, habit, workout, review or meal reference from the plan, or just a title.`);
  const title = (task?.title || habit?.name || plan?.name || pin.title || (pin.ref === "review" ? "Daily review" : pin.ref === "meal:lunch" ? "Lunch" : pin.ref === "meal:dinner" ? "Dinner" : "")).trim().slice(0, 200);
  if (!title) throw new Error("Say what this block is for.");
  const minutes = normalizeEstimate(pin.minutes) || (task ? Math.min(minutesLeft(task), 180) : habit ? habit.minutes || (EXERCISE.test(habit.name) ? WORKOUT_MINUTES : HABIT_MINUTES) : plan ? WORKOUT_MINUTES : 30);
  const start = toMinutes(pin.start), end = Math.min(1439, start + minutes), ref = pin.ref || `custom:${title.toLocaleLowerCase()}`;
  return { id: `${ref}@${pin.start}`, kind: task ? "task" : habit ? "habit" : plan ? "workout" : pin.ref === "review" ? "review" : pin.ref?.startsWith("meal:") ? "meal" : "custom", ref, title, start: pin.start, end: toTime(end), pinned: true };
}
export const blockTime = (b: Pick<PlanBlock, "start" | "end">) => eventTimeLabel({ startTime: b.start, endTime: b.end });
export const tomorrowOf = (date: string) => shiftDate(date, 1);
