// Files the assistant makes: the text formats, the tools, live drafts, and saving when the database is older.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: '/tmp/synapse-studio-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { computeSheets, parseSheets, editSheetCells, sheetErrors } = await load('/src/utils/sheet.ts');
const { parseSlides } = await load('/src/utils/slides.ts');
const { parseChart, chartSvg, CHART_LOOKS } = await load('/src/utils/chartSpec.ts');
const { draftFromCall, draftReader, draftWriter } = await load('/src/utils/fileDraft.ts');
const { changeFile, checkFileContent, normalizeStudioFiles } = await load('/src/utils/studioFiles.ts');
const { prepareMutation, applyMutation, executeRead, BRAIN_TOOLS } = await load('/src/services/brainTools.ts');
const { approvalReason, describeMutation, toolTier } = await load('/src/services/actionPolicy.ts');
const { savedFileOutput, openFileContext } = await load('/src/services/fileTools.ts');
const { keepRunOutput } = await load('/src/services/runOutputs.ts');
const { needsCode } = await load('/src/services/codeTool.ts');
const { RecordSync } = await load('/src/services/recordSync.ts');

const { SAMPLES } = await load('/tests/fixtures/studioSamples.ts');
const { parseDocument, documentOutline } = await load('/src/utils/docBlocks.ts');
const { drawSlide, STAGE } = await load('/src/utils/slideLayout.ts');
const { deckTheme, DECK_THEMES } = await load('/src/utils/slides.ts');
const { buildExport } = await load('/src/services/fileExport.ts');
const { default: JSZip } = await import('jszip');
const empty = () => ({ tasks: [], habits: [], journalEntries: [], knowledgeItems: [], events: [], trackerItems: [], workspaces: [], noteFolders: [], sections: ['Academic'], subsections: {}, chatHistory: [], conversations: [], studioFiles: [], openRouterKey: '', selectedModel: '' });
const make = (state, args) => { const m = prepareMutation('create_file', args, state); return { state: applyMutation(state, m), file: m.record, mutation: m }; };
const values = text => computeSheets(parseSheets(text)).map(s => s.map(r => r.map(c => c.value)));

test('formulas are worked out, across sheets and with units', () => {
  const [items, total] = values('=== Items ===\nItem,Price,Qty,Total\nPens,$2.50,4,=B2*C2\nBooks,$20,3,=B3*C3\n=== Summary ===\nSum,=SUM(Items!D2:D3)\nAverage,"=ROUND(AVERAGE(Items!D2:D3),1)"\nBig?,"=IF(B1>50,""yes"",""no"")"');
  assert.equal(items[1][3], 10);
  assert.deepEqual(total.map(r => r[1]), [70, 35, 'yes']);
});
test('a broken or circular formula is reported by cell instead of throwing', () => {
  const errors = sheetErrors('A,B\n=B2,=A2\n=1/0,=NOPE(2)');
  assert.equal(errors.length, 4, JSON.stringify(errors));
});
test('cells are edited in place and the rest stays as written', () => {
  const next = editSheetCells('Item,Cost\n"Pens, blue",4\nBooks,60', [{ cell: 'B2', value: '5' }, { cell: 'C1', value: 'Paid' }]);
  assert.deepEqual(values(next)[0].map(r => r.slice(0, 2)), [['Item', 'Cost'], ['Pens, blue', 5], ['Books', 60]]);
});
test('slides take their layout from their content, and notes stay off the slide', () => {
  const deck = parseSlides('# Heaps\nA short tour\n---\n## Why\n- One\n- Two\nNotes: say hello\n---\n## Numbers\n**42%** of students\n**3x** faster\n---\n> Quote me\n---\n## Compare\n- a\n|||\n- b');
  assert.deepEqual(deck.map(s => s.layout), ['title', 'content', 'stats', 'quote', 'columns']);
  assert.equal(deck[1].notes, 'say hello');
});
test('a chart block becomes a labelled drawing, and a bad one does not', () => {
  const spec = parseChart('type: bar\ntitle: Hours\nWeek,CS,Math\nSep 1,6,4\nSep 8,8,5');
  assert.equal(spec.series.length, 2);
  const svg = chartSvg(spec, Object.values(CHART_LOOKS)[0], 640, 360);
  assert.match(svg, /^<svg/); assert.doesNotMatch(svg, /NaN|undefined/);
  assert.ok(!parseChart('hello'));
});
test('a half-written call already shows the file', () => {
  const raw = JSON.stringify({ kind: 'document', title: 'Plan', content: '# Plan\n\n"Quoted" é\nLine' });
  for (let i = 0; i <= raw.length; i++) { const d = draftFromCall('c1', 'create_file', raw.slice(0, i), () => undefined); if (d?.content) assert.ok('# Plan\n\n"Quoted" é\nLine'.startsWith(d.content), d.content); }
  assert.equal(draftFromCall('c1', 'create_file', raw, () => undefined).content, '# Plan\n\n"Quoted" é\nLine');
  assert.equal(draftFromCall('c1', 'create_task', raw, () => undefined), null);
});
test('drafts from the server send only what is new, and arrive whole', () => {
  const events = [], write = draftWriter(e => events.push(e)), read = draftReader();
  const base = { id: 'c', kind: 'code', title: 'x' };
  write({ ...base, content: 'abc' }); write({ ...base, content: 'abcdef' }); write({ ...base, content: 'zz' });
  assert.deepEqual(events.map(e => e.add), ['abc', 'def', 'zz']);
  assert.deepEqual(events.map(e => read(e).content), ['abc', 'abcdef', 'zz']);
  write(null); assert.equal(read(events.at(-1)), null);
});

test('create, edit, restore and delete go through the tools', () => {
  let { state, file } = make(empty(), { kind: 'document', title: 'Essay', content: '```markdown\n# Essay\n\nFirst point.\n\nSecond point.\n```' });
  assert.equal(file.content, '# Essay\n\nFirst point.\n\nSecond point.');
  const edit = prepareMutation('update_file', { fileId: file.id, edits: [{ find: 'First point.', replace: 'A better point.' }], note: 'Sharpened' }, state);
  state = applyMutation(state, edit);
  assert.match(state.studioFiles[0].content, /A better point/);
  assert.equal(state.studioFiles[0].versions.length, 1);
  assert.throws(() => prepareMutation('update_file', { fileId: file.id, edits: [{ find: 'not there', replace: 'x' }] }, state));
  assert.throws(() => prepareMutation('update_file', { fileId: file.id, edits: [{ find: 'point.', replace: 'x' }] }, state), /more than|several|2|match/i);
  state = applyMutation(state, prepareMutation('update_file', { fileId: file.id, restoreVersion: 1 }, state));
  assert.match(state.studioFiles[0].content, /First point/);
  assert.equal(state.studioFiles[0].versions.length, 2);
  state = applyMutation(state, prepareMutation('delete_file', { fileId: file.id }, state));
  assert.equal(state.studioFiles.length, 0);
});
test('the model is told about broken formulas, and never sent back the text it wrote', () => {
  const { file } = make(empty(), { kind: 'sheet', title: 'Budget', content: 'A,B\n1,=NOPE(1)' });
  const out = savedFileOutput(file);
  assert.equal(out.formulaErrors.length, 1);
  assert.equal(out.content, undefined);
});
test('data from a script can become a file without being typed again', () => {
  keepRunOutput('k/data.csv', 'a,b\n1,2');
  assert.equal(make(empty(), { kind: 'sheet', title: 'Data', fromOutput: 'k/data.csv' }).file.content, 'a,b\n1,2');
  assert.throws(() => make(empty(), { kind: 'sheet', title: 'Data', fromOutput: 'nope' }), /not a file/);
});
test('deleting asks first, changes describe lines and not whole files, and code is a read', () => {
  const ctx = { untrustedRead: false, changes: 0, askBeforeChanges: false };
  assert.ok(approvalReason('delete_file', ctx));
  assert.equal(approvalReason('create_file', { ...ctx, untrustedRead: true }), null);
  assert.ok(approvalReason('update_file', { ...ctx, untrustedRead: true }));
  assert.equal(toolTier('run_code'), 'read');
  const { state, file } = make(empty(), { kind: 'code', title: 'Script', language: 'python', content: `a = 1\n${'x = 2\n'.repeat(400)}` });
  const { summary, details } = describeMutation('update_file', prepareMutation('update_file', { fileId: file.id, edits: [{ find: 'a = 1', replace: 'a = 3' }] }, state));
  assert.match(summary, /Script/); assert.ok(details.join('').length < 600, details.join('\n'));
});
test('files are found and read like other records, with versions by number only', async () => {
  let { state, file } = make(empty(), { kind: 'document', title: 'Heaps guide', content: '# Heaps\n\nA "heap" is a tree.' });
  state = applyMutation(state, prepareMutation('update_file', { fileId: file.id, append: 'SECRET_NEW' }, state));
  const { output } = await executeRead('read_record', { type: 'file', id: file.id }, state, '');
  const text = JSON.stringify(output);
  assert.match(text, /earlierVersions/); assert.match(text, /SECRET_NEW/);
  assert.equal((text.match(/is a tree/g) || []).length, 1);
  const found = await executeRead('query_records', { type: 'file' }, state, '');
  assert.equal(found.output.total, 1);
  assert.match(openFileContext(state, file.id), /Heaps guide/);
  assert.equal(openFileContext(state, 'missing'), '');
});
test('versions are trimmed so a record always fits the database', () => {
  let file = make(empty(), { kind: 'document', title: 'Long', content: 'x' }).file;
  for (let i = 0; i < 30; i++) file = changeFile(file, { content: String(i % 10).repeat(60_000) }, 'user');
  assert.ok(JSON.stringify(file).length < 512_000); assert.ok(file.versions.length > 2);
  assert.throws(() => checkFileContent('x'.repeat(600_000)));
  assert.equal(normalizeStudioFiles([file, { id: 'bad' }, null]).length, 1);
});
test('questions that need numbers run where Python is; others may run on the server', () => {
  for (const yes of ['plot my sleep by week', 'what is the correlation between steps and sleep', 'simulate 1000 dice rolls']) assert.ok(needsCode(yes), yes);
  for (const no of ['hello', 'write me an essay on Rome', 'add a task to call mom']) assert.ok(!needsCode(no), no);
  assert.ok(needsCode('what does this say', [], { files: [{ kind: 'xlsx' }] }));
});
test('a database without file support still saves everything else, and says so', async () => {
  const saved = [];
  const sync = new RecordSync({ migrate: async () => 'records', readPreferences: async () => ({ state: {}, revision: 1, layout: 2 }), preferencesRevision: async () => 1, readRecords: async () => [], savePreferences: async (_s, r) => r + 1,
    saveRecords: async changes => { if (changes.some(c => c.collection === 'studioFiles')) throw new Error('Invalid record studioFiles f1');
      saved.push(...changes); return { saved: changes.map((c, i) => ({ collection: c.collection, id: c.id, revision: 1, seq: saved.length + i, deleted: false })), conflicts: [] }; } });
  await sync.load();
  const { state } = make({ ...empty(), tasks: [{ id: 't1', title: 'Call' }] }, { kind: 'document', title: 'Doc', content: 'Hi' });
  await assert.rejects(sync.save(state), /Files can't be saved/);
  assert.deepEqual(saved.map(c => c.id), ['t1']);
  await sync.save({ ...state, studioFiles: [], tasks: [...state.tasks, { id: 't2', title: 'More' }] });
  assert.deepEqual(saved.map(c => c.id), ['t1', 't2']);
});
test('the file tools are offered', () => { for (const n of ['create_file', 'update_file', 'delete_file']) assert.ok(BRAIN_TOOLS.some(t => t.function.name === n)); });

const asFile = sample => ({ id: 'x', createdAt: '2026-12-26T10:00:00Z', updatedAt: '2026-12-26T10:00:00Z', ...sample });
const unzip = async blob => JSZip.loadAsync(await blob.arrayBuffer());

test('a document is read into the blocks the screen, print and Word all draw', () => {
  const blocks = parseDocument(SAMPLES.document.content);
  assert.deepEqual([...new Set(blocks.map(b => b.t))].sort(), ['chart', 'code', 'diagram', 'heading', 'list', 'math', 'quote', 'rule', 'table', 'text'].sort());
  assert.equal(documentOutline(blocks)[0].text, 'Hash tables study guide');
});
test('everything on a slide stays on the slide, in every theme, even when it is packed', () => {
  const packed = `## A long heading that goes on for a while to see what happens\n\n${Array.from({ length: 16 }, (_, i) => `- Point ${i + 1} with enough words in it to need a second line on most slides, which is common`).join('\n')}`;
  for (const theme of Object.keys(DECK_THEMES)) for (const [i, slide] of parseSlides(`${SAMPLES.slides.content}\n\n---\n\n${packed}`).entries())
    for (const e of drawSlide(slide, deckTheme(theme), i, 7).elements) assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= STAGE.width + 1 && e.y + e.h <= STAGE.height + 1, `${theme}, slide ${i + 1}: ${JSON.stringify(e).slice(0, 160)}`);
});
test('Excel gets live formulas with their values, and no cents are rounded away', async () => {
  const { blob, name } = await buildExport(asFile(SAMPLES.sheet), 'xlsx'), zip = await unzip(blob);
  assert.equal(name, 'Fall semester budget.xlsx');
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string'), styles = await zip.file('xl/styles.xml').async('string');
  assert.match(sheet, /<f>B3-C3<\/f><v>-142\.5<\/v>/);
  const style = Number(/r="D3" s="(\d+)"/.exec(sheet)[1]), format = /numFmtId="(\d+)"/.exec(styles.split('<cellXfs')[1].split('<xf ')[style + 1])[1];
  assert.match(new RegExp(`numFmtId="${format}" formatCode="([^"]*)"`).exec(styles)[1], /0\.00/);
  assert.match(await zip.file('xl/workbook.xml').async('string'), /name="Income"/);
});
test('PowerPoint gets native charts, notes and no folder entries', async () => {
  const zip = await unzip((await buildExport(asFile(SAMPLES.slides), 'pptx')).blob), names = Object.keys(zip.files);
  assert.equal(names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, 6);
  assert.ok(names.some(n => /^ppt\/charts\/chart\d+\.xml$/.test(n)));
  assert.equal(names.filter(n => zip.files[n].dir).length, 0);
  assert.match(await zip.file('ppt/notesSlides/notesSlide2.xml').async('string'), /dictionary in Python/);
});
test('Word gets real headings, tables and equations', async () => {
  const content = SAMPLES.document.content.replace(/```(chart|mermaid)[\s\S]*?```/g, ''); // Pictures are drawn by the browser.
  const xml = await (await unzip((await buildExport(asFile({ ...SAMPLES.document, content }), 'docx')).blob)).file('word/document.xml').async('string');
  assert.match(xml, /w:val="Heading1"/); assert.match(xml, /<w:tbl>/);
  assert.equal(xml.match(/<m:oMath>/g).length, 3); assert.doesNotMatch(xml, /\\bmod/);
});
test('bringing back an earlier version keeps the one it replaces', () => {
  const file = { ...asFile({ kind: 'document', title: 'Essay', content: 'First', updatedBy: 'iris' }) }, at = m => new Date(Date.parse('2026-12-26T10:00:00Z') + m * 60_000);
  const typed = changeFile(changeFile(file, { content: 'Mine' }, 'you', undefined, at(1)), { content: 'Mine, longer' }, 'you', undefined, at(2));
  assert.deepEqual(typed.versions.map(v => v.content), ['First']);
  assert.deepEqual(changeFile(typed, { content: 'First' }, 'you', 'Went back to an earlier version', at(3)).versions.map(v => v.content), ['First', 'Mine, longer']);
});
test('a % heading shows its formulas as percentages, unless they already multiply by 100', () => {
  const [rows] = computeSheets(parseSheets('Done,All,Share %,Percent\n1,4,=A2/B2,=A2/B2*100'));
  assert.deepEqual([rows[1][2].text, rows[1][3].text], ['25%', '25']);
});

// The app's own Supabase transport over a real database, answering RPC errors the way PostgREST does.
const { supabaseLikeDatabase, owner } = await import('./helpers/supabaseDb.mjs');
const { pgTransport } = await import('./helpers/pgStore.mjs');
const { supabaseRecordTransport } = await load('/src/services/supabaseBrain.ts');
async function syncOver(options) {
  const { db, asUser } = await supabaseLikeDatabase(options);
  await asUser(owner);
  const pg = pgTransport(db);
  const { saveRecords } = supabaseRecordTransport(owner, { rpc: async (_name, { p_changes }) => {
    try { return { data: await pg.saveRecords(p_changes), error: null }; } catch (error) { return { data: null, error: { code: error.code, message: error.message } }; }
  } });
  const sync = new RecordSync({ ...pg, saveRecords });
  await pg.migrate();
  await sync.load();
  const stored = async () => (await db.query('select collection from public.brain_records where not deleted')).rows.map(r => r.collection);
  return { db, sync, stored };
}
test('a real database without the files update says that, never a size limit, and saves the rest', async () => {
  const { db, sync, stored } = await syncOver({ before: '202612260001' });
  try {
    const { state } = make({ ...empty(), noteFolders: [{ id: 'n1', name: 'School' }] }, { kind: 'slides', title: 'Deck', content: '# Deck' });
    await assert.rejects(sync.save(state), e => /Files can't be saved.*database is updated/.test(e.message) && !/large|limit/.test(e.message));
    assert.deepEqual(await stored(), ['noteFolders']);
    // Applying the newest update, which includes the files one, to that same database is all it takes.
    await db.exec('reset role');
    for (const name of ['202612300001_patterns.sql']) await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
    await db.exec('set role authenticated');
    const pg = pgTransport(db), after = new RecordSync(pg);
    await after.load(); await after.save(state);
    assert.deepEqual((await stored()).sort(), ['noteFolders', 'studioFiles']);
  } finally { await db.close(); }
});
test('one kind the database does not know does not hold back another it does', async () => {
  const { db, sync, stored } = await syncOver({ before: '202612300001' });
  try {
    const { state } = make(empty(), { kind: 'slides', title: 'Deck', content: '# Deck' });
    await assert.rejects(sync.save({ ...state, checkIns: [{ id: 'checkin-2026-12-30', date: '2026-12-30', factors: [], updatedAt: '2026-12-30T10:00:00Z' }] }), /^Error: Check-ins can't be saved/);
    assert.deepEqual(await stored(), ['studioFiles']);
  } finally { await db.close(); }
});
test('a file may be as long as storage takes', () => {
  const { parameters } = BRAIN_TOOLS.find(t => t.function.name === 'create_file').function;
  const args = size => JSON.stringify({ kind: 'slides', title: 'Long', content: 'x'.repeat(size) });
  assert.equal(parseToolArguments(args(200_000), parameters).content.length, 200_000);
  assert.throws(() => parseToolArguments(args(300_000), parameters), /at most 280000/);
});

const { parseToolArguments } = await load('/src/services/brainTools.ts');
const { queryOpenRouterWithTools } = await load('/src/services/openrouter.ts');
const { cutFileCall, joinFileText } = await load('/src/utils/fileDraft.ts');
const sse = (...events) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
test('a deck cut off by the output limit is continued, not started again', async () => {
  const real = globalThis.fetch, sent = [], drafts = [];
  const whole = JSON.stringify({ kind: 'slides', title: 'System design', content: '# System design\nSix steps\n\n---\n\n## Requirements\n- Ask who uses it\n- Agree on sc' });
  const replies = [
    sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'create_file', arguments: whole.slice(0, -2) } }] }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    sse({ choices: [{ delta: { content: '- Agree on scope\n\n---\n\n## Estimation\n- Requests per sec' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    sse({ choices: [{ delta: { content: '- Requests per second' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
  ];
  globalThis.fetch = async (_url, init) => { sent.push(JSON.parse(init.body)); return replies.shift(); };
  try {
    const result = await queryOpenRouterWithTools([{ role: 'user', content: 'make a deck' }], BRAIN_TOOLS.filter(t => t.function.name === 'create_file'), 'key', 'test/model', undefined, 'auto', undefined,
      { onText() {}, onToolCall: call => drafts.push(draftFromCall(call.id, call.function.name, call.function.arguments, () => undefined)?.content) });
    assert.equal(sent.length, 3);
    assert.equal(result.toolCalls.length, 1);
    const { file } = make(empty(), JSON.parse(result.toolCalls[0].function.arguments));
    assert.equal(file.content, '# System design\nSix steps\n\n---\n\n## Requirements\n- Ask who uses it\n- Agree on scope\n\n---\n\n## Estimation\n- Requests per second');
    assert.equal(parseSlides(file.content).length, 3);
    assert.equal(drafts.at(-1), file.content);
    assert.equal(sent[1].tool_choice, 'none');
    assert.equal(result.usage.outputTokens, 15);
  } finally { globalThis.fetch = real; }
});
test('only an unfinished file is continued, and repeated lines are dropped', () => {
  const call = (name, args) => ({ id: 'a', type: 'function', function: { name, arguments: args } });
  assert.equal(cutFileCall([call('create_file', '{"kind":"slides","title":"A","content":"x"}')]), null);
  assert.equal(cutFileCall([call('create_task', '{"title":"A')]), null);
  assert.equal(cutFileCall([call('create_file', '{"kind":"slides","ti')]), null);
  assert.equal(joinFileText('- One\n- The second point here\n', '- The second point here\n- Three'), '- One\n- The second point here\n- Three');
  assert.equal(joinFileText('            </div>\n', '            </div>\n</main>'), '            </div>\n            </div>\n</main>');
});
