import type { BrainState, Flashcard, KnowledgeItem, TrackerItem } from "../types";
import { getLocalDateString, wallNow } from "./habitStreaks";
import { courseLabel, normalizeCards, reviewCard, studyOf, withStudy, type Grade } from "./study";
import { isWeakCard, weakSpots } from "./weakSpots";
import { CAREER_WORKSPACE_ID, field, logSolve } from "./workspaces";

/**
 * The daily review: everything due today from every place that schedules reviews (questions made from notes,
 * course flashcards, LeetCode revisits) in one queue. Pure, so the app, the assistant and the tests share it.
 */
export type CardSource = { kind: "note" | "deck"; id: string };
export type ReviewItem =
  | { key: string; kind: "note" | "deck"; sourceId: string; sourceTitle: string; card: Flashcard }
  | { key: string; kind: "problem"; sourceId: string; sourceTitle: string; problem: TrackerItem };

/** Cards per sitting: about ten minutes. The rest wait for "Keep going". */
export const SESSION_CARDS = 20;
const SECONDS_PER_CARD = 30;

export const noteCards = (note: Pick<KnowledgeItem, "cards">): Flashcard[] => note.cards?.length ? normalizeCards(note.cards) : [];

/** The same note with these questions; the field goes away when there are none. */
export function withNoteCards(note: KnowledgeItem, cards: Flashcard[]): KnowledgeItem {
  const { cards: _old, ...rest } = note;
  return cards.length ? { ...rest, cards } : rest;
}

/**
 * Saves an edited list of questions over the note's current ones. Schedules always come from the current copy, so
 * a review done meanwhile (another device, the assistant) isn't lost, and questions added meanwhile are kept.
 */
export function mergeNoteCards(current: Flashcard[], opened: Flashcard[], edited: Flashcard[]): Flashcard[] {
  const live = new Map(current.map((c) => [c.id, c]));
  const before = new Set(opened.map((c) => c.id));
  const kept = edited.filter((c) => c.front.trim() && c.back.trim()).flatMap((c) => {
    const now = live.get(c.id);
    if (!now && before.has(c.id)) return []; // Deleted elsewhere while this was open.
    return [{ ...(now || c), front: c.front.trim().slice(0, 2000), back: c.back.trim().slice(0, 2000) }];
  });
  const ids = new Set(edited.map((c) => c.id));
  return [...kept, ...current.filter((c) => !before.has(c.id) && !ids.has(c.id))];
}

/** Everything due, oldest first, alternating between sources so topics mix. Problems take longest, so they come last. */
export function dueReviews(state: BrainState, today = getLocalDateString()): ReviewItem[] {
  const groups: ReviewItem[][] = [];
  const add = (kind: "note" | "deck", sourceId: string, sourceTitle: string, cards: Flashcard[]) => {
    const due = cards.filter((c) => c.due <= today).sort((a, b) => a.due.localeCompare(b.due));
    if (due.length) groups.push(due.map((card) => ({ key: `${kind}:${sourceId}:${card.id}`, kind, sourceId, sourceTitle, card })));
  };
  for (const note of state.knowledgeItems || []) if (note.cards?.length) add("note", note.id, note.title || note.subject, noteCards(note));
  const study = studyOf(state);
  for (const deck of study.decks) {
    const course = study.courses.find((c) => c.id === deck.courseId);
    add("deck", deck.id, course ? `${course.code || courseLabel(course)} · ${deck.title}` : deck.title, deck.cards);
  }
  const firstDue = (group: ReviewItem[]) => (group[0].kind === "problem" ? "" : group[0].card.due);
  groups.sort((a, b) => firstDue(a).localeCompare(firstDue(b)));
  const cards: ReviewItem[] = [];
  for (let i = 0; groups.some((g) => i < g.length); i++) for (const group of groups) if (group[i]) cards.push(group[i]);
  const problems = (state.trackerItems || [])
    .filter((t) => t.kind === "leetcode" && field(t, "nextReview") && field(t, "nextReview") <= today)
    .sort((a, b) => field(a, "nextReview").localeCompare(field(b, "nextReview")))
    .map((problem): ReviewItem => ({ key: `problem:${problem.id}`, kind: "problem", sourceId: problem.id, sourceTitle: "LeetCode", problem }));
  return [...cards, ...problems];
}

/** One sitting's worth of what's due. When not everything fits, questions the user has been missing get a place first. */
export function sessionOf(items: ReviewItem[]): ReviewItem[] {
  const cards = items.filter((i) => i.kind !== "problem");
  const weak = (i: ReviewItem) => (i.kind !== "problem" && isWeakCard(i.card) ? 1 : 0);
  const chosen = new Set([...cards].sort((a, b) => weak(b) - weak(a)).slice(0, SESSION_CARDS));
  return [...cards.filter((i) => chosen.has(i)), ...items.filter((i) => i.kind === "problem")];
}

/** Extra practice: the questions behind the weak spots (or just one), due or not, worst first. */
export function weakItems(state: BrainState, today = getLocalDateString(), spotKey?: string): ReviewItem[] {
  return weakSpots(state, today).filter((s) => !spotKey || s.key === spotKey).flatMap((spot): ReviewItem[] => {
    if (spot.kind !== "note" && spot.kind !== "deck") return [];
    const kind = spot.kind, note = kind === "note" ? state.knowledgeItems.find((n) => n.id === spot.sourceId) : undefined;
    const cards = note ? noteCards(note) : studyOf(state).decks.find((d) => d.id === spot.sourceId)?.cards || [];
    return cards.filter((c) => spot.cardIds.includes(c.id)).sort((a, b) => b.lapses - a.lapses)
      .map((card) => ({ key: `${kind}:${spot.sourceId}:${card.id}`, kind, sourceId: spot.sourceId, sourceTitle: spot.title, card }));
  }).slice(0, SESSION_CARDS);
}

/** Swaps one question for simpler ones, in its place. */
export function replaceCard(state: BrainState, source: CardSource, cardId: string, cards: Flashcard[]): BrainState {
  const swap = (list: Flashcard[]) => list.flatMap((c) => (c.id === cardId ? cards : [c]));
  if (source.kind === "note") return { ...state, knowledgeItems: state.knowledgeItems.map((n) => (n.id === source.id ? withNoteCards(n, swap(noteCards(n))) : n)) };
  return withStudy(state, (s) => ({ decks: s.decks.map((d) => (d.id === source.id ? { ...d, cards: swap(d.cards), updatedAt: new Date().toISOString() } : d)) }));
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export interface ReviewSummary { cards: number; problems: number; label: string; minutes: number; next?: string; hasAny: boolean }
export function reviewSummary(state: BrainState, today = getLocalDateString()): ReviewSummary {
  const due = dueReviews(state, today);
  const cards = due.filter((i) => i.kind !== "problem").length, problems = due.length - cards;
  const dates = [
    ...(state.knowledgeItems || []).flatMap((n) => (n.cards?.length ? noteCards(n).map((c) => c.due) : [])),
    ...studyOf(state).decks.flatMap((d) => d.cards.map((c) => c.due)),
    ...(state.trackerItems || []).filter((t) => t.kind === "leetcode").map((t) => field(t, "nextReview")).filter(Boolean),
  ];
  const next = dates.filter((d) => d > today).sort()[0];
  return { cards, problems, hasAny: dates.length > 0, ...(next ? { next } : {}),
    minutes: Math.max(1, Math.round((Math.min(cards, SESSION_CARDS) * SECONDS_PER_CARD) / 60)),
    label: [cards ? count(cards, "question") : "", problems ? count(problems, "LeetCode problem") : ""].filter(Boolean).join(" and ") };
}

/** Records an answer: the card, or the problem's next revisit, moves by how it went. */
export function applyReview(state: BrainState, item: ReviewItem, grade: Grade, now = wallNow()): BrainState {
  if (item.kind === "problem") {
    const settings = (id?: string) => state.workspaces?.find((w) => w.id === (id || CAREER_WORKSPACE_ID))?.reviewSettings;
    return { ...state, trackerItems: (state.trackerItems || []).map((t) => (t.id === item.sourceId
      ? logSolve(t, now, { confidence: grade, settings: settings(t.workspaceId) }) : t)) };
  }
  return gradeCards(state, { kind: item.kind, id: item.sourceId }, new Map([[item.card.id, grade]]), now);
}

/** Grades cards of one note or deck by card ID. A note's own "last edited" date doesn't move: only its schedule did. */
export function gradeCards(state: BrainState, source: CardSource, grades: Map<string, Grade>, now = wallNow()): BrainState {
  const graded = (cards: Flashcard[]) => cards.map((c) => (grades.has(c.id) ? reviewCard(c, grades.get(c.id)!, now) : c));
  if (source.kind === "note") return { ...state, knowledgeItems: state.knowledgeItems.map((n) => (n.id === source.id ? withNoteCards(n, graded(noteCards(n))) : n)) };
  return withStudy(state, (s) => ({ decks: s.decks.map((d) => (d.id === source.id ? { ...d, cards: graded(d.cards), updatedAt: new Date().toISOString() } : d)) }));
}
