// Notes that file themselves: which ones, where, and never against what the user decided.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ configFile: false, cacheDir: '/tmp/synapse-filing-test-cache', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const F = await load('/src/utils/noteFiling.ts');
const { suggestFiling } = await load('/src/services/filingAI.ts');
const { executeRead } = await load('/src/services/brainTools.ts');
const NOW = Date.now(), ago = ms => new Date(NOW - ms).toISOString();
const bio = 'Mitochondria make ATP through oxidative phosphorylation across the inner membrane, where the electron transport chain pumps protons and ATP synthase uses the gradient to build energy for the cell.';
const cook = 'Roast the potatoes at high heat with olive oil and salt until the edges crisp, then toss them with garlic, lemon and parsley before serving them hot with the chicken from the oven tonight.';
const note = (id, over = {}) => ({ id, title: id, subject: id, content: bio, summary: '', status: 'Draft', startDate: '', endDate: '', folderId: null, tags: [], createdAt: ago(3600_000), updatedAt: ago(600_000), ...over });
const state = (knowledgeItems, over = {}) => ({ userId: 'u', tasks: [], habits: [], journalEntries: [], events: [], trackerItems: [], workspaces: [], sections: [], subsections: {}, chatHistory: [], knowledgeItems, noteFolders: [{ id: 'fb', name: 'Biology', parentId: 'fs' }, { id: 'fs', name: 'School', parentId: null }, { id: 'fc', name: 'Cooking', parentId: null }], ...over });

test('only new, settled, unfiled notes with something in them are picked, and never one that is open', () => {
  const pick = (over, tried) => F.noteToFile(state([note('n', over)]), NOW, tried)?.id;
  assert.equal(pick({}), 'n');
  assert.equal(pick({ folderId: 'fb' }), undefined); assert.equal(pick({ folderId: 'gone' }), 'n', 'its folder was deleted');
  assert.equal(pick({ updatedAt: ago(10_000) }), undefined, 'still being written');
  assert.equal(pick({ updatedAt: ago(10_000), source: { kind: 'web', capturedAt: '' } }), 'n', 'a saved page needs no waiting');
  assert.equal(pick({ createdAt: ago(9 * 86400_000) }), undefined); assert.equal(pick({ content: 'too short' }), undefined);
  assert.equal(pick({ filing: { status: 'dismissed', tags: [], related: [], at: '' } }), undefined); assert.equal(pick({}, new Set(['n'])), undefined);
  const close = F.markNoteOpen('n'), again = F.markNoteOpen('n'); close(); assert.equal(pick({}), undefined, 'open in a second pane'); again(); assert.equal(pick({}), 'n');
});

test('without AI it follows where similar notes already live, and spots a copy', () => {
  const s = state([note('new', { title: 'Cell energy' }), note('b1', { folderId: 'fb', tags: ['bio'] }), note('b2', { folderId: 'fb', tags: ['bio'], content: `${bio} It also releases heat in brown fat.` }), note('c', { folderId: 'fc', content: cook, tags: ['food'] })]);
  const f = F.guessFiling(s, s.knowledgeItems[0]);
  assert.equal(f.folderId, 'fb'); assert.deepEqual(f.tags, ['bio']); assert.equal(f.related[0].kind, 'repeats');
  assert.equal(F.guessFiling(state([note('new')]), note('new')).folderId, undefined);
});

test('AI answers are checked: real folders and notes only, the user\'s own tag spelling', async () => {
  const s = state([note('new', { title: 'Cell energy', content: `${bio} New finding.` }), note('b1', { folderId: 'fb', tags: ['Biology 101'], content: 'ATP synthase and the electron transport chain differ between plants and animals in important ways.' }), note('c', { folderId: 'fc', content: cook })]);
  const real = globalThis.fetch; let answer;
  globalThis.fetch = async url => /embeddings/.test(String(url)) ? Response.json({ error: 'no' }, { status: 400 }) : Response.json({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] });
  try {
    answer = { folder: 1, newFolder: 'X', tags: ['biology 101', '#Energy'], related: [{ note: 1, kind: 'extends', why: 'Adds detail.' }, { note: 50, kind: 'related', why: 'x' }, { note: 1, kind: 'related', why: 'again' }] };
    let f = await suggestFiling(s, s.knowledgeItems[0], 'k');
    assert.equal(f.folderId, 'fb'); assert.equal(f.newFolder, undefined); assert.deepEqual(f.tags, ['Biology 101', 'Energy']); assert.deepEqual(f.related, [{ id: 'b1', kind: 'extends', why: 'Adds detail.' }]);
    answer = { folder: 0, newFolder: 'Neuroscience' }; f = await suggestFiling(s, s.knowledgeItems[0], 'k');
    assert.equal(f.folderId, undefined); assert.equal(f.newFolder, 'Neuroscience');
    answer = { folder: 0, newFolder: 'cooking' }; assert.equal((await suggestFiling(s, s.knowledgeItems[0], 'k')).newFolder, undefined, 'already exists');
    answer = { folder: 1, related: [{ note: 1, kind: 'contradicts', why: 'They disagree.' }] };
    const { output } = await executeRead('suggest_note_filing', { noteId: 'new' }, s, 'k');
    assert.equal(output.folder, 'School / Biology'); assert.equal(output.related[0].kind, 'contradicts');
  } finally { globalThis.fetch = real; }
});

test('filing never overrides the user, and undo puts back exactly what was there', () => {
  const filing = { at: '', status: 'suggested', folderId: 'fb', tags: ['bio', 'mine'], related: [] };
  let s = F.applyFiling(state([note('n', { tags: ['Mine'] })]), 'n', filing);
  assert.equal(s.knowledgeItems[0].folderId, 'fb'); assert.deepEqual(s.knowledgeItems[0].tags, ['Mine', 'bio']);
  s = F.undoFiling(s, 'n', { folderId: null, tags: ['Mine'] });
  assert.equal(s.knowledgeItems[0].folderId, null); assert.deepEqual(s.knowledgeItems[0].tags, ['Mine']); assert.equal(s.knowledgeItems[0].filing.status, 'dismissed');
  assert.equal(F.applyFiling(state([note('n', { folderId: 'fc' })]), 'n', filing).knowledgeItems[0].folderId, 'fc', 'they filed it meanwhile');
  const moved = F.undoFiling({ ...s, knowledgeItems: [{ ...note('n'), folderId: 'fc', filing: { ...filing, status: 'applied' } }] }, 'n', { folderId: null, tags: [] });
  assert.equal(moved.knowledgeItems[0].folderId, 'fc', 'undo leaves a later move alone');
});
