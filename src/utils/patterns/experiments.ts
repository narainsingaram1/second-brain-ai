import type { BrainState, Experiment, ExperimentTrack } from "../../types";
import { isValidDate } from "../events";
import { getLocalDateString } from "../habitStreaks";
import { shiftDate } from "../repeat";
import type { Finding } from "./engine";
import { collectSignals, formatGap, formatSignal, roundEdge, type Signal } from "./signals";
import { dayNumber, mean, sd, seeded, tCritical } from "./stats";

/**
 * Experiments: the way to find out whether a pattern is cause or coincidence. The app, not the user, decides by chance
 * which days get the change, so nothing about the day (mood, workload, weekday) can decide it instead.
 *
 * Every weekday is paired with the same weekday of the next week, and a coin flip gives the change to one of the two.
 * The result compares within those pairs, so a hard Tuesday is only ever compared with another Tuesday. Days count by
 * what was planned, whether or not it was done: leaving out the days it was "too hard" to do would bring the bias back.
 */
export const EXPERIMENT_WEEKS = [2, 4, 6] as const;
/** Fewest pairs of days a verdict is given on. */
export const MIN_PAIRS = 5;
export const MAX_EXPERIMENTS = 200;

/** One character a day: "1" make the change, "0" don't. Each two weeks hold every weekday once of each. */
export function makePlan(weeks: number, random: () => number = Math.random): string {
  let plan = "";
  for (let block = 0; block < weeks / 2; block++) {
    let best = "";
    // Redrawn when it would mean the same thing more than four days running, which wears people out.
    for (let tries = 0; tries < 60; tries++) {
      const first = Array.from({ length: 7 }, () => random() < 0.5 ? "1" : "0");
      best = [...first, ...first.map(c => c === "1" ? "0" : "1")].join("");
      const on = first.filter(c => c === "1").length;
      if (on >= 2 && on <= 5 && !/1{5}|0{5}/.test(plan + best)) break;
    }
    plan += best;
  }
  return plan;
}

const text = (v: unknown, max: number) => typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "";
export function normalizeExperiment(raw: unknown): Experiment | undefined {
  const r = raw as Partial<Experiment> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id || !isValidDate(r.startsOn)) return undefined;
  const title = text(r.title, 120), change = text(r.change, 200), outcome = text(r.outcome, 160), weeks = EXPERIMENT_WEEKS.find(w => w === r.weeks);
  if (!title || !change || !outcome || !weeks || typeof r.plan !== "string" || r.plan.length !== weeks * 7 || !/^[01]+$/.test(r.plan)) return undefined;
  const now = new Date().toISOString(), otherwise = text(r.otherwise, 200), note = typeof r.note === "string" ? r.note.trim().slice(0, 2000) : "", t = r.track;
  return { id: r.id, title, change, ...(otherwise ? { otherwise } : {}), outcome, outcomeLabel: text(r.outcomeLabel, 80) || outcome, lag: r.lag === 1 ? 1 : 0, startsOn: r.startsOn as string, weeks, plan: r.plan,
    ...(t && typeof t.signal === "string" && (t.op === ">=" || t.op === "<=") && Number.isFinite(t.value) ? { track: { signal: t.signal, op: t.op, value: t.value } } : {}),
    done: Object.fromEntries(Object.entries(r.done || {}).filter(([d, v]) => isValidDate(d) && typeof v === "boolean")), skipped: [...new Set((Array.isArray(r.skipped) ? r.skipped : []).filter(isValidDate))].sort(),
    ...(isValidDate(r.stoppedOn) ? { stoppedOn: r.stoppedOn } : {}), ...(r.patternId ? { patternId: String(r.patternId).slice(0, 300) } : {}), ...(note ? { note } : {}),
    createdAt: typeof r.createdAt === "string" ? r.createdAt : now, updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : now };
}
export const normalizeExperiments = (raw: unknown): Experiment[] => (Array.isArray(raw) ? raw : []).flatMap(e => normalizeExperiment(e) || []);

export const lastDay = (e: Experiment) => shiftDate(e.startsOn, e.plan.length - 1);
export type ExperimentStage = "upcoming" | "running" | "finished" | "stopped";
/** Finished only once the last day's outcome can be in. */
export function stageOf(e: Experiment, today = getLocalDateString()): ExperimentStage {
  if (e.stoppedOn) return "stopped";
  if (today < e.startsOn) return "upcoming";
  return today > shiftDate(lastDay(e), e.lag) ? "finished" : "running";
}
/** What the plan says for a date: true make the change, false don't, undefined not part of it. */
export function plannedFor(e: Experiment, date: string): boolean | undefined {
  const i = dayNumber(date) - dayNumber(e.startsOn);
  return i < 0 || i >= e.plan.length || (e.stoppedOn && date >= e.stoppedOn) || e.skipped.includes(date) ? undefined : e.plan[i] === "1";
}
/** Whether the change really happened that day, from the user's word or the tracked signal. */
export function happened(e: Experiment, date: string, signals: Map<string, Signal>): boolean | undefined {
  if (e.done[date] !== undefined) return e.done[date];
  const s = e.track && signals.get(e.track.signal);
  // Tonight's sleep is recorded against tomorrow morning.
  const v = s?.values.get(s.when === "night" ? shiftDate(date, 1) : date);
  return v === undefined ? undefined : e.track!.op === ">=" ? v >= e.track!.value : v <= e.track!.value;
}

export type Verdict = "worked" | "backfired" | "no_difference" | "unclear" | "too_early";
export interface ExperimentDay { date: string; on: boolean; skipped: boolean; happened?: boolean; value?: number; future: boolean }
export interface ExperimentResult {
  stage: ExperimentStage;
  days: ExperimentDay[];
  day: number;
  /** Average outcome on days with the change and without. */
  on?: number;
  off?: number;
  onDays: number;
  offDays: number;
  pairs: number;
  /** Average difference within pairs, and its likely (90%) range. */
  difference?: number;
  range?: [number, number];
  /** How often a coin flip alone would give a difference this big. */
  chance?: number;
  verdict: Verdict;
  /** Share of change days it was done, and of other days it was left alone. */
  followed?: number;
  kept?: number;
}

/** How often shuffling the coin flips gives a difference at least this large. Exact up to 2^14, then sampled. */
export function flipTest(differences: number[], random = seeded(7)): number {
  const n = differences.length, seen = Math.abs(differences.reduce((a, b) => a + b, 0)) - 1e-9;
  if (!n) return 1;
  if (n <= 14) {
    let hit = 0;
    for (let mask = 0; mask < 1 << n; mask++) { let s = 0; for (let i = 0; i < n; i++) s += mask >> i & 1 ? differences[i] : -differences[i]; if (Math.abs(s) >= seen) hit++; }
    return hit / (1 << n);
  }
  let hit = 1; const rounds = 9999;
  for (let k = 0; k < rounds; k++) { let s = 0; for (const d of differences) s += random() < 0.5 ? d : -d; if (Math.abs(s) >= seen) hit++; }
  return hit / (rounds + 1);
}

/** A gap below this share of the usual day-to-day spread isn't one a person would notice. */
const NOTICEABLE = 0.4;
export function resultOf(e: Experiment, signals: Signal[], today = getLocalDateString()): ExperimentResult {
  const byId = new Map(signals.map(s => [s.id, s])), outcome = byId.get(e.outcome), stage = stageOf(e, today);
  const days: ExperimentDay[] = [...e.plan].map((c, i) => {
    const date = shiftDate(e.startsOn, i), seen = shiftDate(date, e.lag), out = e.skipped.includes(date) || !!e.stoppedOn && date >= e.stoppedOn;
    return { date, on: c === "1", skipped: out, happened: date <= today ? happened(e, date, byId) : undefined, future: date > today, value: out || seen > today ? undefined : outcome?.values.get(seen) };
  });
  const values = (on: boolean) => days.filter(d => d.on === on && d.value !== undefined).map(d => d.value!), on = values(true), off = values(false);
  const differences: number[] = [];
  // Day i of a fortnight and the same weekday a week later are a pair.
  for (let i = 0; i < days.length; i++) {
    if (Math.floor(i / 7) % 2) continue;
    const a = days[i], b = days[i + 7];
    if (a?.value !== undefined && b?.value !== undefined) differences.push(a.on ? a.value - b.value : b.value - a.value);
  }
  const share = (want: boolean) => { const known = days.filter(d => d.on === want && !d.skipped && d.happened !== undefined); return known.length >= 3 ? known.filter(d => d.happened === want).length / known.length : undefined; };
  const base: ExperimentResult = { stage, days, day: Math.max(0, Math.min(days.length, dayNumber(today) - dayNumber(e.startsOn) + 1)), onDays: on.length, offDays: off.length, pairs: differences.length, verdict: "too_early",
    ...(on.length ? { on: mean(on) } : {}), ...(off.length ? { off: mean(off) } : {}), followed: share(true), kept: share(false) };
  if (!outcome || differences.length < MIN_PAIRS) return stage === "finished" || stage === "stopped" ? { ...base, verdict: "unclear" } : base;
  const difference = mean(differences), chance = flipTest(differences), reach = tCritical(0.1, differences.length - 1) * sd(differences) / Math.sqrt(differences.length);
  const range: [number, number] = [difference - reach, difference + reach], usual = sd([...outcome.values.values()]);
  const good = outcome.better === undefined ? undefined : (difference > 0) === (outcome.better === "up");
  const verdict: Verdict = chance <= 0.1 && difference !== 0 ? (good === false ? "backfired" : "worked") : usual && Math.max(Math.abs(range[0]), Math.abs(range[1])) < usual * NOTICEABLE ? "no_difference" : "unclear";
  // Looking every day and stopping at the first good one would find something in noise. The call is made at the end.
  return { ...base, difference, range, chance, verdict: stage === "running" ? "too_early" : verdict };
}

/** The smallest difference an experiment this long could be expected (4 times in 5) to show, from how much the outcome varies already. */
export function detectable(outcome: Signal | undefined, weeks: number): number | undefined {
  const values = outcome ? [...outcome.values.values()] : [];
  if (values.length < 10) return undefined;
  const pairs = weeks / 2 * 7, df = pairs - 1;
  return (tCritical(0.1, df) + 0.86) * sd(values) * Math.SQRT2 / Math.sqrt(pairs);
}

export interface ExperimentIdea { title: string; change: string; otherwise?: string; outcome: string; outcomeLabel: string; lag: 0 | 1; track?: ExperimentTrack; patternId?: string; weeks: 2 | 4 | 6 }
/** Signals that aren't one decision a person can make in the morning. */
const NOT_A_CHOICE = new Set(["stress", "tasks", "busy", "deadlines", "calories", "practice"]);
/** The experiment that would settle a pattern, or nothing when it can't be tried or shouldn't be (less sleep, more alcohol). */
export function ideaFrom(f: Finding, signals: Signal[]): ExperimentIdea | undefined {
  const lever = signals.find(s => s.id === f.lever.id), outcome = signals.find(s => s.id === f.outcome.id);
  if (!lever || !outcome || f.helps === undefined || NOT_A_CHOICE.has(lever.id)) return undefined;
  const more = f.helps, drink = lever.family === "alcohol" || lever.family === "caffeine";
  if (lever.better && (lever.better === "up") !== more || drink && more) return undefined;
  const night = lever.when === "night", lag: 0 | 1 = night || f.lag === 1 ? 1 : 0;
  const base = { outcome: outcome.id, outcomeLabel: outcome.label, lag, patternId: f.id, weeks: (detectable(outcome, 2) ?? Infinity) <= Math.abs(f.difference) ? 2 as const : 4 as const };
  const aim = (change: string, title: string, op: ">=" | "<=", value: number, otherwise?: string): ExperimentIdea => ({ ...base, title, change, ...(otherwise ? { otherwise } : {}), track: { signal: lever.id, op, value } });
  const xs = [...lever.values.values()].sort((a, b) => a - b), at = (q: number) => roundEdge(lever, xs[Math.floor((xs.length - 1) * q)]);
  if (lever.kind === "yesno") {
    const name = lever.label;
    if (lever.id === "workout") return aim("Work out", `Does working out change ${outcome.label.toLocaleLowerCase()}?`, ">=", 1, "Rest, or just a walk");
    return more ? aim(lever.area === "habits" ? `Do “${name}”` : `Make room for “${name}”`, `Does “${name}” change ${outcome.label.toLocaleLowerCase()}?`, ">=", 1, "Leave it for today")
      : aim(`Skip “${name}”`, `Does skipping “${name}” change ${outcome.label.toLocaleLowerCase()}?`, "<=", 0, "As usual");
  }
  const value = at(more ? 0.7 : 0.3), said = formatSignal(lever, value);
  switch (lever.id) {
    case "sleep": return aim(`Get at least ${said} of sleep tonight`, `Does longer sleep change ${outcome.label.toLocaleLowerCase()}?`, ">=", value, "Your usual night");
    case "bedtime": return aim(`Be asleep by ${said}`, `Does an earlier night change ${outcome.label.toLocaleLowerCase()}?`, "<=", value, "Your usual bedtime");
    case "steps": return aim(`Walk at least ${said}`, `Does walking more change ${outcome.label.toLocaleLowerCase()}?`, ">=", value, "Your usual day");
    case "daylight": return aim(`Get ${said} of daylight`, `Does more daylight change ${outcome.label.toLocaleLowerCase()}?`, ">=", value, "Your usual day");
    default: return aim(`${more ? "At least" : "No more than"} ${said} of ${lever.label.toLocaleLowerCase()}`, `Does ${more ? "more" : "less"} ${lever.label.toLocaleLowerCase()} change ${outcome.label.toLocaleLowerCase()}?`, more ? ">=" : "<=", value, "Your usual day");
  }
}

/** Good first experiments for someone whose data hasn't said anything yet. */
export const STARTER_IDEAS: ExperimentIdea[] = [
  { title: "Does an earlier night change energy?", change: "Lights out 45 minutes earlier than usual", otherwise: "Your usual bedtime", outcome: "energy", outcomeLabel: "Energy", lag: 1, weeks: 2 },
  { title: "Does a phone-free first hour change focus?", change: "Keep the phone away for the first hour", otherwise: "Your usual morning", outcome: "focus", outcomeLabel: "Focus", lag: 0, weeks: 2 },
  { title: "Does a midday walk change mood?", change: "Take a 20 minute walk before 3 PM", otherwise: "Your usual day", outcome: "mood", outcomeLabel: "Mood", lag: 0, weeks: 2 },
  { title: "Does stopping caffeine at noon change energy?", change: "No caffeine after noon", otherwise: "Your usual coffee or tea", outcome: "energy", outcomeLabel: "Energy", lag: 1, weeks: 2 },
];

export function newExperiment(idea: ExperimentIdea, startsOn: string, random?: () => number): Experiment {
  const now = new Date().toISOString();
  return normalizeExperiment({ ...idea, id: crypto.randomUUID(), startsOn, plan: makePlan(idea.weeks, random), done: {}, skipped: [], createdAt: now, updatedAt: now })!;
}

/** Records something about one day. `undefined` takes the mark back. */
export function markDay(e: Experiment, date: string, change: { done?: boolean | null; skipped?: boolean }): Experiment {
  const done = { ...e.done };
  if (change.done === null) delete done[date]; else if (change.done !== undefined) done[date] = change.done;
  const skipped = change.skipped === undefined ? e.skipped : change.skipped ? [...new Set([...e.skipped, date])].sort() : e.skipped.filter(d => d !== date);
  return { ...e, done, skipped, updatedAt: new Date().toISOString() };
}

export const running = (state: Pick<BrainState, "experiments">, today = getLocalDateString()) => (state.experiments || []).filter(e => stageOf(e, today) === "running");
/** What today asks for, one line per running experiment. */
export function todaysPlan(state: Pick<BrainState, "experiments">, today = getLocalDateString()): Array<{ experiment: Experiment; on: boolean; say: string }> {
  return running(state, today).flatMap(e => { const on = plannedFor(e, today); return on === undefined ? [] : [{ experiment: e, on, say: on ? e.change : e.otherwise || "As usual" }]; });
}

/** The result as a sentence. */
export function verdictText(e: Experiment, r: ExperimentResult, outcome: Signal | undefined): string {
  if (r.verdict === "too_early") return r.stage === "running" ? `Day ${r.day} of ${r.days.length}. The result comes at the end, so a good first week can't fool you.` : "";
  if (!outcome || r.difference === undefined || !r.range) return `Too few days had ${e.outcomeLabel.toLocaleLowerCase()} recorded on both sides to say (${r.pairs} pairs, ${MIN_PAIRS} needed).`;
  const gap = formatGap(outcome, r.difference), way = outcome.kind === "clock" ? (r.difference > 0 ? "later" : "earlier") : r.difference > 0 ? "higher" : "lower", label = outcome.label.toLocaleLowerCase();
  if (r.verdict === "worked" || r.verdict === "backfired") return `With the change, ${label} was ${gap} ${way}. Chance alone would do that ${r.chance! < 0.01 ? "less than once" : Math.round(r.chance! * 100) === 1 ? "about once" : `about ${Math.round(r.chance! * 100)} times`} in 100.`;
  if (r.verdict === "no_difference") return `It made no difference you'd notice. If there is one, it's smaller than ${formatGap(outcome, Math.max(Math.abs(r.range[0]), Math.abs(r.range[1])))}.`;
  return `${outcome.label} was ${gap} ${way} with the change, but days vary too much to tell that from chance. More weeks would settle it.`;
}

export { collectSignals };
