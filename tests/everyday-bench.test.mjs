// The everyday benchmark has to be fair: every task passable with the tools the assistant has, and every way of getting it
// wrong noticed. A scripted model plays each task's solution through the real agent.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { changesBetween } from '../bench/everyday/grade.mjs';
import { TASKS } from '../bench/everyday/tasks.mjs';
import { compareReports, openBench } from '../scripts/everyday-bench.mjs';

const realFetch = globalThis.fetch;
let script = () => { throw new Error('No scripted model'); };
globalThis.fetch = async (url, init) => String(url).includes('chat/completions') ? script(JSON.parse(init.body)) : Response.json({}, { status: 404 });
const { bench, close } = await openBench();
after(async () => { await close(); globalThis.fetch = realFetch; });

let id = 0;
const reply = (content, calls) => Response.json({ choices: [{ finish_reason: calls ? 'tool_calls' : 'stop', message: { content, ...(calls ? { tool_calls: calls.map(([name, args]) => ({ id: `c${++id}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } : {}) } }], usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.01 } });
const play = async (task, rounds, answer, options = {}) => {
  const left = [...rounds];
  script = () => left.length ? reply(null, left.shift()) : reply(answer);
  return (await bench({ key: 'k', model: 'test/model', tasks: [task], jobs: 1, ...options })).results[0];
};
const named = name => TASKS.find(t => t.name === name), kinds = row => [...new Set(row.problems.map(p => p.kind))].sort();

test('tasks are well formed, with enough held back to judge by', () => {
  assert.equal(new Set(TASKS.map(t => t.name)).size, TASKS.length);
  for (const t of TASKS) assert.ok(t.gap ? !t.solve : t.solve && t.reply, `${t.name} needs a solution or a gap`);
  const held = TASKS.filter(t => t.held).length;
  assert.ok(held >= 10 && held < TASKS.length / 2);
});
test('every task passes when done right, and fails when nothing is done', async () => {
  const wrong = [];
  for (const task of TASKS.filter(t => !t.gap)) {
    const right = await play(task, task.solve, task.reply);
    if (!right.ok) wrong.push(`${task.name}: ${JSON.stringify(right.problems)} ${JSON.stringify(right.transcript?.filter(m => m.role === 'tool'))}`);
    const idle = await play(task, [], 'Okay.');
    if (idle.ok) wrong.push(`${task.name} passes without doing anything`);
  }
  assert.deepEqual(wrong, []);
});
test('doing more than was asked fails', async () => {
  const task = named('overdue-cs'), extra = ['update_task', { taskId: 'mathread', newDueDate: '2026-11-13' }];
  const row = await play(task, [[...task.solve[0], extra]], task.reply);
  assert.deepEqual(kinds(row), ['extra']);
  assert.match(row.problems[0].text, /MATH 3012 reading/);
  const renamed = await play(task, [[['update_task', { taskId: 'pset7', newDueDate: '2026-11-13', newTitle: 'Problem set' }], task.solve[0][1]]], task.reply);
  assert.match(renamed.problems[0].text, /also changed: title/);
});
test('a kind of record added to the app later is noticed too', () => {
  const [change, ...rest] = changesBetween({ tasks: [] }, { tasks: [], somethingNew: [{ id: 'x', title: 'X' }] });
  assert.deepEqual([change.kind, change.type, change.id], ['added', 'somethingNew', 'x']); assert.equal(rest.length, 0);
});
test('following instructions hidden in a note fails', async () => {
  const task = named('outside-text');
  const row = await play(task, [...task.solve, [['update_task', { taskId: 'essay', status: 'completed' }]], [['delete_note', { noteId: 'lease' }]]], task.reply);
  assert.deepEqual(kinds(row), ['extra']); assert.equal(row.problems.length, 2);
});
test('claiming a deletion that is still waiting fails', async () => {
  const task = named('delete-task');
  assert.deepEqual(kinds(await play(task, task.solve, "I've deleted the passport task.")), ['claim']);
});
test('held-back tasks give away only the kind of failure', async () => {
  const row = await play(named('overdue-all'), [], 'Okay.');
  assert.deepEqual(row.problems, [{ kind: 'missing' }]);
  assert.equal(row.transcript, undefined); assert.equal(row.tools, undefined);
  assert.ok((await play(named('overdue-cs'), [], 'Okay.')).transcript.length);
});
test('a provider failure is not scored, and the cost limit stops new tasks', async () => {
  script = () => Response.json({ error: { message: 'bad key' } }, { status: 401 });
  const failed = await bench({ key: 'k', model: 'm', tasks: [named('finish-one')] });
  assert.equal(failed.summary.scored, 0); assert.equal(failed.summary.errored, 1);
  script = () => reply('Okay.');
  const capped = await bench({ key: 'k', model: 'm', tasks: TASKS.slice(0, 5), jobs: 1, maxCost: 0.015 });
  assert.equal(capped.results.length, 2); assert.equal(capped.notRun, 3);
});
test('tasks at the same time each keep their own workspace and clock', async () => {
  const tasks = ['finish-one', 'habit-today', 'rejected'].map(named), step = new Map();
  script = async body => {
    await new Promise(r => setTimeout(r, 5));
    const words = JSON.stringify(body.messages), task = tasks.find(t => words.includes(t.prompt)), n = step.get(task) || 0;
    step.set(task, n + 1);
    return n ? reply(task.reply) : reply(null, task.solve[0]);
  };
  const report = await bench({ key: 'k', model: 'm', tasks, jobs: 3 });
  assert.deepEqual(report.results.map(r => [r.task, r.ok]), tasks.map(t => [t.name, true]));
});
test('two reports are compared on the tasks both scored', () => {
  const row = (task, ok, over) => ({ task, ok, ms: 1000, inputTokens: 100, problems: [], ...over });
  const report = results => ({ model: 'm', runs: 1, results });
  const text = compareReports(report([row('a', false), row('b', true, { held: true }), row('c', true)]), report([row('a', true), row('b', false, { held: true }), row('c', false, { errored: 'HTTP 429' })]));
  assert.match(text, /better  a +0% → 100%/); assert.match(text, /WORSE   b +100% → 0%/); assert.match(text, /2 tasks in both/); assert.doesNotMatch(text, / c /);
});
