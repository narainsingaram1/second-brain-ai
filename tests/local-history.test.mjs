// Recently deleted and note versions, against a small stand-in for IndexedDB.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
function fakeIndexedDB() {
  const stores = {}; const later = f => queueMicrotask(f);
  const req = value => { const r = { result: value }; later(() => r.onsuccess?.()); return r; };
  const store = (name, tx) => { const m = stores[name]; return { put: v => { m.set(v.key, structuredClone(v)); return req(); }, delete: k => { m.delete(k); return req(); }, getAll: () => req([...m.values()].map(v => structuredClone(v))), getAllKeys: () => req([...m.keys()]),
    index: () => ({ getAll: ([u, n]) => req([...m.values()].filter(v => v.user === u && v.noteId === n)) }) }; };
  const db = { createObjectStore: n => { stores[n] = new Map(); return { createIndex() {} }; }, transaction: () => { const tx = { objectStore: n => store(n, tx) }; setTimeout(() => tx.oncomplete?.(), 0); return tx; } };
  return { stores, open: () => { const r = { result: db }; later(() => { r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; } };
}
let server, H, T; const idb = fakeIndexedDB();
before(async () => { globalThis.indexedDB = idb;
  server = await createServer({ configFile: false, cacheDir: '/tmp/synapse-history-test-cache', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  H = await server.ssrLoadModule('/src/services/localHistory.ts'); T = await server.ssrLoadModule('/src/services/brainTools.ts'); });
after(() => server.close());
const note = (id, content = 'words', over = {}) => ({ id, title: id, subject: id, content, updatedAt: '2026-01-01T00:00:00Z', ...over });
const state = (over = {}) => ({ userId: 'u', tasks: [], habits: [], journalEntries: [], events: [], trackerItems: [], workspaces: [], sections: [], subsections: {}, chatHistory: [], knowledgeItems: [], noteFolders: [], study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, ...over });

test('a deletion is kept, restoring brings it back once, and undoing takes it off the list', async () => {
  const s = state({ tasks: [{ id: 't', title: 'Essay' }], knowledgeItems: [note('n', 'x', { folderId: 'gone' })] }), empty = state();
  H.watchChanges(s, empty);
  const trash = await H.readTrash('u');
  assert.deepEqual(trash.map(e => e.title).sort(), ['Essay', 'n']);
  const back = H.restoreEntry(empty, trash.find(e => e.id === 'n'), trash);
  assert.equal(back.knowledgeItems[0].folderId, null, 'its folder is gone, so it comes back unfiled');
  assert.equal(H.restoreEntry(back, trash.find(e => e.id === 'n'), trash).knowledgeItems.length, 1);
  H.watchChanges(empty, back); assert.deepEqual((await H.readTrash('u')).map(e => e.id), ['t']);
  assert.deepEqual(await H.readTrash('someone-else'), []);
  H.watchChanges({ ...s, userId: 'a' }, { ...empty, userId: 'b' }); assert.equal((await H.readTrash('b')).length, 0, 'switching accounts deletes nothing');
});

test('a course comes back with its decks and quizzes, and a deck alone needs its course', async () => {
  const study = { courses: [{ id: 'c', name: 'Bio', workspaceId: 'w' }], folders: [], documents: [], decks: [{ id: 'd', courseId: 'c', title: 'Cells' }], quizzes: [{ id: 'q', courseId: 'c', title: 'Quiz' }] }, none = state();
  H.watchChanges(state({ study }), none);
  const trash = await H.readTrash('u'), course = trash.find(e => e.id === 'c');
  assert.equal(H.partsOf(course, trash).length, 2); assert.equal(H.canRestore(none, trash.find(e => e.id === 'd')), false);
  const back = H.restoreEntry(none, course, trash).study; assert.deepEqual([back.courses.length, back.decks.length, back.quizzes.length], [1, 1, 1]);
});

test('versions: the words before a round of edits, and always before a big loss', async () => {
  const long = 'sentence '.repeat(100), at = c => state({ knowledgeItems: [note('v', c)] });
  H.watchChanges(at(long), at(`${long}a`)); H.watchChanges(at(`${long}a`), at(`${long}ab`));
  assert.equal((await H.readVersions('u', 'v')).length, 1, 'typing does not pile up versions');
  await new Promise(r => setTimeout(r, 5));
  H.watchChanges(at(`${long}ab`), at('oops'));
  const versions = await H.readVersions('u', 'v'); assert.equal(versions.length, 2); assert.equal(versions[0].content, `${long}ab`);
  H.watchChanges(state({ knowledgeItems: [note('w', '')] }), state({ knowledgeItems: [note('w', 'first')] })); assert.equal((await H.readVersions('u', 'w')).length, 0);
});

test('old entries are cleared', async () => {
  idb.stores.trash.set('old', { key: 'old', user: 'u', collection: 'tasks', id: 'o', title: 'old', at: '2020-01-01T00:00:00Z', record: {} });
  idb.stores.versions.set('u|v|1000', { key: 'u|v|1000', user: 'u', noteId: 'v', content: '' });
  await H.tidyHistory(); assert.ok(!idb.stores.trash.has('old') && !idb.stores.versions.has('u|v|1000'));
});

test('the assistant restores from what it was shown, and says where to look when it runs elsewhere', async () => {
  let s = state({ knowledgeItems: [note('v', 'oops')] });
  const { output } = await T.executeRead('list_deleted', { query: 'essay' }, s, ''); assert.equal(output.deleted.length, 1);
  s = T.applyMutation(s, T.prepareMutation('restore_deleted', { key: output.deleted[0].key }, s)); assert.equal(s.tasks[0].title, 'Essay');
  assert.throws(() => T.prepareMutation('restore_deleted', { key: output.deleted[0].key }, s), /already back/); assert.throws(() => T.prepareMutation('restore_deleted', { key: 'x' }, s), /list_deleted/);
  const { versions } = (await T.executeRead('note_versions', { noteId: 'v' }, s, '')).output;
  s = T.applyMutation(s, T.prepareMutation('restore_note_version', { noteId: 'v', key: versions[0].key }, s)); assert.match(s.knowledgeItems[0].content, /^sentence/);
  delete globalThis.indexedDB; await assert.rejects(T.executeRead('list_deleted', {}, s, ''), /own devices/); globalThis.indexedDB = idb;
});
