import type { BrainState } from "../../types";
import { getLocalDateString } from "../habitStreaks";
import { calendarTerms, clamp, dateOfDay, dayNumber, falseDiscovery, fTest, linkBetween, mean, quantile, rangeOfDifference, residuals, sd, seedOf, tTest, weekdayOfDay, type Link } from "./stats";
import { collectSignals, formatGap, formatSignal, roundEdge, type Signal, type SignalArea, type SignalKind } from "./signals";

/**
 * Finds what goes with what across the user's days, and says how much to trust it. Plain arithmetic: free, instant,
 * private and the same every time. A pattern is shown as real only if it survives all of these:
 *
 * 1. It holds between days in the same part of the week and the same few weeks, not just because both follow the calendar.
 * 2. It is stronger than luck would produce given how many pairs were compared (false discovery rate).
 * 3. It points the same way in the earlier and the later half of the days.
 * 4. The likely range of the difference leaves out zero, and the difference is big enough to notice.
 *
 * What passes only an ordinary significance test is a "hint": worth an experiment, never stated as fact.
 */
export type Level = "strong" | "likely" | "hint";
/** before: the lever came first. together: the same day, so it could run either way. */
export type Timing = "after_night" | "same_day" | "next_day" | "that_night";
export interface Side { label: string; value: number; days: number }
export interface SignalRef { id: string; label: string; area: SignalArea; kind: SignalKind; unit?: string; better?: "up" | "down"; when: "night" | "day" }
export interface Finding {
  id: string;
  title: string;
  lever: SignalRef;
  outcome: SignalRef;
  lag: 0 | 1;
  timing: Timing;
  level: Level;
  /** Whether more of the lever goes with a better outcome. Missing when better isn't clear. */
  helps?: boolean;
  /** Days with more of the lever, and with less. Plain averages. */
  high: Side;
  low: Side;
  /** high minus low, allowing for weekday and season, and its likely (90%) range. */
  difference: number;
  range?: [number, number];
  r: number;
  p: number;
  /** Chance this is luck, given everything compared. */
  luck: number;
  days: number;
  /** Same direction in the earlier and later half. Missing when there are too few days to split. */
  steady?: boolean;
  /** Other measures telling the same story. */
  also: string[];
  /** Another lever that explains most of this one. */
  explainedBy?: string;
  points: Array<{ date: string; x: number; y: number }>;
  /** The outcome across the lever's range, lowest fifth to highest. Empty for yes/no levers. */
  steps: Array<{ from: number; to: number; value: number; days: number }>;
}
export interface Change { signal: SignalRef; recent: number; before: number; days: number; better?: boolean; text: string; since: string }
export interface Rhythm { signal: SignalRef; best: { weekday: number; value: number }; worst: { weekday: number; value: number }; byDay: Array<number | undefined>; days: number }
export interface Coverage { signal: SignalRef; days: number; needed: number; lever: boolean; outcome: boolean; last?: string }
export interface Patterns {
  today: string;
  findings: Finding[];
  hints: Finding[];
  /** Pairs compared, and how many of the hints luck alone would be expected to produce. */
  compared: number;
  byLuck: number;
  changes: Change[];
  rhythms: Rhythm[];
  coverage: Coverage[];
}

export const MIN_DAYS = 21;
const MIN_SIDE = 6;
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const refOf = (s: Signal): SignalRef => ({ id: s.id, label: s.label, area: s.area, kind: s.kind, when: s.when, ...(s.unit ? { unit: s.unit } : {}), ...(s.better ? { better: s.better } : {}) });
const LINGERS = new Set(["training", "alcohol", "caffeine"]);

interface Pair { lever: Signal; outcome: Signal; lag: 0 | 1; timing: Timing }
/** Every pair worth comparing, decided before looking at the data. */
export function pairsOf(signals: Signal[]): Pair[] {
  const out: Pair[] = [], sameDay = new Set<string>(), habitFamilies = new Set(signals.filter(s => s.area === "habits").map(s => s.family));
  for (const lever of signals) for (const outcome of signals) {
    if (!lever.lever || !outcome.outcome || lever.id === outcome.id || lever.family === outcome.family) continue;
    // The habits total is made of the habits themselves, and all four ratings are given in one sitting.
    if (outcome.id === "habits_kept" && (lever.area === "habits" || habitFamilies.has(lever.family))) continue;
    if (lever.area === "mind" && outcome.area === "mind") continue;
    if (lever.when === "night") { if (outcome.when === "day") out.push({ lever, outcome, lag: 0, timing: "after_night" }); continue; }
    if (outcome.when === "night") { out.push({ lever, outcome, lag: 1, timing: "that_night" }); continue; }
    const key = [lever.id, outcome.id].sort().join("|");
    if (!sameDay.has(key)) { sameDay.add(key); out.push({ lever, outcome, lag: 0, timing: "same_day" }); }
    if (LINGERS.has(lever.family) || lever.area === "yours") out.push({ lever, outcome, lag: 1, timing: "next_day" });
  }
  return out;
}

/** Pairs there is outside reason to expect get a larger share of the error budget. Set in advance, never from the data. */
function expectation({ lever, outcome }: Pair): number {
  const l = lever.family, o = outcome.family;
  if (l === "sleep" && ["mood", "energy", "focus", "stress"].includes(o)) return 4;
  if ((l === "alcohol" || l === "caffeine") && (o === "sleep" || o === "heart")) return 4;
  if (l === "training" && ["mood", "energy", "sleep", "stress"].includes(o)) return 3;
  if (l === "stress" && (o === "sleep" || o === "heart")) return 3;
  if (l === "sleep" && ["tasks", "practice", "quiz", "habits"].includes(o)) return 2;
  if (l === "movement" && ["mood", "energy", "sleep"].includes(o)) return 2;
  return 1;
}

interface Lined { days: number[]; x: number[]; y: number[] }
function lineUp({ lever, outcome, lag }: Pair): Lined {
  const days: number[] = [], x: number[] = [], y: number[] = [];
  for (const [date, v] of lever.values) {
    const day = dayNumber(date), w = outcome.values.get(lag ? dateOfDay(day + lag) : date);
    if (w !== undefined) { days.push(day); x.push(v); y.push(w); }
  }
  return { days, x, y };
}

function usable(pair: Pair, { days, x, y }: Lined): boolean {
  if (days.length < MIN_DAYS || new Set(y).size < 2) return false;
  if (pair.lever.kind === "yesno") { const yes = x.filter(v => v > 0).length; return yes >= MIN_SIDE && x.length - yes >= MIN_SIDE; }
  return new Set(x).size >= 4;
}

/** Splits the days into more and less of the lever: yes or no, or the top and bottom third. Never hunts for the split that looks best. */
function sides(lever: Signal, x: number[]): { group: Array<1 | 0 | undefined>; high: string; low: string } | undefined {
  if (lever.kind === "yesno") return { group: x.map(v => v > 0 ? 1 : 0), high: "Yes", low: "No" };
  const sorted = [...x].sort((a, b) => a - b);
  let lo = roundEdge(lever, quantile(sorted, 1 / 3)), hi = roundEdge(lever, quantile(sorted, 2 / 3));
  if (lever.kind === "count" || lever.kind === "rating") { lo = Math.floor(quantile(sorted, 1 / 3)); hi = Math.max(lo + 1, Math.ceil(quantile(sorted, 2 / 3))); }
  // Small amounts can round onto each other (4 g and 6 g); the exact values still divide the days.
  if (hi <= lo) { lo = quantile(sorted, 1 / 3); hi = quantile(sorted, 2 / 3); }
  if (hi <= lo) return undefined;
  const group = x.map(v => v >= hi ? 1 as const : v <= lo ? 0 as const : undefined);
  if (group.filter(g => g === 1).length < MIN_SIDE || group.filter(g => g === 0).length < MIN_SIDE) return undefined;
  const at = (v: number) => formatSignal(lever, v);
  if (lo <= 0) return { group, high: `${at(hi)} or more`, low: "None" };
  return lever.kind === "clock" ? { group, high: `${at(hi)} or later`, low: `${at(lo)} or earlier` } : { group, high: `${at(hi)} or more`, low: `${at(lo)} or less` };
}

const WHEN: Record<Timing, string> = { after_night: "after", same_day: "on days", next_day: "the day after", that_night: "the night after" };
export const titleOf = (pair: Pick<Pair, "lever" | "outcome" | "timing">, up: boolean) => `${pair.outcome.moves[up ? 0 : 1]} ${WHEN[pair.timing]} ${pair.lever.thing ? `${pair.timing === "same_day" ? "with " : ""}${pair.lever.thing}` : pair.lever.more}`;
const goodWay = (better: "up" | "down" | undefined, up: boolean) => better === undefined ? undefined : (better === "up") === up;

function describe(pair: Pair, lined: Lined, link: Link, luck: number): Finding | undefined {
  const { lever, outcome } = pair, { days, x, y } = lined, split = sides(lever, x);
  if (!split) return undefined;
  const side = (want: 1 | 0) => y.filter((_, i) => split.group[i] === want);
  const hy = side(1), ly = side(0), up = link.r > 0;
  const level = residuals(y, calendarTerms(days));
  const of = (want: 1 | 0) => mean(level.filter((_, i) => split.group[i] === want));
  const difference = of(1) - of(0), raw = mean(hy) - mean(ly), spread = sd(y);
  // The plain averages, the adjusted gap and the correlation all have to tell the same story, and one worth telling.
  if (!spread || Math.sign(difference) !== (up ? 1 : -1) || Math.sign(raw) !== Math.sign(difference) || Math.abs(difference) < spread * 0.25) return undefined;
  const id = `${lever.id}>${outcome.id}${pair.lag ? "+1" : ""}`;
  const range = rangeOfDifference(days, level, split.group, seedOf(id));
  const order = days.map((d, i) => [d, i] as const).sort((a, b) => a[0] - b[0]), half = Math.floor(order.length / 2);
  const part = (list: typeof order) => list.length < 14 ? undefined : linkBetween(list.map(o => o[0]), list.map(o => x[o[1]]), list.map(o => y[o[1]])).r;
  const early = part(order.slice(0, half)), late = part(order.slice(half));
  const steady = early === undefined || late === undefined ? undefined : Math.sign(early) === Math.sign(link.r) && Math.sign(late) === Math.sign(link.r);
  const clear = !!range && (range[0] > 0 || range[1] < 0);
  const grade: Level = luck <= 0.01 && link.n >= 40 && Math.abs(link.r) >= 0.3 && steady === true && clear ? "strong" : luck <= 0.1 && steady !== false && clear ? "likely" : "hint";
  const steps: Finding["steps"] = [];
  if (lever.kind !== "yesno") {
    const sorted = x.map((v, i) => [v, y[i]] as const).sort((a, b) => a[0] - b[0]), bins = Math.min(5, Math.floor(sorted.length / 7));
    for (let b = 0, at = 0; b < bins && at < sorted.length; b++) {
      let end = Math.round(sorted.length * (b + 1) / bins);
      while (end < sorted.length && sorted[end][0] === sorted[end - 1][0]) end++; // Equal values stay together.
      const slice = sorted.slice(at, end);
      if (slice.length) steps.push({ from: slice[0][0], to: slice[slice.length - 1][0], value: mean(slice.map(s => s[1])), days: slice.length });
      at = Math.max(at, end);
    }
  }
  return { id, title: titleOf(pair, up), lever: refOf(lever), outcome: refOf(outcome), lag: pair.lag, timing: pair.timing, level: grade, helps: goodWay(outcome.better, up),
    high: { label: split.high, value: mean(hy), days: hy.length }, low: { label: split.low, value: mean(ly), days: ly.length },
    difference, range, r: link.r, p: link.p, luck, days: link.n, steady, also: [], steps, points: order.map(([d, i]) => ({ date: dateOfDay(d), x: x[i], y: y[i] })) };
}

/** Notes where one lever's link disappears once another is accounted for, while the other's holds. */
function untangle(findings: Finding[], pairs: Map<string, { pair: Pair; lined: Lined }>) {
  for (const a of findings) for (const b of findings) {
    if (a === b || a.outcome.id !== b.outcome.id || a.explainedBy || b.explainedBy) continue;
    const pa = pairs.get(a.id)!, pb = pairs.get(b.id)!;
    // Both are lined up on the day of the outcome.
    const other = new Map(pb.lined.days.map((d, i) => [d + pb.pair.lag, pb.lined.x[i]]));
    const days: number[] = [], xa: number[] = [], xb: number[] = [], y: number[] = [];
    pa.lined.days.forEach((d, i) => { const v = other.get(d + pa.pair.lag); if (v !== undefined) { days.push(d + pa.pair.lag); xa.push(pa.lined.x[i]); xb.push(v); y.push(pa.lined.y[i]); } });
    if (days.length < MIN_DAYS + 7) continue;
    const alone = Math.abs(linkBetween(days, xa, y).r), otherAlone = Math.abs(linkBetween(days, xb, y).r);
    const held = Math.abs(linkBetween(days, xa, y, [xb]).r), otherHeld = Math.abs(linkBetween(days, xb, y, [xa]).r);
    if (alone > 0.1 && held < alone * 0.5 && otherHeld > otherAlone * 0.7) a.explainedBy = b.lever.label;
  }
}

const LEVELS: Record<Level, number> = { strong: 2, likely: 1, hint: 0 };
const strength = (f: Finding) => LEVELS[f.level] * 100 + Math.abs(f.r) * Math.sqrt(f.days) - (f.explainedBy ? 50 : 0) - (f.timing === "same_day" ? 1 : 0);

/** One story per pair of families: "longer sleep" stands for bedtime too when both say the same. */
function gather(findings: Finding[], byId: Map<string, Signal>): Finding[] {
  const kept: Finding[] = [];
  for (const f of [...findings].sort((a, b) => strength(b) - strength(a))) {
    const same = kept.find(k => byId.get(k.lever.id)!.family === byId.get(f.lever.id)!.family && byId.get(k.outcome.id)!.family === byId.get(f.outcome.id)!.family);
    if (!same) { kept.push(f); continue; }
    const label = same.lever.id !== f.lever.id ? f.lever.label : same.outcome.id !== f.outcome.id ? f.outcome.label : "";
    // A "Work out" habit beside the watch's "Workout" is the same thing twice, not a second witness.
    const plain = (t: string) => t.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (label && ![same.lever.label, same.outcome.label, ...same.also].some(l => plain(l) === plain(label))) same.also.push(label);
  }
  return kept;
}

const RECENT = 14, BEFORE = 56;
/** What is different about the last two weeks, against the eight before them. */
function changesOf(signals: Signal[], today: string): Change[] {
  const end = dayNumber(today), out: Array<Change & { p: number }> = [];
  for (const s of signals) {
    if (!(s.outcome || ["steps", "workout", "daylight"].includes(s.id)) || s.id === "sleep_score") continue;
    const recent: number[] = [], before: number[] = [];
    for (const [d, v] of s.values) { const ago = end - dayNumber(d); if (ago < RECENT) recent.push(v); else if (ago < RECENT + BEFORE) before.push(v); }
    if (recent.length < 7 || before.length < 20) continue;
    const m = mean(before), spread = sd(before), gap = mean(recent) - m;
    if (!spread) continue;
    // Days that follow on from each other carry less news than separate ones.
    let carry = 0; for (let i = 1; i < before.length; i++) carry += (before[i] - m) * (before[i - 1] - m);
    const rho = clamp(carry / before.length / spread ** 2, 0, 0.7), inflate = (1 + rho) / (1 - rho);
    const p = tTest(gap / Math.sqrt(spread ** 2 * inflate * (1 / recent.length + 1 / before.length)), (recent.length + before.length) / inflate - 2);
    if (Math.abs(gap) < spread * 0.4) continue;
    out.push({ signal: refOf(s), recent: mean(recent), before: m, days: recent.length, better: goodWay(s.better, gap > 0), p, since: dateOfDay(end - RECENT + 1),
      text: `${s.label}: ${formatSignal(s, mean(recent))}, ${s.kind === "clock" ? (gap > 0 ? "later" : "earlier") : gap > 0 ? "up" : "down"} ${s.kind === "clock" ? `by ${formatGap(s, gap)}` : `from ${formatSignal(s, m)}`}` });
  }
  const q = falseDiscovery(out.map(c => c.p));
  return out.filter((_, i) => q[i] <= 0.1).sort((a, b) => a.p - b.p).map(({ p: _p, ...c }) => c).slice(0, 5);
}

/** Weekdays that are reliably better or worse. */
function rhythmsOf(signals: Signal[]): Rhythm[] {
  const out: Array<Rhythm & { p: number }> = [];
  for (const s of signals) {
    if (!s.outcome || s.when === "night" || s.values.size < 42) continue;
    const entries = [...s.values], days = entries.map(e => dayNumber(e[0])), y = entries.map(e => e[1]), byDay: number[][] = [[], [], [], [], [], [], []];
    days.forEach((d, i) => byDay[weekdayOfDay(d)].push(y[i]));
    const present = byDay.map((v, i) => ({ v, i })).filter(d => d.v.length >= 4);
    if (present.length < 5) continue;
    const m = mean(y), between = byDay.reduce((n, v) => n + (v.length ? v.length * (mean(v) - m) ** 2 : 0), 0), within = byDay.reduce((n, v) => { const w = mean(v); return n + v.reduce((a, b) => a + (b - w) ** 2, 0); }, 0);
    const k = byDay.filter(v => v.length).length, p = within ? fTest(between / (k - 1) / (within / (y.length - k)), k - 1, y.length - k) : 1;
    const ranked = present.map(d => ({ weekday: d.i, value: mean(d.v) })).sort((a, b) => a.value - b.value);
    const top = ranked[ranked.length - 1], bottom = ranked[0], flip = s.better === "down";
    out.push({ signal: refOf(s), best: flip ? bottom : top, worst: flip ? top : bottom, byDay: byDay.map(v => v.length ? mean(v) : undefined), days: y.length, p });
  }
  const q = falseDiscovery(out.map(r => r.p));
  return out.filter((_, i) => q[i] <= 0.05).sort((a, b) => a.p - b.p).map(({ p: _p, ...r }) => r).slice(0, 4);
}

export function analyseSignals(signals: Signal[], today: string, hidden: Record<string, string> = {}): Patterns {
  const pairs = pairsOf(signals).map(pair => ({ pair, lined: lineUp(pair) })).filter(({ pair, lined }) => usable(pair, lined));
  const links = pairs.map(({ lined }) => linkBetween(lined.days, lined.x, lined.y)), luck = falseDiscovery(links.map(l => l.p), pairs.map(({ pair }) => expectation(pair)));
  const byId = new Map(signals.map(s => [s.id, s])), found: Finding[] = [], source = new Map<string, { pair: Pair; lined: Lined }>();
  links.forEach((link, i) => {
    if (link.p > 0.05 && luck[i] > 0.1) return;
    const f = describe(pairs[i].pair, pairs[i].lined, link, luck[i]);
    if (f) { found.push(f); source.set(f.id, pairs[i]); }
  });
  untangle(found, source);
  const shown = gather(found, byId).filter(f => !hidden[f.id]).sort((a, b) => strength(b) - strength(a));
  return {
    today, findings: shown.filter(f => f.level !== "hint").slice(0, 12), hints: shown.filter(f => f.level === "hint").sort((a, b) => a.p - b.p).slice(0, 6),
    compared: pairs.length, byLuck: Math.round(pairs.length * 0.05),
    changes: changesOf(signals, today), rhythms: rhythmsOf(signals),
    coverage: signals.map(s => ({ signal: refOf(s), days: s.values.size, needed: MIN_DAYS, lever: s.lever, outcome: s.outcome, last: [...s.values.keys()].sort().pop() })),
  };
}

let cached: { deps: unknown[]; result: Patterns; signals: Signal[] } | undefined;
/** The records patterns are made from. When none has changed, neither has the answer. */
const depsOf = (s: BrainState, today: string) => [today, s.tasks, s.habits, s.journalEntries, s.checkIns, s.trackerItems, s.healthDays, s.workouts, s.nutritionLogs, s.events, s.study, s.workspaces, s.preferences?.hiddenPatterns, s.knowledgeItems];
export function findPatterns(state: BrainState, today = getLocalDateString()): Patterns & { signals: Signal[] } {
  const deps = depsOf(state, today);
  if (!cached || cached.deps.some((d, i) => d !== deps[i])) {
    const signals = collectSignals(state, today);
    cached = { deps, signals, result: analyseSignals(signals, today, state.preferences?.hiddenPatterns) };
  }
  return { ...cached.result, signals: cached.signals };
}

// ---- Words ----
export const LEVEL_LABELS: Record<Level, string> = { strong: "Strong", likely: "Likely", hint: "Could be luck" };
/** The difference in a phrase: "1.4 more tasks", "35 min less". */
export function gapText(f: Finding): string {
  const up = f.difference > 0, gap = formatGap(f.outcome, f.difference);
  if (f.outcome.kind === "clock") return `${gap} ${up ? "later" : "earlier"}`;
  if (f.outcome.kind === "count") return `${gap.split(" ")[0]} ${up ? "more" : "fewer"} ${gap.split(" ").slice(1).join(" ")}`;
  return `${gap} ${f.outcome.kind === "hm" ? (up ? "more" : "less") : up ? "higher" : "lower"}`;
}
/** The likely size of the difference, or that it may be nothing. */
export function rangeText(f: Finding): string | undefined {
  if (!f.range) return undefined;
  if (f.range[0] <= 0 && f.range[1] >= 0) return "it could also be nothing";
  const [a, b] = f.range[0] < 0 ? [-f.range[1], -f.range[0]] : f.range, low = formatGap(f.outcome, a), high = formatGap(f.outcome, b);
  if (low === high) return `about ${high}`;
  const unit = /[a-z]+$/i.exec(high)?.[0];
  return `${unit && low.split(" ").length === 2 && low.endsWith(unit) ? low.slice(0, -unit.length).trim() : low} to ${high}`;
}
/** What to keep in mind about one pattern, in plain words. */
export function cautions(f: Finding): string[] {
  const out: string[] = [];
  if (f.explainedBy) out.push(`Mostly explained by ${f.explainedBy.toLocaleLowerCase()}: on days when that was similar, this link nearly disappears.`);
  if (f.timing === "same_day") out.push("Both happen on the same day, so it could run the other way round.");
  if (f.steady === false) out.push("It didn't hold in both the earlier and the later half of your days.");
  if (f.days < 40) out.push(`Only ${f.days} days so far. It may shift as more come in.`);
  if (Math.min(f.high.days, f.low.days) < 10) out.push(`One side has just ${Math.min(f.high.days, f.low.days)} days.`);
  return out;
}
