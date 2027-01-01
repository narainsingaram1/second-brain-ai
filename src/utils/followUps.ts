import type { BrainState, FollowUp } from "../types";
import { isValidDate } from "./events";
import { getLocalDateString } from "./habitStreaks";

/** Things the user is waiting on. An email's are made when it is sent and close themselves when a reply arrives. */
export const FOLLOW_UP_DAYS = 3, MAX_FOLLOW_UPS = 200;

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** How long to wait for a reply, from a tool's argument. 0 means don't keep an eye on it. */
export function followUpDays(value: unknown): number {
  if (value === undefined || value === null) return FOLLOW_UP_DAYS;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 60) throw new Error("followUpDays must be a whole number from 0 to 60.");
  return value;
}
export function newFollowUp(input: Pick<FollowUp, "title" | "kind"> & Partial<FollowUp> & { days?: number }): FollowUp {
  const { days, ...rest } = input, at = new Date().toISOString();
  return { id: `follow-${crypto.randomUUID()}`, status: "waiting", days: days ?? FOLLOW_UP_DAYS, checkOn: addDays(getLocalDateString(), days ?? FOLLOW_UP_DAYS), createdAt: at, updatedAt: at, ...rest, title: input.title.trim().slice(0, 200) };
}
/** Whole days since a moment. */
const elapsed = (at: number, now = Date.now()) => Math.max(0, Math.floor((now - at) / 86_400_000));
/** The wait starts again from the day a draft was really sent. */
export const startWaiting = (f: FollowUp, sentAt: Date): FollowUp => {
  const { draft: _draft, ...rest } = f;
  return { ...rest, sentAt: sentAt.toISOString(), checkOn: addDays(getLocalDateString(), f.days - elapsed(sentAt.getTime())) };
};
export const isOpenFollowUp = (f: FollowUp) => f.status === "waiting";
export const mailThreadLink = (threadId: string) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;

const ago = (n: number) => (n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`);
/** Says only what is known: that nobody replied is claimed only when the thread was looked at recently. */
export function followUpWhy(f: FollowUp, now = Date.now()): string {
  const who = f.waitingOn || "them";
  if (f.kind === "email" && f.draft) return `Drafted ${ago(elapsed(Date.parse(f.createdAt), now))}, never sent`;
  if (f.kind === "email") {
    const sent = `sent ${ago(elapsed(Date.parse(f.sentAt || f.createdAt), now))}`;
    return f.checkedAt && now - Date.parse(f.checkedAt) < 86_400_000 ? `No reply from ${who} yet, ${sent}` : `Waiting on ${who}, ${sent}. Check for a reply`;
  }
  return f.waitingOn ? `Waiting on ${f.waitingOn}` : "You asked to check back on this";
}
/** Due, and not settled some other way (its task was finished). */
export const dueFollowUps = (state: Pick<BrainState, "followUps" | "tasks">, today = getLocalDateString()) =>
  (state.followUps || []).filter((f) => isOpenFollowUp(f) && f.checkOn <= today && !(f.taskId && state.tasks.some((t) => t.id === f.taskId && (t.completed || t.status === "completed"))));

export function normalizeFollowUps(value: unknown): FollowUp[] {
  return (Array.isArray(value) ? value : []).filter((f): f is FollowUp => !!f && typeof f === "object" && typeof f.id === "string" && typeof f.title === "string" && isValidDate(f.checkOn))
    .map((f) => ({ ...f, kind: f.kind === "email" || f.kind === "task" ? f.kind : "other", status: f.status === "done" ? "done" : "waiting", days: Number.isInteger(f.days) ? f.days : FOLLOW_UP_DAYS }));
}
