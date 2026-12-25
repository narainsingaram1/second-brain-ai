import type { BrainState, CalendarEvent, EmailInbox, EmailSuggestion, Task } from "../types";
import { isValidDate, isValidTime } from "./events";
import { getLocalDateString } from "./habitStreaks";
import { normalizeEstimate } from "./repeat";
import { normalizeTask } from "./taskState";

/** Things to do found in email: checking the model's answers, avoiding repeats, and turning a yes into a task or event. */
export const CHECK_EVERY_MS = 4 * 3600_000;
const MAX_SEEN = 300, MAX_WAITING = 30;

export const inboxOf = (state: Pick<BrainState, "preferences">): EmailInbox | undefined => {
  const i = state.preferences?.emailInbox;
  return i ? { on: !!i.on, ...(i.checkedAt ? { checkedAt: i.checkedAt } : {}), seen: Array.isArray(i.seen) ? i.seen : [], suggestions: Array.isArray(i.suggestions) ? i.suggestions : [] } : undefined;
};
export const withInbox = (state: BrainState, change: (inbox: EmailInbox) => EmailInbox): BrainState => {
  const next = change(inboxOf(state) || { on: false, seen: [], suggestions: [] });
  return { ...state, preferences: { ...state.preferences, emailInbox: { ...next, seen: next.seen.slice(-MAX_SEEN), suggestions: next.suggestions.slice(-MAX_WAITING) } } };
};
/** Due when it's on and hasn't run for a few hours, or not yet today. */
export function checkDue(inbox: EmailInbox | undefined, now = new Date()): boolean {
  if (!inbox?.on) return false;
  if (!inbox.checkedAt) return true;
  const last = new Date(inbox.checkedAt);
  return now.getTime() - last.getTime() > CHECK_EVERY_MS || (getLocalDateString(last) !== getLocalDateString(now) && now.getHours() >= 5);
}

const flat = (s: string) => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const SMALL = new Set(["the", "a", "an", "to", "for", "of", "and", "in", "on", "by", "your", "my", "with", "submit", "complete", "finish", "send", "turn", "due"]);
const words = (s: string) => new Set(flat(s).split(" ").filter((w) => w && !SMALL.has(w)));
/** Already a task or event, or already waiting: the same day (or no day) and mostly the same words. */
export function alreadyHave(state: Pick<BrainState, "tasks" | "events">, waiting: EmailSuggestion[], s: Pick<EmailSuggestion, "title" | "date">): boolean {
  const mine = words(s.title);
  const same = (title: string, date?: string) => {
    if (s.date && date && s.date !== date) return false;
    const theirs = words(title), common = [...mine].filter((w) => theirs.has(w)).length;
    return common > 0 && common / Math.min(mine.size, theirs.size) >= 0.75 && common >= Math.min(2, mine.size, theirs.size);
  };
  return state.tasks.some((t) => same(t.title, t.dueDate)) || (state.events || []).some((e) => same(e.title, e.date)) || waiting.some((w) => same(w.title, w.date));
}

export interface Email { id: string; threadId: string; from: string; subject: string; date: string; body: string }
/** Keeps an answer only when it quotes the email it claims to come from and its dates make sense. */
export function readSuggestions(raw: any[], emails: Email[], state: Pick<BrainState, "tasks" | "events">, waiting: EmailSuggestion[], today = getLocalDateString()): EmailSuggestion[] {
  const kept: EmailSuggestion[] = [];
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  for (const r of Array.isArray(raw) ? raw : []) {
    const email = emails[Number(String(r?.email ?? "").replace(/\D/g, "")) - 1], title = str(r?.title, 160), quote = str(r?.quote, 300);
    if (!email || !title || flat(quote).length < 8 || !flat(`${email.subject} ${email.body}`).includes(flat(quote))) continue;
    const date = isValidDate(r.date) ? r.date as string : undefined, kind = r.kind === "event" && date ? "event" as const : "task" as const;
    if (date && date < today) continue;
    const startTime = date && isValidTime(r.time) ? r.time : undefined, endTime = kind === "event" && startTime && isValidTime(r.endTime) && r.endTime > startTime ? r.endTime : undefined, location = kind === "event" ? str(r.location, 200) : "";
    const s: EmailSuggestion = { id: `${email.id}:${kept.length}`, emailId: email.id, threadId: email.threadId, from: str(email.from.replace(/<[^>]*>/, "").replace(/"/g, ""), 80) || str(email.from, 80), subject: str(email.subject, 200), kind, title, quote,
      ...(date ? { date } : {}), ...(startTime ? { startTime } : {}), ...(endTime ? { endTime } : {}), ...(location ? { location } : {}), ...(kind === "task" && normalizeEstimate(r.minutes) ? { estimate: normalizeEstimate(r.minutes) } : {}) };
    if (!alreadyHave(state, [...waiting, ...kept], s)) kept.push(s);
  }
  return kept.slice(0, 15);
}

export const mailLink = (s: Pick<EmailSuggestion, "threadId">) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(s.threadId)}`;
/** Adds what the user accepted, with where it came from, and takes it off the list. */
export function acceptSuggestion(state: BrainState, s: EmailSuggestion, group: { section: string; subsection: string }, now = new Date()): BrainState {
  const source = `From ${s.from}: "${s.subject}"\n${mailLink(s)}`, id = `email-${s.id.replace(/[^\w-]/g, "-")}`, rest = withInbox(state, (i) => ({ ...i, suggestions: i.suggestions.filter((x) => x.id !== s.id) }));
  if (s.kind === "event" && s.date) {
    const event: CalendarEvent = { id, title: s.title, kind: "event", date: s.date, ...(s.startTime ? { startTime: s.startTime } : {}), ...(s.endTime ? { endTime: s.endTime } : {}), ...(s.location ? { location: s.location } : {}), notes: source, createdAt: now.toISOString(), updatedAt: now.toISOString() };
    return { ...rest, events: [...(rest.events || []).filter((e) => e.id !== id), event] };
  }
  const task: Task = normalizeTask({ id, title: s.title, description: source, dueDate: s.date || "", dueTime: s.startTime, priority: "medium", ...group, status: "not_started", estimate: s.estimate });
  return { ...rest, tasks: [task, ...rest.tasks.filter((t) => t.id !== id)] };
}
/** The section an email's task belongs in: a course it names, else the user's first section. */
export function groupFor(state: BrainState, s: Pick<EmailSuggestion, "title" | "subject">): { section: string; subsection: string } {
  const text = `${s.title} ${s.subject}`.toLocaleLowerCase().replace(/[\s-]+/g, "");
  for (const section of state.sections) for (const sub of state.subsections[section] || []) { const key = sub.toLocaleLowerCase().replace(/[\s-]+/g, ""); if (key.length >= 5 && /\d/.test(key) && text.includes(key)) return { section, subsection: sub }; }
  const section = state.sections[0] || "Academic";
  return { section, subsection: state.subsections[section]?.[0] || "General" };
}
