import type { BrainState, Flashcard, KnowledgeItem, NotePractice, QuizQuestion } from "../types";
import { getLocalDateString, wallNow } from "./habitStreaks";
import { folderPath, subtreeIds } from "./noteFolders";
import { noteText, wordCount } from "./noteMaterial";
import { noteCards, withNoteCards } from "./review";
import { findPassage } from "./revealText";
import { newCard, reviewCard } from "./study";
import { weekNotes } from "./synthesis";
import { isWeakCard } from "./weakSpots";

/**
 * Practice made from notes. What is missed becomes one of the note's own review questions, so the daily review, weak
 * spots and the assistant already know what to do with it. How each sitting went is kept on the note.
 */
export type PracticeKind = "problem" | "short" | "blank" | "mistake";
export const PRACTICE_KINDS: { kind: PracticeKind; label: string; hint: string }[] = [
  { kind: "problem", label: "Problems", hint: "New ones to work out" },
  { kind: "short", label: "Short answers", hint: "Explain it in a sentence or two" },
  { kind: "blank", label: "Fill in the blank", hint: "One missing word or value" },
  { kind: "mistake", label: "Find the mistake", hint: "Something here is wrong" },
];
export const KIND_NAMES: Record<PracticeKind, string> = { problem: "Problem", short: "Short answer", blank: "Fill in the blank", mistake: "Find the mistake" };

export interface PracticeQuestion extends QuizQuestion {
  kind: PracticeKind;
  noteId: string;
  /** Words copied from the note that hold the answer. */
  quote?: string;
}
export interface PracticeResult { question: Pick<PracticeQuestion, "id" | "kind" | "noteId" | "prompt" | "exhibit" | "answer" | "explanation">; correct: boolean }

/** What to practice from. */
export type PracticeScope = { kind: "week" } | { kind: "all" } | { kind: "folder"; id: string } | { kind: "notes"; ids: string[]; title?: string };

/** Notes picked to begin with, and the most one sitting can draw on. */
export const START_WITH = 12;
export const MOST_NOTES = 30;
/** A short note can still hold a fact or two worth asking about. */
const MIN_WORDS = 15;
/** Sittings kept per note: enough to see how it is going. */
const KEPT = 5, ASKED_CHARS = 100;

const titleOf = (n: KnowledgeItem) => n.title || n.subject || "Untitled";
const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function notePractice(note: Pick<KnowledgeItem, "practice">): NotePractice[] {
  return (Array.isArray(note.practice) ? note.practice : []).filter((p) => p && typeof p.id === "string" && Number.isFinite(Date.parse(p.at)) && p.total > 0 && p.right >= 0)
    .map((p) => ({ id: p.id, at: p.at, right: Math.min(p.right, p.total), total: p.total, asked: (Array.isArray(p.asked) ? p.asked : []).map((a) => str(a, ASKED_CHARS)).filter(Boolean) }));
}

// ---- Choosing notes ------------------------------------------------------------------------------
export interface PracticeNote { note: KnowledgeItem; title: string; /** How it is going, in a few words. */ status: string }

const canPractice = new WeakMap<KnowledgeItem, boolean>();
/** Whether there is enough in a note to ask about. */
export function isPracticeable(note: KnowledgeItem): boolean {
  const known = canPractice.get(note);
  if (known !== undefined) return known;
  const enough = wordCount(noteText(note.content || "", note.transcript)) >= MIN_WORDS;
  canPractice.set(note, enough);
  return enough;
}

export function practiceStatus(note: KnowledgeItem, today = getLocalDateString()): string {
  const weak = noteCards(note).filter(isWeakCard).length, last = notePractice(note).at(-1);
  if (weak) return `${weak} to work on`;
  if (!last) return "Not practiced yet";
  const day = getLocalDateString(new Date(last.at));
  return `${last.right} of ${last.total} ${day === today ? "today" : `on ${new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}`;
}

/** The notes a scope covers that have enough in them, most in need of practice first: missed, then never practiced, then longest ago. */
export function notesToPractice(state: BrainState, scope: PracticeScope, today = getLocalDateString()): { title: string; notes: PracticeNote[]; tooShort: number } {
  const all = state.knowledgeItems || [], folders = state.noteFolders || [];
  let title = "Your notes", found: KnowledgeItem[];
  if (scope.kind === "week") { title = "This week"; found = weekNotes(state, today); }
  else if (scope.kind === "folder") {
    const inside = subtreeIds(folders, scope.id);
    title = folders.find((f) => f.id === scope.id)?.name || "Folder";
    found = all.filter((n) => n.folderId && inside.has(n.folderId));
  } else if (scope.kind === "notes") {
    const ids = new Set(scope.ids);
    found = all.filter((n) => ids.has(n.id));
    title = scope.title || (found.length === 1 ? titleOf(found[0]) : `${found.length} notes`);
  } else { title = "All notes"; found = all; }
  const need = (n: KnowledgeItem) => noteCards(n).some(isWeakCard) ? 0 : notePractice(n).length ? 2 : 1;
  const ready = found.filter(isPracticeable).map((note) => ({ note, need: need(note), last: notePractice(note).at(-1)?.at || "" }));
  ready.sort((a, b) => a.need - b.need || a.last.localeCompare(b.last) || (b.note.updatedAt || b.note.createdAt || "").localeCompare(a.note.updatedAt || a.note.createdAt || ""));
  return { title, notes: ready.map(({ note }) => ({ note, title: titleOf(note), status: practiceStatus(note, today) })), tooShort: found.length - ready.length };
}
export const folderName = (state: BrainState, id: string) => folderPath(state.noteFolders || [], id).map((f) => f.name).join(" / ");

/** Opens Practice from anywhere. */
export const PRACTICE_EVENT = "synapse-practice";
export const openPractice = (scope: PracticeScope) => window.dispatchEvent(new CustomEvent<PracticeScope>(PRACTICE_EVENT, { detail: scope }));

// ---- Saving how it went --------------------------------------------------------------------------
const cardId = (questionId: string) => `practice-${questionId}`;
/** A missed question as a review question that makes sense weeks later. It comes back tomorrow. */
export function missedCard({ id, kind, prompt, exhibit, answer, explanation }: PracticeResult["question"], now = wallNow()): Flashcard {
  const front = `${kind === "blank" ? "Fill in the blank: " : ""}${prompt}${exhibit ? `\n\n${exhibit}` : ""}`;
  const card = newCard(front.slice(0, 2000), `${answer}${explanation && explanation !== answer ? `\n\n${explanation}` : ""}`.slice(0, 2000));
  return { ...reviewCard(card, "again", now), id: cardId(id) };
}

/** The note with one sitting recorded. Its "last edited" date stays: the note itself didn't change. */
export const withPractice = (note: KnowledgeItem, entry: NotePractice): KnowledgeItem =>
  ({ ...note, practice: [...notePractice(note).filter((p) => p.id !== entry.id), entry].sort((a, b) => a.at.localeCompare(b.at)).slice(-KEPT) });

/**
 * Saves a sitting's answers so far. Safe to call after every answer: the same sitting is updated, never added twice,
 * and an answer changed to right takes back the review question it made.
 */
export function savePractice(state: BrainState, sitting: { id: string; at: string }, results: PracticeResult[], now = wallNow()): BrainState {
  const byNote = new Map<string, PracticeResult[]>();
  for (const r of results) byNote.set(r.question.noteId, [...(byNote.get(r.question.noteId) || []), r]);
  if (!byNote.size) return state;
  return { ...state, knowledgeItems: state.knowledgeItems.map((note) => {
    const mine = byNote.get(note.id);
    if (!mine) return note;
    let cards = noteCards(note);
    for (const { question, correct } of mine) {
      const id = cardId(question.id), made = cards.find((c) => c.id === id);
      // Once it has been reviewed since, it belongs to the daily review.
      if (correct) { if (made && made.reps === 0 && made.lapses === 1) cards = cards.filter((c) => c.id !== id); }
      else if (!made) {
        const card = missedCard(question, now);
        if (!cards.some((c) => c.front.toLocaleLowerCase() === card.front.toLocaleLowerCase())) cards = [...cards, card];
      }
    }
    return withPractice(withNoteCards(note, cards), { id: sitting.id, at: sitting.at, right: mine.filter((r) => r.correct).length, total: mine.length,
      asked: mine.map((r) => r.question.prompt.slice(0, ASKED_CHARS)) });
  }) };
}

/** Questions a note has already asked, so the next sitting brings new ones. */
export const alreadyAsked = (note: KnowledgeItem): string[] =>
  [...new Set([...notePractice(note).slice(-3).flatMap((p) => p.asked), ...noteCards(note).map((c) => c.front.replace(/\s+/g, " ").slice(0, ASKED_CHARS))])];

// ---- What to reread ------------------------------------------------------------------------------
interface Block { heading: string; text: string }
/** A note in paragraphs, keeping code and math blocks whole, each with the heading it sits under. */
function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let heading = "", lines: string[] = [], fence = "";
  const flush = () => { const body = lines.join("\n").trim(); if (body) blocks.push({ heading, text: body }); lines = []; };
  for (const line of text.split("\n")) {
    const mark = line.trim().match(/^(```|~~~|\$\$)/)?.[1];
    if (mark && !(mark === "$$" && /^\$\$.+\$\$$/.test(line.trim()))) {
      if (!fence) fence = mark; else if (fence === mark) fence = "";
      lines.push(line);
    } else if (fence) lines.push(line);
    else if (/^#{1,6}\s/.test(line)) { flush(); heading = line.replace(/^#{1,6}\s+/, "").trim(); }
    else if (!line.trim()) flush();
    else lines.push(line);
  }
  flush();
  return blocks;
}
const COMMON = new Set("about after again also because been before being between both does each from have here into just like make more most must only other over same some such than that their them then there these they this those through under very what when where which while will with would your".split(" "));
const wordsOf = (text: string) => new Set((text.toLocaleLowerCase().match(/[\p{L}\p{N}_]{4,}/gu) || []).filter((w) => !COMMON.has(w)));

/** The part of a note that holds a question's answer: where its quote is, else the paragraph that shares most with it. */
export function partToReread(note: KnowledgeItem, question: Pick<PracticeQuestion, "quote" | "prompt" | "answer" | "explanation">): Block | null {
  const blocks = blocksOf(noteText(note.content || "", note.transcript));
  const quoted = question.quote && question.quote.length >= 12 ? blocks.find((b) => findPassage(b.text, question.quote!)) : undefined;
  if (quoted) return quoted;
  const wanted = wordsOf(`${question.answer} ${question.explanation || ""} ${question.prompt}`);
  let best: Block | null = null, most = 2;
  for (const block of blocks) {
    const shared = [...wordsOf(`${block.heading} ${block.text}`)].filter((w) => wanted.has(w)).length;
    if (shared > most) { best = block; most = shared; }
  }
  return best;
}
