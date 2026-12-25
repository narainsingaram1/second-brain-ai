import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
const server = await createServer({ configFile: false, cacheDir: "/private/tmp/synapse-review-test-cache", server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
after(() => server.close());
const review = await server.ssrLoadModule("/src/utils/review.ts");
const { newCard, normalizeStudy } = await server.ssrLoadModule("/src/utils/study.ts");
const { noteMaterial, draftNoteCards } = await server.ssrLoadModule("/src/services/studyAI.ts");
const { records } = await server.ssrLoadModule("/src/services/brainRetrieval.ts");

const today = "2026-12-24", noon = new Date("2026-12-24T12:00:00");
const card = (front, due = today) => ({ ...newCard(front, `${front} answer`, undefined, due), id: front });
const note = (id, cards) => ({ id, title: id, subject: id, content: "text", summary: "", cards });
const problem = (id, nextReview, extra = {}) => ({ id, kind: "leetcode", title: id, subject: id, status: "done", fields: { nextReview }, history: {}, streak: 0, bestStreak: 0, createdAt: "", updatedAt: "", ...extra });
const state = (over = {}) => ({ tasks: [], habits: [], journalEntries: [], events: [], knowledgeItems: [], trackerItems: [], workspaces: [], sections: [], subsections: {}, chatHistory: [],
  study: { courses: [{ id: "c", workspaceId: "w", code: "CS 1332", name: "DSA" }], folders: [], documents: [], decks: [], quizzes: [] }, ...over });
const deck = (cards) => ({ id: "d", courseId: "c", title: "Trees", sourceDocIds: [], cards, createdAt: "", updatedAt: "" });

test("one queue holds everything due from notes, decks and LeetCode, mixed, with problems last", () => {
  const s = state({
    knowledgeItems: [note("n", [card("n1"), card("n2"), card("later", "2026-12-25")]), note("plain")],
    trackerItems: [problem("two-sum", "2026-12-20"), problem("future", "2026-12-30"), { ...problem("job", today), kind: "job_application" }],
  });
  s.study.decks = [deck([card("d1", "2026-12-01"), card("d2")])];
  assert.deepEqual(review.dueReviews(s, today).map((i) => i.key), ["deck:d:d1", "note:n:n1", "deck:d:d2", "note:n:n2", "problem:two-sum"]);
  const summary = review.reviewSummary(s, today);
  assert.equal(summary.label, "4 questions and 1 LeetCode problem"); assert.equal(summary.next, "2026-12-25");
  assert.equal(review.reviewSummary(state(), today).hasAny, false);
});

test("a sitting is capped, but problems always stay in it", () => {
  const s = state({ knowledgeItems: [note("n", Array.from({ length: 50 }, (_, i) => card(`q${i}`)))], trackerItems: [problem("p", today)] });
  const session = review.sessionOf(review.dueReviews(s, today));
  assert.equal(session.length, review.SESSION_CARDS + 1); assert.equal(session.at(-1).kind, "problem");
});

test("answers reschedule only the reviewed item; problems use their own workspace's intervals", () => {
  const s = state({ knowledgeItems: [note("n", [card("a"), card("b")]), note("other", [card("a")])], trackerItems: [problem("p", today, { workspaceId: "w1" })],
    workspaces: [{ id: "w1", template: "career", reviewSettings: { againDays: 2, hardDays: 5, goodDays: 11, easyDays: 40 } }] });
  const [first, , , last] = review.dueReviews(s, today);
  let next = review.applyReview(s, first, "good", noon);
  assert.equal(next.knowledgeItems[0].cards[0].due, "2026-12-26");
  assert.equal(next.knowledgeItems[0].cards[1].due, today); assert.equal(next.knowledgeItems[1], s.knowledgeItems[1]);
  next = review.applyReview(next, last, "good", noon);
  assert.equal(next.trackerItems[0].fields.nextReview, "2027-01-04");
});

test("saving edits keeps reviews and questions that changed while the dialog was open", () => {
  const opened = [card("a"), card("b"), card("gone")];
  const current = [{ ...opened[0], reps: 3, due: "2027-01-01" }, opened[1], card("added")];
  const edited = [{ ...opened[0], back: "  better " }, opened[2], card("mine"), { ...card("x"), front: " " }];
  const out = review.mergeNoteCards(current, opened, edited);
  assert.deepEqual(out.map((c) => c.id), ["a", "mine", "added"]);
  assert.equal(out[0].back, "better"); assert.equal(out[0].reps, 3); assert.equal(out[0].due, "2027-01-01");
});

test("malformed questions are ignored and deck normalizing still works", () => {
  assert.deepEqual(review.noteCards({ cards: [null, { id: "x" }, { ...card("ok"), due: "soon", ease: 99 }] }).map((c) => [c.id, c.ease]), [["ok", 3]]);
  assert.deepEqual(review.noteCards({}), []);
  assert.equal(normalizeStudy({ courses: [{ id: "c", workspaceId: "w", name: "x" }], decks: [deck([card("a"), card("a")])] }).decks[0].cards.length, 1);
});

test("the assistant sees a note's questions numbered, and edits show up", () => {
  const s = state({ knowledgeItems: [note("n", [card("a")])] });
  const read = () => JSON.parse(records(s, "knowledge")[0].text).cards;
  assert.deepEqual(read(), [{ number: 1, front: "a", back: "a answer", due: today }]);
  s.knowledgeItems = [{ ...s.knowledgeItems[0], cards: [card("b")] }];
  assert.equal(read()[0].front, "b");
});

test("note text for drafting keeps code, drops HTML and images, and falls back to the transcript", () => {
  assert.match(noteMaterial("Use `vector<int>` here ![x](synapse-img:abc.png)"), /^Use `vector<int>` here\s*$/);
  assert.equal(noteMaterial("<p>Hello <b>there</b></p>").replace(/\s+/g, " "), "Hello there");
  assert.match(noteMaterial("short", "[00:01] the lecture"), /Transcript:\n\[00:01\] the lecture/);
  const long = noteMaterial(`START ${"word ".repeat(40000)} END`);
  assert.ok(long.length < 62000); assert.match(long, /^START/); assert.match(long, /END$/);
});

test("drafting refuses a nearly empty note and drops questions the note already has", async () => {
  await assert.rejects(draftNoteCards({ title: "t", material: "too short", existing: [] }, "key", "m"), /too short/);
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ cards: [{ front: "Known?", back: "x" }, { front: "New?", back: "y" }, { front: "", back: "z" }] }) }, finish_reason: "stop" }] });
  try {
    const cards = await draftNoteCards({ title: "t", material: "word ".repeat(40), existing: ["known?"] }, "sk-or-v1-test", "test/model");
    assert.deepEqual(cards.map((c) => c.front), ["New?"]);
  } finally { globalThis.fetch = original; }
});
