import type { BrainState, Flashcard, TrackerItem } from "../types";
import { getLocalDateString } from "./habitStreaks";
import { lastExplanation } from "./explain";
import { normalizeCards, courseLabel, studyOf } from "./study";
import { CAREER_WORKSPACE_ID, field, reviewDaysForConfidence } from "./workspaces";

/**
 * What the user keeps getting wrong, worked out from what they already do: missed review questions, gaps when they
 * explained a note back, quiz questions they missed, and LeetCode topics that keep coming back soon. Nothing extra is
 * stored, so a weak spot goes away by itself once they get it right.
 */
export interface WeakSpot {
  key: string;
  kind: "note" | "deck" | "quiz" | "topic";
  /** The note, deck or quiz. For a LeetCode topic, its hardest problem. */
  sourceId: string;
  title: string;
  /** In plain words, e.g. "missed 3 of 6 questions". */
  reason: string;
  /** Specific things to work on: questions missed, ideas left out, problems. */
  points: string[];
  /** Cards to practice (note and deck). */
  cardIds: string[];
  weight: number;
}

/** A question missed this often is probably asking too much at once. */
export const STUCK_LAPSES = 3;
const EXPLAIN_DAYS = 45, QUIZ_DAYS = 45, TOPIC_DAYS = 30;

/** Missed and not yet recovered. After a few right answers in a row the interval grows and it stops counting. */
export const isWeakCard = (c: Flashcard) => c.lapses > 0 && (c.reps === 0 || c.interval < 4 + 3 * Math.min(c.lapses, 5));
export const isStuckCard = (c: Flashcard) => c.lapses >= STUCK_LAPSES && isWeakCard(c);
const cardWeight = (c: Flashcard) => Math.min(c.lapses, 4) * (c.reps === 0 ? 1.5 : 1);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const daysAgo = (today: string, days: number) => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - days); return getLocalDateString(d); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export function weakSpots(state: BrainState, today = getLocalDateString()): WeakSpot[] {
  const spots: WeakSpot[] = [];
  for (const note of state.knowledgeItems || []) {
    if (!note.cards?.length && !note.explanations?.length) continue;
    const cards = normalizeCards(note.cards), weak = cards.filter(isWeakCard);
    const last = lastExplanation(note);
    // A gap turned into a question is judged by that question from then on.
    const asked = new Set(cards.map((c) => c.front.toLocaleLowerCase()));
    const gaps = last && getLocalDateString(new Date(last.at)) >= daysAgo(today, EXPLAIN_DAYS) ? last.gaps.filter((g) => !asked.has(g.question.toLocaleLowerCase())) : [];
    if (!weak.length && !gaps.length) continue;
    spots.push({ key: `note:${note.id}`, kind: "note", sourceId: note.id, title: note.title || note.subject, cardIds: weak.map((c) => c.id),
      reason: [weak.length && `missed ${weak.length} of ${plural(cards.length, "question")}`, gaps.length && `${plural(gaps.length, "gap")} when you explained it`].filter(Boolean).join(", "),
      points: [...weak.map((c) => c.front), ...gaps.map((g) => g.missed)], weight: weak.reduce((n, c) => n + cardWeight(c), 0) + gaps.length * 1.5 });
  }
  const study = studyOf(state);
  const course = (id: string) => { const c = study.courses.find((x) => x.id === id); return c ? c.code || courseLabel(c) : ""; };
  for (const deck of study.decks) {
    const weak = deck.cards.filter(isWeakCard);
    if (weak.length) spots.push({ key: `deck:${deck.id}`, kind: "deck", sourceId: deck.id, title: [course(deck.courseId), deck.title].filter(Boolean).join(" · "), cardIds: weak.map((c) => c.id),
      reason: `missed ${weak.length} of ${plural(deck.cards.length, "card")}`, points: weak.map((c) => c.front), weight: weak.reduce((n, c) => n + cardWeight(c), 0) });
  }
  for (const quiz of study.quizzes) {
    const last = quiz.attempts.at(-1);
    if (!last?.missed.length || getLocalDateString(new Date(last.at)) < daysAgo(today, QUIZ_DAYS)) continue;
    const missed = quiz.questions.filter((q) => last.missed.includes(q.id));
    if (missed.length) spots.push({ key: `quiz:${quiz.id}`, kind: "quiz", sourceId: quiz.id, title: [course(quiz.courseId), quiz.title].filter(Boolean).join(" · "), cardIds: [],
      reason: `missed ${missed.length} of ${last.total} last time`, points: missed.map((q) => q.prompt), weight: missed.length });
  }
  // A problem that comes back within its "Hard" interval was hard last time. Two or more in a topic is a pattern.
  const topics = new Map<string, { name: string; items: TrackerItem[] }>();
  for (const t of state.trackerItems || []) {
    const practiced = field(t, "lastPractice"), next = field(t, "nextReview");
    if (t.kind !== "leetcode" || !practiced || !next || practiced < daysAgo(today, TOPIC_DAYS)) continue;
    const settings = state.workspaces?.find((w) => w.id === (t.workspaceId || CAREER_WORKSPACE_ID))?.reviewSettings;
    if (daysBetween(practiced, next) > reviewDaysForConfidence("hard", settings)) continue;
    for (const name of new Set(field(t, "topic").split(/[,;/]/).map((s) => s.trim()).filter(Boolean))) {
      const entry = topics.get(name.toLocaleLowerCase()) || { name, items: [] };
      entry.items.push(t);
      topics.set(name.toLocaleLowerCase(), entry);
    }
  }
  for (const [key, { name, items }] of topics) if (items.length >= 2)
    spots.push({ key: `topic:${key}`, kind: "topic", sourceId: items[0].id, title: name, cardIds: [], reason: `${items.length} LeetCode problems were hard`, points: items.map((i) => i.title), weight: items.length * 1.5 });
  return spots.sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title));
}

/** What the user struggles with in one note, for drafting better questions about it. */
export function strugglesOf(note: { cards?: Flashcard[]; explanations?: BrainState["knowledgeItems"][number]["explanations"] }): string[] {
  return [...normalizeCards(note.cards).filter(isWeakCard).map((c) => c.front), ...(lastExplanation(note)?.gaps.map((g) => g.missed) || [])].slice(0, 12);
}
