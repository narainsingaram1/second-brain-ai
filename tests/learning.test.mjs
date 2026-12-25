// Explaining a note back, weak spots and how reviews adapt to them, and the weekly synthesis.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ configFile: false, cacheDir: '/tmp/synapse-learning-test-cache', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { normalizeExplanation, withExplanation, lastExplanation } = await load('/src/utils/explain.ts');
const { weakSpots, isWeakCard, isStuckCard, strugglesOf } = await load('/src/utils/weakSpots.ts');
const review = await load('/src/utils/review.ts');
const syn = await load('/src/utils/synthesis.ts');
const ai = await load('/src/services/studyAI.ts');
const { newCard, reviewCard } = await load('/src/utils/study.ts');
const { prepareMutation, applyMutation, executeRead } = await load('/src/services/brainTools.ts');
const { approvalReason, describeMutation } = await load('/src/services/actionPolicy.ts');
const { getLocalDateString } = await load('/src/utils/habitStreaks.ts');

const today = getLocalDateString(), now = new Date(), day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const card = (id, over = {}) => ({ ...newCard(id, `${id} answer`), id, ...over });
const words = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen';
const note = (id, over = {}) => ({ id, title: id, subject: id, content: `${id} ${words}`, summary: '', status: 'Draft', startDate: today, endDate: today, createdAt: now.toISOString(), updatedAt: now.toISOString(), ...over });
const state = (over = {}) => ({ tasks: [], habits: [], journalEntries: [], events: [], knowledgeItems: [], trackerItems: [], workspaces: [], sections: [], subsections: {}, chatHistory: [], study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, ...over });
const gap = n => ({ missed: `missed ${n}`, correct: `correct ${n}`, question: `question ${n}?` });
async function replying(content, run) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (_u, init) => { sent.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] }); };
  try { return { value: await run(), sent }; } finally { globalThis.fetch = real; }
}

test('an explanation with gaps is never called solid, and old attempts are trimmed without touching the edit date', () => {
  assert.equal(normalizeExplanation({ text: 'x', verdict: 'solid', gaps: [gap(1)] }).verdict, 'partial');
  assert.equal(normalizeExplanation({ text: ' ' }), null);
  let n = note('a', { updatedAt: '2026-01-01T00:00:00Z' });
  for (let i = 0; i < 8; i++) n = withExplanation(n, normalizeExplanation({ id: `e${i}`, text: `try ${i}` }));
  assert.equal(n.explanations.length, 5); assert.equal(lastExplanation(n).id, 'e7'); assert.equal(n.updatedAt, '2026-01-01T00:00:00Z');
});

test('checking an explanation returns what is right and missing, and refuses an empty verdict', async () => {
  const material = `${words} ${words}`;
  const { value } = await replying(JSON.stringify({ verdict: 'partial', solid: ['Got A'], gaps: [gap(1)] }), () => ai.checkExplanation({ title: 'T', material, explanation: 'my words' }, 'k', 'm'));
  assert.equal(value.text, 'my words'); assert.deepEqual(value.gaps, [gap(1)]);
  for (const bad of ['{}', '{"verdict":"solid","solid":[],"gaps":[]}'])
    await assert.rejects(replying(bad, () => ai.checkExplanation({ title: 'T', material, explanation: 'x' }, 'k', 'm')), /didn't come back properly/);
  await assert.rejects(ai.checkExplanation({ title: 'T', material: 'too short', explanation: 'x' }, 'k', 'm'), /too short/);
});

test('a missed card is weak until it is answered right a few times', () => {
  let c = card('c'); assert.equal(isWeakCard(c), false);
  c = reviewCard(c, 'again'); assert.equal(isWeakCard(c), true); assert.equal(isStuckCard(c), false);
  let n = 0; while (isWeakCard(c) && n < 10) { c = reviewCard(c, 'good'); n++; }
  assert.ok(n >= 2 && n <= 5, `recovered after ${n}`);
  assert.equal(isStuckCard(card('s', { lapses: 3 })), true);
});

test('weak spots come from cards, explanations, the last quiz and hard LeetCode topics, worst first', () => {
  const problem = (id, topic, gapDays) => ({ id, kind: 'leetcode', title: id, status: 'done', fields: { topic, lastPractice: today, nextReview: getLocalDateString(day(gapDays)) }, history: {} });
  const s = state({
    knowledgeItems: [note('fine', { cards: [card('ok')] }), note('hard', { cards: [card('a', { lapses: 4 }), card('b')], explanations: [normalizeExplanation({ text: 't', gaps: [gap(1)] })] }),
      note('covered', { cards: [card('q', { front: 'question 1?' })], explanations: [normalizeExplanation({ text: 't', gaps: [gap(1)] })] })],
    trackerItems: [problem('p1', 'Graphs, BFS', 1), problem('p2', 'graphs', 1), problem('p3', 'Trees', 1), problem('p4', 'Graphs', 60)],
  });
  s.study.courses = [{ id: 'c', code: 'CS 1', name: 'x' }];
  s.study.quizzes = [{ id: 'z', courseId: 'c', title: 'Quiz', sourceDocIds: [], createdAt: now.toISOString(), questions: [{ id: 'q1', type: 'short', prompt: 'P1', answer: 'A' }], attempts: [{ id: 't', at: now.toISOString(), score: 0, total: 1, missed: ['q1'] }] }];
  const spots = weakSpots(s, today);
  assert.deepEqual(spots.map(x => x.key), ['note:hard', 'topic:graphs', 'quiz:z']);
  assert.equal(spots[0].reason, 'missed 1 of 2 questions, 1 gap when you explained it');
  assert.equal(spots[1].reason, '2 LeetCode problems were hard');
  assert.deepEqual(strugglesOf(s.knowledgeItems[1]), ['a', 'missed 1']);
  assert.deepEqual(weakSpots(state(), today), []);
});

test('a full sitting makes room for missed questions, and practice covers only the weak ones', () => {
  const s = state({ knowledgeItems: [note('n', { cards: [...Array.from({ length: 30 }, (_, i) => card(`q${i}`)), card('missed', { lapses: 2 }), card('early', { lapses: 2, due: '2099-01-01' })] })] });
  const session = review.sessionOf(review.dueReviews(s, today));
  assert.equal(session.length, review.SESSION_CARDS); assert.ok(session.some(i => i.card.id === 'missed'));
  assert.deepEqual(review.weakItems(s, today, 'note:n').map(i => i.card.id).sort(), ['early', 'missed']);
  const swapped = review.replaceCard(s, { kind: 'note', id: 'n' }, 'missed', [card('x'), card('y')]).knowledgeItems[0].cards.map(c => c.id);
  assert.deepEqual(swapped.slice(-3), ['x', 'y', 'early']);
});

test('new questions are told what the user struggles with, and breaking one down needs at least two', async () => {
  const reply = JSON.stringify({ cards: [{ front: 'a', back: 'b' }, { front: 'c', back: 'd' }] });
  const { sent } = await replying(reply, () => ai.draftNoteCards({ title: 'T', material: `${words} ${words}`, existing: [], struggles: ['mixing up K and V'] }, 'k', 'm'));
  assert.match(sent[0].messages.at(-1).content, /mixing up K and V/);
  assert.equal((await replying(reply, () => ai.simplifyCard({ front: 'Q', back: 'A' }, { title: 'T' }, 'k', 'm'))).value.length, 2);
  await assert.rejects(replying('{"cards":[{"front":"a","back":"b"}]}', () => ai.simplifyCard({ front: 'Q', back: 'A' }, { title: 'T' }, 'k', 'm')), /Couldn't break/);
});

const week = () => state({ knowledgeItems: [note('Attention'), note('Scaling'), note('Memory'), note('short', { content: 'hi' }),
  note('Attention old', { createdAt: '2025-01-01T12:00:00Z', updatedAt: '2025-01-01T12:00:00Z', startDate: '2025-01-01' }), note('Last', { synthesis: { from: '2025-01-01', to: '2025-01-07' } })],
  journalEntries: [{ id: 'j', date: today, title: 'J', content: 'thought', mood: 'neutral', wins: [], challenges: [], tags: [] }] });

test('the week holds its own notes, related older ones, and no earlier synthesis', () => {
  const m = syn.weekMaterial(week(), today);
  assert.deepEqual(m.notes.map(n => n.id).sort(), ['Attention', 'Memory', 'Scaling']);
  assert.ok(m.older.some(n => n.id === 'Attention old')); assert.equal(m.journal.length, 1);
  assert.equal(syn.weekMaterial(week(), today, new Set(['Memory'])).notes.length, 2);
  assert.ok(!syn.weekMaterial(week(), today, new Set(['Memory'])).older.some(n => n.id === 'Memory'), 'a note left out does not come back as an older one');
  assert.deepEqual(syn.synthesisDue(week(), today), { due: true, count: 3 });
  const written = week(); written.knowledgeItems.push(note('S', { synthesis: { from: today, to: today } }));
  assert.equal(syn.synthesisDue(written, today).due, false);
});

test('citations become links to real notes, and made-up ones disappear', async () => {
  const m = { notes: [{ id: 'n1', title: 'A [draft] | x' }, { id: 'n2', title: 'B' }], older: [{ id: 'o1', title: 'Old' }] };
  assert.equal(syn.linkNotes('Idea [N1], and [N2, O1]. Fake [N9]. Keep [N1](http://x) [note].', m),
    'Idea ([[knowledge:n1|A draft x]]), and ([[knowledge:n2|B]], [[knowledge:o1|Old]]). Fake. Keep [N1](http://x) [note].');
  const full = syn.weekMaterial(week(), today);
  const { value } = await replying(`## What this week was about\n${words} [N1]. ${words}`, () => ai.draftSynthesis(full, 'k', 'm'));
  assert.ok(value.includes(`[[knowledge:${full.notes[0].id}|`));
});

test('the assistant can do all of it from chat', async () => {
  let s = week();
  const run = (tool, args) => { const m = prepareMutation(tool, args, s); s = applyMutation(s, m); return m; };
  const m = run('create_note_explanation', { noteId: 'Scaling', explanation: 'I think…', verdict: 'partial', gaps: [gap(1)] });
  assert.match(describeMutation('create_note_explanation', m).summary, /explanation of "Scaling"/);
  assert.equal((await executeRead('weak_spots', {}, s, '')).output.weakSpots[0].id, 'Scaling');
  const digest = (await executeRead('week_digest', {}, s, '')).output;
  assert.equal(digest.notes.length, 3); assert.deepEqual(digest.alreadyWritten, []); assert.deepEqual(digest.struggles, ['missed 1']);
  assert.throws(() => run('create_weekly_synthesis', { content: 'See [[knowledge:nope|X]].' }), /No note has the ID nope/);
  run('create_weekly_synthesis', { content: '## Week\nSee [[knowledge:Scaling|Scaling]].' });
  assert.equal(s.knowledgeItems.find(n => n.synthesis?.to === today).summary, 'See Scaling.');
  assert.equal(syn.synthesisDue(s, today).due, false);
  for (const tool of ['create_note_explanation', 'create_weekly_synthesis']) assert.equal(approvalReason(tool, { untrustedRead: false, changes: 0, askBeforeChanges: false }), null);
});
