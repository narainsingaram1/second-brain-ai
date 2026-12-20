import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { turnContext, userText, userParts } from './helpers/promptLayout.mjs';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: "/tmp/synapse-agent-test-cache", configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const { AutonomousBrainAgent } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
const { executeRead, prepareMutation, validate, parseToolArguments, BRAIN_TOOLS, applyMutation } = await server.ssrLoadModule('/src/services/brainTools.ts');
const { records, chunks, searchRecords } = await server.ssrLoadModule('/src/services/brainRetrieval.ts');
const { normalizeTask } = await server.ssrLoadModule('/src/utils/taskState.ts');
const state = () => ({ userId: 'test', tasks: Array.from({ length: 105 }, (_, i) => ({ id: `task-${String(i).padStart(3, '0')}`, title: `Assignment ${i}`, dueDate: i === 104 ? '2026-11-02' : '2026-10-29', priority: 'medium', section: 'Academic', status: i === 100 ? 'completed' : 'not_started', completed: i === 100 })),
  goals: [], habits: [], journalEntries: [], knowledgeItems: [], sections: ['Academic'], subsections: { Academic: ['General'] }, noteFolders: [], chatHistory: [], openRouterKey: 'test-key', selectedModel: 'test-model', theme: 'light' });
const call = (name, args, id = crypto.randomUUID()) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const response = (content, tool_calls) => ({ choices: [{ finish_reason: tool_calls ? 'tool_calls' : 'stop', message: { content, tool_calls } }] });
function mockProvider(responses, requests) {
  globalThis.fetch = async (url, opts) => {
    assert.match(url, /chat\/completions$/);
    requests.push(JSON.parse(opts.body));
    const next = responses.shift();
    if (next instanceof Error) throw next;
    assert.ok(next, 'Unexpected additional provider call');
    return Response.json(next);
  };
}

test('exact task queries cover every page and count, including tasks beyond old sample', async () => {
  const s = state(); let offset = 0; const ids = [];
  do {
    const { output } = await executeRead('query_records', { type: 'task', status: 'pending', dateFrom: '2026-10-28', dateTo: '2026-11-04', offset }, s, '');
    assert.equal(output.total, 104);
    ids.push(...output.records.map(r => r.id)); offset = output.nextOffset;
  } while (offset !== null);
  assert.equal(new Set(ids).size, 104); assert.ok(ids.includes('task-104'));
  const { output } = await executeRead('query_records', { type: 'task', status: 'completed', countOnly: true }, s, '');
  assert.equal(output.total, 1); assert.equal(output.records.length, 0);
});

test('long notes retain tail passages and exact offsets for full reads', async () => {
  const s = state(); s.knowledgeItems = [{ id: 'long', subject: 'Research', title: 'Research', content: 'ordinary context '.repeat(3000) + 'TAIL_NEEDLE', summary: '', startDate: '2026-10-01', endDate: '2026-10-01', status: 'Draft' }];
  const record = records(s, 'knowledge')[0]; const passages = chunks(record);
  assert.ok(passages.some(p => p.snippet.includes('TAIL_NEEDLE')));
  let text = '', offset = 0;
  do { const { output } = await executeRead('read_record', { type: 'knowledge', id: 'long', offset }, s, ''); text += output.content; offset = output.nextOffset; } while (offset !== null);
  assert.equal(text, record.text);
  globalThis.fetch = async () => new Response('', { status: 503 });
  const result = await searchRecords(s, 'TAIL_NEEDLE', 'knowledge', 0, 'test');
  assert.equal(result.mode, 'keyword'); assert.match(result.warning, /keyword/); assert.ok(result.results.some(r => r.snippet.includes('TAIL_NEEDLE')));
  s.knowledgeItems = []; assert.equal((await searchRecords(s, 'TAIL_NEEDLE', 'knowledge', 0, 'test')).total, 0);
});

test('validation rejects malformed arguments, impossible dates, unknown IDs and folders', () => {
  const schema = BRAIN_TOOLS.find(t => t.function.name === 'update_task').function.parameters;
  assert.throws(() => validate({ taskId: 'task-1', status: 'oops' }, schema));
  assert.throws(() => validate({ taskId: 'task-1', unexpected: true }, schema));
  assert.throws(() => prepareMutation('update_task', { taskId: 'missing', status: 'completed' }, state()));
  assert.throws(() => prepareMutation('update_task', { taskId: 'task-001', newDueDate: '2026-02-30' }, state()), /Invalid calendar/);
  assert.throws(() => prepareMutation('create_note', { title: 'x', content: 'x', folderId: 'unknown' }, state()));
});

test('undated tasks remain undated through normalization and persistence normalization', () => {
  const mutation = prepareMutation('create_task', { title: 'Read', section: 'Academic', priority: 'medium' }, state());
  assert.equal(mutation.record.dueDate, ''); assert.equal(normalizeTask(mutation.record).dueDate, '');
});

test('tool loop retrieves exact data, executes multiple writes, and observes saved results', async () => {
  const s = state(), requests = [], saved = [];
  mockProvider([
    response(null, [call('query_records', { type: 'task', dateFrom: '2026-11-02' })]),
    response(null, [call('update_task', { taskId: 'task-104', newDueDate: '2026-11-06' }), call('create_note', { title: 'Plan', content: 'Prepare the assignment.' })]),
    response(null, [call('read_record', { type: 'task', id: 'task-104' })]),
    response('Moved the assignment and saved your plan. [task:task-104]'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('Review and move it to Friday; save a plan.', s, undefined, undefined, { commit: async m => saved.push(m) });
  assert.equal(result.status, 'complete'); assert.equal(saved.length, 2); assert.equal(result.actions.length, 2);
  assert.equal(requests[0].model, 'test-model');
  assert.equal(JSON.parse(requests[2].messages.find(m => m.role === 'tool' && JSON.parse(m.content).saved).content).saved, true);
  const lastRead = requests[3].messages.filter(m => m.role === 'tool').at(-1);
  assert.match(JSON.parse(lastRead.content).content, /2026-11-06/);
  assert.equal(s.tasks.at(-1).dueDate, '2026-11-02', 'input state stays immutable');
});

test('follow-ups receive prior conversation and exact source references', async () => {
  const s = state(), requests = [];
  s.chatHistory = [{ id: 'u', role: 'user', content: 'What is due?', timestamp: '1' }, { id: 'a', role: 'assistant', content: 'Your assignment.', timestamp: '2', sources: [{ id: 'task-104', type: 'task', title: 'Assignment 104' }] }];
  mockProvider([response('Start with that assignment.')], requests);
  await AutonomousBrainAgent.execute('Which should I start?', s);
  // Referenced records are listed once in the per-turn context; the transcript itself stays free of IDs.
  assert.match(turnContext(requests[0]), /Records referenced recently[\s\S]*Assignment 104 \[task:task-104\]/);
  assert.ok(requests[0].messages.some(m => m.role === 'assistant' && m.content === 'Your assignment.'));
  assert.equal(requests[0].messages.filter(m => userText(m) === 'Which should I start?').length, 1);
});

test('prompt carries a live snapshot and strips internal IDs from the transcript', async () => {
  const s = state(), requests = [];
  s.habits = [{ id: 'h1', name: 'Read', frequency: 'daily', streak: 3, bestStreak: 5, history: {} }];
  s.chatHistory = [
    { id: 'u-old', role: 'user', content: 'Hi', timestamp: '1' },
    { id: 'a-old', role: 'assistant', content: 'Start with Assignment 3 [task:task-003] today.', timestamp: '2', sources: [{ id: 'task-003', type: 'task', title: 'Assignment 3' }] },
  ];
  mockProvider([response('Hey! Your week looks busy.')], requests);
  const result = await AutonomousBrainAgent.execute('How is my week looking?', s);
  assert.equal(result.queryAnswer, 'Hey! Your week looks busy.');
  assert.doesNotMatch(requests[0].messages[0].content, /## Current context/, 'The system message stays the same every turn');
  const system = turnContext(requests[0]);
  assert.match(system, /## Current context/);
  assert.match(system, /Read — not yet today, 3-day streak \[habit:h1\]/);
  assert.match(system, /Open tasks: \d+ total/);
  const transcript = requests[0].messages.slice(1, -1);
  assert.ok(transcript.every(m => !/User message ID|Source references|\[task:/.test(m.content)));
  assert.ok(transcript.some(m => m.content === 'Start with Assignment 3 today.'));
  assert.equal(requests[0].temperature, 0.7);
});

test('a reply cut off at the length limit is returned instead of discarded', async () => {
  const requests = [];
  mockProvider([{ choices: [{ finish_reason: 'length', message: { content: 'Here is a long plan' } }] }], requests);
  const result = await AutonomousBrainAgent.execute('Plan my semester', state());
  assert.equal(result.status, 'complete'); assert.match(result.queryAnswer, /^Here is a long plan[\s\S]*cut off/);
});

test('duplicate successful tool calls do not duplicate writes', async () => {
  const requests = [], saved = [], args = { title: 'Note', content: 'Body' };
  mockProvider([response(null, [call('create_note', args), call('create_note', args)]), response('Saved.')], requests);
  const result = await AutonomousBrainAgent.execute('Save this note', state(), undefined, undefined, { commit: async m => saved.push(m) });
  assert.equal(saved.length, 1); assert.equal(result.actions.length, 1);
});

test('follow-up task rename preserves the existing record and task count', async () => {
  const s = state(), requests = [], saved = [];
  const original = { ...s.tasks[0], title: 'Interview for Summer 2027 Internship Program – Software Engineering Intern',
    dueDate: '2026-11-08', priority: 'high', subtasks: [{ id: 'prep', title: 'Prepare', completed: true }] };
  s.tasks[0] = original;
  s.chatHistory = [
    { id: 'u', role: 'user', content: 'The company is Dow Jones. Put this interview in tasks.', timestamp: '1' },
    { id: 'a', role: 'assistant', content: `Created ${original.title}.`, timestamp: '2', sources: [{ id: original.id, type: 'task', title: original.title }] },
  ];
  mockProvider([
    response(null, [call('update_task', { taskId: original.id, newTitle: 'Dow Jones Interview' })]),
    response('Renamed the task to Dow Jones Interview.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('okay make the title shorter and needs to have Dow Jones thats the company', s, undefined, undefined, { commit: async m => saved.push(m) });
  assert.equal(result.status, 'complete'); assert.equal(saved.length, 1);
  assert.equal(saved[0].action, 'update_task');
  assert.deepEqual(saved[0].expected, original);
  const updated = applyMutation(s, saved[0]);
  assert.equal(updated.tasks.length, s.tasks.length);
  assert.deepEqual(updated.tasks.find(t => t.id === original.id), { ...original, title: 'Dow Jones Interview' });
  assert.equal(s.tasks[0].title, original.title);
  assert.ok(turnContext(requests[0]).includes(`[task:${original.id}]`));
});

test('task renames validate titles and can combine with status and date edits', () => {
  const s = state();
  const schema = BRAIN_TOOLS.find(t => t.function.name === 'update_task').function.parameters;
  const args = { taskId: 'task-001', newTitle: '  Dow Jones Interview  ', status: 'completed', newDueDate: '2026-11-08' };
  validate(args, schema);
  const mutation = prepareMutation('update_task', args, s);
  assert.equal(mutation.record.title, 'Dow Jones Interview');
  assert.equal(mutation.record.status, 'completed'); assert.equal(mutation.record.completed, true);
  assert.equal(mutation.record.dueDate, '2026-11-08');
  assert.throws(() => prepareMutation('update_task', { taskId: 'task-001', newTitle: ' ' }, s), /nonempty/);
  assert.throws(() => prepareMutation('update_task', { taskId: 'task-001' }, s), /Supply/);
});

test('failed persistence is returned to model and never counted as saved', async () => {
  const requests = [];
  mockProvider([response(null, [call('update_task', { taskId: 'task-001', status: 'completed' })]), response('The write failed.')], requests);
  const result = await AutonomousBrainAgent.execute('Complete assignment', state(), undefined, undefined, { commit: async () => { throw new Error('Disk full'); } });
  assert.equal(result.actions.length, 0);
  const tool = requests[1].messages.find(m => m.role === 'tool'); assert.deepEqual(JSON.parse(tool.content), { error: 'Disk full', saved: false });
});

test('provider failure after one write reports partial completion without offline fallback', async () => {
  const requests = [];
  mockProvider([response(null, [call('update_task', { taskId: 'task-001', status: 'completed' })]), new Error('Provider offline')], requests);
  const result = await AutonomousBrainAgent.execute('Finish assignment', state(), undefined, undefined, { commit: async () => {} });
  assert.equal(result.status, 'error'); assert.equal(result.actions.length, 1); assert.match(result.queryAnswer, /already saved/); assert.match(result.queryAnswer, /Provider offline/);
  assert.doesNotMatch(result.queryAnswer, /Thought Captured/);
});

test('missing key and cancellation do not fabricate answers or changes', async () => {
  const s = state(); s.openRouterKey = '';
  assert.equal((await AutonomousBrainAgent.execute('Hi', s)).status, 'error');
  const controller = new AbortController(); controller.abort();
  const result = await AutonomousBrainAgent.execute('Hi', state(), undefined, undefined, { signal: controller.signal });
  assert.equal(result.status, 'cancelled'); assert.equal(result.actions.length, 0);
});

test('live mutation application preserves unrelated collections and task completion invariant', () => {
  const s = state(); const m = prepareMutation('update_task', { taskId: 'task-001', status: 'completed' }, s);
  const next = applyMutation(s, m); assert.equal(next.tasks[1].completed, true); assert.equal(next.tasks[1].status, 'completed'); assert.equal(next.knowledgeItems, s.knowledgeItems);
});

test('semantic search batches all long-note passages and surfaces paraphrases', async () => {
  const s = state(); s.knowledgeItems = Array.from({ length: 38 }, (_, i) => ({ id: `note-${i}`, subject: 'Project', content: i === 37 ? 'The launch was postponed because the supplier missed a shipment.' : 'Regular status meeting.', summary: '', startDate: '2026-10-01', endDate: '2026-10-01', status: 'Draft' }));
  const inputs = [];
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body); inputs.push(body.input);
    return Response.json({ data: body.input.map((text, index) => ({ index, embedding: text.includes('postponed') || text.includes('delayed') ? [1, 0] : [0, 1] })) });
  };
  const result = await searchRecords(s, 'Why was delivery delayed?', 'knowledge', 0, 'test');
  assert.equal(result.mode, 'hybrid'); assert.equal(result.results[0].id, 'note-37');
  assert.ok(inputs.some(batch => batch.length === 32)); assert.equal(inputs.flat().length, 39);
});

test('assistant can page back through older conversation rather than guessing', async () => {
  const s = state(); s.chatHistory = Array.from({ length: 30 }, (_, i) => ({ id: String(i), role: i % 2 ? 'assistant' : 'user', content: `Turn ${i}`, timestamp: '' }));
  const { output } = await executeRead('recall_conversation', { offset: 12 }, s, '');
  assert.equal(JSON.parse(output.content).content, 'Turn 12'); assert.equal(output.nextOffset, 13); assert.equal(output.total, 30);
});

test('repeated reads stop exploration and synthesize an answer with tools disabled', async () => {
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    return Response.json(body.tool_choice === 'none'
      ? response('I found 105 tasks. I have their count, but not their descriptions, so I cannot explain each task yet.')
      : response(null, [call('query_records', { type: 'task', countOnly: true })]));
  };
  const result = await AutonomousBrainAgent.execute('Explain all my tasks', state());
  assert.equal(requests.length, 4); assert.equal(requests.at(-1).tool_choice, 'none');
  assert.equal(result.status, 'partial'); assert.match(result.queryAnswer, /105 tasks/);
  assert.doesNotMatch(result.queryAnswer, /Execution limit reached/); assert.equal(result.actions.length, 0);
});

test('tool boundary recovers from malformed JSON and rejects unknown tool calls', async () => {
  const requests = [];
  mockProvider([response(null, [{ id: 'bad', type: 'function', function: { name: 'update_task', arguments: '{broken' } }, call('delete_everything', {})]), response('Please clarify.')], requests);
  const result = await AutonomousBrainAgent.execute('Hello', state());
  const errors = requests[1].messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
  assert.equal(errors.length, 2); assert.ok(errors.every(e => e.error && e.saved === false)); assert.equal(result.actions.length, 0);
});

test('canonical storage failures propagate and the save queue recovers', async () => {
  const { persistBrainState } = await server.ssrLoadModule('/src/services/storage.ts');
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = { setItem() { throw new Error('Quota exceeded'); } };
  const originalWarn = console.warn, originalError = console.error;
  console.warn = () => {}; console.error = () => {};
  try {
    await assert.rejects(persistBrainState(state()), /Could not save changes/);
    const saved = new Map();
    globalThis.localStorage = { setItem(key, value) { saved.set(key, value); } };
    await persistBrainState(state());
    // Without IndexedDB, exactly one fallback copy is written for the account.
    assert.equal(JSON.parse(saved.get('synapse_user_data_test')).tasks.length, 105);
    assert.deepEqual([...saved.keys()].filter(k => k !== 'synapse_openrouter_key'), ['synapse_user_data_test']);
  } finally { globalThis.localStorage = previousStorage; console.warn = originalWarn; console.error = originalError; }
});

test('reloading a saved workspace preserves intentionally empty sections and folders', async () => {
  const { loadInitialState } = await server.ssrLoadModule('/src/services/storage.ts');
  const previousStorage = globalThis.localStorage;
  const saved = { ...state(), sections: [], subsections: {}, noteFolders: [], taskAppearance: { accent: 'teal', icons: { '["Work",null]': 'Rocket' }, subsections: { '["Work","General"]': { accent: 'blue', visual: 'book' } } } };
  globalThis.localStorage = { getItem(key) { return key === 'synapse_second_brain_state' ? JSON.stringify(saved) : null; } };
  try {
    const reloaded = await loadInitialState('test');
    assert.deepEqual(reloaded.taskAppearance, saved.taskAppearance);
    assert.deepEqual(reloaded.sections, []);
    assert.deepEqual(reloaded.noteFolders, []);
    assert.equal(reloaded.tasks.length, saved.tasks.length);
  } finally { globalThis.localStorage = previousStorage; }
});

test('neural passage cache reuses unchanged content, refreshes edits and never returns deletions', async () => {
  const previousIDB = globalThis.indexedDB;
  const store = new Map();
  const db = { createObjectStore() {}, transaction() {
    const tx = { objectStore() { return {
      get(key) { const request = {}; queueMicrotask(() => { request.result = store.get(key); request.onsuccess?.(); }); return request; },
      put(value, key) { store.set(key, value); queueMicrotask(() => tx.oncomplete?.()); },
    }; } }; return tx;
  } };
  globalThis.indexedDB = { open() { const request = { result: db }; queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.(); }); return request; } };
  const isolated = await createServer({ cacheDir: "/tmp/synapse-agent-test-cache", configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  try {
    const { searchRecords: search } = await isolated.ssrLoadModule('/src/services/brainRetrieval.ts');
    const s = state(); s.knowledgeItems = [{ id: 'cached', subject: 'Research', content: 'Original passage', summary: '', startDate: '2026-10-01', endDate: '2026-10-01', status: 'Draft' }];
    const inputs = [];
    globalThis.fetch = async (_url, opts) => {
      const { input } = JSON.parse(opts.body); inputs.push(input);
      return Response.json({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) });
    };
    await search(s, 'Research', 'knowledge', 0, 'test');
    assert.equal(inputs.length, 2);
    inputs.length = 0;
    await search(s, 'Research', 'knowledge', 0, 'test');
    assert.deepEqual(inputs, [], 'Warm repeated searches reuse both passage and question vectors');
    await search(s, 'Original findings', 'knowledge', 0, 'test');
    assert.deepEqual(inputs, [['Original findings']], 'A new question embeds only the question');
    s.knowledgeItems[0].content = 'Revised passage'; inputs.length = 0;
    const changed = await search(s, 'Research', 'knowledge', 0, 'test');
    assert.equal(inputs.length, 1, 'Only the edited passage is re-embedded'); assert.match(changed.results[0].snippet, /Revised passage/);
    s.knowledgeItems = []; inputs.length = 0;
    assert.equal((await search(s, 'Research', 'knowledge', 0, 'test')).total, 0);
    assert.equal(inputs.length, 0);
  } finally { globalThis.indexedDB = previousIDB; await isolated.close(); }
});

test('cancellation after a durable write retains and reports the saved action', async () => {
  const requests = [], controller = new AbortController();
  mockProvider([response(null, [call('update_task', { taskId: 'task-001', status: 'completed' })])], requests);
  const result = await AutonomousBrainAgent.execute('Complete assignment', state(), undefined, undefined, { signal: controller.signal, commit: async () => controller.abort() });
  assert.equal(result.status, 'cancelled'); assert.equal(result.actions.length, 1); assert.match(result.queryAnswer, /already saved/);
});

test('general conversation is answered without unnecessary retrieval or mutations', async () => {
  const requests = [];
  mockProvider([response('We can work through that together. What is the main obstacle?')], requests);
  const result = await AutonomousBrainAgent.execute('I need help thinking through an idea', state());
  assert.equal(result.status, 'complete'); assert.equal(result.actions.length, 0); assert.equal(result.citations.length, 0); assert.equal(requests.length, 1);
});

test('long prior messages and source lists remain accessible through bounded recall', async () => {
  const s = state(); s.chatHistory = [{ id: 'long-chat', role: 'assistant', content: 'long discussion '.repeat(5000), timestamp: '', sources: Array.from({ length: 150 }, (_, i) => ({ id: `source-${i}`, type: 'knowledge', title: `Reference ${i}` })) }];
  let text = '', characterOffset = 0;
  do {
    const { output } = await executeRead('recall_conversation', { offset: 0, characterOffset }, s, '');
    assert.ok(output.content.length <= 12000); text += output.content; characterOffset = output.nextCharacterOffset;
  } while (characterOffset !== null);
  assert.deepEqual(JSON.parse(text), s.chatHistory[0]);
});

test('a seven-task review retrieves details in one batch and then answers', async () => {
  const s = state(); s.tasks = s.tasks.slice(0, 7).map((task, index) => ({ ...task, description: `Deliverable ${index}`, subtasks: [{ id: `sub-${index}`, title: 'Prepare materials', completed: false }] }));
  const requests = [];
  mockProvider([
    response(null, [call('query_records', { type: 'task', status: 'pending' })]),
    response(null, [call('read_records', { type: 'task', ids: s.tasks.map(t => t.id) })]),
    response('Here are all seven tasks and their preparation steps.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('Explain all the tasks I need to do', s);
  assert.equal(result.status, 'complete'); assert.equal(requests.length, 3); assert.equal(result.citations.length, 7);
  const batch = JSON.parse(requests[2].messages.filter(m => m.role === 'tool').at(-1).content);
  assert.equal(batch.records.length, 7); assert.ok(batch.records.every(r => r.content.includes('Prepare materials')));
});

test('batch reads validate bounds and expose continuation for long records', async () => {
  const schema = BRAIN_TOOLS.find(t => t.function.name === 'read_records').function.parameters;
  assert.throws(() => validate({ type: 'task', ids: [] }, schema));
  assert.throws(() => validate({ type: 'task', ids: Array(11).fill('task-001') }, schema));
  const s = state(); s.tasks[0].description = 'Detailed requirements '.repeat(500);
  const { output, sources } = await executeRead('read_records', { type: 'task', ids: ['task-000', 'missing'] }, s, '');
  assert.equal(output.records[0].nextOffset, 4000); assert.equal(output.records[0].content.length, 4000);
  assert.equal(output.records[1].error, 'Record not found'); assert.equal(sources.length, 1);
});

test('legitimate pagination makes progress instead of triggering the repetition detector', async () => {
  const requests = [];
  mockProvider([
    response(null, [call('query_records', { type: 'task', offset: 0 })]),
    response(null, [call('query_records', { type: 'task', offset: 40 })]),
    response(null, [call('query_records', { type: 'task', offset: 80 })]),
    response('I reviewed all 105 task summaries.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('List my tasks', state());
  assert.equal(result.status, 'complete'); assert.equal(result.citations.length, 105);
  assert.ok(requests.every(r => r.tool_choice === 'auto'));
});

test('repeated tool errors produce a final explanation instead of exhausting 48 rounds', async () => {
  const requests = [];
  mockProvider([
    response(null, [call('read_record', { type: 'task', id: 'missing' })]),
    response(null, [call('read_record', { type: 'task', id: 'missing' })]),
    response('That task could not be found. No records were changed.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('Explain that task', state());
  assert.equal(result.status, 'partial'); assert.equal(requests.at(-1).tool_choice, 'none'); assert.equal(result.actions.length, 0);
});

test('read caches are invalidated after a successful mutation', async () => {
  const requests = [];
  mockProvider([
    response(null, [call('read_record', { type: 'task', id: 'task-001' })]),
    response(null, [call('update_task', { taskId: 'task-001', status: 'completed' })]),
    response(null, [call('read_record', { type: 'task', id: 'task-001' })]),
    response('The task is now completed.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('Complete and verify the task', state(), undefined, undefined, { commit: async () => {} });
  assert.equal(result.status, 'complete'); assert.equal(result.actions.length, 1);
  const resultAfterWrite = JSON.parse(requests[3].messages.filter(m => m.role === 'tool').at(-1).content);
  assert.equal(JSON.parse(resultAfterWrite.content).status, 'completed');
});

test('a changing long-running review reserves its last round to answer', async () => {
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    return Response.json(body.tool_choice === 'none'
      ? response('I reviewed 47 records; the remaining records have not yet been inspected.')
      : response(null, [call('read_record', { type: 'task', id: `task-${String(requests.length - 1).padStart(3, '0')}` })]));
  };
  const result = await AutonomousBrainAgent.execute('Review everything', state());
  assert.equal(requests.length, 48); assert.equal(requests.at(-1).tool_choice, 'none');
  assert.equal(result.status, 'partial'); assert.equal(result.citations.length, 47); assert.match(result.queryAnswer, /remaining/);
});

test('providers that ignore disabled tools cannot start another execution loop', async () => {
  let count = 0;
  globalThis.fetch = async () => { count++; return Response.json(response(null, [call('query_records', { type: 'task', countOnly: true })])); };
  const result = await AutonomousBrainAgent.execute('Review tasks', state());
  // Three rounds, the forced answer, one plain retry without tools; then an honest partial reply, never another loop.
  assert.equal(count, 5); assert.equal(result.status, 'partial'); assert.match(result.queryAnswer, /didn't write a summary/);
});

test('equivalent read arguments cannot evade progress checks by changing key order or defaults', async () => {
  const requests = [];
  mockProvider([
    response(null, [call('query_records', { type: 'task', status: 'pending' })]),
    response(null, [call('query_records', { status: 'pending', type: 'task', offset: 0 })]),
    response(null, [call('query_records', { countOnly: false, offset: 0, type: 'task', status: 'pending' })]),
    response('Here is what the retrieved task summaries show.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('Explain my tasks', state());
  assert.equal(result.status, 'partial'); assert.equal(requests.at(-1).tool_choice, 'none');
});

test('final synthesis never replays successful writes', async () => {
  const requests = [], writes = [], args = { title: 'Plan', content: 'Prepare the presentation.' };
  mockProvider([
    response(null, [call('create_note', args)]),
    response(null, [call('create_note', args)]),
    response(null, [call('create_note', args)]),
    response('Your plan is saved.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('Save my plan', state(), undefined, undefined, { commit: async mutation => writes.push(mutation) });
  assert.equal(writes.length, 1); assert.equal(result.actions.length, 1); assert.equal(requests.at(-1).tool_choice, 'none');
});

test('provider pagination variants retrieve tasks instead of failing integer validation', async () => {
  for (const offset of ['0', null, '', '0.0', 0]) {
    const s = state(); s.tasks = s.tasks.slice(0, 7);
    const requests = [];
    mockProvider([
      response(null, [call('query_records', { type: 'task', status: 'pending', offset, dateFrom: null, dateTo: null, section: null, text: null, countOnly: 'false' })]),
      response('Here are your seven pending tasks.'),
    ], requests);
    const result = await AutonomousBrainAgent.execute('Explain all my tasks due soon', s);
    const toolResult = JSON.parse(requests[1].messages.find(m => m.role === 'tool').content);
    assert.equal(toolResult.error, undefined, `offset ${JSON.stringify(offset)} should not fail`);
    assert.equal(toolResult.records.length, 7);
    assert.equal(result.status, 'complete'); assert.equal(result.citations.length, 7);
  }
});

test('all read cursors accept unambiguous numeric strings and absent optional values', () => {
  for (const name of ['query_records', 'read_record', 'search_records', 'recall_conversation']) {
    const schema = BRAIN_TOOLS.find(t => t.function.name === name).function.parameters;
    const base = name === 'query_records' ? { type: 'task' } : name === 'read_record' ? { type: 'task', id: 'task-001' } : name === 'search_records' ? { query: 'coursework' } : {};
    assert.equal(parseToolArguments(JSON.stringify({ ...base, offset: '40' }), schema).offset, 40);
    assert.equal(parseToolArguments(JSON.stringify({ ...base, offset: null }), schema).offset, undefined);
    for (const offset of [-1, '-1', 1.5, '1.5', true, 'NaN', 'Infinity', '1,000', 'next', {}, '9007199254740993', '9007199254740990.5']) {
      assert.throws(() => parseToolArguments(JSON.stringify({ ...base, offset }), schema), `${name} should reject ${JSON.stringify(offset)}`);
    }
  }
});

test('provider normalization preserves required fields, unknown-field rejection and mutation safety', () => {
  const query = BRAIN_TOOLS.find(t => t.function.name === 'query_records').function.parameters;
  const update = BRAIN_TOOLS.find(t => t.function.name === 'update_task').function.parameters;
  assert.deepEqual(parseToolArguments(JSON.stringify({ type: 'task', offset: '0', countOnly: 'false', section: null }), query), { type: 'task', offset: 0, countOnly: false });
  assert.deepEqual(parseToolArguments(JSON.stringify({ taskId: '001', status: null, newDueDate: '2026-11-02' }), update), { taskId: '001', newDueDate: '2026-11-02' });
  assert.throws(() => parseToolArguments(JSON.stringify({ type: null }), query));
  assert.throws(() => parseToolArguments(JSON.stringify({ type: 'task', unknown: null }), query));
  assert.throws(() => parseToolArguments(JSON.stringify({ taskId: 1, status: 'completed' }), update));
  assert.throws(() => parseToolArguments(JSON.stringify({ taskId: null, status: 'completed' }), update));
  assert.throws(() => parseToolArguments(JSON.stringify({ taskId: 'task-001', status: 'finished' }), update));
});

test('archived conversations stay within the cloud size budget, newest first', async () => {
  const { boundConversations, MAX_ARCHIVED_CONVERSATIONS, ARCHIVE_CHAR_BUDGET } = await server.ssrLoadModule('/src/utils/conversationBudget.ts');
  const thread = (i, size) => ({ id: `c${i}`, title: `Chat ${i}`, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    messages: [{ id: `m${i}`, role: 'user', content: 'x'.repeat(size), timestamp: '1', sources: Array.from({ length: 60 }, (_, j) => ({ id: `t${j}`, type: 'task', title: 'T' })) }] });
  const many = Array.from({ length: 80 }, (_, i) => thread(i, 100));
  const bounded = boundConversations(many);
  assert.equal(bounded.length, MAX_ARCHIVED_CONVERSATIONS); assert.equal(bounded[0].id, 'c79');
  assert.ok(bounded.every(t => t.messages.every(m => m.sources.length <= 40)));
  const big = boundConversations(Array.from({ length: 10 }, (_, i) => thread(i, 200000)));
  assert.ok(JSON.stringify(big).length <= ARCHIVE_CHAR_BUDGET); assert.equal(big[0].id, 'c9');
  const small = [thread(1, 10)]; small[0].messages[0].sources = [];
  assert.equal(boundConversations(small), small, 'unchanged input keeps identity');
  const huge = boundConversations([{ ...thread(1, 0), messages: Array.from({ length: 20 }, (_, i) => ({ id: `h${i}`, role: 'user', content: 'y'.repeat(100000), timestamp: '1' })) }]);
  assert.equal(huge.length, 1); assert.equal(huge[0].messages.at(-1).id, 'h19'); assert.ok(JSON.stringify(huge).length <= ARCHIVE_CHAR_BUDGET + 1000);
});

test('streamed replies reassemble text and fragmented tool calls', async () => {
  const { readCompletionStream } = await server.ssrLoadModule('/src/services/openrouter.ts');
  const events = [
    ': OPENROUTER PROCESSING',
    'data: {"choices":[{"delta":{"content":"Let me "}}]}',
    'data: {"choices":[{"delta":{"content":"check."}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"query_records","arguments":"{\\"type\\":"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"task\\"}"}}]},"finish_reason":"tool_calls"}]}',
    'data: [DONE]', '',
  ].join('\n');
  // Split mid-line to exercise buffering across network chunks.
  const bytes = new TextEncoder().encode(events);
  const body = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 57)); c.enqueue(bytes.slice(57)); c.close(); } });
  const seen = [];
  const data = await readCompletionStream(body, t => seen.push(t));
  assert.deepEqual(seen, ['Let me ', 'Let me check.']);
  const message = data.choices[0].message;
  assert.equal(data.choices[0].finish_reason, 'tool_calls');
  assert.equal(message.tool_calls[0].function.name, 'query_records');
  assert.deepEqual(JSON.parse(message.tool_calls[0].function.arguments), { type: 'task' });
  const failing = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"error":{"message":"overloaded"}}\n')); c.close(); } });
  await assert.rejects(readCompletionStream(failing, () => {}), /overloaded/);
});

test('the agent streams its answer and clears preamble text before tool calls', async () => {
  const sse = (...events) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const replies = [
    sse({ choices: [{ delta: { content: 'Checking…' } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, id: 'q1', function: { name: 'query_records', arguments: JSON.stringify({ type: 'task', countOnly: true }) } }] }, finish_reason: 'tool_calls' }] }),
    sse({ choices: [{ delta: { content: 'You have ' } }] }, { choices: [{ delta: { content: '105 tasks.' }, finish_reason: 'stop' }] }),
  ];
  const bodies = [];
  globalThis.fetch = async (_url, opts) => { bodies.push(JSON.parse(opts.body)); return replies.shift(); };
  const texts = [];
  const result = await AutonomousBrainAgent.execute('How many tasks?', state(), 'k', 'm', { onText: t => texts.push(t) });
  assert.equal(result.queryAnswer, 'You have 105 tasks.');
  assert.deepEqual(texts, ['Checking…', '', 'You have ', 'You have 105 tasks.']);
  assert.ok(bodies.every(b => b.stream === true));
});

test('search UI results come from the shared hybrid index, one per record', async () => {
  const { vectorVault } = await server.ssrLoadModule('/src/services/vectorVault.ts');
  globalThis.fetch = async () => new Response('', { status: 503 });
  const s = state();
  s.knowledgeItems = [{ id: 'graphs', subject: 'Graphs', title: 'Graph algorithms', content: '# Dijkstra\n\n' + 'Shortest path with a priority queue. '.repeat(80) + '\n\n# BFS\n\nShortest path in unweighted graphs.', summary: '', startDate: '2026-10-01', endDate: '2026-10-01', status: 'Draft' }];
  s.events = [{ id: 'ev', title: 'Shortest path review session', date: '2026-11-09' }];
  const results = await vectorVault.search(s, 'shortest path', 10);
  assert.deepEqual(results.map(r => r.chunk.item_id).sort(), ['ev', 'graphs']);
  assert.ok(results.every(r => r.score > 0 && r.score <= 1));
  assert.equal(results.find(r => r.chunk.item_id === 'ev').chunk.date, '2026-11-09');
});

const { rememberImage } = await server.ssrLoadModule('/src/utils/imageInput.ts');
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const image = (name = 'Screenshot 1') => ({ id: crypto.randomUUID(), name, mimeType: 'image/png', width: 1, height: 1, thumbnail: pixel, dataUrl: pixel });
function visionProvider(responses, requests, visionModels = ['test/vision']) {
  globalThis.fetch = async (url, opts) => {
    if (/\/models$/.test(url)) return Response.json({ data: [...visionModels, 'test/model'].map(id => ({ id, architecture: { input_modalities: visionModels.includes(id) ? ['text', 'image'] : ['text'] } })) });
    assert.match(url, /chat\/completions$/);
    requests.push(JSON.parse(opts.body));
    const next = responses.shift();
    assert.ok(next, 'Unexpected additional provider call');
    return Response.json(next);
  };
}

test('vision-capable chat models receive attached images directly, plus recent session images', async () => {
  const s = state(), requests = [];
  const earlier = image('Earlier chart');
  rememberImage(earlier);
  s.chatHistory = [
    { id: 'u0', role: 'user', content: 'What does this show?', timestamp: '1', attachments: [{ id: earlier.id, name: earlier.name, mimeType: 'image/png', width: 1, height: 1 }] },
    { id: 'a0', role: 'assistant', content: 'A rising trend.', timestamp: '2' },
  ];
  visionProvider([response('The new chart dips in March.')], requests);
  const current = image('Revenue chart');
  const result = await AutonomousBrainAgent.execute('Compare with this one', s, 'key', 'test/vision', { images: [current] });
  assert.equal(result.status, 'complete'); assert.equal(result.imageDescription, undefined);
  const last = requests[0].messages.at(-1);
  assert.ok(Array.isArray(last.content));
  assert.match(turnContext(requests[0]), /## Current context/);
  assert.equal(userParts(last)[0].text, 'Compare with this one');
  assert.ok(last.content.some(p => p.type === 'image_url' && p.image_url.url === pixel));
  const history = requests[0].messages.find(m => Array.isArray(m.content) && m.content[0].text === 'What does this show?');
  assert.ok(history?.content.some(p => p.type === 'image_url'), 'earlier session image stays viewable');
  assert.match(requests[0].messages[0].content, /## Images/);
});

test('with "always read images" on, the vision model reads them even for a vision-capable chat model', async () => {
  const requests = [];
  visionProvider([response('A job posting: Student Software Engineer (part-time) at Taskstack, applied Dec 18.'), response('Logged it.')], requests);
  const result = await AutonomousBrainAgent.execute('just applied to this', state(), 'key', 'test/vision', { images: [image()], visionModel: 'free/vision', visionAlways: true });
  assert.equal(result.status, 'complete');
  assert.equal(requests[0].model, 'free/vision');
  assert.equal(requests[1].model, 'test/vision');
  assert.ok(!JSON.stringify(requests[1]).includes('base64'), 'the chat model gets the description, not the image');
  assert.match(userText(requests[1].messages.at(-1)), /Student Software Engineer/);
});

test('text-only chat models get a vision-model description, kept for follow-ups', async () => {
  const s = state(), requests = [], saved = [];
  visionProvider([
    response('CS 2110 Homework 5 due Friday Nov 14, 11:59 PM on Canvas.'),
    response(null, [call('create_task', { title: 'CS 2110 Homework 5', section: 'Academic', priority: 'high', dueDate: '2026-11-14', description: 'Due 11:59 PM on Canvas' })]),
    response('Added **CS 2110 Homework 5**, due Fri Nov 14.'),
  ], requests);
  const result = await AutonomousBrainAgent.execute('', s, 'key', 'test/model', { images: [image()], visionModel: 'test/vision', commit: async m => saved.push(m) });
  assert.equal(result.status, 'complete');
  assert.equal(requests[0].model, 'test/vision');
  assert.ok(requests[0].messages[0].content.some(p => p.type === 'image_url'));
  assert.equal(requests[1].model, 'test/model');
  const last = requests[1].messages.at(-1);
  assert.ok(userParts(last).every(p => p.type === 'text'), 'only text reaches a text-only model');
  const sent = userText(last); assert.match(turnContext(requests[1]), /## Current context/); assert.match(sent, /only the image/); assert.match(sent, /Homework 5 due Friday/);
  assert.ok(!JSON.stringify(requests[1]).includes('base64'), 'text-only model never receives image data');
  assert.match(result.imageDescription, /Homework 5/);
  assert.equal(saved.length, 1); assert.equal(saved[0].record.description, 'Due 11:59 PM on Canvas'); assert.equal(saved[0].record.dueDate, '2026-11-14');
  // After reload the description stands in for the image.
  const later = state(), requests2 = [];
  later.chatHistory = [{ id: 'u1', role: 'user', content: '', timestamp: '1', attachments: [{ id: 'gone', name: 'Screenshot 1', mimeType: 'image/png', width: 1, height: 1 }], imageDescription: result.imageDescription }];
  mockProvider([response('It was due Nov 14.')], requests2);
  await AutonomousBrainAgent.execute('When was that due?', later, 'key', 'test/model');
  assert.ok(requests2[0].messages.some(m => m.role === 'user' && /described by a vision model[\s\S]*Homework 5/.test(m.content)));
});

test('a failed image read reports the error and saves nothing', async () => {
  const requests = [];
  globalThis.fetch = async (url) => /\/models$/.test(url) ? Response.json({ data: [] }) : new Response(JSON.stringify({ error: { message: 'model not found' } }), { status: 404 });
  const result = await AutonomousBrainAgent.execute('add this', state(), 'key', 'test/model', { images: [image()], visionModel: 'bad/model', commit: async () => requests.push(1) });
  assert.equal(result.status, 'error'); assert.match(result.queryAnswer, /couldn’t read the image with bad\/model[\s\S]*No changes were saved/);
  assert.equal(requests.length, 0);
});

test('update_task can replace a task description', () => {
  const s = state();
  const mutation = prepareMutation('update_task', { taskId: 'task-001', newDescription: 'Room 204, bring laptop' }, s);
  const original = s.tasks.find(t => t.id === 'task-001');
  assert.equal(mutation.record.description, 'Room 204, bring laptop');
  assert.equal(mutation.record.title, original.title); assert.equal(mutation.record.dueDate, original.dueDate);
});

test('new mutation tools validate targets and apply note, habit, tracker and delete changes', () => {
  const s = state();
  s.knowledgeItems = [{ id: 'n1', subject: 'Graphs', title: 'Graphs', content: '# Graphs\n\nBFS uses a queue.', summary: '', startDate: '2026-10-01', endDate: '2026-10-01', status: 'Draft' }];
  s.trackerItems = [];
  const parse = (name, args) => parseToolArguments(JSON.stringify(args), BRAIN_TOOLS.find(t => t.function.name === name).function.parameters);

  const note = prepareMutation('update_note', parse('update_note', { noteId: 'n1', appendContent: 'DFS uses a stack.' }), s);
  assert.equal(note.record.content, '# Graphs\n\nBFS uses a queue.\n\nDFS uses a stack.');
  const html = prepareMutation('update_note', { noteId: 'n1', appendContent: 'a < b' }, { ...s, knowledgeItems: [{ ...s.knowledgeItems[0], content: '<p>Hi</p>' }] });
  assert.equal(html.record.content, '<p>Hi</p><p>a &lt; b</p>');
  assert.throws(() => prepareMutation('update_note', { noteId: 'n1', appendContent: 'x', replaceContent: 'y' }, s), /not both/);

  const habit = prepareMutation('create_habit', parse('create_habit', { name: 'Read 20 pages', frequency: 'daily' }), s);
  assert.equal(habit.record.streak, 0); assert.deepEqual(habit.record.history, {});

  const app = prepareMutation('create_tracker_item', parse('create_tracker_item', { kind: 'job_application', title: 'SWE Intern', company: 'Acme', appliedDate: '2026-11-01' }), s);
  assert.equal(app.record.status, 'applied'); assert.equal(app.record.subject, 'Acme'); assert.equal(app.record.fields.appliedDate, '2026-11-01');
  assert.throws(() => prepareMutation('create_tracker_item', { kind: 'leetcode', title: 'Two Sum', status: 'offer' }, s), /not valid/);
  assert.throws(() => prepareMutation('create_tracker_item', { kind: 'job_application', title: 'SWE', company: 'Acme', url: 'javascript:alert(1)' }, s), /http/);
  const withApp = applyMutation(s, app);
  const moved = prepareMutation('update_tracker_item', { trackerId: app.record.id, status: 'onsite', appendNotes: 'Onsite Nov 20' }, withApp);
  assert.equal(applyMutation(withApp, moved).trackerItems[0].status, 'onsite');

  const del = prepareMutation('delete_task', parse('delete_task', { taskId: 'task-003' }), s);
  const after = applyMutation(s, del);
  assert.equal(after.tasks.length, 104); assert.ok(!after.tasks.some(t => t.id === 'task-003'));
  assert.throws(() => prepareMutation('delete_task', { taskId: 'missing' }, s), /not found/);
});

test('search indexes readable prose, ranks rare terms with BM25 and splits notes at headings', async () => {
  const s = state();
  s.knowledgeItems = [{ id: 'n1', subject: 'Algorithms', title: 'Algorithms', status: 'Draft', summary: '', startDate: '2026-10-01', endDate: '2026-10-01',
    content: `# Sorting\n\n${'Merge sort splits the array. '.repeat(50)}\n\n# Graphs\n\n${'Dijkstra finds shortest paths with a priority queue. '.repeat(30)}` }];
  const [task] = records(s, 'task');
  assert.doesNotMatch(task.index, /"id"|task-000|"completed": false/, 'Index text has no JSON keys or IDs');
  assert.match(task.index, /^Task: Assignment 0\nNot started, medium priority, Academic, due 2026-10-29/);
  const passages = chunks(records(s, 'knowledge')[0]);
  assert.ok(passages.length >= 3);
  assert.ok(passages.some(p => p.snippet.startsWith('Algorithms > Graphs\n')), 'Passages carry their heading path');
  globalThis.fetch = async () => new Response('', { status: 503 });
  // "status" used to match every record through its JSON key; now nothing mentions it.
  assert.equal((await searchRecords(s, 'status', undefined, 0, 'k')).total, 0);
  const result = await searchRecords(s, 'shortest path dijkstra', 'knowledge', 0, 'k');
  assert.match(result.results[0].snippet, /Graphs/); assert.equal(result.results[0].offset, undefined);
});

test('earlier turns stay a cacheable prefix: per-turn context rides on the newest message', async () => {
  const s = state(), requests = [];
  mockProvider([response('Start with Assignment 104.'), response('Done soon.')], requests);
  await AutonomousBrainAgent.execute('What is due?', s, 'k', 'anthropic/claude-sonnet-5.5');
  // Next turn: the conversation grew and the workspace changed (a new task changes the snapshot).
  s.chatHistory = [{ id: 'u1', role: 'user', content: 'What is due?', timestamp: '1' }, { id: 'a1', role: 'assistant', content: 'Start with Assignment 104.', timestamp: '2' }];
  const today = new Date().toLocaleDateString('en-CA'); // Due today, so it is listed whatever day the test runs.
  s.tasks = [...s.tasks, { ...s.tasks[0], id: 'task-new', title: 'Brand new task', dueDate: today }];
  await AutonomousBrainAgent.execute('And after that?', s, 'k', 'anthropic/claude-sonnet-5.5');
  const [first, second] = requests;
  assert.deepEqual(second.messages[0], first.messages[0], 'The system message is identical across turns');
  assert.ok(!JSON.stringify(second.messages[0]).includes('Brand new task'), 'Workspace changes do not touch the system message');
  assert.match(turnContext(second), /Brand new task/);
  const breakpoints = second.messages.flatMap((m, i) => Array.isArray(m.content) && m.content.some(p => p.cache_control) ? [i] : []);
  assert.deepEqual(breakpoints, [0, second.messages.length - 2, second.messages.length - 1], 'system, end of history, newest message');
  assert.equal(userText(second.messages.at(-2)), 'Start with Assignment 104.');
  assert.equal(userText(second.messages.at(-1)), 'And after that?');
});

test('anthropic requests cache the system prefix and roll a breakpoint onto the newest message', async () => {
  const { queryOpenRouterWithTools } = await server.ssrLoadModule('/src/services/openrouter.ts');
  const bodies = [];
  globalThis.fetch = async (_url, opts) => { bodies.push(JSON.parse(opts.body)); return Response.json(response('ok')); };
  const system = { role: 'system', content: 'x'.repeat(5000) + '\n\n## Current context\nToday' };
  const turn = [system, { role: 'user', content: 'Hi' }, { role: 'assistant', content: null, tool_calls: [call('query_records', { type: 'task' }, 'c1')] }, { role: 'tool', tool_call_id: 'c1', content: '{"total":1}' }];
  await queryOpenRouterWithTools(turn, [], 'k', 'anthropic/claude-sonnet-5.5');
  const sent = bodies[0].messages;
  assert.equal(sent[0].content[0].cache_control.type, 'ephemeral'); assert.equal(sent[0].content[1].cache_control, undefined);
  assert.deepEqual(sent.at(-1).content, [{ type: 'text', text: '{"total":1}', cache_control: { type: 'ephemeral' } }]);
  assert.equal(sent[1].content, 'Hi', 'Only the newest message carries the rolling breakpoint');
  assert.equal(turn.at(-1).content, '{"total":1}', 'Caller messages are not mutated');
  await queryOpenRouterWithTools(turn, [], 'k', 'google/gemini-3.8-flash');
  assert.equal(bodies[1].messages.at(-1).content, '{"total":1}', 'Other providers are untouched');
});

test('calendar events and task due times: tools validate, snapshot and search expose them', async () => {
  const { lifeSnapshot } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  const { normalizeEvents, formatTime } = await server.ssrLoadModule('/src/utils/events.ts');
  const { getLocalDateString } = await server.ssrLoadModule('/src/utils/habitStreaks.ts');
  const today = getLocalDateString();
  const s = { ...state(), events: [] };
  const parse = (name, args) => parseToolArguments(JSON.stringify(args), BRAIN_TOOLS.find(t => t.function.name === name).function.parameters);

  // Task due times
  const task = prepareMutation('create_task', parse('create_task', { title: 'HW 5', section: 'Academic', priority: 'high', dueDate: today, dueTime: '23:59' }), s);
  assert.equal(task.record.dueTime, '23:59');
  assert.throws(() => prepareMutation('create_task', { title: 'X', section: 'Academic', priority: 'low', dueTime: '23:59' }, s), /needs a dueDate/);
  assert.throws(() => prepareMutation('create_task', { title: 'X', section: 'Academic', priority: 'low', dueDate: today, dueTime: '11:59 PM' }, s), /HH:MM/);
  const withTask = applyMutation(s, task);
  const moved = prepareMutation('update_task', parse('update_task', { taskId: task.record.id, newDueTime: '17:00' }), withTask);
  assert.equal(moved.record.dueTime, '17:00');
  const cleared = prepareMutation('update_task', parse('update_task', { taskId: task.record.id, clearDueTime: true }), withTask);
  assert.equal('dueTime' in cleared.record, false);
  assert.equal(normalizeTask({ id: 'a', title: 'a', dueDate: '', dueTime: '10:00' }).dueTime, undefined, 'A time without a date is dropped');
  assert.equal(formatTime('23:59'), '11:59 PM'); assert.equal(formatTime('00:05'), '12:05 AM'); assert.equal(formatTime('12:00'), '12:00 PM');

  // Events
  const event = prepareMutation('create_event', parse('create_event', { title: 'Office hours', kind: 'meeting', date: today, startTime: '14:00', endTime: '15:30', location: 'Klaus 1447', attendees: ['Prof. Smith'], link: 'https://meet.example.com/x' }), s);
  assert.equal(event.type, 'event'); assert.equal(event.record.endTime, '15:30');
  for (const bad of [{ date: today, startTime: '15:00', endTime: '14:00' }, { date: today, endTime: '14:00' }, { date: '2026-02-30' }, { date: today, link: 'javascript:alert(1)' }, { date: today, kind: 'party' }])
    assert.throws(() => prepareMutation('create_event', { title: 'Bad', ...bad }, s));
  const withEvent = applyMutation(withTask, event);
  assert.equal(withEvent.events.length, 1);
  const shifted = prepareMutation('update_event', parse('update_event', { eventId: event.record.id, newStartTime: '16:00' }), withEvent);
  assert.equal(shifted.record.startTime, '16:00'); assert.equal(shifted.record.endTime, '17:30', 'Rescheduling keeps the duration');
  const allDay = prepareMutation('update_event', { eventId: event.record.id, allDay: true }, withEvent);
  assert.equal(allDay.record.startTime, undefined); assert.equal(allDay.record.endTime, undefined);
  assert.equal(applyMutation(withEvent, prepareMutation('delete_event', { eventId: event.record.id }, withEvent)).events.length, 0);
  assert.throws(() => prepareMutation('update_event', { eventId: 'missing', newTitle: 'x' }, withEvent), /not found/);

  // What the model sees
  const snapshot = lifeSnapshot(withEvent);
  assert.match(snapshot, /Events today \(1\):\n- Office hours — today, 2:00 PM – 3:30 PM, at Klaus 1447, with Prof\. Smith \(meeting\) \[event:/);
  assert.match(snapshot, /HW 5 — \d{4}-\d{2}-\d{2} 11:59 PM, high/);
  const { output } = await executeRead('query_records', { type: 'event', dateFrom: today, dateTo: today }, withEvent, '');
  assert.equal(output.total, 1); assert.equal(output.records[0].location, 'Klaus 1447'); assert.equal(output.records[0].startTime, '14:00');
  const [indexed] = records(withEvent, 'event');
  assert.match(indexed.index, /^Meeting: Office hours\n.*2:00 PM – 3:30 PM\nLocation: Klaus 1447\nWith: Prof\. Smith/);

  // Stored data is normalized, never trusted
  const normalized = normalizeEvents([{ id: 'e', title: ' Lunch ', date: today, startTime: '12:00', endTime: '11:00', link: 'ftp://x', kind: 'weird' }, { id: 'e', title: 'dupe', date: today }, { id: 'bad', title: 'x', date: 'soon' }]);
  assert.equal(normalized.length, 1); assert.equal(normalized[0].title, 'Lunch'); assert.equal(normalized[0].kind, 'event');
  assert.equal(normalized[0].endTime, undefined); assert.equal(normalized[0].link, undefined);
});

test('tasks can create new subsections and sections, reusing existing names in any case', () => {
  const s = { ...state(), sections: ['Academic', 'Career'], subsections: { Academic: ['General'], Career: ['OAs / Interviews'] } };
  const created = prepareMutation('create_task', { title: 'Improve the order book project', section: 'career', subsection: 'Projects', priority: 'medium' }, s);
  assert.equal(created.record.section, 'Career');
  assert.equal(created.record.subsection, 'Projects');
  const next = applyMutation(s, created);
  assert.deepEqual(next.sections, ['Academic', 'Career']);
  assert.deepEqual(next.subsections.Career, ['OAs / Interviews', 'Projects']);
  assert.equal(next.tasks.at(-1).subsection, 'Projects');

  const again = prepareMutation('create_task', { title: 'Write the README', section: 'Career', subsection: 'projects', priority: 'low' }, next);
  assert.equal(again.record.subsection, 'Projects');
  assert.deepEqual(applyMutation(next, again).subsections.Career, ['OAs / Interviews', 'Projects']);

  const newSection = applyMutation(next, prepareMutation('create_task', { title: 'Book flights', section: 'Travel', priority: 'low' }, next));
  assert.deepEqual(newSection.sections, ['Academic', 'Career', 'Travel']);
  assert.deepEqual(newSection.subsections.Travel, ['General']);

  const moved = prepareMutation('update_task', { taskId: created.record.id, newSubsection: 'Side projects' }, next);
  assert.equal(moved.record.section, 'Career');
  assert.deepEqual(applyMutation(next, moved).subsections.Career, ['OAs / Interviews', 'Projects', 'Side projects']);
  assert.throws(() => prepareMutation('create_task', { title: 'x', section: 'Career', subsection: '   ', priority: 'low' }, s), /nonempty/);
});

test('the agent reports each step live: reasoning, searches and what they found', async () => {
  const sse = (...deltas) => new Response(deltas.map(d => `data: ${JSON.stringify({ choices: [d] })}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const replies = [
    () => sse({ delta: { reasoning: 'Check the notes ' } }, { delta: { reasoning: 'first.' } }, { delta: { tool_calls: [{ index: 0, id: 's1', function: { name: 'search_records', arguments: JSON.stringify({ query: 'Assignment 3' }) } }] }, finish_reason: 'tool_calls' }),
    () => sse({ delta: { content: 'Assignment 3 is due Oct 29.' }, finish_reason: 'stop' }),
  ];
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (/embeddings/.test(url) || !body.messages) return new Response('', { status: 503 });
    return replies.shift()();
  };
  const seen = [];
  const result = await AutonomousBrainAgent.execute('when is assignment 3 due?', state(), 'test-key', 'test-model', { onText() {}, onStep: step => seen.push(step) });
  assert.equal(result.status, 'complete');
  const labels = result.activity.map(s => s.label);
  assert.match(labels[0], /^Thought for \d+s$/); assert.equal(result.activity[0].detail, 'Check the notes first.');
  assert.equal(labels[1], 'Searched your records for “Assignment 3”'); assert.match(result.activity[1].detail, /match/);
  assert.equal(result.activity.length, 2, 'the final answer pass without reasoning is not shown');
  assert.ok(seen.some(s => s.status === 'running' && s.label === 'Searching your records for “Assignment 3”'), 'steps are reported while running');
});

test('concurrent tool dispatching runs independent reads in parallel and preserves tool message order', async () => {
  const requests = [];
  const startTimes = [];
  const c1 = call('query_records', { type: 'task', countOnly: true }, 'call-tasks');
  const c2 = call('query_records', { type: 'event', countOnly: true }, 'call-events');
  const c3 = call('search_records', { query: 'Midterm' }, 'call-search');

  mockProvider([
    response(null, [c1, c2, c3]),
    response('Found your schedule details.'),
  ], requests);

  const result = await AutonomousBrainAgent.execute('Check my tasks and schedule', state(), 'test-key', 'test-model');
  assert.equal(result.status, 'complete');
  assert.equal(requests.length, 2);

  // Verify that all 3 tool responses in round 2 match the original call IDs in exact order
  const toolMessages = requests[1].messages.filter(m => m.role === 'tool');
  assert.equal(toolMessages.length, 3);
  assert.equal(toolMessages[0].tool_call_id, 'call-tasks');
  assert.equal(toolMessages[1].tool_call_id, 'call-events');
  assert.equal(toolMessages[2].tool_call_id, 'call-search');
  assert.ok(JSON.parse(toolMessages[0].content).total !== undefined);
  assert.ok(JSON.parse(toolMessages[1].content).total !== undefined);
  assert.ok(JSON.parse(toolMessages[2].content).results !== undefined);
});


test('provider errors say what the provider actually rejected', async () => {
  const { providerErrorMessage } = await server.ssrLoadModule('/src/services/openrouter.ts');
  const wrapped = { error: { message: 'Provider returned error', code: 400, metadata: { provider_name: 'Anthropic',
    raw: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'messages.1.content.0.type: Expected `thinking` or `redacted_thinking`, but found `tool_use`.' } }) } } };
  assert.equal(providerErrorMessage(wrapped, 400), 'Provider returned error from Anthropic: messages.1.content.0.type: Expected `thinking` or `redacted_thinking`, but found `tool_use`.');
  assert.equal(providerErrorMessage({ error: { message: 'Provider returned error', metadata: { raw: 'upstream timeout\n' } } }), 'Provider returned error: upstream timeout');
  assert.equal(providerErrorMessage({ error: { message: 'Invalid API key' } }, 401), 'Invalid API key');
  assert.equal(providerErrorMessage({}, 502), 'Provider Error (HTTP 502)');
});

test('streamed reasoning blocks are reassembled and sent back with the tool calls they led to', async () => {
  const { readCompletionStream } = await server.ssrLoadModule('/src/services/openrouter.ts');
  const events = [
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', text: 'I should open ', index: 0, format: 'anthropic-claude-v1' }] } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', text: 'Walmart first.', index: 0 }] } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', signature: 'sig-abc', index: 0 }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'browser_open', arguments: '{"url":"https://www.walmart.com"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ];
  const text = events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
  const body = new Response(text).body;
  const data = await readCompletionStream(body, () => {});
  assert.deepEqual(data.choices[0].message.reasoning_details, [{ type: 'reasoning.text', text: 'I should open Walmart first.', index: 0, format: 'anthropic-claude-v1', signature: 'sig-abc' }]);

  // The next request replays the assistant turn with its reasoning blocks.
  const requests = [];
  const replies = [
    `data: ${JSON.stringify(events[0])}\n\ndata: ${JSON.stringify(events[2])}\n\ndata: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'search_records', arguments: '{"query":"scooter"}' } }] } }] })}\n\ndata: ${JSON.stringify(events[4])}\n\ndata: [DONE]\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: 'Nothing saved about scooters yet.' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  ];
  globalThis.fetch = async (_url, opts) => { if (!opts?.body) throw new Error('offline'); requests.push(JSON.parse(opts.body)); return new Response(replies.shift(), { headers: { 'content-type': 'text/event-stream' } }); };
  const { AutonomousBrainAgent } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  const st = { userId: 'u', tasks: [], goals: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], sections: ['Inbox'], subsections: { Inbox: ['General'] }, noteFolders: [], chatHistory: [], openRouterKey: 'k', selectedModel: 'm', theme: 'light' };
  await AutonomousBrainAgent.execute('Do I have notes about scooters?', st, 'k', 'm', { onText: () => {} });
  const replayed = requests[1].messages.find(m => m.role === 'assistant' && m.tool_calls);
  assert.deepEqual(replayed.reasoning_details, [{ type: 'reasoning.text', text: 'I should open ', index: 0, format: 'anthropic-claude-v1', signature: 'sig-abc' }]);
});

test('tool calls a model writes as text are run as real calls, typed by the tool schema', async () => {
  const { recoverTextToolCalls } = await server.ssrLoadModule('/src/services/openrouter.ts');
  const { BROWSER_TOOLS } = await server.ssrLoadModule('/src/services/browserAgent.ts');
  const web = { type: 'function', function: { name: 'web_search', description: '', parameters: { type: 'object', properties: { query: { type: 'string' } } } } };
  const tools = [web, ...BROWSER_TOOLS];
  // Exactly what the model wrote in the chat.
  const fromChat = recoverTextToolCalls('<tool_call>\n<function=web_search>\n<parameter=query>\nWalmart electric scooter\n</parameter>\n</function>\n</tool_call>', tools);
  assert.equal(fromChat.content, '');
  assert.deepEqual(fromChat.toolCalls.map(c => [c.function.name, JSON.parse(c.function.arguments)]), [['web_search', { query: 'Walmart electric scooter' }]]);
  // Numbers and arrays come back typed, so schema validation and the tools get what they expect.
  const act = recoverTextToolCalls('Adding it now.\n<tool_call>\n<function=browser_act>\n<parameter=tabId>\n12\n</parameter>\n<parameter=steps>\n[{"action":"click","ref":4}]\n</parameter>\n</function>\n</tool_call>', tools);
  assert.equal(act.content, 'Adding it now.');
  assert.deepEqual(JSON.parse(act.toolCalls[0].function.arguments), { tabId: 12, steps: [{ action: 'click', ref: 4 }] });
  // The JSON variant.
  const json = recoverTextToolCalls('<tool_call>{"name": "browser_open", "arguments": {"url": "https://www.walmart.com/search?q=electric+scooter"}}</tool_call>', tools);
  assert.deepEqual(JSON.parse(json.toolCalls[0].function.arguments), { url: 'https://www.walmart.com/search?q=electric+scooter' });
  // A tool that wasn't offered, or prose that only mentions the format, stays text.
  assert.equal(recoverTextToolCalls('<tool_call>\n<function=delete_everything>\n</function>\n</tool_call>', tools).toolCalls.length, 0);
  assert.equal(recoverTextToolCalls('Use <tool_call> tags like this.', tools).toolCalls.length, 0);
  assert.equal(recoverTextToolCalls('<tool_call>\n<function=web_search>\n<parameter=query>\nx\n</parameter>\n</function>\n</tool_call>', []).toolCalls.length, 0);

  // In the loop: the written call runs, and the model then answers.
  const requests = [];
  const replies = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: '<tool_call>\n<function=search_records>\n<parameter=query>\nscooter\n</parameter>\n</function>\n</tool_call>' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: 'You have no notes about scooters yet.' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  ];
  globalThis.fetch = async (_url, opts) => { if (!opts?.body) throw new Error('offline'); requests.push(JSON.parse(opts.body)); return new Response(replies.shift(), { headers: { 'content-type': 'text/event-stream' } }); };
  const { AutonomousBrainAgent } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  const st = { userId: 'u', tasks: [], goals: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], sections: ['Inbox'], subsections: { Inbox: ['General'] }, noteFolders: [], chatHistory: [], openRouterKey: 'k', selectedModel: 'm', theme: 'light' };
  const result = await AutonomousBrainAgent.execute('Do I have notes about scooters?', st, 'k', 'm', { onText: () => {} });
  assert.equal(requests.length, 2);
  assert.ok(requests[1].messages.some(m => m.role === 'tool'), 'the written call ran');
  assert.equal(result.queryAnswer, 'You have no notes about scooters yet.');
  assert.ok(!result.queryAnswer.includes('<tool_call>'));
});

// The quiz reply a model wrote with its card call as text: a bare <show_card> opener and a </function> closer.
const LEAKED_CARD = 'Here are three more `printf` problems, CS 2110 style.\n\n<show_card>\n<parameter=card>\n{"type":"quiz","title":"CS 2110 — printf practice","questions":[{"type":"mcq","prompt":"Given `char c = \'B\';` (ASCII 66), what does `printf(\\"%d\\", c);` print?","choices":["B","66","42","Compiler error"],"answerIndex":1,"explanation":"A `char` is promoted to `int`."}]}\n</parameter>\n</function>\n\nI made these multiple choice so you can tap an answer.';

test('every written tool-call shape is recovered and none of its markup is left in the reply', async () => {
  const { recoverTextToolCalls } = await server.ssrLoadModule('/src/services/openrouter.ts');
  const card = { type: 'function', function: { name: 'show_card', description: '', parameters: { type: 'object', properties: { card: { type: 'string' } } } } };
  const web = { type: 'function', function: { name: 'web_search', description: '', parameters: { type: 'object', properties: { query: { type: 'string' } } } } };
  const tools = [card, web];
  const leaked = recoverTextToolCalls(LEAKED_CARD, tools);
  assert.equal(leaked.content, 'Here are three more `printf` problems, CS 2110 style.\n\nI made these multiple choice so you can tap an answer.');
  assert.equal(leaked.toolCalls.length, 1);
  assert.equal(leaked.toolCalls[0].function.name, 'show_card');
  assert.equal(JSON.parse(JSON.parse(leaked.toolCalls[0].function.arguments).card).type, 'quiz');
  const shapes = [
    '<show_card><parameter=card>{"type":"choices"}</parameter></show_card>',
    '<invoke name="show_card"><parameter name="card">{"type":"choices"}</parameter></invoke>',
    '<function_calls>\n<invoke name="show_card">\n<parameter name="card">{"type":"choices"}</parameter>\n</invoke>\n</function_calls>',
    '<function name="show_card">{"card":"{\\"type\\":\\"choices\\"}"}</function>',
    '[TOOL_CALLS][{"name":"show_card","arguments":{"card":"{\\"type\\":\\"choices\\"}"}}]',
    '<tool_call>\n<function=show_card>\n<parameter=card>\n{"type":"choices"}\n</parameter>\n', // cut off mid-call
  ];
  for (const shape of shapes) {
    const r = recoverTextToolCalls(`Pick one.\n${shape}`, tools);
    assert.equal(r.content, 'Pick one.', shape);
    assert.deepEqual(r.toolCalls.map(c => [c.function.name, JSON.parse(c.function.arguments)]), [['show_card', { card: '{"type":"choices"}' }]], shape);
  }
  // A call to a tool that wasn't offered never runs, and its markup is not shown either.
  const unknown = recoverTextToolCalls('Done.\n<delete_everything>\n<parameter=all>\ntrue\n</parameter>\n</function>', tools);
  assert.equal(unknown.toolCalls.length, 0);
  assert.equal(unknown.content, 'Done.');
  // Ordinary prose and code are never mistaken for a call.
  const code = 'Wrap it in <b>bold</b>.\n```xml\n<function=web_search><parameter=query>x</parameter></function>\n```';
  assert.deepEqual(recoverTextToolCalls(code, tools), { content: code, toolCalls: [] });
});

test('streamed text never shows a tool call the model is writing as text', async () => {
  const { stripToolMarkup } = await server.ssrLoadModule('/src/utils/toolMarkup.ts');
  const names = ['show_card'];
  for (let cut = 0; cut <= LEAKED_CARD.length; cut += 7) {
    const shown = stripToolMarkup(LEAKED_CARD.slice(0, cut), names, true);
    assert.ok(!/<show|<param|<\/|\{"type"/.test(shown), `at ${cut}: ${shown}`);
  }
  const seen = [];
  const { result } = await runWith([textReply(LEAKED_CARD)], { onText: t => seen.push(t) }, 'Quiz me on printf');
  assert.ok(seen.every(t => !t.includes('<show_card>') && !t.includes('<parameter')), 'streamed text stayed clean');
  assert.ok(!/<show_card>|<parameter|<\/function>/.test(result.queryAnswer));
  assert.match(result.queryAnswer, /```iris-ui\n\{"type":"quiz"/, 'the quiz is shown as a real card');
});

test('saved replies that hold a written card call render it as a card', async () => {
  const { repairLeakedToolCalls } = await server.ssrLoadModule('/src/utils/irisUi.ts');
  const repaired = repairLeakedToolCalls(LEAKED_CARD);
  assert.ok(!/<show_card>|<parameter|<\/function>/.test(repaired));
  assert.match(repaired, /^Here are three more[\s\S]*tap an answer\.\n\n```iris-ui\n\{"type":"quiz"/);
  assert.equal(repairLeakedToolCalls('Plain answer with a <b>tag</b>.'), 'Plain answer with a <b>tag</b>.');
});

const sse = obj => `data: ${JSON.stringify(obj)}\n\ndata: [DONE]\n\n`;
const textReply = text => sse({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] });
const callReply = (name, args) => sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: `c-${Math.random()}`, function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }] });
const blankState = () => ({ userId: 'u', tasks: [], goals: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], sections: ['Inbox'], subsections: { Inbox: ['General'] }, noteFolders: [], chatHistory: [], openRouterKey: 'k', selectedModel: 'm', theme: 'light' });
test('a follow-up sees what the earlier reply did on a website, and can go back there', async () => {
  const { activityDigest } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  const { needsBrowser } = await server.ssrLoadModule('/src/services/browserAgent.ts');
  const now = Date.now();
  const steps = [
    { id: 't', kind: 'think', label: 'Thought for 2s', detail: 'private reasoning', status: 'done', startedAt: now },
    { id: 'o', kind: 'browser', label: 'Opened gradescope.com', items: ['CS 2110 Quiz 3|https://www.gradescope.com/courses/1/assignments/2/submissions/3'], status: 'done', startedAt: now },
    { id: 'c', kind: 'browser', label: 'Closed the tab', status: 'done', startedAt: now },
  ];
  const note = activityDigest(steps);
  assert.match(note, /Opened gradescope\.com \(https:\/\/www\.gradescope\.com\/courses\/1\/assignments\/2\/submissions\/3\)/);
  assert.ok(!note.includes('private reasoning'), 'reasoning stays out');
  assert.equal(activityDigest([steps[0]]), '');
  const history = [
    { id: 'u1', role: 'user', content: 'go to gradescope and check my CS 2110 quiz grade', timestamp: '' },
    { id: 'a1', role: 'assistant', content: 'Your most recent CS 2110 quiz (Quiz 3) is 95/100.', timestamp: '', activity: steps },
    { id: 'u2', role: 'user', content: 'Which questions did I lose points on in Quiz 3', timestamp: '' },
    { id: 'a2', role: 'assistant', content: 'I don’t have the breakdown.', timestamp: '' },
  ];
  assert.ok(needsBrowser('can you open it and check it yourself..', history), 'the follow-up still gets the browser');

  // The model is sent the note with the earlier reply, and never echoes it back to the user.
  const requests = [];
  globalThis.fetch = async (_url, opts) => { if (!opts?.body) throw new Error('offline'); requests.push(JSON.parse(opts.body)); return new Response(textReply(`You lost 5 points on question 4.\n[What you did for this reply (your tool steps; not shown to the user): Opened gradescope.com]`), { headers: { 'content-type': 'text/event-stream' } }); };
  const { AutonomousBrainAgent } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  const { result } = { result: await AutonomousBrainAgent.execute('Which questions did I lose points on?', { ...blankState(), chatHistory: history.slice(0, 2) }, 'k', 'm', { onText: () => {} }) };
  const sent = requests[0].messages.find(m => m.role === 'assistant' && String(m.content).includes('95/100'));
  assert.match(String(sent.content), /Opened gradescope\.com \(https:/);
  assert.equal(result.queryAnswer, 'You lost 5 points on question 4.');
});

async function runWith(replies, options = {}, prompt = 'Find scooters', model = 'm') {
  const requests = [];
  globalThis.fetch = async (_url, opts) => { if (!opts?.body) throw new Error('offline'); requests.push(JSON.parse(opts.body)); return new Response(replies.shift() ?? textReply(''), { headers: { 'content-type': 'text/event-stream' } }); };
  const { AutonomousBrainAgent } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  const result = await AutonomousBrainAgent.execute(prompt, blankState(), 'k', model, { onText: () => {}, ...options });
  return { result, requests };
}

test('the final answer survives a model that keeps writing tool calls once tools are off', async () => {
  const toolText = '<tool_call>\n<function=search_records>\n<parameter=query>\nscooter\n</parameter>\n</function>\n</tool_call>';
  const { result, requests } = await runWith([textReply(toolText), textReply('The Hover-1 Alpha is the best value.')], { budget: { steps: 1 } });
  assert.equal(result.queryAnswer, 'The Hover-1 Alpha is the best value.');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].tool_choice, 'none');
  assert.equal(requests[1].tools, undefined, 'the retry lists no tools');
  assert.ok(!requests[1].messages.some(m => m.role === 'tool' || m.tool_calls), 'and carries no tool history');
});

test('if the model writes no answer at all, the reply says what was done instead of failing', async () => {
  const { result } = await runWith([textReply(''), textReply('')], { budget: { steps: 1 } });
  assert.notEqual(result.status, 'error');
  assert.match(result.queryAnswer, /didn't write a summary/);
  assert.match(result.queryAnswer, /Ask me to continue/);
});

test('browsing keeps going through a few failed steps instead of giving up after two', async () => {
  let looks = 0;
  const external = { definitions: [{ type: 'function', function: { name: 'browser_look', description: '', parameters: { type: 'object', properties: { tabId: { type: 'integer' } }, required: ['tabId'], additionalProperties: false } } }],
    instructions: '', execute: async () => { looks++; if (looks <= 3) throw new Error('Something is covering that element (Cookie banner).'); return { output: { pageOf: 1, tabId: 1, url: 'https://www.walmart.com/', elements: '' }, summary: 'Looked at walmart.com' }; } };
  const replies = [1, 2, 3, 4].map(() => callReply('browser_look', { tabId: 1 })).concat([textReply('Added the Hover-1 Alpha to your cart.')]);
  const { result, requests } = await runWith(replies, { externalTools: external }, 'Go to walmart.com and add a scooter to my cart');
  assert.equal(looks, 4, 'three failures, then it got through');
  assert.equal(result.queryAnswer, 'Added the Hover-1 Alpha to your cart.');
  assert.ok(requests.every(r => r.tool_choice !== 'none'), 'never forced to wrap up');
});

test('a browser screenshot reaches the model as an image after the tool results, and only the newest is kept', async () => {
  const shot = 'data:image/jpeg;base64,AAAA';
  const external = { definitions: [{ type: 'function', function: { name: 'browser_screenshot', description: '', parameters: { type: 'object', properties: { tabId: { type: 'integer' } }, required: ['tabId'], additionalProperties: false } } }],
    instructions: '', execute: async () => ({ output: { pageOf: 1, tabId: 1, url: 'https://shop.example/', elements: '[1] button "Buy"' }, image: { name: 'shop.example screenshot', dataUrl: shot }, summary: 'Took a screenshot' }) };
  const replies = [callReply('browser_screenshot', { tabId: 1 }), callReply('browser_screenshot', { tabId: 1 }), textReply('The page shows a Buy button.')];
  const { result, requests } = await runWith(replies, { externalTools: external }, 'What is on shop.example?', 'anthropic/claude-sonnet-5.5');
  assert.equal(result.queryAnswer, 'The page shows a Buy button.');
  const second = requests[1].messages;
  const toolAt = second.findIndex(m => m.role === 'tool');
  const image = second[toolAt + 1];
  assert.equal(image.role, 'user', 'the image comes right after the tool result');
  assert.ok(image.content.some(p => p.type === 'image_url' && p.image_url.url === shot));
  assert.ok(!second[toolAt].content.includes('base64'), 'the tool result itself carries no image data');
  const third = requests[2].messages;
  const images = third.filter(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
  assert.equal(images.length, 1, 'an older screenshot is dropped once a newer one arrives');
  assert.ok(third.some(m => m.role === 'user' && /older screenshot/.test(m.content)));
});

test('ask_user: the turn waits for the answers (without its time limit running) and carries on with them', async () => {
  const asked = [];
  const ask = async request => { asked.push(request); await new Promise(r => setTimeout(r, 300)); return { q1: 'Yes', q2: '(555) 123-4567' }; };
  const replies = [callReply('ask_user', { context: 'For your application', questions: [{ question: 'Authorized to work in the US?', choices: ['Yes', 'No'] }, { question: 'Phone number?', placeholder: '(555) 123-4567' }] }),
    textReply('Filled it in with your answers.')];
  const { result, requests } = await runWith(replies, { ask, budget: { timeMs: 150 } }, 'Apply to this job');
  assert.equal(result.queryAnswer, 'Filled it in with your answers.', 'waiting longer than the time limit did not stop the turn');
  assert.ok(requests[0].tools.some(t => t.function.name === 'ask_user'));
  assert.equal(asked[0].context, 'For your application');
  assert.deepEqual(asked[0].questions.map(q => q.choices || null), [['Yes', 'No'], null]);
  const tool = requests[1].messages.find(m => m.role === 'tool');
  const output = JSON.parse(tool.content);
  assert.equal(output.answered, true);
  assert.deepEqual(output.answers, [{ question: 'Authorized to work in the US?', answer: 'Yes' }, { question: 'Phone number?', answer: '(555) 123-4567' }]);
  assert.match(result.activity.find(s => s.kind === 'ask').items[0], /Authorized.*→ Yes/);
});

test('ask_user is offered only where someone can answer live, and an unanswered question says not to guess', async () => {
  const { requests } = await runWith([textReply('Hi.')], {}, 'Hello');
  assert.ok(!requests[0].tools?.some(t => t.function.name === 'ask_user'));
  const replies = [callReply('ask_user', { questions: [{ question: 'Which school?' }] }), textReply('I still need your school.')];
  const { requests: second } = await runWith(replies, { ask: async () => null }, 'Fill the form');
  const output = JSON.parse(second[1].messages.find(m => m.role === 'tool').content);
  assert.equal(output.answered, false); assert.match(output.note, /Don't guess/);
});

test('tabs still open from earlier work are in the next message\'s context, so it continues there', async () => {
  const external = { definitions: [{ type: 'function', function: { name: 'browser_look', description: '', parameters: { type: 'object', properties: { tabId: { type: 'integer' } }, required: ['tabId'], additionalProperties: false } } }],
    instructions: '', context: async () => '## Browser tabs still open\n- tab 7: Apply — https://careers.example.com/apply', execute: async () => ({ output: {} }) };
  const { requests } = await runWith([textReply('Continuing.')], { externalTools: external }, 'continue');
  const last = requests[0].messages.at(-1);
  assert.match(JSON.stringify(last.content), /tab 7: Apply/);
});

test('tool arguments explain rejected fields and enum values', () => {
  const parse = args => parseToolArguments(JSON.stringify(args), BRAIN_TOOLS.find(t => t.function.name === 'create_habit').function.parameters);
  assert.throws(() => parse({ name: 'X', frequency: 'daily', priority: 'high' }), /Unknown arguments\.priority\. Allowed fields: .*frequency/);
  assert.throws(() => parse({ name: 'X', frequency: 'hourly' }), /Use one of: daily, weekdays/);
});

test('read_record find jumps to a matching passage and recall_conversation strips UI telemetry', async () => {
  const s = state();
  const body = 'intro '.repeat(2200) + 'TARGET_MARKER: chapter seven' + ' outro '.repeat(1200);
  s.knowledgeItems = [{ id: 'doc-find', subject: 'Notes', title: 'Notes', content: body, summary: '', startDate: '2026-10-01', endDate: '2026-10-01', status: 'Draft' }];
  const found = await executeRead('read_record', { type: 'knowledge', id: 'doc-find', find: 'TARGET_MARKER' }, s, '');
  assert.ok(found.output.offset > 5000);
  assert.match(found.output.content, /TARGET_MARKER: chapter seven/);

  s.chatHistory = [{
    id: 'm-heavy',
    role: 'assistant',
    content: 'Earlier answer with details.',
    timestamp: '2026-11-01T10:00:00Z',
    usage: { ms: 500, model: 'm', calls: 1, inputTokens: 100, outputTokens: 20 },
    activity: [{ id: 'a1', kind: 'think', label: 'Thought', status: 'done', startedAt: 1 }],
    cardState: { 0: { picked: 'opt1' } },
  }];
  const recalled = await executeRead('recall_conversation', { offset: 0 }, s, '');
  const parsed = JSON.parse(recalled.output.content);
  assert.equal(parsed.content, 'Earlier answer with details.');
  assert.equal(parsed.usage, undefined);
  assert.equal(parsed.activity, undefined);
  assert.equal(parsed.cardState, undefined);
});

test('stepped history compaction keeps earlier turn prefixes stable, coerces object cards, preserves external cache across mutations, retries transient 429, meters vision, and reads live getState', async () => {
  // 1. Prefix-stable stepped history compaction + earlier summary + object card coercion
  const history = Array.from({ length: 24 }, (_, i) => ({
    id: `h-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `History message ${i} ` + 'x'.repeat(2800),
    timestamp: '2026-11-01T10:00:00Z',
  }));
  const s1 = { ...state(), chatHistory: history };
  const req1 = [];
  mockProvider([
    { choices: [{ finish_reason: 'tool_calls', message: { content: 'Here is a snapshot.', tool_calls: [{ id: 'c-card', type: 'function', function: { name: 'show_card', arguments: JSON.stringify({ card: { type: 'stats', items: [{ label: 'Open', value: '104' }, { label: 'Completed', value: '1' }] } }) } }] } }] },
  ], req1);
  const r1 = await AutonomousBrainAgent.execute('Show stats', s1, 'k', 'anthropic/claude-sonnet-5.5', { commit: async () => {} });
  assert.match(r1.queryAnswer, /```iris-ui[\s\S]*"type":"stats"/);
  assert.match(turnContext(req1[0]), /Earlier in this conversation \(12 older messages trimmed/);

  // Adding 1 new message keeps the dropped boundary stable (prefix before the new message stays byte-identical).
  const s2 = {
    ...state(),
    chatHistory: [...history, { id: 'h-new', role: 'user', content: 'New follow-up turn', timestamp: '2026-11-01T10:05:00Z' }],
  };
  const req2 = [];
  mockProvider([response('Done.')], req2);
  await AutonomousBrainAgent.execute('Next question', s2, 'k', 'anthropic/claude-sonnet-5.5', { commit: async () => {} });
  const plainMsgs = msgs => msgs.map(m => ({
    role: m.role,
    text: typeof m.content === 'string' ? m.content : m.content.map(p => p.text).join(''),
  }));
  assert.deepEqual(plainMsgs(req2[0].messages.slice(1, -2)), plainMsgs(req1[0].messages.slice(1, -1)));

  // 2. External read cache survives internal writes, while workspace reads invalidate; live getState refreshes mid-turn; 429 retries once.
  let webCalls = 0;
  let chatCalls = 0;
  let liveState = state();
  const external = {
    definitions: [{ type: 'function', function: { name: 'read_url', description: '', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'], additionalProperties: false } } }],
    instructions: '',
    execute: async (_n, args) => { webCalls++; return { output: { url: args.url, content: 'External body' } }; },
  };
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return new Response(null, { status: 404 });
    chatCalls++;
    if (chatCalls === 1) return Response.json({ error: { message: 'Rate limited' } }, { status: 429 });
    if (chatCalls === 2) {
      // Simulate user editing task-002 in the UI before the agent reads/completes it:
      liveState = { ...liveState, tasks: liveState.tasks.map(t => t.id === 'task-002' ? { ...t, title: 'Live Edited Title' } : t) };
      return Response.json(response(null, [
        call('read_url', { url: 'https://example.com' }),
        call('update_task', { taskId: 'task-001', status: 'completed' }),
      ]));
    }
    if (chatCalls === 3) {
      return Response.json(response(null, [
        call('read_url', { url: 'https://example.com' }),
        call('read_record', { type: 'task', id: 'task-002' }),
      ]));
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'All set.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
  };
  const requestsLog = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/chat/completions') && init?.body) requestsLog.push(JSON.parse(init.body));
    return origFetch(url, init);
  };
  const r2 = await AutonomousBrainAgent.execute('Update task', liveState, 'k', 'test/model', {
    externalTools: external,
    getState: () => liveState,
    commit: async () => {},
  });
  assert.equal(r2.status, 'complete');
  assert.equal(webCalls, 1, 'external URL read cache survives internal task mutation');
  const task2Tool = requestsLog.at(-1).messages.filter(m => m.role === 'tool').at(-1);
  assert.match(task2Tool.content, /Live Edited Title/, 'mid-turn getState updates workspace reads');

  // 3. Vision fallback usage is metered onto result.usage
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return new Response(null, { status: 404 });
    const isVision = url.endsWith('/chat/completions');
    if (isVision && !requestsLog.includes('vision-done')) {
      requestsLog.push('vision-done');
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'A calendar screenshot' } }], usage: { prompt_tokens: 200, completion_tokens: 40 } });
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Noted.' } }], usage: { prompt_tokens: 50, completion_tokens: 10 } });
  };
  const rVision = await AutonomousBrainAgent.execute('What is this?', state(), 'k', 'deepseek/deepseek-v4.1-flash', {
    images: [{ id: 'img1', name: 'pic.png', mimeType: 'image/png', width: 100, height: 100, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
    visionModel: 'nvidia/nemotron-3.5-super-vl',
  });
  assert.equal(rVision.usage.calls, 2);
  assert.equal(rVision.usage.inputTokens, 250);
  assert.equal(rVision.usage.outputTokens, 50);
});


test('a voice turn ends its context with the spoken-reply reminder; other turns do not', async () => {
  const requests = [];
  mockProvider([response('You have two things today.')], requests);
  await AutonomousBrainAgent.execute('What is on today?', state(), undefined, undefined, { voice: true });
  const context = turnContext(requests[0]);
  assert.match(context, /## Voice reply[\s\S]*Never read the context back/);
  assert.match(context, /No markdown\.\s*<\/synapse_context>\s*$/, 'the reminder is the last thing before the user\'s words');
  mockProvider([response('Two things.')], requests);
  await AutonomousBrainAgent.execute('What is on today?', state());
  assert.doesNotMatch(turnContext(requests[1]), /## Voice reply/);
});

const GROQ = { base: 'https://api.groq.com/openai/v1', key: 'gsk_test', model: 'meta-llama/llama-4-scout-17b-16e-instruct', lean: true, label: 'Groq' };

test('a Groq voice turn sends compact, plain requests to Groq with its own key', async () => {
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, auth: opts.headers.Authorization, body: JSON.parse(opts.body) }); return Response.json(response('You have two things today.')); };
  const result = await AutonomousBrainAgent.execute('What is on today?', state(), 'or-key', 'anthropic/claude-sonnet-5.5', { voice: true, chatProvider: GROQ });
  assert.equal(result.queryAnswer, 'You have two things today.');
  assert.equal(calls.length, 1);
  const [{ url, auth, body }] = calls;
  assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(auth, 'Bearer gsk_test');
  assert.equal(body.model, GROQ.model);
  assert.match(body.messages[0].content, /talking with them out loud/);
  assert.doesNotMatch(body.messages[0].content, /## Getting multi-step work done/, 'the full instructions are not sent');
  assert.ok(body.messages.every(m => typeof m.content === 'string' || m.content === null), 'content is plain text');
  assert.ok(body.tools.length <= 12, `compact tool set (${body.tools.length})`);
  assert.ok(body.tools.some(t => t.function.name === 'load_tools'));
  assert.ok(!('usage' in body), 'no OpenRouter-only fields');
});

test('a Groq voice turn falls back to the regular provider when Groq refuses', async () => {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization, model: JSON.parse(opts.body).model });
    if (url.startsWith('https://api.groq.com')) return Response.json({ error: { message: 'Rate limit reached' } }, { status: 429 });
    return Response.json(response('Here is your day.'));
  };
  const progress = [];
  const result = await AutonomousBrainAgent.execute('What is on today?', state(), 'or-key', 'anthropic/claude-sonnet-5.5',
    { voice: true, chatProvider: GROQ, onProgress: m => progress.push(m) });
  assert.equal(result.queryAnswer, 'Here is your day.');
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /openrouter\.ai/);
  assert.equal(calls[1].auth, 'Bearer or-key');
  assert.equal(calls[1].model, 'anthropic/claude-sonnet-5.5');
  assert.ok(progress.some(p => /^Groq: Groq's free per-minute limit was reached\. Using your regular model/.test(p)), progress.join(' | '));
});

test('load_tools adds a tool to a compact turn from the next step', async () => {
  const bodies = [];
  const replies = [response(null, [call('load_tools', { tools: ['create_note'] })]), response('Ready.')];
  globalThis.fetch = async (_url, opts) => { bodies.push(JSON.parse(opts.body)); return Response.json(replies.shift()); };
  await AutonomousBrainAgent.execute('Make a note about the lab', state(), 'or-key', 'x/y', { voice: true, chatProvider: GROQ });
  const names = b => b.tools.map(t => t.function.name);
  assert.ok(!names(bodies[0]).includes('create_note'));
  assert.ok(names(bodies[0]).find(n => n === 'load_tools'));
  assert.ok(names(bodies[1]).includes('create_note'), 'loaded for the next step');
});

test('a Groq turn keeps only the last few messages, shortened, and reports whether Groq answered', async () => {
  const s = state();
  const long = 'A long earlier reply about planning the week. '.repeat(40);
  s.chatHistory = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', content: i % 2 ? long : `Question ${i}`, timestamp: String(i) }));
  const bodies = [], results = [];
  globalThis.fetch = async (_url, opts) => { bodies.push(JSON.parse(opts.body)); return Response.json(response('Sure.')); };
  await AutonomousBrainAgent.execute('And tomorrow?', s, 'or-key', 'x/y', { voice: true, chatProvider: { ...GROQ, onResult: (ok, why) => results.push([ok, why]) } });
  const earlier = bodies[0].messages.slice(1, -1);
  assert.equal(earlier.length, 8, 'last eight messages');
  assert.ok(earlier.every(m => m.content.length <= 320), 'each shortened');
  assert.deepEqual(results, [[true, undefined]]);
});

test('a request too big for Groq goes straight to the regular model with the reason', async () => {
  const s = state();
  const rambling = 'So I was thinking about everything I need to get done this week and how to fit it all in. '.repeat(260);
  const urls = [], results = [];
  globalThis.fetch = async (url) => { urls.push(url); return Response.json(response('Here you go.')); };
  await AutonomousBrainAgent.execute(rambling, s, 'or-key', 'x/y', { voice: true, chatProvider: { ...GROQ, onResult: (ok, why) => results.push([ok, why]) } });
  assert.ok(urls.every(u => !u.startsWith('https://api.groq.com')), 'Groq is not called for an oversized request');
  assert.deepEqual(results, [[false, "this request is too big for Groq's free tier"]]);
});
