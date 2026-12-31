import type { BrainState, KnowledgeItem } from "../types";
import { bm25, tokenize } from "../services/brainRetrieval";
import { getLocalDateString } from "./habitStreaks";
import { lastExplanation } from "./explain";
import { stripNoteFormatting } from "./noteFormat";
import { hideNoteImages } from "./noteImages";
import { weakSpots } from "./weakSpots";

/** What a week's notes add up to: gathers them, finds older notes on the same things, and saves the result as a note. */
export const MIN_WEEK_NOTES = 3;
const MIN_WORDS = 15, MAX_WEEK_NOTES = 25, MAX_OLDER = 6;
const BUDGET = 70_000, OLDER_CHARS = 1500, TRANSCRIPT_BELOW = 200;

const shift = (date: string, days: number) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + days); return getLocalDateString(d); };
const localDay = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? getLocalDateString(new Date(iso)) : "");
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;
function plainText(note: KnowledgeItem): string {
  const content = hideNoteImages(note.content || "").replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  const text = stripNoteFormatting(/^\s*<[a-z]/i.test(content) ? content.replace(/<[^>]+>/g, " ") : content).trim();
  return wordCount(text) < TRANSCRIPT_BELOW && note.transcript ? `${text}\n\n${note.transcript}`.trim() : text;
}
export const titleOf = (note: KnowledgeItem) => note.title || note.subject || "Untitled";

export interface WeekNote { id: string; title: string; text: string; date: string }
export interface WeekMaterial { from: string; to: string; notes: WeekNote[]; older: WeekNote[]; journal: { date: string; title: string; text: string }[]; struggles: string[] }

/** Notes written or changed in the seven days up to today, newest first. */
export function weekNotes(state: BrainState, to: string, from = shift(to, -6)): KnowledgeItem[] {
  const day = (n: KnowledgeItem) => localDay(n.updatedAt) || localDay(n.createdAt) || n.startDate || "";
  return state.knowledgeItems.filter((n) => !n.synthesis && day(n) >= from && day(n) <= to).sort((a, b) => day(b).localeCompare(day(a)));
}

export function weekMaterial(state: BrainState, today = getLocalDateString(), leaveOut: ReadonlySet<string> = new Set()): WeekMaterial {
  const from = shift(today, -6);
  const view = (n: KnowledgeItem, max: number): WeekNote => {
    const text = plainText(n);
    return { id: n.id, title: titleOf(n), date: localDay(n.updatedAt) || n.startDate, text: text.length > max ? `${text.slice(0, max)}…` : text };
  };
  const week = weekNotes(state, today, from).filter((n) => !leaveOut.has(n.id) && wordCount(plainText(n)) >= MIN_WORDS).slice(0, MAX_WEEK_NOTES);
  const each = Math.max(1200, Math.floor(BUDGET / Math.max(1, week.length)));
  const notes = week.map((n) => view(n, each));
  // Older notes about the same things: what this week can connect back to.
  const ids = new Set(weekNotes(state, today, from).map((n) => n.id));
  const earlier = state.knowledgeItems.filter((n) => !ids.has(n.id) && !n.synthesis && wordCount(plainText(n)) >= MIN_WORDS);
  const query = notes.flatMap((n) => [...tokenize(n.title), ...tokenize(n.title), ...tokenize(n.text.slice(0, 600))]);
  const scores = notes.length && earlier.length ? bm25(earlier.map((n) => tokenize(`${titleOf(n)} ${plainText(n).slice(0, 3000)}`)), query) : [];
  const best = Math.max(0, ...scores);
  const older = earlier.map((n, i) => ({ n, score: scores[i] || 0 })).filter((x) => x.score > 0 && x.score >= best * 0.35).sort((a, b) => b.score - a.score).slice(0, MAX_OLDER).map((x) => view(x.n, OLDER_CHARS));
  return { from, to: today, notes, older,
    journal: state.journalEntries.filter((j) => j.date >= from && j.date <= today && j.content?.trim()).slice(0, 7).map((j) => ({ date: j.date, title: j.title, text: j.content.slice(0, 1500) })),
    struggles: [...new Set([...weakSpots(state, today).flatMap((s) => s.points.slice(0, 3)), ...week.flatMap((n) => lastExplanation(n)?.gaps.map((g) => g.missed) || [])])].slice(0, 12) };
}

/** Whether to offer a synthesis: enough new notes, and none written in the last week. */
export function synthesisDue(state: BrainState, today = getLocalDateString()): { due: boolean; count: number } {
  const from = shift(today, -6);
  if (state.knowledgeItems.some((n) => n.synthesis && n.synthesis.to >= from)) return { due: false, count: 0 };
  const count = weekNotes(state, today, from).filter((n) => wordCount(plainText(n)) >= MIN_WORDS).length;
  return { due: count >= MIN_WEEK_NOTES, count };
}

const dayName = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const synthesisTitle = (from: string, to: string) => `Week of ${dayName(from)} to ${dayName(to)}`;

/** Turns the model's [N1] and [O2] marks into links to the notes. A mark that matches no note is dropped, so no link is made up. */
export function linkNotes(markdown: string, material: Pick<WeekMaterial, "notes" | "older">): string {
  // Linked by ID, so two notes with one title, or a later rename, can't send a link to the wrong place.
  const link = (n: WeekNote) => `[[knowledge:${n.id}|${n.title.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim()}]]`;
  return markdown.replace(/\[((?:[NO]\d+)(?:\s*[,;]\s*[NO]\d+)*)\](?!\()/g, (_, marks: string) => { const links = marks.split(/\s*[,;]\s*/).map((mark) => {
    const note = (mark[0] === "N" ? material.notes : material.older)[Number(mark.slice(1)) - 1];
    return note ? link(note) : "";
  }).filter(Boolean).join(", "); return links && `(${links})`; }).replace(/ +([.,;:])/g, "$1").replace(/\(\s*\)/g, "").trim();
}

export function synthesisNote(content: string, range: { from: string; to: string }, options: { id: string; title?: string; now?: Date }): KnowledgeItem {
  const now = options.now || new Date(), at = now.toISOString(), today = getLocalDateString(now), title = options.title?.trim() || synthesisTitle(range.from, range.to);
  return { id: options.id, title, subject: title, content, summary: content.replace(/^#+ .*$/gm, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/[#>*`]/g, "").replace(/\s+/g, " ").trim().slice(0, 180),
    folderId: null, tags: ["weekly-synthesis"], status: "Synthesized", startDate: today, endDate: today, createdAt: at, updatedAt: at, synthesis: { from: range.from, to: range.to } };
}
