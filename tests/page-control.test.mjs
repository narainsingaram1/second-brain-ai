// Iris working the page (use_page): which control her words mean, what waits for the user, how a turn that starts on
// the server comes back to the app, and what she is told. The DOM side is in page-control-chrome.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: '/tmp/synapse-page-control-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { AutonomousBrainAgent } = await load('/src/services/agentDispatcher.ts');
const { pickControl, pressReason, isRisky, saysMore, sameRisk, outline, mentions } = await load('/src/utils/pageMatch.ts');
const { needsPage, joinTurns, doneSoFar, PAGE_NAMES } = await load('/src/services/appControl.ts');
const { parseAgentRequest } = await load('/server/routes/agent.ts');

const c = (ref, name, extra = {}) => ({ ref, kind: 'button', name, ...extra });
const gate = { untrustedRead: false, changes: 0, askBeforeChanges: false };
const state = () => ({ userId: 'test', tasks: [], goals: [], habits: [], journalEntries: [], sections: ['Academic'], subsections: { Academic: ['General'] }, noteFolders: [], chatHistory: [],
  openRouterKey: 'test-key', selectedModel: 'test/model', theme: 'light', trackerItems: [], events: [], workspaces: [], knowledgeItems: [] });
const call = (name, args) => ({ id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
const reply = (content, tool_calls) => ({ choices: [{ finish_reason: tool_calls ? 'tool_calls' : 'stop', message: { content, tool_calls } }] });
async function run(prompt, queue, options = {}) {
  const requests = [], commands = [], worked = [], original = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { requests.push(JSON.parse(opts.body)); assert.ok(queue.length, 'unexpected extra model request'); return Response.json(queue.shift()); };
  const page = options.pageResult === null ? undefined : async (request, gate) => { worked.push({ request, gate }); return options.pageResult?.(request, worked.length) ?? { did: (request.steps || []).map(s => `Pressed “${s.target}”`) }; };
  try { return { requests, commands, worked, result: await AutonomousBrainAgent.execute(prompt, state(), 'test-key', 'test/model', { commit: async () => {}, app: x => { commands.push(x); }, page, ...options }) }; }
  finally { globalThis.fetch = original; }
}
const lastTool = request => JSON.parse(request.messages.filter(m => m.role === 'tool').at(-1).content);
const press = (target, more) => ({ action: 'press', target, ...more });

test('words find the control: counts are ignored, an exact name beats a longer one, a #number is exact', () => {
  const tasks = [c(1, 'All 8'), c(2, 'In progress 2'), c(3, 'Completed 2'), c(4, 'Status for Lab', { kind: 'list', also: ['In progress'] }), c(5, 'Add task'), c(6, 'Add task to CS 1332')];
  assert.equal(pickControl(tasks, 'in progress').match.ref, 2);
  assert.equal(pickControl(tasks, 'the Completed tab').match.ref, 3);
  assert.equal(pickControl(tasks, 'add task').match.ref, 5);
  assert.equal(pickControl(tasks, 'add task to cs 1332').match.ref, 6);
  assert.equal(pickControl(tasks, '#6').match.ref, 6);
  assert.equal(pickControl(tasks, 'archive').match, undefined);
});

test('equal fits are never guessed between, but a repeat in an empty message is not a second choice', () => {
  const twins = pickControl([c(1, 'Edit'), c(2, 'Edit')], 'edit');
  assert.equal(twins.match, undefined); assert.equal(twins.candidates.length, 2);
  assert.equal(pickControl([c(1, 'New course', { spare: true }), c(2, 'New course')], 'new course').match.ref, 2);
  // "in": the closest one wins, and nothing near those words means nothing is pressed.
  const rows = [c(1, 'Edit'), c(2, 'Edit')];
  assert.equal(pickControl(rows, 'edit', x => x.ref === 2 ? 40 : 900).match.ref, 2);
  const far = pickControl(rows, 'edit', () => null);
  assert.equal(far.match, undefined); assert.equal(far.candidates.length, 2);
  assert.ok(mentions('Physics essay, due Friday', 'the physics essay')); assert.ok(!mentions('CS 2340 project', 'CS 2110'));
});

test('removing and overwriting always ask; tidying the view never does', () => {
  for (const name of ['Delete', 'Delete task Essay', 'Remove class time 1', 'Discard', 'Reset', 'Disconnect', 'Import backup', 'Empty trash', 'Sign out']) assert.ok(pressReason(c(1, name), gate), name);
  assert.ok(pressReason(c(1, 'Go', { danger: true }), gate)); assert.ok(pressReason(c(1, 'Open in Gmail', { leaves: true }), gate));
  for (const name of ['Clear search', 'Reset zoom', 'Remove filter', 'Calendar', 'Start workout', 'Send email to Prof. Li', 'Save', 'Undeleted']) assert.equal(pressReason(c(1, name), gate), null, name);
});

test('"ask before every change", untrusted text and many changes also stop ordinary presses, but not looking around', () => {
  for (const ctx of [{ ...gate, askBeforeChanges: true }, { ...gate, untrustedRead: true }, { ...gate, changes: 5 }]) {
    assert.ok(pressReason(c(1, 'Essay: mark as completed'), ctx)); assert.ok(pressReason(c(1, 'Save'), ctx));
    for (const view of [c(1, 'Grades', { kind: 'tab' }), c(1, 'Checklist', { view: true }), c(1, 'Next day'), c(1, 'Close')]) assert.equal(pressReason(view, ctx), null, view.name);
  }
});

test('one yes covers the page asking the same thing, not one that says more', () => {
  assert.ok(sameRisk('Delete', 'Delete habit "Read"?')); assert.ok(!sameRisk('Delete', 'Discard your drawing?')); assert.ok(!sameRisk('Save', 'Delete it?'));
  assert.ok(!saysMore('Delete habit "All 3 of its laps"?'), 'words in a title are not the app’s own');
  for (const q of ['Delete “Essay”? This can\'t be undone.', 'Delete the "Finance" section? All tasks inside will be moved to another section.', 'Delete all 12 items for good?']) assert.ok(saysMore(q), q);
  assert.ok(isRisky(c(1, 'Confirm delete')));
});

test('the outline keeps forms whole, folds long runs, and leaves out headings with nothing under them', () => {
  const rows = Array.from({ length: 40 }, (_, i) => c(i + 10, `Delete task ${i}`, { group: 'row' }));
  const text = outline([{ heading: 'Empty part' }, { heading: 'Tasks' }, c(1, 'Calendar', { state: 'off' }), ...rows, ...Array.from({ length: 12 }, (_, i) => c(i + 100, `Field ${i}`, { kind: 'field', group: 'f' }))]);
  assert.ok(!text.includes('Empty part')); assert.match(text, /## Tasks\n#1 button "Calendar" \(off\)/);
  assert.match(text, /38 more like "Delete task 2"/); assert.equal(text.match(/Delete task/g).length, 3); assert.equal(text.match(/ field /g).length, 12);
  assert.ok(outline(Array.from({ length: 900 }, (_, i) => c(i, `Thing number ${i}`))).length < 6200);
});

test('"show only in progress" is one model request, and the page is left in view', async () => {
  const { requests, commands, worked, result } = await run('show only what is in progress', [reply('Here they are.', [call('use_page', { page: 'tasks', steps: [press('In progress')], done: true })])]);
  assert.equal(requests.length, 1); assert.deepEqual(worked[0].request, { go: { do: 'page', target: { tab: 'tasks' }, title: 'Tasks' }, steps: [press('In progress')], done: true });
  assert.deepEqual(commands, [{ do: 'used', summary: 'Pressed “In progress”', done: true }]);
  assert.equal(result.queryAnswer, 'Here they are.'); assert.equal(result.activity.at(-1).label, 'Pressed “In progress”'); assert.equal(result.activity.at(-1).kind, 'page');
});

test('a step that failed goes back to the model, even with done, and nothing is claimed', async () => {
  const { requests, commands, result } = await run('press archive', [reply('Archived.', [call('use_page', { steps: [press('Archive')], done: true })]), reply('There is no Archive button here.')],
    { pageResult: () => ({ did: [], failed: 'There is no "Archive" on this page right now.', page: { controls: '#1 button "All"' } }) });
  assert.equal(requests.length, 2); assert.match(lastTool(requests[1]).failed, /no "Archive"/); assert.equal(lastTool(requests[1]).pageOf, 'app');
  assert.equal(commands.length, 0); assert.equal(result.queryAnswer, 'There is no Archive button here.');
});

test('changes made by pressing count towards the limit, and untrusted page text raises the guard', async () => {
  const { worked } = await run('tick these off', [reply(null, [call('use_page', { steps: [press('a')] })]), reply(null, [call('use_page', { steps: [press('b')] })]), reply('Done.')],
    { pageResult: (request, n) => ({ did: [`Pressed ${n}`], changedRecords: 3, untrusted: true }) });
  assert.deepEqual(worked.map(w => [w.gate.changes, w.gate.untrustedRead]), [[0, false], [3, true]]);
});

test('on the server the turn is handed over instead, and only to an app that can take it', async () => {
  const { requests, result } = await run('press start', [reply(null, [call('use_page', { steps: [press('Start')] })])], { pageResult: null, canHandOff: true });
  assert.equal(requests.length, 1); assert.equal(result.handOff, true); assert.equal(result.queryAnswer, '');
  const old = await run('press start', [reply('I can’t from here.')], { pageResult: null });
  assert.ok(!old.requests[0].tools.some(t => t.function.name === 'use_page'), 'an app that is older than the server is never handed anything');
  const body = { message: { id: 'm', role: 'user', content: 'hi', timestamp: '' } };
  assert.equal(parseAgentRequest({ ...body, app: true, page: true }).page, true); assert.equal(parseAgentRequest({ ...body, page: true }).page, undefined);
});

test('the rest of a handed over turn knows what is done, and the reply reports all of it', () => {
  const usage = (ms, calls) => ({ ms, calls, model: 'm', inputTokens: 10, outputTokens: 2, cost: 0.01, costComplete: true });
  const base = { actionType: 'query_brain', entityType: 'query', headline: '', explanation: '', citations: [], status: 'complete' };
  const first = { ...base, handOff: true, queryAnswer: '', actions: [{ action: 'create_task', type: 'task', record: { id: 't1' } }], approvals: [{ id: 'a1', summary: 'Delete task "Old"' }], usage: usage(900, 1) };
  assert.match(doneSoFar(first), /create_task: t1/); assert.match(doneSoFar(first), /waiting for approval: Delete task "Old"/); assert.equal(doneSoFar({ ...base, actions: [] }), '');
  const joined = joinTurns(first, { ...base, queryAnswer: 'All set.', actions: [], usage: usage(600, 2) });
  assert.equal(joined.queryAnswer, 'All set.'); assert.equal(joined.handOff, undefined); assert.equal(joined.actions.length, 1); assert.equal(joined.approvals.length, 1);
  assert.equal(joined.usage.ms, 1500); assert.equal(joined.usage.calls, 3); assert.equal(joined.usage.cost, 0.02);
});

test('requests that need the page are recognised, and ordinary ones still run on the server', () => {
  for (const p of ['switch to calendar view', 'show only overdue', 'start my workout', 'record this lecture', 'flip the card', 'turn on completed', 'press save']) assert.ok(needsPage(p), p);
  for (const p of ['what should I focus on today?', 'add a task to email Prof. Li', 'summarize my raft note']) assert.ok(!needsPage(p), p);
  assert.ok(needsPage('now the other one', [{ role: 'assistant', activity: [{ kind: 'page', label: '' }] }]));
});

const components = async () => { const dir = new URL('../src/components/', import.meta.url); const names = (await readdir(dir, { recursive: true })).filter(n => n.endsWith('.tsx'));
  return new Map(await Promise.all(names.map(async n => [n, await readFile(new URL(n, dir), 'utf8')]))); };
test('the button names she is told exist on the pages', async () => {
  const all = [...(await components()).values()].join('\n');
  for (const [page, names] of Object.entries(PAGE_NAMES)) for (const name of names) assert.ok(new RegExp(`["'>\`]\\s*${name}\\b|\\s${name}\\s*<|^\\s*${name}\\s*$`, 'm').test(all), `${page}: no "${name}" button any more. Fix PAGE_NAMES in src/services/appControl.ts.`);
});
test('what decides Iris’s own powers, and every key or password, is marked as the user’s', async () => {
  const files = await components();
  for (const name of ['PermissionsSettings', 'BrowserAgentSettings', 'DesktopControlSettings', 'SavedLoginsSettings', 'AgentToolsSettings', 'AuthModal', 'ManagedAccountModal']) assert.match(files.get(`${name}.tsx`), /data-iris-off="[^"]+"/, name);
  // Voice settings live inside voice mode, never part of the page she works. ManagedRoot is the sign-in screen, before the app is there.
  const apart = ['GroqVoiceSettings.tsx', 'ManagedRoot.tsx'];
  for (const [name, text] of files) if (/type=(?:"password"|\{[^}]*"password")/.test(text) && !apart.includes(name)) assert.ok(text.includes('data-iris-off="'), `${name} has a password field: put data-iris-off="why" on the part around it`);
});
