// Plan my day: classes, events, meals, habits, reviews and tasks fitted together; repeating tasks; class times.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ configFile: false, cacheDir: '/tmp/synapse-day-plan-test-cache', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const R = await load('/src/utils/repeat.ts');
const P = await load('/src/utils/dayPlan.ts');
const { normalizeTask, setTaskStatus, withFinishTime } = await load('/src/utils/taskState.ts');
const { normalizeStudy } = await load('/src/utils/study.ts');
const { prepareMutation, applyMutation, executeRead } = await load('/src/services/brainTools.ts');
const { describeMutation } = await load('/src/services/actionPolicy.ts');
const AI = await load('/src/services/planAI.ts');
const { getLocalDateString } = await load('/src/utils/habitStreaks.ts');

const D = '2026-09-14'; // a Monday
const at = (time, date = D) => new Date(`${date}T${time}:00`);
const task = (id, over = {}) => normalizeTask({ id, title: id, dueDate: D, priority: 'medium', section: 'Academic', status: 'not_started', estimate: 60, ...over });
const habit = (id, over = {}) => ({ id, name: id, frequency: 'daily', streak: 0, bestStreak: 0, history: {}, timeOfDay: 'morning', ...over });
const course = (id, meetings, over = {}) => ({ id, workspaceId: 'w', code: id, name: `${id} name`, createdAt: 'x', updatedAt: 'x', meetings, ...over });
const state = (over = {}) => ({ tasks: [], habits: [], journalEntries: [], events: [], knowledgeItems: [], trackerItems: [], workspaces: [], sections: ['Academic'], subsections: { Academic: ['General'] }, chatHistory: [], study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, ...over });
const withCourses = (courses, over = {}) => state({ ...over, study: { courses, folders: [], documents: [], decks: [], quizzes: [] } });
const mins = P.toMinutes, len = b => mins(b.end) - mins(b.start);
const total = (plan, ref) => plan.blocks.filter(b => b.ref === ref).reduce((n, b) => n + len(b), 0);
const noOverlap = blocks => { const s = [...blocks].sort((a, b) => a.start.localeCompare(b.start)); for (let i = 1; i < s.length; i++) assert.ok(s[i].start >= s[i - 1].end, `${s[i - 1].title} ${s[i - 1].end} runs into ${s[i].title} ${s[i].start}`); };

test('repeats land on the right day, including short months, every other week and the end date', () => {
  const n = R.nextOccurrence;
  assert.equal(n({ every: 'day' }, D), '2026-09-15');
  assert.equal(n({ every: 'week', days: [1, 3, 5] }, D), '2026-09-16');
  assert.equal(n({ every: 'week', days: [1] , interval: 2 }, D), '2026-09-28');
  assert.equal(n({ every: 'week' }, D), '2026-09-21');
  assert.equal(n({ every: 'month', monthDay: 31 }, '2026-01-31'), '2026-02-28');
  assert.equal(n({ every: 'month', monthDay: 31 }, '2026-02-28'), '2026-03-31');
  assert.equal(n({ every: 'day', until: D }, D), null);
  assert.equal(n({ every: 'week', days: [1] }, '2026-08-31', '2026-09-15'), '2026-09-21', 'missed weeks are not piled up');
  assert.equal(R.repeatLabel({ every: 'week', days: [1, 2, 3, 4, 5] }), 'Every weekday');
  assert.equal(R.repeatLabel({ every: 'week', interval: 2, days: [2, 4] }), 'Every 2 weeks on Tue and Thu');
});

test('finishing a repeating task makes the next one once, with its steps unticked', () => {
  const done = { ...task('t', { repeat: { every: 'week', days: [1] }, subtasks: [{ id: 's', title: 'x', completed: true }] }), status: 'completed', completed: true };
  const once = R.rollRepeats([done], D);
  assert.deepEqual(once.map(t => [t.id, t.dueDate, t.status, !!t.repeat]), [['t~2026-09-21', '2026-09-21', 'not_started', true], ['t', D, 'completed', false]]);
  assert.equal(once[0].subtasks[0].completed, false);
  assert.equal(R.rollRepeats(once, D), once, 'nothing more to do');
  assert.equal(R.rollRepeats([done, once[0]], D).length, 2, 'another device already made it');
  const next = R.rollRepeats([{ ...once[0], status: 'completed', completed: true }], D);
  assert.equal(next[0].id, 't~2026-09-28', 'IDs do not grow');
});

test('repeat, estimate and class times survive loading; bad values are dropped', () => {
  assert.deepEqual(task('a', { repeat: { every: 'week', days: [9, 2] } }).repeat, { every: 'week', days: [2] });
  assert.equal(task('a', { repeat: { every: 'fortnight' }, estimate: 'x' }).repeat, undefined);
  const s = normalizeStudy({ courses: [course('CS', [{ days: [1], start: '09:30', end: '10:45', kind: 'Lecture' }, { days: [1], start: '12:00', end: '11:00' }], { startsOn: '2026-08-24', endsOn: 'soon', noClass: ['2026-09-07', 'x'] })] });
  assert.deepEqual(s.courses[0].meetings, [{ days: [1], start: '09:30', end: '10:45', kind: 'Lecture' }]);
  assert.equal(s.courses[0].endsOn, undefined); assert.deepEqual(s.courses[0].noClass, ['2026-09-07']);
});

test('classes follow the week, the term and days off', () => {
  const s = withCourses([course('CS', [{ days: [1, 3], start: '09:30', end: '10:45' }], { startsOn: '2026-08-24', endsOn: '2026-12-10', noClass: ['2026-09-07'] })]);
  assert.deepEqual([D, '2026-09-15', '2026-09-16', '2026-09-07', '2026-08-17', '2026-12-14'].map(d => R.classesOn(s, d).length), [1, 0, 1, 0, 0, 0]);
});

test('a real day: nothing overlaps, everything has its place, and travel time is kept', () => {
  const s = withCourses([course('CS 1332', [{ days: [1], start: '09:30', end: '10:45', location: 'Howey' }]), course('MATH 2550', [{ days: [1], start: '14:00', end: '14:50' }])], {
    tasks: [task('Homework 3', { estimate: 150 }), task('Email advisor', { estimate: 10, dueTime: '12:00' }), task('Project', { estimate: 600, dueDate: '2026-09-24', priority: 'high' }), task('Someday', { dueDate: '', priority: 'low' })],
    habits: [habit('Read', { minutes: 20, timeOfDay: 'evening' }), habit('Meditate'), habit('Weekend run', { frequency: 'weekends' }), habit('Done', { history: { [D]: true } })],
    events: [{ id: 'e', title: 'Office hours', kind: 'meeting', date: D, startTime: '16:00', endTime: '16:30' }],
  });
  const plan = P.buildDay(s, { date: D, now: at('07:00'), busy: [{ id: 'g1', title: 'CS 1332 Lecture', startTime: '09:30', endTime: '10:45' }, { id: 'g2', title: 'Dentist', startTime: '11:00', endTime: '11:45' }, { id: 'g3', title: 'Holiday' }] });
  noOverlap(plan.blocks);
  const has = ref => plan.blocks.some(b => b.ref === ref);
  assert.equal(plan.blocks.filter(b => /CS 1332/.test(b.title)).length, 1, 'the class also on Google Calendar is listed once');
  assert.ok(has('google:g2') && has('event:e') && has('meal:lunch') && has('meal:dinner') && has('habit:Meditate'));
  assert.ok(!has('habit:Weekend run') && !has('habit:Done') && !has('task:Someday'));
  assert.deepEqual(plan.allDay, ['Holiday']);
  assert.equal(total(plan, 'task:Homework 3'), 150);
  assert.ok(plan.blocks.find(b => b.ref === 'task:Email advisor').end <= '12:00', 'before its deadline');
  assert.ok(total(plan, 'task:Project') >= 60 && total(plan, 'task:Project') < 200, 'a steady piece of the big one');
  assert.ok(plan.blocks.find(b => b.ref === 'habit:Read').start >= '17:00');
  for (const b of plan.blocks.filter(b => b.kind === 'task')) { assert.ok(len(b) <= 80, 'no marathon'); assert.ok(b.end <= '09:20' || b.start >= '10:55' || b.start < '09:20' === false, 'ten minutes around class'); }
  assert.deepEqual(plan.unplaced, []);
});

test('random days never overlap, stay inside the day, and never lose something due', () => {
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 400; i++) {
    const s = withCourses([course('A', [{ days: [1], start: P.toTime(480 + rnd(300)), end: P.toTime(800 + rnd(60)) }])], {
      tasks: Array.from({ length: rnd(12) }, (_, k) => task(`t${k}`, { estimate: 5 + rnd(300), dueDate: ['', D, '2026-09-13', '2026-09-20'][rnd(4)], priority: ['urgent', 'high', 'medium', 'low'][rnd(4)], ...(rnd(4) ? {} : { dueTime: P.toTime(rnd(1440)) }) })),
      habits: Array.from({ length: rnd(5) }, (_, k) => habit(`h${k}`, { minutes: 5 + rnd(90), timeOfDay: ['morning', 'afternoon', 'evening'][rnd(3)] })),
    });
    const now = at(P.toTime(rnd(1440))), plan = P.buildDay(s, { date: D, now }), from = Math.max(480, now.getHours() * 60 + now.getMinutes());
    noOverlap(plan.blocks);
    for (const b of plan.blocks.filter(b => b.kind !== 'class')) assert.ok(mins(b.start) >= from && mins(b.end) <= 1320 && len(b) >= 5, `${i}: ${b.title} ${b.start}-${b.end}`);
    for (const t of s.tasks.filter(t => t.dueDate && t.dueDate <= D)) {
      const got = total(plan, `task:${t.id}`) + (plan.unplaced.find(u => u.ref === `task:${t.id}`)?.minutes || 0);
      assert.ok(got >= P.minutesLeft(t) - 10, `${i}: ${t.id} planned ${got} of ${P.minutesLeft(t)}`);
    }
  }
});

test('when the day is too full, what is due wins over habits, and the rest is named', () => {
  const s = state({ tasks: [task('Due', { estimate: 60 })], habits: [habit('Long', { minutes: 60 })] });
  const plan = P.buildDay(s, { date: D, now: at('20:55') });
  assert.equal(total(plan, 'task:Due'), 60); assert.deepEqual(plan.unplaced.map(u => u.ref), ['habit:Long']);
  assert.equal(P.buildDay(s, { date: D, now: at('23:00') }).unplaced.find(u => u.must).minutes, 60);
});

test('work is not cut into scraps, and bedtime habits come last', () => {
  const s = withCourses([course('A', [{ days: [1], start: '09:30', end: '10:45' }, { days: [1], start: '12:30', end: '13:45' }])], { tasks: [task('HW', { estimate: 120 })], habits: [habit('Read before bed', { timeOfDay: 'evening' })] });
  const plan = P.buildDay(s, { date: D, now: at('08:10') });
  assert.equal(total(plan, 'task:HW'), 120); assert.ok(plan.blocks.filter(b => b.kind === 'task').every(b => len(b) >= 20), JSON.stringify(plan.blocks));
  assert.equal(plan.blocks.at(-1).title, 'Read before bed');
  assert.equal(P.buildDay(s, { date: D, now: at('08:10'), end: '16:00' }).blocks.at(-1).title, 'Read before bed', 'an early finish does not turn it into a morning habit');
});

test('the gym habit and the training day are one block', () => {
  const plans = [{ id: 'p', name: 'PPL', active: true, days: [{ id: 'd', name: 'Push', weekdays: [1], exercises: [] }] }];
  const both = P.buildDay(state({ habits: [habit('Gym', { timeOfDay: 'evening' })], workoutPlans: plans }), { date: D, now: at('07:00') });
  assert.deepEqual(both.blocks.filter(b => ['habit', 'workout'].includes(b.kind)).map(b => [b.title, len(b)]), [['Gym: Push', 60]]);
  assert.equal(P.buildDay(state({ workoutPlans: plans }), { date: D, now: at('07:00') }).blocks.filter(b => b.kind === 'workout').length, 1);
  assert.equal(P.buildDay(state({ workoutPlans: plans, workouts: [{ id: 'w', date: D }] }), { date: D, now: at('07:00') }).blocks.filter(b => b.kind === 'workout').length, 0);
});

test('planning again keeps what was finished and set by hand, and moves what slipped', () => {
  let s = state({ tasks: [task('A'), task('B')], habits: [habit('Read')] });
  const pin = P.pinBlock(s, D, { title: 'Call mom', start: '18:00', minutes: 30 });
  let plan = P.planDay(s, { date: D, now: at('08:00'), busy: [], pins: [pin], skip: ['meal:lunch'] });
  s = P.withPlan(s, D, plan, D);
  const first = plan.blocks.find(b => b.ref === 'task:A');
  s = { ...s, tasks: s.tasks.map(t => t.id === 'A' ? { ...t, status: 'completed', completed: true } : t) };
  const later = at('13:00'), drift = P.planDrift(P.liveBlocks(s, P.savedPlan(s, D), [], later));
  assert.ok(drift.slipped.some(b => b.ref === 'task:B') && !drift.slipped.some(b => b.ref === 'task:A'));
  plan = P.planDay(s, { date: D, now: later, busy: [] }, P.savedPlan(s, D));
  assert.ok(plan.blocks.some(b => b.id === first.id), 'finished work stays on the timeline');
  assert.ok(plan.blocks.find(b => b.ref === 'task:B').start >= '13:00');
  assert.equal(plan.blocks.find(b => b.title === 'Call mom').start, '18:00');
  assert.ok(!plan.blocks.some(b => b.ref === 'meal:lunch'));
  const clash = P.planDrift(P.liveBlocks(s, plan, [{ id: 'x', title: 'New meeting', startTime: '18:10', endTime: '18:40' }], later));
  assert.ok(clash.clashes.some(b => b.title === 'Call mom')); assert.ok(clash.clashes.every(b => b.end > '18:10' && b.start < '18:40'));
});

test('today and tomorrow are both kept, and days that are over go', () => {
  let s = state();
  for (const d of ['2026-09-13', D, '2026-09-15']) s = P.withPlan(s, d, P.planDay(s, { date: d, now: at('08:00', d) }), D);
  assert.deepEqual(s.preferences.dayPlans.map(p => p.date), [D, '2026-09-15']);
  assert.equal(P.savedPlan(P.withPlan(s, D, undefined, D), D), undefined);
});

test('the assistant can plan, change and clear a day, set class times, estimates and repeats', async () => {
  const today = getLocalDateString(), tomorrow = R.shiftDate(today, 1);
  let s = withCourses([course('CS 1332')], { tasks: [task('T', { dueDate: tomorrow })], habits: [habit('H')] });
  const run = (tool, args) => { const m = prepareMutation(tool, args, s); s = applyMutation(s, m); return describeMutation(tool, m); };
  run('update_course', { courseId: 'CS 1332', meetings: [{ days: [R.weekdayOf(tomorrow)], start: '10:00', end: '11:00' }] });
  assert.throws(() => run('update_course', { courseId: 'CS 1332', meetings: [{ days: [1], start: '11:00', end: '10:00' }] }), /Each class time/);
  run('update_task', { taskId: 'T', estimateMinutes: 90, repeat: { every: 'week' } });
  assert.throws(() => run('create_task', { title: 'x', priority: 'low', section: 'Academic', repeat: { every: 'day' } }), /due date/);
  const out = (await executeRead('plan_day', { date: tomorrow, busy: [{ title: 'Dentist', startTime: '15:00', endTime: '16:00' }] }, s, '')).output;
  assert.ok(out.blocks.some(b => b.kind === 'class') && out.blocks.some(b => b.title === 'Dentist') && out.taskMinutes >= 80);
  assert.equal(s.preferences?.dayPlans, undefined, 'reading a plan saves nothing');
  assert.match(run('save_day_plan', { date: tomorrow, pins: [{ title: 'Gym', start: '18:00', minutes: 60 }] }).summary, new RegExp(`Plan ${tomorrow}`));
  assert.ok(P.savedPlan(s, tomorrow).blocks.some(b => b.title === 'Gym' && b.pinned));
  run('save_day_plan', { date: tomorrow, skip: ['habit:H'] });
  assert.ok(P.savedPlan(s, tomorrow).blocks.some(b => b.title === 'Gym') && !P.savedPlan(s, tomorrow).blocks.some(b => b.ref === 'habit:H'), 'earlier choices are kept');
  run('update_planning_settings', { end: '20:00' }); assert.equal(P.planningOf(s).end, '20:00'); assert.ok(P.savedPlan(s, tomorrow));
  assert.throws(() => run('update_planning_settings', { end: '08:10' }), /at least an hour/);
  run('update_task', { taskId: 'T', status: 'completed' });
  assert.ok(s.tasks.some(t => t.status === 'not_started' && t.repeat), 'done from chat brings up the next one');
  run('save_day_plan', { date: tomorrow, clear: true }); assert.equal(P.savedPlan(s, tomorrow), undefined);
});

test('a request in plain words only changes what was asked, and made-up or fixed items are ignored', async () => {
  const s = state({ tasks: [task('Essay')], habits: [habit('Read')] }), real = globalThis.fetch;
  const blocks = [{ ref: 'class:CS:09:30', kind: 'class', title: 'CS', start: '09:30', end: '10:45' }];
  let answer; globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] });
  try {
    const ask = () => AI.readPlanRequest('x', s, blocks, { date: D, now: '12:00' }, 'k', 'm');
    answer = { pin: [{ title: 'Gym', start: '18:00', minutes: 60 }, { item: 1, start: '20:00' }, { item: 99, start: '20:00' }, { title: 'bad', start: '25:00' }], skip: [3, 77], first: [2, 3], end: '21:00', reply: 'Done.' };
    assert.deepEqual(await ask(), { pins: [{ title: 'Gym', start: '18:00', minutes: 60 }], skip: ['habit:Read'], first: ['task:Essay'], end: '21:00', reply: 'Done.' });
    answer = { reply: '' }; assert.match((await ask()).reply, /couldn't tell/);
    answer = { minutes: { 1: 47, 2: -5 } };
    assert.deepEqual([...await AI.estimateTasks([task('a'), task('b')], [], 'k')], [['a', 45]]);
  } finally { globalThis.fetch = real; }
});

test('finishing a task keeps when, and reopening it forgets', () => {
  const open = normalizeTask({ id: 'a', title: 'A' }), done = setTaskStatus(open, 'completed');
  assert.match(done.completedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/); assert.equal(setTaskStatus(done, 'completed').completedAt, done.completedAt);
  assert.equal(setTaskStatus(done, 'not_started').completedAt, undefined); assert.equal(normalizeTask(done).completedAt, done.completedAt);
  const old = { ...open, status: 'completed', completed: true };
  assert.equal(withFinishTime({ ...old, title: 'B' }, old).completedAt, undefined, 'renaming an old finished task does not date it today');
  const rolled = R.rollRepeats([setTaskStatus({ ...open, dueDate: '2026-12-01', repeat: { every: 'day' } }, 'completed')]);
  assert.equal(rolled.length, 2); assert.equal(rolled[0].completedAt, undefined); assert.ok(rolled[1].completedAt);
  const state = { tasks: [open], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], sections: [], subsections: {}, chatHistory: [] };
  assert.ok(applyMutation(state, prepareMutation('update_task', { taskId: 'a', status: 'completed' }, state)).tasks[0].completedAt);
});
