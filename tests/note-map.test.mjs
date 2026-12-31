import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: '/tmp/synapse-note-map-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { noteConnections, recordConnections, reasonLabel } = await load('/src/utils/noteConnections.ts');
const { buildNoteMap, areasToOpen, cleanPlaces, moveInArea, namesCourse, placeAt, CELL_H, HEADER_H, DOT_Y } = await load('/src/utils/noteMap.ts');
const { buildKnowledgeGraph } = await load('/src/utils/knowledgeGraph.ts');
const { resolveAppCall } = await load('/src/services/appControl.ts');
const { normalizePaneTarget } = await load('/src/utils/splitScreen.ts');

const folder = (id, name, parentId = null, extra = {}) => ({ id, name, parentId, color: 'blue', createdAt: '2026-01-01', ...extra });
const note = (id, title, folderId = null, content = '', extra = {}) => ({ id, title, subject: title, content, summary: '', folderId, tags: [], status: 'Draft', startDate: '', endDate: '', updatedAt: '2026-12-01', ...extra });
const state = (knowledgeItems, noteFolders = [], extra = {}) => ({ userId: 'u', tasks: [], events: [], habits: [], goals: [], journalEntries: [], trackerItems: [], workspaces: [], knowledgeItems, noteFolders, study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, ...extra });
const k = id => `knowledge:${id}`;
const filing = (related, status = 'applied') => ({ filing: { at: '', status, tags: [], related } });
const HASH = 'A hash function maps keys to buckets. Collisions use chaining or linear probing. Watch the load factor and resize the array.';
const PROBE = 'Linear probing walks the array after collisions. Quadratic probing spreads clusters. The load factor decides when buckets resize.';
const POEM = 'Autumn leaves drift slowly over quiet rivers while distant bells ring softly through mist and cold mountain air.';

test('sharing a folder is not a connection, however many notes are in it', () => {
  const notes = Array.from({ length: 20 }, (_, i) => note(`n${i}`, `Topic ${i}`, 'f', `unique${i} words${i} here${i}`));
  const s = state(notes, [folder('f', 'Big folder')]);
  assert.deepEqual(noteConnections(s), []);
  const map = buildNoteMap(s, { width: 1200 });
  assert.equal(map.items.length, 20); assert.equal(map.areas[0].count, 20); assert.equal(map.lines.length, 0);
  assert.ok(!buildKnowledgeGraph(s).edges.length, 'the small graph beside a note makes none up either');
});

test('two notes have one connection, with every reason and where it was written', () => {
  const s = state([note('a', 'Hash tables', null, HASH), note('b', 'Probing', null, `Intro.\n- See **[[Hash tables]]** first.\n${PROBE}`, filing([{ id: 'a', kind: 'extends', why: 'Goes further into collisions.' }])), note('c', 'Poem', null, POEM)]);
  const [c, ...rest] = noteConnections(s);
  assert.equal(rest.length, 0); assert.equal(c.kind, 'linked');
  assert.deepEqual(c.reasons.map(r => r.kind), ['linked', 'iris', 'similar']);
  assert.equal(c.reasons[0].why, 'See Hash tables first.');
  assert.match(c.reasons[2].why, /^Both mention .*prob/);
  assert.equal(reasonLabel(c.reasons[1], k('b')), 'Builds on'); assert.equal(reasonLabel(c.reasons[1], k('a')), 'Built on by');
});

test('similar notes are found from anywhere in the text, not only its start, and past 160 notes', () => {
  const pad = i => Array.from({ length: 60 }, (_, j) => `filler${i}x${j}`).join(' ');
  const notes = [note('a', 'One', null, `${pad('a')} ${HASH}`), note('b', 'Two', null, `${pad('b')} ${PROBE} ${HASH}`), ...Array.from({ length: 200 }, (_, i) => note(`n${i}`, `Other ${i}`, null, pad(i)))];
  assert.deepEqual(noteConnections(state(notes)).map(c => c.id), ['knowledge:a|knowledge:b']);
  assert.equal(noteConnections(state([note('a', 'One', null, HASH), note('b', 'Two', null, POEM)])).length, 0);
});

test('what Iris found is left out once dismissed, and a disagreement is marked', () => {
  const related = [{ id: 'a', kind: 'contradicts', why: 'Says the opposite.' }, { id: 'gone', kind: 'related', why: '' }];
  assert.equal(noteConnections(state([note('a', 'A'), note('b', 'B', null, '', filing(related, 'dismissed'))])).length, 0);
  const map = buildNoteMap(state([note('a', 'A'), note('b', 'B', null, '', filing(related))]), { width: 900 });
  assert.equal(map.lines.length, 1); assert.equal(map.lines[0].clash, true);
  assert.equal(buildNoteMap(state([note('a', 'A'), note('b', 'B', null, '', filing(related))]), { width: 900, lines: new Set(['linked', 'similar']) }).lines.length, 0);
});

const school = () => state([note('h', 'Heaps', 'dsa', 'See [[Scheduling]].'), note('t', 'Trees', 'dsa'), note('s', 'Scheduling', 'sys'), note('p', 'Pipelines', 'sys', 'See [[Heaps]].'), note('x', 'CS1332 cheat sheet', 'ws'), note('m', 'Misc', 'ws'), note('l', 'Loose', 'deleted-folder')],
  [folder('ws', 'Academic', null, { workspaceId: 'w' }), folder('dsa', 'Data structures', 'ws'), folder('sys', 'CS 2200', 'ws'), folder('empty', 'Empty')],
  { study: { courses: [{ id: 'c1', workspaceId: 'w', code: 'CS 1332', name: 'DSA' }, { id: 'c2', workspaceId: 'w', code: 'CS 2200', name: 'Systems' }], folders: [], documents: [], decks: [], quizzes: [] } });

test('areas follow the folders: nested, with courses, no empty ones, and nothing overlapping', () => {
  const map = buildNoteMap(school(), { width: 1100 }), area = id => map.areas.find(a => a.id === id);
  assert.equal(area('dsa').parent, 'ws'); assert.equal(area('sys').courseId, 'c2'); assert.equal(area('ws').count, 6);
  assert.equal(area('empty'), undefined);
  assert.equal(area('course:c1').parent, 'ws'); assert.equal(area('course:c1').folderId, 'ws', 'dropping there files it in the workspace');
  assert.equal(map.areaOf.get(k('l')), 'loose');
  assert.notEqual(area('dsa').x, area('sys').x, 'a workspace sets its folders side by side');
  const inside = (i, o) => i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w + 0.01 && i.y + i.h <= o.y + o.h + 0.01;
  const apart = (a, b) => a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01;
  for (const width of [320, 700, 1100, 1900]) {
    const m = buildNoteMap(school(), { width }), by = id => m.areas.find(a => a.id === id);
    for (const a of m.areas) { if (a.parent) assert.ok(inside(a, by(a.parent)), `${a.id} in ${a.parent} at ${width}`); for (const b of m.areas) if (a.id < b.id && a.parent === b.parent) assert.ok(apart(a, b), `${a.id}/${b.id} at ${width}`); }
    const boxes = m.items.map(i => ({ ...i, h: CELL_H }));
    for (const i of boxes) { assert.ok(inside(i, by(i.area)), `${i.id} at ${width}`); for (const j of boxes) if (i.id < j.id) assert.ok(apart(i, j), `${i.id}/${j.id} at ${width}`); }
    assert.ok(m.areas.every(a => a.x >= 0 && a.x + a.w <= m.width && a.y + a.h <= m.height), `fits at ${width}`);
  }
});

test('course codes match however they are spaced, and not a longer number', () => {
  const course = { code: 'CS 1332', name: 'Data Structures' };
  for (const t of ['cs1332 notes', 'CS-1332', 'My data structures notes']) assert.ok(namesCourse(t, course), t);
  for (const t of ['CS 13321', 'CS 133', 'Math']) assert.ok(!namesCourse(t, course), t);
});

test('closed folders gather their lines, and hide those inside them', () => {
  const map = buildNoteMap(school(), { width: 1100, open: { dsa: false } });
  assert.ok(!map.items.some(i => i.area === 'dsa'));
  assert.equal(map.lines.length, 2);
  assert.ok(map.lines.every(l => l.from === 'dsa' || l.to === 'dsa'));
  const both = buildNoteMap(school(), { width: 1100, open: { dsa: false, sys: false } });
  assert.equal(both.lines.length, 1); assert.equal(both.lines[0].connections.length, 2);
  assert.equal(buildNoteMap(school(), { width: 1100, open: { ws: false } }).lines.length, 0);
});

test('notes and folders stay put when notes are added, edited, or folders opened', () => {
  const s = school(), first = buildNoteMap(s, { width: 1100 }), at = (m, id) => { const i = m.items.find(x => x.id === k(id)); return [i.area, i.slot]; };
  const more = { ...s, knowledgeItems: [note('new', 'Aardvark', 'dsa', 'See [[Trees]] and [[Heaps]].'), ...s.knowledgeItems.map(n => ({ ...n, updatedAt: '2026-12-30' }))] };
  const next = buildNoteMap(more, { width: 1100, places: first.places });
  for (const id of ['h', 't', 's', 'p', 'x', 'm', 'l']) assert.deepEqual(at(next, id), at(first, id), id);
  assert.deepEqual(at(next, 'new'), ['dsa', 2]);
  const closed = buildNoteMap(more, { width: 1100, places: next.places, open: { dsa: false } });
  for (const id of ['sys', 'ws']) assert.equal(closed.areas.find(a => a.id === id).x, next.areas.find(a => a.id === id).x);
  assert.deepEqual(closed.places.slots, next.places.slots, 'a closed folder keeps its places');
  assert.deepEqual(buildNoteMap(more, { width: 1100, places: closed.places }).places, closed.places, 'saving settles');
  const fewer = buildNoteMap({ ...s, knowledgeItems: s.knowledgeItems.filter(n => n.id !== 'h') }, { width: 1100, places: first.places });
  assert.equal(fewer.places.slots[k('h')], undefined);
});

test('a workspace shows only its own notes, without forgetting the places of the others', () => {
  const s = school(), all = buildNoteMap(s, { width: 1100 }), own = buildNoteMap(s, { width: 1100, places: all.places, rootFolderId: 'ws' });
  assert.ok(!own.areaOf.has(k('l')) && own.areaOf.has(k('h')));
  assert.deepEqual(own.places.slots, all.places.slots);
});

test('dragging finds the place under the pointer, and trades places with the note there', () => {
  const map = buildNoteMap(school(), { width: 1100 }), [a, b] = map.items.filter(i => i.area === 'dsa'), spot = placeAt(map, b.x + b.w / 2, b.y + DOT_Y);
  assert.equal(spot.area.id, 'dsa'); assert.equal(spot.slot, b.slot);
  const places = moveInArea(map, a.id, spot.slot);
  assert.equal(places.slots[a.id][1], b.slot); assert.equal(places.slots[b.id][1], a.slot);
  const dsa = map.areas.find(x => x.id === 'dsa');
  assert.ok(placeAt(map, dsa.x + 20, dsa.y + HEADER_H + 5).slot < dsa.columns);
  assert.equal(placeAt(map, -50, -50), null);
});

test('large maps start with only the folder last worked in open', () => {
  const notes = Array.from({ length: 60 }, (_, i) => note(`n${i}`, `Topic ${i}`, `f${i % 3}`, '', i === 4 ? { updatedAt: '2026-12-29' } : {}));
  const s = state(notes, [0, 1, 2].map(i => folder(`f${i}`, `Folder ${i}`)));
  assert.deepEqual(buildNoteMap(s, { width: 1100 }).areas.filter(a => a.open).map(a => a.id), ['f1']);
  assert.deepEqual(areasToOpen(s, k('n0')), ['f0']);
  assert.deepEqual(areasToOpen(school(), k('h')), ['dsa', 'ws']); assert.deepEqual(areasToOpen(school(), 'folder:sys'), ['sys', 'ws']); assert.deepEqual(areasToOpen(school(), k('nope')), []);
});

test('tasks and the rest show only when asked for, and only if a note is linked', () => {
  const s = { ...school(), tasks: [{ id: 't1', title: 'Homework', description: 'Uses [[Heaps]]', completed: false }, { id: 't2', title: 'Laundry', completed: false }] };
  assert.equal(buildNoteMap(s, { width: 1100 }).records.length, 0);
  const map = buildNoteMap(s, { width: 1100, records: new Set(['task']) });
  assert.deepEqual(map.records.map(r => r.id), ['task:t1']);
  assert.ok(map.lines.some(l => l.from === 'task:t1' || l.to === 'task:t1'));
  assert.equal(map.areas.find(a => a.id === 'records:task').folderId, undefined, 'notes cannot be dropped there');
  assert.equal(recordConnections(s, new Set()).connections.length, 0);
});

test('damaged saved places are ignored', () => {
  for (const bad of [null, 'x', [], { slots: 4 }, { slots: { a: 'b', c: ['f', -1], d: ['f', 1.5], e: [1, 2] }, columns: { 2: { f: 'x' } } }]) {
    const places = cleanPlaces(bad);
    assert.deepEqual(places.slots, {});
    buildNoteMap(school(), { width: 900, places });
  }
  assert.deepEqual(cleanPlaces({ slots: { a: ['f', 3] } }).slots, { a: ['f', 3] });
});

test('Iris can open the map, and show a note or folder on it', () => {
  const s = school(), open = args => resolveAppCall('open_in_app', args, s);
  assert.deepEqual(open({ page: 'notes', view: 'map' }).command, { do: 'page', target: { tab: 'knowledge', map: '' }, title: 'Map' });
  assert.equal(open({ ref: 'knowledge:h', view: 'map' }).command.target.map, 'knowledge:h');
  assert.equal(open({ query: 'data structures', view: 'map', done: true }).command.target.map, 'folder:dsa');
  assert.throws(() => open({ ref: 'knowledge:nope', view: 'map' }), /no note/);
  assert.throws(() => open({ ref: 'task:1', view: 'map' }), /Only notes and folders/);
  assert.throws(() => open({ page: 'tasks', view: 'map' }), /no "map" view/);
  assert.equal(normalizePaneTarget({ tab: 'knowledge', map: '' }).map, '');
  assert.equal(normalizePaneTarget({ tab: 'tasks', map: '' }).map, undefined);
});
