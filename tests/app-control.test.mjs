// Iris moving the app: what her words open, what she is told, and who may never have their screen moved.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: '/tmp/synapse-app-control-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { AutonomousBrainAgent } = await load('/src/services/agentDispatcher.ts');
const { resolveAppCall, matchTitle, titleScore, APP_TOOLS } = await load('/src/services/appControl.ts');
const { approvalReason } = await load('/src/services/actionPolicy.ts');
const { findPassage } = await load('/src/utils/revealText.ts');
const { recordPaneTarget, getRecordLocation } = await load('/src/utils/recordNavigation.ts');
const { parseAgentRequest } = await load('/server/routes/agent.ts');

const note = (id, title, content = '', extra = {}) => ({ id, title, subject: title, content, summary: '', status: 'Draft', startDate: '2026-12-01', endDate: '2026-12-01', updatedAt: '2026-12-01T00:00:00.000Z', ...extra });
const state = (over = {}) => ({ userId: 'test', tasks: [], goals: [], habits: [], journalEntries: [], sections: ['Academic'], subsections: { Academic: ['General'] },
  noteFolders: [{ id: 'f1', name: 'Recruiting', parentId: null }], chatHistory: [], openRouterKey: 'test-key', selectedModel: 'test/model', theme: 'light', trackerItems: [], events: [],
  workspaces: [{ id: 'w1', name: 'Career', template: 'career', color: 'blue', createdAt: '2026-01-01' }],
  knowledgeItems: [note('n1', 'How to Apply to Internships', 'Start early. Ask for referrals.', { folderId: 'f1' }), note('n2', 'Internship interview questions'), note('n3', 'Heaps and priority queues')], ...over });
const call = (name, args) => ({ id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
const reply = (content, tool_calls) => ({ choices: [{ finish_reason: tool_calls ? 'tool_calls' : 'stop', message: { content, tool_calls } }] });
async function run(prompt, queue, options = {}, live = state()) {
  const requests = [], commands = [], original = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (!/chat\/completions$/.test(String(url))) return new Response('', { status: 503 }); // Embeddings: fall back to words.
    requests.push(JSON.parse(opts.body)); assert.ok(queue.length, 'unexpected extra model request'); return Response.json(queue.shift());
  };
  try { return { requests, commands, result: await AutonomousBrainAgent.execute(prompt, live, 'test-key', 'test/model', { commit: async () => {}, app: c => { commands.push(c); }, ...options }) }; }
  finally { globalThis.fetch = original; }
}
const names = request => request.tools.map(t => t.function.name);
const lastTool = request => JSON.parse(request.messages.filter(m => m.role === 'tool').at(-1).content);

test('"go to my notes on how to apply to internships" opens the note in one model request', async () => {
  const { requests, commands, result } = await run('can you go to my notes on how to apply to internships', [
    reply('Here are your notes on applying.', [call('open_in_app', { query: 'how to apply to internships', type: 'knowledge', done: true })])]);
  assert.equal(requests.length, 1);
  assert.deepEqual(commands, [{ do: 'record', type: 'knowledge', id: 'n1', title: 'How to Apply to Internships', done: true }]);
  assert.equal(result.queryAnswer, 'Here are your notes on applying.');
  assert.equal(result.status, 'complete');
  assert.equal(result.activity.at(-1).label, 'Opened “How to Apply to Internships”'); assert.equal(result.activity.at(-1).kind, 'app');
});

test('with no words from the model, the reply says what was opened', async () => {
  const { result } = await run('open tasks', [reply(null, [call('open_in_app', { page: 'tasks', done: true })])]);
  assert.equal(result.queryAnswer, 'Opened Tasks.');
});

test('without done, or with other work in the round, the turn carries on', async () => {
  const a = await run('open my heaps note and quiz me', [reply('Opening it.', [call('open_in_app', { query: 'heaps' })]), reply('First question: what is a heap?')]);
  assert.equal(a.requests.length, 2); assert.equal(lastTool(a.requests[1]).ref, 'knowledge:n3');
  const b = await run('open tasks and tell me my habits', [reply('Sure.', [call('query_records', { type: 'habit' }), call('open_in_app', { page: 'tasks', done: true })]), reply('You have none.')]);
  assert.equal(b.requests.length, 2); assert.equal(b.result.queryAnswer, 'You have none.');
});

test('done does not end the turn while plan steps are open', async () => {
  const { requests } = await run('open tasks, then more', [
    reply(null, [call('update_plan', { steps: [{ title: 'Open tasks', status: 'in_progress' }, { title: 'More', status: 'pending' }] })]),
    reply('Opened.', [call('open_in_app', { page: 'tasks', done: true })]),
    reply(null, [call('update_plan', { steps: [{ title: 'Open tasks', status: 'done' }, { title: 'More', status: 'done' }] })]), reply('All set.')]);
  assert.equal(requests.length, 4);
});

test('unclear words open nothing and give the model the candidates', async () => {
  const { requests, commands } = await run('open my internship note', [
    reply('Opening it.', [call('open_in_app', { query: 'internship', done: true })]),
    reply('Here it is.', [call('open_in_app', { ref: 'knowledge:n2', done: true })])]);
  const out = lastTool(requests[1]);
  assert.equal(out.opened, false); assert.deepEqual(out.candidates.map(c => c.ref).sort(), ['knowledge:n1', 'knowledge:n2']);
  assert.deepEqual(commands.map(c => c.id), ['n2']);
});

test('words that are only inside a note still find it, and unknown things are an error', async () => {
  const inside = await run('open the one about referrals', [reply(null, [call('open_in_app', { query: 'referrals' })]), reply('Is it the internships note?')]);
  assert.equal(lastTool(inside.requests[1]).candidates[0].ref, 'knowledge:n1');
  const none = await run('open my zebra note', [reply(null, [call('open_in_app', { query: 'zebra' })]), reply('I can’t find one.')], {}, state({ knowledgeItems: [] }));
  assert.match(lastTool(none.requests[1]).error, /Nothing in the workspace/); assert.equal(none.commands.length, 0);
});

test('a screen that was left alone is reported as an error, not as opened', async () => {
  const { requests, result } = await run('open tasks', [reply('Opened.', [call('open_in_app', { page: 'tasks', done: true })]), reply('They are under Tasks.')], { app: () => false });
  assert.match(lastTool(requests[1]).error, /moved on/); assert.equal(result.queryAnswer, 'They are under Tasks.');
});

test('the tools and their instructions exist only where the user has the app open', async () => {
  const on = await run('hi', [reply('Hey.')], { page: async () => ({ did: [] }) }), off = await run('hi', [reply('Hey.')], { app: undefined });
  for (const { function: { name } } of APP_TOOLS) { assert.ok(names(on.requests[0]).includes(name)); assert.ok(!names(off.requests[0]).includes(name)); }
  assert.match(JSON.stringify(on.requests[0].messages[0]), /Operating the app/); assert.doesNotMatch(JSON.stringify(off.requests[0].messages[0]), /Operating the app/);
  const body = { message: { id: 'm', role: 'user', content: 'hi', timestamp: '' } };
  assert.equal(parseAgentRequest({ ...body, app: true }).app, true); assert.equal(parseAgentRequest(body).app, undefined); assert.equal(parseAgentRequest({ ...body, app: 'yes' }).app, undefined);
});

test('moving the screen never waits for approval, even with "ask before every change" on', () => {
  for (const { function: { name } } of APP_TOOLS) assert.equal(approvalReason(name, { untrustedRead: true, changes: 50, askBeforeChanges: true }), null);
});

test('titles: word forms match, numbers must be equal, a tie has no winner', () => {
  assert.ok(titleScore('apply to internships', 'Applying for an internship') >= 0.7);
  assert.equal(titleScore('CS 2110', 'CS 2110'), 1); assert.ok(titleScore('CS 2110', 'CS 2340') < 0.5);
  assert.equal(titleScore('heaps', 'Linear algebra'), 0);
  const twins = state({ knowledgeItems: [note('a', 'Meeting'), note('b', 'Meeting')] });
  assert.equal(matchTitle(twins, 'meeting').match, undefined); assert.equal(matchTitle(twins, 'meeting').candidates.length, 2);
  const tasks = state({ tasks: [{ id: 't1', title: 'Problem set', completed: true, status: 'completed' }, { id: 't2', title: 'Problem set', completed: false, status: 'not_started' }] });
  assert.equal(matchTitle(tasks, 'problem set').match.id, 't2', 'the open one wins');
});

test('pages, views, folders and side by side become exact targets; wrong ones explain themselves', () => {
  const s = state(), open = args => resolveAppCall('open_in_app', args, s).command;
  assert.deepEqual(open({ page: 'career', view: 'applications' }).target, { tab: 'workspace:w1', workspacePanel: 'job_application' });
  assert.deepEqual(open({ page: 'settings', view: 'permissions' }).target, { tab: 'settings', settingsSection: 'permissions' });
  assert.deepEqual(open({ query: 'recruiting', type: 'knowledge' }).target, { tab: 'knowledge', folderId: 'f1' });
  assert.equal(open({ ref: '[knowledge:n1]', beside: true }).beside, true);
  assert.equal(open({ ref: 'knowledge:n1', passage: ' Ask for referrals ' }).reveal, 'Ask for referrals');
  assert.throws(() => open({ page: 'tasks', view: 'nutrition' }), /no "nutrition" view/);
  assert.throws(() => open({ page: 'health' }), /no health workspace/);
  assert.throws(() => open({ ref: 'knowledge:gone' }), /no note with the ID/);
  assert.throws(() => open({ ref: 'https://example.com' }), /type:ID/);
  assert.throws(() => open({}), /Say what to open/); assert.throws(() => open({ page: 'tasks', query: 'x' }), /only one/);
  assert.deepEqual(recordPaneTarget('knowledge', 'n1', getRecordLocation(s, 'knowledge', 'n1')), { tab: 'knowledge', noteId: 'n1', folderId: 'f1' });
});

test('a passage is found whatever its spacing, case and markdown marks', () => {
  const text = 'Intro\nAsk for   Referrals early, then apply.';
  const { start, end } = findPassage(text, '**ask for referrals** early');
  assert.equal(text.slice(start, end), 'Ask for   Referrals early');
  assert.equal(findPassage(text, 'nothing like it'), null);
});
