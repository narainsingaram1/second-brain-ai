import type { BrainState, Habit, Task } from "../types";
import { habitDueOn, isDone, minutesLeft } from "./dayPlan";
import { getLocalDateString, wallNow } from "./habitStreaks";
import { dayLabel, isRemindAt, shiftDay } from "./nudges";
import { dueFollowUps, followUpWhy } from "./followUps";
import { minutesLabel } from "./repeat";
import { studyOf } from "./study";
import { field } from "./workspaces";

/**
 * What is about to be forgotten: late work, big things not started, exams with nothing planned, follow-ups, promises
 * written in a note or the journal and never made into a task. Worked out from the records each time, so nothing extra
 * is stored and an item goes away by itself once it's dealt with. Plain rules: instant, free, and the same offline.
 */
export type SlipKind = "overdue" | "stale" | "reminder" | "start" | "exam" | "graded" | "promise" | "undated" | "streak" | "habit" | "follow_up" | "waiting" | "approval" | "recording";
export interface Slip {
  key: string;
  kind: SlipKind;
  title: string;
  /** Why it is here, in a few words. */
  why: string;
  /** 0 to 100. Fifty and up is worth interrupting for. */
  urgency: number;
  /** The record it is about; "chat" is a conversation. */
  type: "task" | "event" | "course" | "knowledge" | "journal" | "habit" | "tracker" | "chat" | "follow_up";
  id: string;
  /** What to turn into a task, for things that aren't one yet. */
  task?: { title: string; dueDate: string; estimate?: number; courseId?: string };
}
export const WORTH_A_LOOK = 50, FOREVER = "9999-12-31";
const STALE_DAYS = 14, START_DAYS = 6, EXAM_DAYS = 10, NOTE_DAYS = 45, JOURNAL_DAYS = 14, CHAT_DAYS = 14, MAX_PROMISES = 12;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const EXAM = /\b(exam|midterm|final exam|finals?|quiz|test|presentation|interview)\b/i, PREP = /\b(study|studying|review|prep|prepare|practice|read|revise|outline|rehearse|slides?)\b/i;
const COMMON = new Set("the and for with that this from have has had was were are you your our not but can will would should could need needs must about into over some more than then them they what when where which who how why out off all any its it's been being just also get got make made take done task todo note week day today tomorrow exam midterm final finals quiz test presentation interview study studying review prep prepare practice read revise".split(" "));
const words = (s: string) => [...new Set((s.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 2 && !COMMON.has(w)))];

/** Finds whether something is already a task, without comparing every pair. */
function taskIndex(tasks: Task[]) {
  const byWord = new Map<string, number[]>(), sizes = tasks.map((t, i) => { const list = words(t.title); for (const w of list) { const at = byWord.get(w); if (at) at.push(i); else byWord.set(w, [i]); } return list.length; });
  const hits = (text: string) => { const list = words(text), count = new Map<number, number>(); for (const w of list) for (const i of byWord.get(w) || []) count.set(i, (count.get(i) || 0) + 1); return { size: list.length, count }; };
  return {
    has(text: string) { const { size, count } = hits(text); return [...count].some(([i, n]) => n / Math.max(1, Math.min(size, sizes[i])) >= 0.6 && (n > 1 || Math.min(size, sizes[i]) === 1)); },
    /** Tasks that share a telling word with the text and are about getting ready. */
    preparing(text: string) { return [...hits(text).count.keys()].some((i) => PREP.test(tasks[i].title)); },
  };
}

const CHECKBOX = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.+)$/gm;
// A sentence ends at a stop followed by a space, but not after "Dr." or "Prof.".
const REST = "((?:[^.!?\\n;]|[.](?=\\S)|(?<=\\b(?:dr|mr|mrs|ms|prof|st|vs))[.])+)";
const MENTION = new RegExp(`\\b(?:don'?t forget to|remember to|todo:|to-do:)\\s+${REST}`, "gi");
const PROMISE = new RegExp(`\\b(?:i|i'?ve|we)\\s+(?:(?:still|really|also|just|do)\\s+)*(?:need to|have to|got to|gotta|must|should(?:\\s+(?:really|probably|definitely))?|promised to|said i(?:'d| would)|told \\w+ i(?:'d| would))\\s+(?!be\\b|have\\b|not\\b|feel\\b|stop\\b)${REST}`, "gi");
const plain = (s: string) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~=]+|<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const sentence = (s: string) => { const text = clip(plain(s).replace(/\s+(?:but|because|since|although|so that)\b.*$/i, "").replace(/[\s,:]+$/, ""), 90); return text ? text[0].toUpperCase() + text.slice(1) : ""; };
const found = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => sentence(m[1])).filter((s) => { const n = s.split(" ").length; return s.length > 3 && n <= 16; });

export interface SlipOptions { now?: Date; /** Also those the user put off. */ all?: boolean }
export function slipping(state: BrainState, { now = wallNow(), all = false }: SlipOptions = {}): Slip[] {
  const today = getLocalDateString(now), soon = shiftDay(today, 1), slips: Slip[] = [];
  const open = state.tasks.filter((t) => !isDone(t)), index = taskIndex(state.tasks), rank = { urgent: 9, high: 6, medium: 3, low: 0 };

  // ---- Tasks ----
  const stale: Task[] = [];
  for (const t of open) {
    const late = t.dueDate ? daysBetween(t.dueDate, today) : 0, base = { title: t.title, type: "task" as const, id: t.id };
    if (late > STALE_DAYS) stale.push(t);
    else if (late > 0) slips.push({ ...base, key: `overdue:${t.id}:${t.dueDate}`, kind: "overdue", why: late === 1 ? "Was due yesterday" : `${late} days late`, urgency: 84 + rank[t.priority] - late });
    else if (isRemindAt(t.remindAt) && t.remindAt < `${today}T00:00`) slips.push({ ...base, key: `reminder:${t.id}:${t.remindAt}`, kind: "reminder", why: `You asked to be reminded ${dayLabel(t.remindAt.slice(0, 10), today)}`, urgency: 78 });
    else if (t.dueDate > today && -late <= START_DAYS && t.status === "not_started") {
      const minutes = minutesLeft(t);
      // Too much for the last day alone: roughly an hour and a half of work for each day that's left.
      if (minutes >= 90 && -late <= Math.floor(minutes / 90)) slips.push({ ...base, key: `start:${t.id}:${t.dueDate}`, kind: "start", why: `About ${minutesLabel(minutes)} of work, due ${dayLabel(t.dueDate, today)}, not started`, urgency: 74 + late * 3 + rank[t.priority] });
    } else if (!t.dueDate && !t.remindAt && (t.priority === "urgent" || t.priority === "high")) slips.push({ ...base, key: `undated:${t.id}`, kind: "undated", why: "Marked important, but has no date to bring it up", urgency: 32 + rank[t.priority] });
  }
  if (stale.length === 1) slips.push({ key: `overdue:${stale[0].id}:${stale[0].dueDate}`, kind: "overdue", title: stale[0].title, why: `Was due ${dayLabel(stale[0].dueDate, today)}`, urgency: 52, type: "task", id: stale[0].id });
  else if (stale.length) slips.push({ key: "stale", kind: "stale", title: `${stale.length} tasks more than two weeks late`, why: clip(stale.sort((a, b) => b.dueDate.localeCompare(a.dueDate)).map((t) => t.title).slice(0, 3).join(", "), 110), urgency: 54, type: "task", id: stale[0].id });

  // ---- Exams and graded work ----
  const study = studyOf(state), prepDay = (date: string) => { const day = shiftDay(date, -2); return day > today ? day : daysBetween(today, date) > 1 ? soon : today; };
  for (const e of state.events || []) {
    const left = daysBetween(today, e.date);
    if (left < 1 || left > EXAM_DAYS || !EXAM.test(e.title) || index.preparing(e.title)) continue;
    slips.push({ key: `exam:${e.id}:${e.date}`, kind: "exam", title: e.title, why: `${left === 1 ? "Tomorrow" : `In ${left} days`}, with no prep planned`, urgency: 88 - left * 3, type: "event", id: e.id, task: { title: `Prepare for ${e.title}`, dueDate: prepDay(e.date), estimate: 120 } });
  }
  for (const c of study.courses) for (const item of c.grading?.items || []) {
    if (!item.date || item.score !== undefined) continue;
    const left = daysBetween(today, item.date), name = c.code || c.name, title = `${name} ${item.title}`;
    if (left < 0 || left > EXAM_DAYS || index.has(title) || index.preparing(title) || (state.events || []).some((e) => e.date === item.date && words(`${e.title}`).some((w) => words(title).includes(w)))) continue;
    slips.push({ key: `graded:${c.id}:${item.id}:${item.date}`, kind: "graded", title, why: `In your grades for ${dayLabel(item.date, today)}, but not in your tasks or calendar`, urgency: 82 - left * 3, type: "course", id: c.id, task: { title, dueDate: item.date, courseId: c.id } });
  }

  // ---- Promises that never became tasks ----
  let promises = 0;
  const cutoff = shiftDay(today, -NOTE_DAYS);
  const notes = (state.knowledgeItems || []).filter((n) => { const edited = (n.updatedAt || n.createdAt || "").slice(0, 10); return edited >= cutoff && n.content && !n.synthesis; }).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  for (const n of notes) {
    if (promises >= MAX_PROMISES) break;
    // Something captured from the web is someone else's to-do list.
    if (n.source) continue;
    const content = n.content!, name = n.title || n.subject, boxes = content.includes("[ ]") ? found(content, CHECKBOX) : [];
    const left = [...new Set([...boxes, ...found(content, MENTION)])].filter((s) => !index.has(s));
    if (!left.length) continue;
    promises++;
    const one = left.length === 1, edited = (n.updatedAt || n.createdAt || "").slice(0, 10);
    slips.push({ key: `promise:${n.id}:${left.length}`, kind: "promise", title: one ? left[0] : `${left.length} things left to do in “${clip(name, 50)}”`, why: one ? `From your note “${clip(name, 50)}”, not in your tasks` : clip(left.slice(0, 3).join(", "), 110), urgency: 46 - Math.min(20, Math.round(daysBetween(edited, today) / 2)), type: "knowledge", id: n.id,
      ...(one ? { task: { title: left[0], dueDate: soon } } : {}) });
  }
  for (const j of state.journalEntries || []) {
    const age = daysBetween(j.date, today);
    if (age < 0 || age > JOURNAL_DAYS || promises >= MAX_PROMISES * 2) continue;
    for (const title of new Set([...found(j.content || "", MENTION), ...found(j.content || "", PROMISE)])) {
      if (index.has(title)) continue;
      promises++;
      slips.push({ key: `promise:${j.id}:${title.toLocaleLowerCase()}`, kind: "promise", title, why: `You wrote this in your journal ${age === 0 ? "today" : age === 1 ? "yesterday" : `${age} days ago`}`, urgency: 48 - age, type: "journal", id: j.id, task: { title, dueDate: soon } });
    }
  }

  // ---- Habits ----
  for (const h of state.habits) {
    if (h.history?.[today]) continue;
    if (h.streak >= 3 && habitDueOn(h, today)) {
      if (now.getHours() >= 17) slips.push({ key: `streak:${h.id}:${today}`, kind: "streak", title: h.name, why: `${plural(h.streak, "day")} in a row, not done yet today`, urgency: Math.min(72, 55 + h.streak), type: "habit", id: h.id });
      continue;
    }
    const lapse = lapsed(h, today);
    if (lapse) slips.push({ key: `habit:${h.id}:${lapse.last}`, kind: "habit", title: h.name, why: `You were doing this regularly, last on ${dayLabel(lapse.last, today)}`, urgency: 28, type: "habit", id: h.id });
  }

  // ---- Job applications ----
  for (const t of state.trackerItems || []) {
    if (t.kind !== "job_application" || !["applied", "screening", "onsite"].includes(t.status)) continue;
    const follow = field(t, "followUpDate"), applied = field(t, "appliedDate"), title = [t.title, t.subject].filter(Boolean).join(" at ");
    if (follow && follow <= today) slips.push({ key: `follow:${t.id}:${follow}`, kind: "follow_up", title, why: follow === today ? "Follow up today" : `Follow-up was due ${dayLabel(follow, today)}`, urgency: 66, type: "tracker", id: t.id });
    else if (!follow && t.status === "applied" && applied && daysBetween(applied, today) >= 14 && daysBetween(applied, today) <= 45) slips.push({ key: `follow:${t.id}:${applied}`, kind: "follow_up", title, why: `Applied ${daysBetween(applied, today)} days ago, no follow-up planned`, urgency: 34, type: "tracker", id: t.id });
  }

  // ---- Things the user is waiting on ----
  for (const f of dueFollowUps(state, today)) slips.push({ key: `waiting:${f.id}:${f.checkOn}`, kind: "waiting", title: f.title, why: followUpWhy(f), urgency: 66, type: "follow_up", id: f.id });

  // ---- Things waiting on the user inside Synapse ----
  const since = shiftDay(today, -CHAT_DAYS);
  const chats = [{ id: state.conversationId || "", messages: state.chatHistory || [], updatedAt: today }, ...(state.conversations || []).filter((c) => c.id !== state.conversationId && c.updatedAt >= since)];
  for (const c of chats) {
    const waiting = c.messages.flatMap((m) => (m.approvals || []).filter((a) => a.status === "pending"));
    if (waiting.length) slips.push({ key: `approval:${waiting[0].id}`, kind: "approval", title: waiting.length === 1 ? clip(waiting[0].summary, 90) : `${waiting.length} changes waiting for your OK`, why: "Iris won't do it until you approve it", urgency: 64, type: "chat", id: c.id });
  }
  for (const n of state.knowledgeItems || []) if (n.recording?.notesPending) slips.push({ key: `recording:${n.id}`, kind: "recording", title: n.title || n.subject, why: "Recorded, but its notes were never written", urgency: 51, type: "knowledge", id: n.id });

  const put = state.preferences?.radar?.snoozed || {};
  return slips.filter((s) => all || !(put[s.key] > today)).sort((a, b) => b.urgency - a.urgency || a.title.localeCompare(b.title));
}

/** Done at least eight times in the month before, then nothing on the last five days it was due. */
function lapsed(h: Habit, today: string): { last: string } | null {
  let missed = 0, done = 0, last = "";
  for (let i = 1; i <= 40; i++) {
    const day = shiftDay(today, -i);
    if (h.history?.[day]) { done++; last ||= day; }
    else if (!last && habitDueOn(h, day)) missed++;
  }
  return last && missed >= 5 && done >= 8 ? { last } : null;
}

/** Hides an item until a date. Dates that have passed are dropped, so the list never grows for good. */
export function snoozeSlips(state: BrainState, until: Record<string, string>, today = getLocalDateString()): BrainState {
  const snoozed = Object.fromEntries(Object.entries({ ...state.preferences?.radar?.snoozed, ...until }).filter(([, date]) => date > today).slice(-300));
  return { ...state, preferences: { ...state.preferences, radar: { snoozed } } };
}
export const snoozeUntil = (days: number, today = getLocalDateString()) => shiftDay(today, days);

export interface Report { id: string; title: string; at: string; text: string }
/** Routines that reported back since a moment, newest first. */
export function newReports(state: BrainState, since: string): Report[] {
  return (state.conversations || []).filter((c) => c.id.startsWith("routine-") && c.updatedAt > since).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5).flatMap((c) => {
    const last = [...c.messages].reverse().find((m) => m.role === "assistant" && m.content.trim());
    return last ? [{ id: c.id, title: c.title.replace(/^Routine: /, ""), at: c.updatedAt, text: clip(plain(last.content.replace(/^#+\s*/gm, "").replace(/\s?\[[a-z_]+:[^\]\n]+\]/g, "")), 200) }] : [];
  });
}
