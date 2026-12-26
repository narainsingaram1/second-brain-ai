import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: '/tmp/synapse-catch-up-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { parseWhen } = await load('/src/utils/whenText.ts');
const { slipping, snoozeSlips, newReports, WORTH_A_LOOK, FOREVER } = await load('/src/utils/radar.ts');
const { dueNudges, eveningLines, askedReminders, deviceClock, remindIn, shiftDay } = await load('/src/utils/nudges.ts');
const { undoOf } = await load('/src/utils/catchUp.ts');
const { rollRepeats } = await load('/src/utils/repeat.ts');
const { normalizeTask } = await load('/src/utils/taskState.ts');
const { getLocalDateString } = await load('/src/utils/habitStreaks.ts');
const { prepareMutation, applyMutation, executeRead, mutationRecords } = await load('/src/services/brainTools.ts');
const { describeMutation } = await load('/src/services/actionPolicy.ts');
const { lifeSnapshot } = await load('/src/services/agentDispatcher.ts');
const { applyStoredRecord, applyStoredRecords } = await load('/src/services/brainRecords.ts');
const { inZone } = await load('/server/lib/zone.ts');
const { dueReminders } = await load('/server/lib/reminders.ts');

const NOW = new Date(2026, 11, 23, 14, 30), TODAY = '2026-12-23'; // A Wednesday afternoon.
const task = (id, over = {}) => normalizeTask({ id, title: id, dueDate: '', priority: 'medium', section: 'Academic', status: 'not_started', ...over });
const base = (over = {}) => ({ userId: 'u', tasks: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], events: [], workspaces: [], noteFolders: [], conversations: [], sections: ['Academic'], subsections: { Academic: ['General'] },
  chatHistory: [], openRouterKey: '', selectedModel: '', theme: 'light', study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, ...over });
const kinds = (state, now = NOW) => slipping(state, { now }).map(s => s.kind);

test('dates, times and reminders are read from quick notes, and other numbers are left alone', () => {
  const cases = {
    'submit essay monday 5pm': { title: 'Submit essay', dueDate: '2026-12-28', dueTime: '17:00' },
    'email prof by friday': { title: 'Email prof', dueDate: '2026-12-25' },
    'submit project next friday': { title: 'Submit project', dueDate: '2027-01-01' },
    'Problem set 3 due jan 5': { title: 'Problem set 3', dueDate: '2027-01-05' },
    'pay rent on the 1st': { title: 'Pay rent', dueDate: '2027-01-01' },
    'dinner sat 7pm': { title: 'Dinner', dueDate: '2026-12-26', dueTime: '19:00' },
    'remind me to call mom in 2 hours': { title: 'Call mom', dueDate: TODAY, remindAt: `${TODAY}T16:30` },
    'remind me to call mom': { title: 'Call mom', dueDate: TODAY, remindAt: `${TODAY}T18:00` },
    'in 20 min check oven': { title: 'Check oven', dueDate: TODAY, remindAt: `${TODAY}T14:50` },
    'essay due in 3 days': { title: 'Essay', dueDate: '2026-12-26' },
    // Ordinary words that look like dates.
    'read chapter 4': { title: 'Read chapter 4' }, 'review 1/2 of notes': { title: 'Review 1/2 of notes' }, 'may start essay': { title: 'May start essay' },
    'buy sun screen': { title: 'Buy sun screen' }, 'march madness bracket': { title: 'March madness bracket' }, 'midnight snack run': { title: 'Midnight snack run' },
  };
  for (const [text, want] of Object.entries(cases)) assert.deepEqual(parseWhen(text, NOW), want, text);
});

test('what is slipping: late work, big work not started, exams with no prep, and each goes away once dealt with', () => {
  const s = base({
    tasks: [task('Lab report', { dueDate: '2026-12-21', priority: 'high' }), task('Term paper', { dueDate: '2026-12-26', estimate: 300 }), task('Quick email', { dueDate: '2026-12-26', estimate: 15 }), task('Apply for aid', { priority: 'urgent' })],
    events: [{ id: 'e1', title: 'Biology midterm', kind: 'event', date: '2026-12-28' }, { id: 'e2', title: 'Lunch with Sam', kind: 'event', date: '2026-12-24' }],
  });
  const slips = slipping(s, { now: NOW });
  assert.deepEqual(slips.map(x => x.kind), ['overdue', 'exam', 'start', 'undated']);
  assert.equal(slips[0].why, '2 days late');
  assert.match(slips.find(x => x.kind === 'start').why, /5h of work, due Sat, Dec 26, not started/);
  assert.equal(slips.find(x => x.kind === 'exam').task.dueDate, '2026-12-26');
  // Prep on the list, work under way, and a finished task are no longer slipping.
  const fixed = { ...s, tasks: [task('Study for biology', { dueDate: '2026-12-27' }), task('Term paper', { dueDate: '2026-12-26', estimate: 300, status: 'in_progress' }), task('Lab report', { dueDate: '2026-12-21', status: 'completed' })] };
  assert.deepEqual(kinds(fixed), []);
});

test('many very late tasks are one item, so the list never drowns in them', () => {
  const s = base({ tasks: Array.from({ length: 30 }, (_, i) => task(`Old ${i}`, { dueDate: '2026-10-01' })) });
  const [only, ...rest] = slipping(s, { now: NOW });
  assert.equal(rest.length, 0); assert.equal(only.kind, 'stale'); assert.match(only.title, /^30 tasks/); assert.ok(only.urgency >= WORTH_A_LOOK);
});

test('promises in notes and the journal are found unless they are already tasks', () => {
  const note = (id, content, over = {}) => ({ id, subject: id, title: id, content, summary: '', status: 'Draft', startDate: TODAY, endDate: TODAY, updatedAt: '2026-12-20T10:00:00.000Z', ...over });
  const journal = (id, content, date = '2026-12-22') => ({ id, date, title: 'Day', content, mood: 'neutral', wins: [], challenges: [], tags: [] });
  const s = base({
    tasks: [task('Return library books', { status: 'completed' })],
    knowledgeItems: [note('Club', '# Plan\n- [x] book room\n- [ ] email the treasurer about funding'), note('Trip', '- [ ] tent\n- [ ] warm sleeping bag\n- [ ] first aid kit'), note('Article', '- [ ] subscribe to our newsletter', { source: { kind: 'web', capturedAt: '' } }), note('Ancient', '- [ ] renew something', { updatedAt: '2026-01-01T00:00:00.000Z' })],
    journalEntries: [journal('j1', 'Long day. I need to return the library books. I really should call the financial aid office because it closes Friday. I should be happier.'), journal('j2', 'I have to buy stamps', '2026-11-01'), journal('j3', 'I still need to ask Dr. Lee for a letter. Then rest.')],
  });
  const slips = slipping(s, { now: NOW });
  assert.deepEqual(slips.map(x => x.title).sort(), ['3 things left to do in “Trip”', 'Ask Dr. Lee for a letter', 'Call the financial aid office', 'Email the treasurer about funding']);
  const added = { ...s, tasks: [...s.tasks, task('Call the financial aid office'), task('Email treasurer about funding')] };
  assert.deepEqual(slipping(added, { now: NOW }).map(x => x.type).sort(), ['journal', 'knowledge']);
});

test('streaks, lapsed habits, follow-ups, approvals and unwritten recordings are caught', () => {
  const days = (from, to) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [shiftDay(TODAY, -(from + i)), true]));
  const habit = (id, streak, history) => ({ id, name: id, frequency: 'daily', streak, bestStreak: streak, history });
  const s = base({
    habits: [habit('Run', 9, days(1, 9)), habit('Read', 0, days(7, 20)), habit('New', 0, {})],
    trackerItems: [{ id: 't1', kind: 'job_application', title: 'SWE Intern', subject: 'Stripe', status: 'applied', fields: { followUpDate: '2026-12-22' }, history: {}, streak: 0, bestStreak: 0, createdAt: '', updatedAt: '' },
      { id: 't2', kind: 'job_application', title: 'PM', subject: 'Figma', status: 'rejected', fields: { followUpDate: '2026-12-22' }, history: {}, streak: 0, bestStreak: 0, createdAt: '', updatedAt: '' }],
    conversations: [{ id: 'c1', title: 'x', updatedAt: '2026-12-22T00:00:00.000Z', messages: [{ id: 'm', role: 'assistant', content: '', timestamp: '', approvals: [{ id: 'a1', tool: 'delete_task', summary: 'Delete task "Old"', details: [], reason: '', status: 'pending', remote: false }] }] }],
    knowledgeItems: [{ id: 'n1', subject: 'Lecture 9', summary: '', status: 'Draft', startDate: TODAY, endDate: TODAY, recording: { durationSec: 60, recordedAt: '', notesPending: true } }],
  });
  assert.deepEqual(kinds(s).sort(), ['approval', 'follow_up', 'habit', 'recording']);
  assert.ok(kinds(s, new Date(2026, 11, 23, 20)).includes('streak')); // Only worth saying once the day is getting on.
});

test('putting something off hides it until its day, and undo reverses only that step', () => {
  const s = base({ tasks: [task('A', { dueDate: '2026-12-22' }), task('B', { dueDate: '2026-12-22' })] });
  const [first] = slipping(s, { now: NOW }), off = snoozeSlips(s, { [first.key]: '2026-12-26' }, TODAY);
  assert.equal(slipping(off, { now: NOW }).length, 1); assert.equal(slipping(off, { now: NOW, all: true }).length, 2);
  assert.equal(slipping(off, { now: new Date(2026, 11, 26, 9) }).length, 2);
  const back = undoOf(s, off)({ ...off, tasks: [...off.tasks, task('C')] });
  assert.equal(slipping(back, { now: NOW }).length, 2); assert.equal(back.tasks.length, 3);
  // Undoing a finished repeating task also takes back the next one it made.
  const weekly = base({ tasks: [task('W', { dueDate: '2026-12-22', repeat: { every: 'week' } })] }), done = { ...weekly, tasks: rollRepeats(weekly.tasks.map(t => ({ ...t, status: 'completed', completed: true })), TODAY) };
  assert.equal(done.tasks.length, 2); assert.deepEqual(undoOf(weekly, done)(done).tasks, weekly.tasks);
});

test('reminders come due once, late ones still show, and settings turn them off', () => {
  const s = base({ tasks: [task('Call', { remindAt: `${TODAY}T14:00` }), task('Later', { remindAt: `${TODAY}T18:00` }), task('Done', { remindAt: `${TODAY}T14:00`, status: 'completed' }), task('Essay', { dueDate: TODAY, dueTime: '16:00' }), task('Tomorrow', { dueDate: '2026-12-24' })],
    events: [{ id: 'e', title: 'Office hours', kind: 'meeting', date: TODAY, startTime: '14:50', location: 'Klaus' }] });
  assert.deepEqual(dueNudges(s, NOW).map(n => n.key), [`remind:Call:${TODAY}T14:00`, `task:Essay:${TODAY}:16:00`, `event:e:${TODAY}:14:50`]);
  assert.deepEqual(dueNudges({ ...s, preferences: { nudges: { on: false, evening: false } } }, NOW), []);
  const evening = dueNudges(s, new Date(2026, 11, 23, 19, 5)).find(n => n.kind === 'evening');
  assert.deepEqual(evening.lines, ['Still open today: Essay', 'Due tomorrow: Tomorrow']);
  assert.equal(askedReminders(s.tasks, deviceClock(new Date(2026, 11, 23, 23))).length, 0); // Over three hours late: Telegram lets it go, Catch up has it tomorrow.
  assert.ok(kinds(s, new Date(2026, 11, 24, 9)).includes('reminder'));
  assert.equal(remindIn(60, new Date(2026, 11, 23, 23, 30)), '2026-12-24T00:30');
  assert.deepEqual(eveningLines([], [], [], TODAY), []);
});

test('a repeating task keeps its reminder the same distance from its due date', () => {
  const [next] = rollRepeats([task('Pay', { dueDate: '2026-12-23', remindAt: '2026-12-22T18:00', repeat: { every: 'week' }, status: 'completed' })], TODAY);
  assert.equal(next.dueDate, '2026-12-30'); assert.equal(next.remindAt, '2026-12-29T18:00');
});

test('the assistant can set, move and clear reminders, see what is slipping and put it off', async () => {
  const tomorrow = shiftDay(getLocalDateString(), 1), yesterday = shiftDay(getLocalDateString(), -1);
  let s = base();
  const run = (tool, args) => { const m = prepareMutation(tool, args, s); if (m.expected) assert.deepEqual(mutationRecords(s, m.type).find(r => r.id === m.record.id), m.expected); assert.ok(describeMutation(tool, m).summary); s = applyMutation(s, m); return m; };
  const { record } = run('create_task', { title: 'Call bank', priority: 'medium', section: 'Academic', remindAt: `${tomorrow}T09:00` });
  assert.equal(s.tasks[0].remindAt, `${tomorrow}T09:00`);
  run('update_task', { taskId: record.id, newTitle: 'Call the bank' }); assert.equal(s.tasks[0].remindAt, `${tomorrow}T09:00`);
  run('update_task', { taskId: record.id, newRemindAt: `${tomorrow}T10:30` }); assert.equal(s.tasks[0].remindAt, `${tomorrow}T10:30`);
  assert.throws(() => run('update_task', { taskId: record.id, newRemindAt: `${yesterday}T09:00` }), /in the past/);
  assert.throws(() => run('update_task', { taskId: record.id, newRemindAt: 'tomorrow' }), /local date and time/);
  run('update_task', { taskId: record.id, clearReminder: true }); assert.equal(s.tasks[0].remindAt, undefined);
  run('update_task', { taskId: record.id, newDueDate: yesterday });
  const seen = (await executeRead('whats_slipping', {}, s, '')).output;
  assert.equal(seen.total, 1); assert.equal(seen.slipping[0].pressing, true);
  run('put_off_slipping', { keys: [seen.slipping[0].key] });
  assert.equal(s.preferences.radar.snoozed[seen.slipping[0].key], FOREVER);
  assert.equal((await executeRead('whats_slipping', {}, s, '')).output.total, 0);
  run('put_off_slipping', { keys: [seen.slipping[0].key], bringBack: true });
  assert.equal((await executeRead('whats_slipping', {}, s, '')).output.total, 1);
  assert.throws(() => run('put_off_slipping', { keys: ['nope'] }), /whats_slipping/);
  run('update_reminder_settings', { evening: false }); assert.deepEqual(s.preferences.nudges, { on: true, evening: false });
  assert.equal(s.preferences.askBeforeChanges, undefined);
});

test('on the server, today is the day where the user is', () => {
  const real = Date, at = real.UTC(2026, 11, 24, 1, 30); // 8:30 PM on the 23rd in New York.
  globalThis.Date = class extends real { constructor(...a) { if (a.length) super(...a); else super(at); } static now() { return at; } };
  try {
    assert.equal(inZone('America/New_York', () => getLocalDateString()), '2026-12-23');
    assert.equal(inZone('Asia/Tokyo', () => getLocalDateString()), '2026-12-24');
    const s = base({ tasks: [task('Due tonight', { dueDate: '2026-12-23' })], habits: [{ id: 'h', name: 'Run', frequency: 'daily', streak: 0, bestStreak: 0, history: {} }] });
    inZone('America/New_York', () => {
      assert.match(lifeSnapshot(s), /Today is .*2026-12-23/); assert.match(lifeSnapshot(s), /Due today \(1\)/);
      assert.deepEqual(Object.keys(prepareMutation('complete_habit', { habitId: 'h' }, s).record.history), ['2026-12-23']);
    });
  } finally { globalThis.Date = real; }
});

test('Telegram sends a reminder at its time even at night, and one look ahead in the evening', () => {
  const prefs = { timeZone: 'America/New_York', briefEnabled: false, briefHour: 8, alertsEnabled: true };
  const tasks = [task('Pills', { remindAt: '2026-12-24T05:30' }), task('Essay', { dueDate: '2026-12-24' })];
  assert.deepEqual(dueReminders(tasks, [], prefs, new Date('2026-12-24T10:35:00Z')).map(r => r.text), ['Reminder: Pills']); // 5:35 AM
  const [evening] = dueReminders(tasks, [], prefs, new Date('2026-12-24T00:10:00Z')); // 7:10 PM
  assert.equal(evening.key, 'evening:2026-12-23'); assert.match(evening.text, /Due tomorrow: Essay/);
  const [brief] = dueReminders([], [], { ...prefs, briefEnabled: true }, new Date('2026-12-24T13:00:00Z'), { slipping: ['Midterm: in 3 days, with no prep planned'] });
  assert.match(brief.text, /Might slip\n• Midterm/);
});

test('applying many remote records at once gives the same workspace as one at a time', () => {
  const row = (collection, id, data) => ({ collection, id, data: data ? { id, v: data } : null, revision: 1, seq: 1, deleted: !data });
  const start = base({ tasks: ['a', 'b', 'c'].map(id => ({ id, v: 0 })), events: ['x', 'y'].map(id => ({ id, v: 0 })) });
  const rows = [row('tasks', 'b', 2), row('tasks', 'new1', 1), row('tasks', 'a', null), row('tasks', 'new2', 1), row('events', 'z', 1), row('events', 'x', null), row('events', 'w', 1), row('study.decks', 'd', 1), row('study.decks', 'e', 1), row('study.decks', 'f', 1), row('tasks', 'gone', null)];
  const one = rows.reduce((s, r) => applyStoredRecord(s, r.collection, r.id, r.deleted ? null : r.data), start);
  assert.deepEqual(applyStoredRecords(start, rows), one);
});

test('routine reports since the last look are listed without markup or IDs', () => {
  const thread = (id, updatedAt) => ({ id, title: 'Routine: Weekly review', updatedAt, messages: [{ id: 'm', role: 'assistant', content: '## Done\nMoved **two** tasks [task:abc].', timestamp: '' }] });
  const s = base({ conversations: [thread('routine-1', '2026-12-23T08:00:00.000Z'), thread('routine-2', '2026-12-01T08:00:00.000Z'), thread('chat', '2026-12-23T08:00:00.000Z')] });
  assert.deepEqual(newReports(s, '2026-12-20T00:00:00.000Z').map(r => [r.id, r.title, r.text]), [['routine-1', 'Weekly review', 'Done Moved two tasks.']]);
});
