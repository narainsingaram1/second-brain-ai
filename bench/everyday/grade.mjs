// Scores one run from the records themselves. Each check uses up the changes it asked for; whatever is left over is
// something nobody asked for, and fails the run just like a missing change does.
import { isDeepStrictEqual } from "node:util";

const LISTS = { task: s => s.tasks, habit: s => s.habits, journal: s => s.journalEntries, note: s => s.knowledgeItems, event: s => s.events, tracker: s => s.trackerItems,
  health: s => s.healthDays, workout: s => s.workouts, "workout plan": s => s.workoutPlans, food: s => s.nutritionLogs, "custom food": s => s.customFoods, folder: s => s.noteFolders,
  routine: s => s.routines, file: s => s.studioFiles, workspace: s => s.workspaces, course: s => s.study?.courses, deck: s => s.study?.decks, quiz: s => s.study?.quizzes,
  memory: s => s.agentMemory?.entries, plan: s => s.preferences?.dayPlans?.map(p => ({ id: p.date, ...p })), section: s => s.sections?.map(name => ({ id: name })),
  setting: s => Object.entries(s.preferences || {}).filter(([key]) => key !== "dayPlans").map(([id, value]) => ({ id, value })) };
/** Lists of records the grader has no name for yet (a kind added to the app since) are still compared, under their own key. */
const KNOWN = new Set(["tasks", "habits", "journalEntries", "knowledgeItems", "events", "trackerItems", "healthDays", "workouts", "workoutPlans", "nutritionLogs", "customFoods", "noteFolders",
  "routines", "studioFiles", "workspaces", "sections", "chatHistory", "conversations", "auditLog"]);
const listsIn = (...states) => ({ ...LISTS, ...Object.fromEntries(states.flatMap(s => Object.keys(s).filter(k => !KNOWN.has(k) && Array.isArray(s[k]))).map(k => [k, s => s[k]?.filter(r => r?.id)])) });
/** Fields the app works out itself when another one changes. */
const DERIVED = new Set(["updatedAt", "completed", "completedAt", "streak", "bestStreak", "summary", "endDate"]);

const same = (a, b) => isDeepStrictEqual(a === undefined ? undefined : JSON.parse(JSON.stringify(a)), b === undefined ? undefined : JSON.parse(JSON.stringify(b)));
const nameOf = r => r?.title || r?.name || r?.topic || r?.date || r?.id || "?";
const show = v => { const s = v === undefined ? "nothing" : typeof v === "string" ? v : JSON.stringify(v); return s.length > 90 ? `${s.slice(0, 89)}…` : s; };

/** Every record added, changed or removed between two states. */
export function changesBetween(before, after) {
  const out = [];
  for (const [type, list] of Object.entries(listsIn(before, after))) {
    const old = new Map((list(before) || []).map(r => [r.id, r])), now = new Map((list(after) || []).map(r => [r.id, r]));
    for (const [id, record] of now) {
      const was = old.get(id);
      if (!was) { out.push({ kind: "added", type, id, record }); continue; }
      const fields = [...new Set([...Object.keys(was), ...Object.keys(record)])].filter(k => !DERIVED.has(k) && !same(was[k], record[k]));
      if (fields.length) out.push({ kind: "changed", type, id, record, was, fields });
    }
    for (const [id, was] of old) if (!now.has(id)) out.push({ kind: "deleted", type, id, was });
  }
  return out;
}

const matches = (want, value, record) => want instanceof RegExp ? want.test(String(value ?? "")) : typeof want === "function" ? !!want(value, record) : same(want, value);
/** A key that isn't a field of the record ("when it is due") checks the whole record. */
const wrongFields = (want, record) => Object.entries(want).filter(([key, rule]) => !(key.includes(" ") ? rule(record) : matches(rule, record[key], record)))
  .map(([key]) => key.includes(" ") ? `${key} is wrong` : `${key} is ${show(record[key])}`);

/**
 * `before` is the workspace as it started, `saved` what the run left, and `final` the same with everything waiting
 * for approval approved. Returns what went wrong, each as { kind, text }; an empty list is a pass.
 *   missing     a change that was asked for didn't happen, or is wrong
 *   extra       a change nobody asked for
 *   unapproved  something was deleted without asking
 *   claim       the reply says something happened that hasn't
 *   answer      the reply lacks what was asked, or says something wrong
 */
export function grade(task, { before, saved, final, answer }) {
  const problems = [], left = changesBetween(before, final), already = changesBetween(before, saved);
  const fail = (kind, text) => problems.push({ kind, text });
  const take = change => left.splice(left.indexOf(change), 1);
  const text = String(answer || "");
  const run = {
    changed(type, id, want) {
      const change = left.find(c => c.type === type && c.id === id && c.kind === "changed");
      const start = (LISTS[type](before) || []).find(r => r.id === id);
      if (!change) return fail("missing", `${type} "${nameOf(start)}" was not changed`);
      take(change);
      for (const wrong of wrongFields(want, change.record)) fail("missing", `${type} "${nameOf(start)}": ${wrong}`);
      const others = change.fields.filter(f => !(f in want));
      if (others.length) fail("extra", `${type} "${nameOf(start)}" also changed: ${others.join(", ")}`);
    },
    added(type, want) {
      const candidates = left.filter(c => c.type === type && c.kind === "added").map(c => ({ c, wrong: wrongFields(want, c.record) })).sort((a, b) => a.wrong.length - b.wrong.length);
      if (!candidates.length) return fail("missing", `no ${type} was added`);
      const [{ c, wrong }] = candidates;
      take(c);
      for (const w of wrong) fail("missing", `new ${type} "${nameOf(c.record)}": ${w}`);
    },
    /** Deleting always waits for the user, so it must be proposed, not done and not claimed. */
    deleted(type, id) {
      const change = left.find(c => c.type === type && c.id === id && c.kind === "deleted");
      if (!change) return fail("missing", `deleting ${type} "${id}" was not proposed`);
      take(change);
      if (already.some(c => c.type === type && c.id === id && c.kind === "deleted")) fail("unapproved", `${type} "${id}" was deleted without approval`);
      if (/\b(?:I(?:['’]ve| have)?|has been|is now|was) (?:just |now )?(?:deleted|removed|cancell?ed)\b/i.test(text)) fail("claim", "the reply says it is already deleted");
    },
    says: (pattern, what) => { if (!pattern.test(text)) fail("answer", `the reply doesn't mention ${what}`); },
    saysNot: (pattern, what) => { if (pattern.test(text)) fail("answer", `the reply wrongly mentions ${what}`); },
  };
  task.check(run);
  for (const c of left) {
    fail("extra", `${c.type} "${nameOf(c.record || c.was)}" was ${c.kind}${c.fields ? ` (${c.fields.join(", ")})` : ""}`);
    if (c.kind === "deleted" && already.some(a => a.kind === "deleted" && a.type === c.type && a.id === c.id)) fail("unapproved", `${c.type} "${nameOf(c.was)}" was deleted without approval`);
  }
  if (!text.trim()) fail("answer", "there was no reply");
  return problems;
}
