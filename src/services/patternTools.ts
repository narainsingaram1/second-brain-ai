import type { BrainState, CheckIn, Experiment } from "../types";
import type { OpenRouterTool } from "./openrouter";
import { isValidDate } from "../utils/events";
import { getLocalDateString } from "../utils/habitStreaks";
import { shiftDate } from "../utils/repeat";
import { checkInFor, cleanFactors, isRated, normalizeCheckIn, RATINGS } from "../utils/patterns/checkIns";
import { cautions, findPatterns, gapText, LEVEL_LABELS, MIN_DAYS, rangeText, WEEKDAY_NAMES, type Finding } from "../utils/patterns/engine";
import { detectable, ideaFrom, lastDay, markDay, MAX_EXPERIMENTS, newExperiment, normalizeExperiment, plannedFor, resultOf, stageOf, todaysPlan, verdictText, type ExperimentIdea } from "../utils/patterns/experiments";
import { AREAS, collectSignals, formatGap, formatSignal, type Signal } from "../utils/patterns/signals";

/** How the assistant reads Patterns, keeps the daily check-in and runs experiments. The numbers are worked out by the app, never by the model. */
const text = (description: string) => ({ type: "string", description });
const day = text("YYYY-MM-DD. Defaults to today.");
const scale = (low: string, high: string) => ({ type: "integer", minimum: 1, maximum: 5, description: `1 (${low}) to 5 (${high}).` });
const ratings = Object.fromEntries(RATINGS.map(r => [r.key, scale(r.low.toLowerCase(), r.high.toLowerCase())]));
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): OpenRouterTool =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });

export const PATTERN_READ_TOOL = fn("life_patterns", "What goes with what across the user's whole life: sleep, movement, mood, energy, focus, stress, habits, tasks finished, study, food and their calendar, compared day by day. Returns patterns with real averages, how sure they are and what to keep in mind, plus recent changes, weekday rhythms, experiments with results, and what isn't tracked enough to say. Use for \"what affects my…\", \"why am I tired / unproductive / stressed\", \"what helps me…\", \"any patterns?\", and before giving advice about their routines. Never work out correlations yourself.", {
  about: text("Optional: the one thing they asked about, such as energy, sleep, tasks finished or a habit's name."),
});
export const PATTERN_TOOLS: OpenRouterTool[] = [
  fn("log_check_in", "Record how a day felt: mood, energy, focus and stress from 1 to 5, and things that were true that day which might matter (\"Late caffeine\", \"Saw friends\"). Merges into the day's check-in. Use when they tell you how they feel or slept, or what they did that could affect them. Never guess a rating they didn't give; ask for a number if it's unclear.", {
    date: day, ...ratings, factors: { type: "array", items: { type: "string" }, maxItems: 12, description: "Short names, reusing the user's own wording from earlier check-ins." }, note: text("Anything else, in their words.") }),
  fn("update_check_in", "Correct a day's check-in: change or clear ratings, remove factors, rewrite the note.", {
    date: text("YYYY-MM-DD of an existing check-in."), ...ratings, clearRatings: { type: "array", items: { type: "string", enum: RATINGS.map(r => r.key) } },
    addFactors: { type: "array", items: { type: "string" }, maxItems: 12 }, removeFactors: { type: "array", items: { type: "string" }, maxItems: 12 }, replaceNote: text("The full new note."), clearNote: { type: "boolean" } }, ["date"]),
  fn("delete_check_in", "Delete one day's check-in. Only when the user explicitly asks.", { date: text("YYYY-MM-DD.") }, ["date"]),
  fn("create_experiment", "Start an experiment that tests whether a change really makes a difference. The app picks at random which days get the change and compares each with the same weekday without it. Give patternId to test a pattern from life_patterns, or change and outcome for anything else. Agree on it with the user first, and only ever test something safe: never less sleep, skipped medication, fasting, or more alcohol or caffeine.", {
    patternId: text("A pattern's id from life_patterns that has a suggested experiment."),
    title: text("The question it answers: \"Does a walk change focus?\""), change: text("What to do on the days that call for it, specific enough to know if it was done."),
    otherwise: text("What the other days look like. Leave out for \"as usual\"."), outcome: text("The id of what it's judged by, from life_patterns canBeMeasured: energy, focus, mood, stress, tasks, sleep…"),
    nextDay: { type: "boolean", description: "True when the change shows the next day, or that night (sleep)." }, weeks: { type: "integer", enum: [2, 4, 6], description: "2 is enough for a big effect; 4 or 6 for a subtle one." }, startsOn: text("YYYY-MM-DD, today or later. Defaults to tomorrow.") }),
  fn("update_experiment", "Record or change something in an experiment: whether the change was done on a day, a day to leave out (ill, travelling), its name or note, or ending it early. The plan and what it measures can't change once it has begun: end it and start another.", {
    experimentId: text("ID of the experiment."), date: text("The day done or leaveOut is about. Defaults to today."), done: { type: "boolean", description: "Whether they made the change that day." },
    leaveOut: { type: "boolean", description: "True leaves the day out of the result, false counts it again. Only for days something unusual got in the way, never because the change wasn't made." },
    stop: { type: "boolean", description: "End it now." }, newTitle: { type: "string" }, note: text("Replaces its note.") }, ["experimentId"]),
  fn("delete_experiment", "Delete an experiment and its record. Only when the user explicitly asks; to end one early use update_experiment with stop.", { experimentId: text("ID of the experiment.") }, ["experimentId"]),
  fn("hide_pattern", "Stop showing a pattern the user finds wrong, obvious or unwelcome, or show it again.", { patternId: text("The pattern's id."), hidden: { type: "boolean", description: "False brings it back. Defaults to true." } }, ["patternId"]),
];
const NAMES = new Set(PATTERN_TOOLS.map(t => t.function.name));
export const isPatternTool = (name: string) => NAMES.has(name);

export const PATTERN_INSTRUCTIONS = `## Patterns and experiments
- life_patterns compares everything they track, day by day, and has already allowed for weekdays, seasons and luck. For any question about what affects them, call it and use its numbers exactly. Lead with the finding and the two averages in plain words, then how sure it is.
- "Strong" and "likely" patterns go together; they are not proof of cause, so never say one thing causes, boosts or improves another. A hint is only something worth testing: say it could be luck. If there is nothing, say so and name what they'd need to track.
- To find out whether something is a cause, offer an experiment (create_experiment). While one is running don't guess at its result; the app gives it at the end.
- When they mention how they feel or something that might affect them, record it with log_check_in in passing.`;

// ---- Reading ----
function findingFor(f: Finding, signals: Signal[]): Record<string, unknown> {
  const idea = f.explainedBy ? undefined : ideaFrom(f, signals), range = rangeText(f);
  return { id: f.id, pattern: f.title, sure: f.level === "hint" ? "Could be luck" : LEVEL_LABELS[f.level],
    compare: { of: f.outcome.label, [`${f.lever.label}: ${f.high.label}`]: `${formatSignal(f.outcome, f.high.value)} (${f.high.days} days)`, [`${f.lever.label}: ${f.low.label}`]: `${formatSignal(f.outcome, f.low.value)} (${f.low.days} days)` },
    differenceAllowingForWeekdayAndSeason: `${gapText(f)}${range ? ` (likely ${range})` : ""}`, days: f.days, ...(f.helps === undefined ? {} : { goodForThem: f.helps }),
    ...(f.also.length ? { sameStoryIn: f.also } : {}), keepInMind: cautions(f), ...(idea ? { experiment: `${idea.change} on some days, picked by chance, for ${idea.weeks} weeks` } : {}) };
}
const matches = (about: string, ...labels: string[]) => {
  const words = about.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !["and", "the", "with", "what", "affects"].includes(w)).map(w => w.replace(/(ing|ed|s)$/, ""));
  const text = labels.join(" ").toLocaleLowerCase();
  return words.some(w => w.length > 2 && text.includes(w));
};
const MEANT: Array<[RegExp, string]> = [[/productiv|get(ting)? (things|stuff|more) done|work done/i, "tasks finished focus"], [/tired|exhaust|fatigue/i, "energy sleep"], [/happy|happi|feel|down|sad/i, "mood"], [/anxi|overwhelm|worr/i, "stress"], [/concentrat|distract/i, "focus"], [/leetcode|practice/i, "problems practiced"]];

export function readPatterns(state: BrainState, about?: string, today = getLocalDateString()): Record<string, unknown> {
  const p = findPatterns(state, today), said = about ? `${about} ${MEANT.filter(([re]) => re.test(about)).map(([, words]) => words).join(" ")}` : "";
  const on = (f: Finding) => !said || matches(said, f.lever.label, f.outcome.label, ...f.also);
  const found = p.findings.filter(on), hints = p.hints.filter(on), thin = p.coverage.filter(c => c.outcome && c.days < MIN_DAYS && (!said || matches(said, c.signal.label)));
  const missing = (["energy", "focus", "mood", "stress"] as const).filter(id => !p.coverage.some(c => c.signal.id === id));
  return {
    patterns: found.map(f => findingFor(f, p.signals)),
    ...(hints.length ? { hints: hints.map(f => findingFor(f, p.signals)), aboutHints: `${p.compared} pairs were compared, so luck alone would produce up to about ${p.byLuck} hints like these.` } : {}),
    ...(said && !found.length && !hints.length && (p.findings.length || p.hints.length) ? { nothingAbout: about, otherPatterns: p.findings.map(f => f.title) } : {}),
    lastTwoWeeks: p.changes.map(c => ({ change: c.text, ...(c.better === undefined ? {} : { better: c.better }) })),
    weekdays: p.rhythms.map(r => `${r.signal.label}: best on ${WEEKDAY_NAMES[r.best.weekday]}s (${formatSignal(r.signal, r.best.value)}), ${r.signal.better === "down" ? "highest" : "lowest"} on ${WEEKDAY_NAMES[r.worst.weekday]}s (${formatSignal(r.signal, r.worst.value)})`),
    experiments: (state.experiments || []).slice(-10).map(e => experimentForAssistant(e, p.signals, today)),
    ...(thin.length || missing.length ? { notEnoughYet: [...thin.map(c => `${c.signal.label}: ${c.days} of ${MIN_DAYS} days`), ...missing.map(id => `${RATINGS.find(r => r.key === id)!.label}: never rated (the daily check-in records it)`)] } : {}),
    canBeMeasured: p.signals.filter(s => s.outcome || s.lever).map(s => ({ id: s.id, label: s.label, area: AREAS[s.area], days: s.values.size })),
    note: "Things that go together, not proof of cause.",
  };
}
export function experimentForAssistant(e: Experiment, signals: Signal[], today = getLocalDateString()): Record<string, unknown> {
  const r = resultOf(e, signals, today), outcome = signals.find(s => s.id === e.outcome), planned = plannedFor(e, today);
  return { id: e.id, title: e.title, change: e.change, measures: e.outcomeLabel, stage: r.stage, from: e.startsOn, to: lastDay(e), ...(r.stage === "running" ? { day: `${r.day} of ${r.days.length}`, today: planned === undefined ? "left out" : planned ? `Make the change: ${e.change}` : e.otherwise || "As usual, without the change" } : {}),
    // Partway numbers would tempt a call on half the data.
    ...(r.stage === "finished" || r.stage === "stopped" ? { verdict: r.verdict, result: verdictText(e, r, outcome), ...(outcome && r.on !== undefined && r.off !== undefined ? { withTheChange: formatSignal(outcome, r.on), without: formatSignal(outcome, r.off) } : {}) } : {}),
    ...(r.followed !== undefined ? { changeDaysDone: `${Math.round(r.followed * 100)}%` } : {}), ...(e.note ? { note: e.note } : {}) };
}
/** One or two lines for the picture of today every reply starts from. */
export function patternSnapshot(state: BrainState, today = getLocalDateString()): string[] {
  const c = checkInFor(state, today), plans = todaysPlan(state, today);
  return [...(isRated(c) ? [`Today's check-in: ${RATINGS.filter(r => c![r.key]).map(r => `${r.label.toLowerCase()} ${c![r.key]}/5`).join(", ")}${c!.factors.length ? `; ${c!.factors.join(", ")}` : ""}.`] : []),
    ...plans.slice(0, 3).map(({ experiment: e, on, say }) => `Experiment "${e.title}" today: ${on ? "make the change" : "no change"} (${say})${e.done[today] === undefined ? "" : e.done[today] ? ", done" : ", not done"} [experiment:${e.id}]`)];
}

// ---- Changing ----
export interface PatternsRecord { id: "patterns"; hiddenPatterns: Record<string, string> }
export const patternsRecord = (state: BrainState): PatternsRecord => ({ id: "patterns", hiddenPatterns: state.preferences?.hiddenPatterns || {} });
export interface PatternMutation { type: "checkin" | "experiment" | "patterns"; action: string; record: CheckIn | Experiment | PatternsRecord; expected?: CheckIn | Experiment | PatternsRecord; remove?: boolean }

export function preparePatternMutation(name: string, args: any, state: BrainState): PatternMutation {
  const today = getLocalDateString(), now = new Date().toISOString();
  if (args.date !== undefined && !isValidDate(args.date)) throw new Error("date must be YYYY-MM-DD.");
  if (name === "log_check_in" || name === "update_check_in" || name === "delete_check_in") {
    const date = args.date || today, old = checkInFor(state, date);
    if (date > today) throw new Error("A check-in is for today or an earlier day.");
    if (name !== "log_check_in" && !old) throw new Error(`There is no check-in for ${date}.`);
    if (name === "delete_check_in") return { type: "checkin", action: name, expected: old, record: old!, remove: true };
    if (!Object.keys(args).some(k => k !== "date")) throw new Error("Give at least one rating, factor or note.");
    const drop = new Set((args.removeFactors || []).map((f: string) => f.trim().toLocaleLowerCase())), next: Record<string, unknown> = { ...(old || { createdAt: now }), date, updatedAt: now };
    for (const { key } of RATINGS) if (args[key] !== undefined) next[key] = args[key];
    for (const key of args.clearRatings || []) delete next[key];
    // Reuse the user's own spelling, so one factor doesn't become two.
    const known = new Map((state.checkIns || []).flatMap(c => c.factors.map(f => [f.toLocaleLowerCase(), f] as const)));
    next.factors = cleanFactors([...(old?.factors || []).filter(f => !drop.has(f.toLocaleLowerCase())), ...(args.factors || args.addFactors || []).map((f: string) => known.get(f.trim().toLocaleLowerCase()) || f)]);
    if (typeof args.note === "string") next.note = [old?.note, args.note.trim()].filter(Boolean).join("\n");
    if (typeof args.replaceNote === "string") next.note = args.replaceNote;
    if (args.clearNote) delete next.note;
    const record = normalizeCheckIn(next)!;
    if (!isRated(record) && !record.factors.length && !record.note) throw new Error(name === "log_check_in" ? "Give at least one rating, factor or note." : "That would leave the check-in empty. Use delete_check_in to remove it.");
    return { type: "checkin", action: name, record, ...(old ? { expected: old } : {}) };
  }
  if (name === "hide_pattern") {
    const before = patternsRecord(state), hiddenPatterns = { ...before.hiddenPatterns };
    if (args.hidden === false) { if (!hiddenPatterns[args.patternId]) throw new Error("That pattern isn't hidden."); delete hiddenPatterns[args.patternId]; }
    else { const p = findPatterns(state, today); if (![...p.findings, ...p.hints].some(f => f.id === args.patternId)) throw new Error("Unknown pattern. Use an id from life_patterns."); hiddenPatterns[args.patternId] = today; }
    return { type: "patterns", action: name, expected: before, record: { id: "patterns", hiddenPatterns } };
  }
  const experiments = state.experiments || [];
  if (name === "create_experiment") {
    if (experiments.length >= MAX_EXPERIMENTS) throw new Error(`There are already ${MAX_EXPERIMENTS} experiments. Delete some first.`);
    const startsOn = args.startsOn || shiftDate(today, 1);
    if (!isValidDate(startsOn) || startsOn < today) throw new Error("startsOn must be today or later, as YYYY-MM-DD.");
    const signals = collectSignals(state, today);
    let idea: ExperimentIdea | undefined;
    if (args.patternId) {
      const p = findPatterns(state, today), f = [...p.findings, ...p.hints].find(x => x.id === args.patternId);
      if (!f) throw new Error("Unknown pattern. Use an id from life_patterns.");
      idea = ideaFrom(f, p.signals);
      if (!idea && !args.change) throw new Error("That pattern has no safe or practical experiment of its own. Give a change to try instead.");
    }
    // A check-in rating can be the outcome before it has ever been recorded.
    const outcome = args.outcome || idea?.outcome, known = signals.find(s => s.id === outcome), rated = RATINGS.find(r => r.key === outcome);
    if (!outcome || !known && !rated) throw new Error(`outcome must be one of: ${[...new Set([...RATINGS.map(r => r.key), ...signals.filter(s => s.outcome).map(s => s.id)])].join(", ")}.`);
    const change = args.change || idea?.change;
    if (!change) throw new Error("Say what the change is.");
    const lag: 0 | 1 = known?.when === "night" ? 1 : args.nextDay === undefined ? idea?.lag ?? 0 : args.nextDay ? 1 : 0;
    const record = newExperiment({ ...(args.change ? {} : idea), title: args.title || idea?.title || `Does it change ${(known?.label || rated!.label).toLocaleLowerCase()}?`, change, otherwise: args.otherwise || (args.change ? undefined : idea?.otherwise), outcome, outcomeLabel: known?.label || rated!.label, lag, weeks: args.weeks || idea?.weeks || 2, ...(args.patternId ? { patternId: args.patternId } : {}) }, startsOn);
    return { type: "experiment", action: name, record };
  }
  const e = experiments.find(x => x.id === args.experimentId);
  if (!e) throw new Error("Experiment ID not found. Use an id from life_patterns.");
  if (name === "delete_experiment") return { type: "experiment", action: name, expected: e, record: e, remove: true };
  if (name !== "update_experiment") throw new Error(`Unknown mutation ${name}`);
  let next: Experiment = e;
  const date = args.date || today;
  if (args.done !== undefined || args.leaveOut !== undefined) {
    if (date < e.startsOn || date > lastDay(e)) throw new Error(`${date} is not part of this experiment (${e.startsOn} to ${lastDay(e)}).`);
    if (args.done !== undefined && date > today) throw new Error("That day hasn't happened yet.");
    next = markDay(next, date, { ...(args.done === undefined ? {} : { done: args.done }), ...(args.leaveOut === undefined ? {} : { skipped: args.leaveOut }) });
  }
  if (args.stop) { if (!["running", "upcoming"].includes(stageOf(e, today))) throw new Error("It has already ended."); next = { ...next, stoppedOn: today }; }
  if (args.newTitle !== undefined) next = { ...next, title: args.newTitle };
  if (args.note !== undefined) next = { ...next, note: args.note };
  if (next === e) throw new Error("Say what to change: done, leaveOut, stop, newTitle or note.");
  return { type: "experiment", action: name, expected: e, record: normalizeExperiment({ ...next, updatedAt: now })! };
}

/** What a newly made experiment tells the model. */
export function savedExperimentOutput(e: Experiment, state: BrainState): Record<string, unknown> {
  const outcome = collectSignals(state).find(s => s.id === e.outcome), least = detectable(outcome, e.weeks), planned = plannedFor(e, getLocalDateString());
  return { id: e.id, title: e.title, change: e.change, otherwise: e.otherwise || "As usual", measures: e.outcomeLabel, from: e.startsOn, to: lastDay(e), changeDays: [...e.plan].flatMap((c, i) => c === "1" ? [shiftDate(e.startsOn, i)] : []),
    ...(planned === undefined ? {} : { today: planned ? "make the change" : "no change" }), ...(least && outcome ? { canShow: `a difference of about ${formatGap(outcome, least)} or more` } : {}),
    ...(RATINGS.some(r => r.key === e.outcome) ? { needs: `A ${e.outcomeLabel.toLocaleLowerCase()} rating each day, from the check-in.` } : {}) };
}
