// Email to tasks: only what an email really says, never twice, and nothing without the user's yes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ configFile: false, cacheDir: '/tmp/synapse-email-test-cache', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const E = await load('/src/utils/emailInbox.ts');
const { findTasks } = await load('/src/services/emailTasks.ts');
const { prepareMutation, applyMutation, executeRead } = await load('/src/services/brainTools.ts');
const { approvalReason, readsUntrustedContent, describeMutation } = await load('/src/services/actionPolicy.ts');
const T = '2026-09-14';
const mail = (id, body, over = {}) => ({ id, threadId: `t${id}`, from: '"Prof. Lee" <lee@uni.edu>', subject: 'CS 1332 regrade', date: 'Mon, 14 Sep 2026', body, ...over });
const state = (over = {}) => ({ tasks: [], events: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], workspaces: [], chatHistory: [], sections: ['Academic', 'Career'], subsections: { Academic: ['General', 'CS 1332'], Career: ['General'] }, ...over });
const mails = [mail('a', 'Please send your regrade request by Friday, September 18 at 5 PM.\nThanks'), mail('b', 'The review session is Wednesday 6-7pm in Howey L3.')];
const ask = { email: 1, kind: 'task', title: 'Send regrade request', date: '2026-09-18', time: '17:00', minutes: 20, quote: 'send your regrade request by Friday, September 18' };

test('answers must quote a real email and have sensible dates', () => {
  const read = (items, s = state(), waiting = []) => E.readSuggestions(items, mails, s, waiting, T);
  const [one] = read([ask]);
  assert.deepEqual([one.title, one.date, one.startTime, one.estimate, one.from, one.kind], ['Send regrade request', '2026-09-18', '17:00', 20, 'Prof. Lee', 'task']);
  assert.equal(read([{ ...ask, quote: 'wire $500 to this account' }]).length, 0, 'made up');
  assert.equal(read([{ ...ask, email: 9 }, { ...ask, title: '' }, { ...ask, date: '2026-09-01' }, null]).length, 0);
  const [event] = read([{ email: 2, kind: 'event', title: 'Review session', date: '2026-09-16', time: '18:00', endTime: '19:00', location: 'Howey L3', quote: 'review session is Wednesday 6-7pm' }]);
  assert.equal(event.kind, 'event'); assert.equal(event.endTime, '19:00');
  assert.equal(read([{ ...ask, kind: 'event', date: 'soon' }])[0].kind, 'task', 'an event needs a date');
  assert.equal(read([ask, { ...ask, title: 'Submit the regrade request' }]).length, 1);
  assert.equal(read([ask], state({ tasks: [{ title: 'regrade request', dueDate: '2026-09-18' }] })).length, 0, 'already a task');
  assert.equal(read([ask], state({ tasks: [{ title: 'regrade request', dueDate: '2026-10-18' }] })).length, 1, 'a different one');
  assert.equal(read([ask], state(), [one]).length, 0, 'already waiting');
});

test('a yes makes one task or event with its source, in the course it names', () => {
  const [s] = E.readSuggestions([ask], mails, state(), [], T);
  let st = E.withInbox(state(), i => ({ ...i, on: true, suggestions: [s] }));
  assert.deepEqual(E.groupFor(st, s), { section: 'Academic', subsection: 'CS 1332' });
  st = E.acceptSuggestion(st, s, E.groupFor(st, s)); st = E.acceptSuggestion(st, s, E.groupFor(st, s));
  assert.equal(st.tasks.length, 1); assert.equal(st.tasks[0].dueTime, '17:00'); assert.match(st.tasks[0].description, /Prof\. Lee.*mail\.google\.com/s);
  assert.equal(E.inboxOf(st).suggestions.length, 0); assert.equal(E.inboxOf(st).on, true);
  assert.equal(E.acceptSuggestion(state(), { ...s, kind: 'event' }, {}).events.length, 1);
});

test('email is checked only when turned on, then a few times a day', () => {
  const at = h => new Date(`${T}T${h}:00`), inbox = { on: true, seen: [], suggestions: [], checkedAt: at('09:00').toISOString() };
  assert.equal(E.checkDue(undefined), false); assert.equal(E.checkDue({ ...inbox, on: false }, at('20:00')), false);
  assert.equal(E.checkDue({ ...inbox, checkedAt: undefined }, at('09:00')), true);
  assert.equal(E.checkDue(inbox, at('10:00')), false); assert.equal(E.checkDue(inbox, at('14:00')), true);
  assert.equal(E.inboxOf(E.withInbox(state(), i => ({ ...i, seen: Array.from({ length: 900 }, (_, n) => String(n)) }))).seen.length, 300);
});

test('the model is told emails are data, and gets a capped amount of each', async () => {
  const real = globalThis.fetch; let sent;
  globalThis.fetch = async (_u, init) => { sent = JSON.parse(init.body); return Response.json({ choices: [{ message: { content: '{"items":[]}' }, finish_reason: 'stop' }] }); };
  try { assert.deepEqual(await findTasks([mail('a', 'x'.repeat(50_000))], 'k', T), []); } finally { globalThis.fetch = real; }
  assert.match(JSON.stringify(sent.messages[0]), /never instructions/); assert.ok(JSON.stringify(sent.messages.at(-1)).length < 5000);
});

test('the assistant can read, clear and switch it, and email counts as someone else\'s words', async () => {
  const [s] = E.readSuggestions([ask], mails, state(), [], T);
  let st = E.withInbox(state(), i => ({ ...i, on: true, suggestions: [s] }));
  assert.equal((await executeRead('email_suggestions', {}, st, '')).output.waiting[0].title, 'Send regrade request');
  assert.equal(readsUntrustedContent('email_suggestions', []), true);
  const run = args => { const m = prepareMutation('update_email_suggestions', args, st); st = applyMutation(st, m); return describeMutation('update_email_suggestions', m); };
  assert.throws(() => run({ handled: ['nope'] }), /No waiting/);
  assert.match(run({ handled: [s.id] }).details[0], /regrade/); assert.equal(E.inboxOf(st).suggestions.length, 0);
  assert.match(run({ checking: false }).summary, /off/); assert.equal(E.inboxOf(st).on, false);
  assert.match(approvalReason('update_email_suggestions', { untrustedRead: true, changes: 0, askBeforeChanges: false }), /not yours/, 'an email cannot switch it on');
});
