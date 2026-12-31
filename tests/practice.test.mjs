// Practice made from notes: choosing what to cover, writing and checking questions, saving how it went, and what to reread.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ configFile: false, cacheDir: '/tmp/synapse-practice-test-cache', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const p = await load('/src/utils/practice.ts');
const ai = await load('/src/services/practiceAI.ts');
const { applyReviews, localGrade } = await load('/src/services/studyAI.ts');
const { dueReviews, applyReview, noteCards } = await load('/src/utils/review.ts');
const { weakSpots } = await load('/src/utils/weakSpots.ts');
const { getLocalDateString } = await load('/src/utils/habitStreaks.ts');
const { prepareMutation, applyMutation } = await load('/src/services/brainTools.ts');
const { records } = await load('/src/services/brainRetrieval.ts');
const { approvalReason, describeMutation } = await load('/src/services/actionPolicy.ts');
const { resolveAppCall, commandDone } = await load('/src/services/appControl.ts');

const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const today = getLocalDateString(), tomorrow = getLocalDateString(day(1));
const filler = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty more words so that there is enough here';
const note = (id, over = {}) => ({ id, title: id, subject: id, content: `${id} ${filler}`, summary: '', status: 'Draft', startDate: today, endDate: today, createdAt: day(-30).toISOString(), updatedAt: day(-30).toISOString(), ...over });
const state = (over = {}) => ({ tasks: [], habits: [], journalEntries: [], events: [], knowledgeItems: [], trackerItems: [], workspaces: [], noteFolders: [], sections: [], subsections: {}, chatHistory: [], study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, ...over });
const q = (id, noteId, over = {}) => ({ id, type: 'short', kind: 'short', noteId, prompt: `Why ${id}?`, answer: `Because ${id}`, explanation: `Reason ${id}`, ...over });
const sitting = { id: 's1', at: new Date().toISOString() };
const titles = r => r.notes.map(n => n.note.id);
/** Replies in order to each request; the last reply repeats. An Error fails that request. */
async function replying(replies, run) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (_u, init) => {
    const body = JSON.parse(init.body), reply = replies[Math.min(sent.length, replies.length - 1)];
    sent.push(body);
    if (reply instanceof Error) return Response.json({ error: { message: reply.message } }, { status: 400 });
    return Response.json({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) }, finish_reason: 'stop' }] });
  };
  try { return { value: await run(), sent }; } finally { globalThis.fetch = real; }
}

test('a scope covers its notes, puts the ones that need practice first and leaves out ones too short', () => {
  const weak = { ...p.missedCard(q('w', 'missed')) };
  const s = state({ noteFolders: [{ id: 'f', name: 'School', parentId: null }, { id: 'g', name: 'CS', parentId: 'f' }],
    knowledgeItems: [note('done', { folderId: 'f', practice: [{ id: 'x', at: day(-1).toISOString(), right: 4, total: 5, asked: [] }] }), note('old', { folderId: 'g', practice: [{ id: 'y', at: day(-9).toISOString(), right: 5, total: 5, asked: [] }] }),
      note('new', { folderId: 'g' }), note('missed', { folderId: 'g', cards: [weak] }), note('tiny', { folderId: 'f', content: 'hi' }), note('elsewhere', { updatedAt: new Date().toISOString() }),
      note('synthesis', { updatedAt: new Date().toISOString(), synthesis: { from: today, to: today } })] });
  const folder = p.notesToPractice(s, { kind: 'folder', id: 'f' });
  assert.deepEqual(titles(folder), ['missed', 'new', 'old', 'done']); assert.equal(folder.title, 'School'); assert.equal(folder.tooShort, 1);
  assert.deepEqual(folder.notes.slice(0, 2).map(n => n.status), ['1 to work on', 'Not practiced yet']); assert.match(folder.notes[2].status, /^5 of 5 on /);
  assert.deepEqual(titles(p.notesToPractice(s, { kind: 'week' })), ['elsewhere'], 'this week, without the weekly synthesis');
  assert.deepEqual(titles(p.notesToPractice(s, { kind: 'notes', ids: ['new', 'gone'] })), ['new']);
  assert.equal(p.folderName(s, 'g'), 'School / CS');
});

test('a missed question joins the note and comes back tomorrow; saving again never adds it twice', () => {
  let s = state({ knowledgeItems: [note('a'), note('b')] });
  const edited = s.knowledgeItems[0].updatedAt;
  const results = [{ question: q('1', 'a'), correct: false }, { question: q('2', 'a'), correct: true }, { question: q('3', 'b', { kind: 'blank', prompt: 'A heap is a ____ tree.', answer: 'complete' }), correct: false }];
  s = p.savePractice(s, sitting, results.slice(0, 1)); s = p.savePractice(s, sitting, results); s = p.savePractice(s, sitting, results);
  const [a, b] = s.knowledgeItems;
  assert.equal(a.cards.length, 1); assert.equal(a.cards[0].due, tomorrow); assert.equal(a.cards[0].front, 'Why 1?'); assert.match(a.cards[0].back, /Because 1\n\nReason 1/);
  assert.equal(b.cards[0].front, 'Fill in the blank: A heap is a ____ tree.');
  assert.deepEqual(a.practice.map(x => [x.right, x.total]), [[1, 2]]); assert.equal(a.updatedAt, edited, 'the note does not look edited');
  assert.equal(dueReviews(s, today).length, 0); assert.equal(dueReviews(s, tomorrow).length, 2);
  assert.equal(weakSpots(s).length, 2, 'and it counts as a weak spot');
});

test('counting an answer as right takes its question back, unless it was reviewed since', () => {
  const s = p.savePractice(state({ knowledgeItems: [note('a')] }), sitting, [{ question: q('1', 'a'), correct: false }]);
  const right = p.savePractice(s, sitting, [{ question: q('1', 'a'), correct: true }]).knowledgeItems[0];
  assert.equal(right.cards, undefined); assert.equal(right.practice[0].right, 1);
  const reviewed = applyReview(s, dueReviews(s, tomorrow)[0], 'good');
  assert.equal(noteCards(p.savePractice(reviewed, sitting, [{ question: q('1', 'a'), correct: true }]).knowledgeItems[0]).length, 1);
});

test('only the last few sittings are kept, a deleted note is skipped, and earlier questions are remembered', () => {
  let s = state({ knowledgeItems: [note('a')] });
  for (let i = 0; i < 8; i++) s = p.savePractice(s, { id: `s${i}`, at: new Date(Date.now() + i * 1000).toISOString() }, [{ question: q(`n${i}`, 'a'), correct: true }, { question: q('x', 'gone'), correct: false }]);
  assert.deepEqual(s.knowledgeItems[0].practice.map(x => x.id), ['s3', 's4', 's5', 's6', 's7']);
  assert.deepEqual(p.alreadyAsked(s.knowledgeItems[0]), ['Why n5?', 'Why n6?', 'Why n7?']);
  assert.deepEqual(p.notePractice({ practice: [null, { id: 'z', at: 'bad', right: 1, total: 2 }, { id: 'k', at: sitting.at, right: 9, total: 3 }] }).map(x => x.right), [3]);
});

test('the part to reread is the quoted paragraph with its heading, else the closest one', () => {
  const n = note('Heaps', { content: '# Heaps\n\nA heap is a tree.\n\n## Building\n\nBottom-up **heapify** runs in linear time because most nodes sit near the leaves.\n\n```c\nint x;\n\nint y;\n```\n\n## Uses\n\nPriority queues pull the smallest element first.' });
  const find = over => p.partToReread(n, { prompt: '', answer: '', ...over });
  assert.equal(find({ quote: 'Bottom-up heapify runs in linear time' }).heading, 'Building');
  assert.equal(find({ quote: 'int x; int y;' }).text, '```c\nint x;\n\nint y;\n```', 'code stays in one piece');
  assert.equal(find({ quote: 'not in the note at all', answer: 'Priority queues need the smallest element' }).heading, 'Uses');
  assert.equal(find({ answer: 'unrelated photosynthesis' }), null);
});

const source = (id, over = {}) => ({ id, title: id, text: `${id} says bottom-up heapify runs in linear time. ${filler}`, asked: [], struggles: [], ...over });
const raw = (n, over = {}) => ({ kind: 'short', note: 1, prompt: `Question ${n}?`, answer: `Answer ${n}`, explanation: `Because ${n}`, quote: 'bottom-up heapify runs in linear time', ...over });

test('questions are written from the notes, checked, and corrected or dropped', async () => {
  const written = { questions: [raw(1), raw(2), raw(3, { kind: 'problem', answer: '7', accept: ['7', 'seven'] }), raw(4)] };
  const reviews = { reviews: [{ n: 1, verdict: 'keep' }, { n: 2, verdict: 'drop' }, { n: 3, verdict: 'fix', answer: '8', explanation: '2^3' }] };
  const stages = [];
  const { value, sent } = await replying([written, reviews], () => ai.generatePractice([source('A', { asked: ['Old one?'], struggles: ['Mixing up heaps'] })], { count: 3, kinds: ['short', 'problem'] }, 'k', 'm', undefined, { onStage: s => stages.push(s) }));
  assert.deepEqual(value.map(x => x.answer), ['Answer 1', '8', 'Answer 4']); assert.deepEqual(stages, ['writing', 'checking']);
  assert.equal(value[1].accept, undefined, 'forms of the wrong answer are gone'); assert.equal(ai.matchesValue(value[1], '7'), false); assert.equal(ai.matchesValue(value[1], '8'), true);
  assert.match(sent[0].messages.at(-1).content, /Old one\?[\s\S]*Mixing up heaps/); assert.doesNotMatch(JSON.stringify(sent[0].messages), /"blank\\*":/);
  const kept = await replying([written, new Error('down')], () => ai.generatePractice([source('A')], { count: 4, kinds: ['short', 'problem'] }, 'k', 'm'));
  assert.equal(kept.value.length, 4, 'a failed check keeps them');
  await assert.rejects(replying([{ questions: [] }], () => ai.generatePractice([source('A')], { count: 4, kinds: ['short'] }, 'k', 'm')), /No usable questions/);
});

test('unusable questions are left out and each is tied to the note it came from', () => {
  const notes = [source('A', { text: 'Nothing about it here at all.' }), source('B')], all = ['problem', 'short', 'blank', 'mistake'], make = over => ai.practiceQuestion(raw(1, over), notes, all);
  assert.equal(make({ note: 1 }).noteId, 'B', 'the quote wins over a wrong number');
  assert.equal(make({ note: 1, quote: '' }).noteId, 'A'); assert.equal(make({ note: 9, quote: '' }), null);
  assert.equal(make({ kind: 'blank', prompt: 'Heapify runs in __ time.', answer: 'linear' }).prompt, 'Heapify runs in ____ time.');
  for (const bad of [{ kind: 'blank', prompt: 'No gap.', answer: 'x' }, { kind: 'blank', prompt: 'A ____ and a ____.', answer: 'x' }, { kind: 'blank', prompt: 'Linear time is ____ time.', answer: 'linear' },
    { kind: 'mistake', prompt: 'Find the mistake.' }, { kind: 'mcq' }, { answer: '' }]) assert.equal(make(bad), null, JSON.stringify(bad));
  assert.equal(ai.practiceQuestion(raw(1), notes, ['blank']), null, 'only the kinds asked for');
});

test('short notes are sent whole while long ones share the rest', () => {
  const texts = ai.shareOut([source('long', { text: 'x'.repeat(50_000) }), source('short', { text: 'short' }), source('longer', { text: 'y'.repeat(90_000) })], 40_000);
  assert.equal(texts[1], 'short'); assert.ok(texts.join('').length <= 40_200); assert.ok(texts[0].length > 19_000 && texts[2].length > 19_000);
});

test('values are matched on the spot, but an explanation always goes to the checker', async () => {
  assert.equal(ai.matchesValue(q('1', 'a', { kind: 'blank', answer: 'complete' }), ' Complete. '), true);
  const yes = q('1', 'a', { answer: 'Yes, because the root moves.' });
  assert.equal(localGrade(yes, 'yes'), true); assert.equal(ai.matchesValue(yes, 'yes'), false);
  const { value, sent } = await replying([{ correct: false, feedback: 'Say why.' }], () => ai.gradePractice(yes, 'yes', 'k', 'm'));
  assert.deepEqual(value, { correct: false, feedback: 'Say why.' }); assert.equal(sent.length, 1);
  await assert.rejects(replying([{ feedback: 'no verdict' }], () => ai.gradePractice(yes, 'yes', 'k', 'm')), /no verdict/);
});

test('a corrected quiz answer no longer accepts the old one', () => {
  const [fixed] = applyReviews([{ id: '1', type: 'short', prompt: 'x', answer: '7', accept: ['7'] }], [{ n: 1, verdict: 'fix', answer: '8' }]);
  assert.equal(localGrade(fixed, '7'), null); assert.equal(localGrade(fixed, '8'), true);
});

test('Iris can open practice on a note, a folder, several notes or the week, and says when there is nothing to use', () => {
  const s = state({ noteFolders: [{ id: 'f', name: 'Biology', parentId: null }], knowledgeItems: [note('Heaps'), note('Cells', { folderId: 'f' }), note('Stub', { content: 'x' })] });
  const open = args => resolveAppCall('open_in_app', { view: 'practice', ...args }, s).command;
  assert.deepEqual(open({ query: 'heaps' }).scope, { kind: 'notes', ids: ['Heaps'] }); assert.deepEqual(open({ query: 'biology' }).scope, { kind: 'folder', id: 'f' });
  assert.deepEqual(open({ ref: 'knowledge:Heaps', also: ['folder:f'], done: true }), { do: 'practice', scope: { kind: 'notes', ids: ['Heaps', 'Cells'] }, title: '2 notes', done: true });
  assert.throws(() => open({ page: 'notes' }), /last seven days/); assert.throws(() => open({ ref: 'knowledge:Stub' }), /isn't enough written/); assert.throws(() => open({ ref: 'knowledge:Heaps', also: ['knowledge:nope'] }), /no note or folder/);
  s.knowledgeItems[0].updatedAt = new Date().toISOString();
  assert.equal(commandDone(open({ page: 'notes' })), "Opened practice on this week's notes");
});

test('Iris can record practice she ran in chat', () => {
  let s = state({ knowledgeItems: [note('Heaps')] });
  const args = { noteId: 'Heaps', right: 2, total: 3, missed: [{ question: 'Why is heapify linear?', answer: 'Most nodes are near the leaves.' }] };
  const m = prepareMutation('record_note_practice', args, s); s = applyMutation(s, m);
  const [n] = s.knowledgeItems;
  assert.deepEqual([n.practice[0].right, n.practice[0].total, n.cards.length, n.cards[0].due], [2, 3, 1, tomorrow]);
  const said = describeMutation('record_note_practice', m);
  assert.match(said.summary, /Record practice on "Heaps": 2 of 3 right/); assert.match(said.details[0], /Why is heapify linear/);
  assert.throws(() => prepareMutation('record_note_practice', { ...args, right: 3 }, s), /more than total/);
  assert.equal(approvalReason('record_note_practice', { untrustedRead: false, changes: 0, askBeforeChanges: false }), null);
  assert.deepEqual(Object.keys(records(s, 'knowledge')[0].data.practice[0]), ['at', 'right', 'total'], 'she sees the results, not the internals');
});
