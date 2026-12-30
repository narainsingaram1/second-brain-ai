// Patterns: the statistics against known answers, records read as days, experiments, the tools, and saving.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { world } from './pattern-sim.mjs';
import { owner, supabaseLikeDatabase } from './helpers/supabaseDb.mjs';

const server = await createServer({ cacheDir: '/tmp/synapse-patterns-test-cache', configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const S = await load('/src/utils/patterns/stats.ts');
const { analyseSignals, findPatterns, pairsOf, cautions, rangeText } = await load('/src/utils/patterns/engine.ts');
const { collectSignals, finishedTasks, formatSignal } = await load('/src/utils/patterns/signals.ts');
const X = await load('/src/utils/patterns/experiments.ts');
const { withCheckIn, normalizeCheckIns, factorChoices } = await load('/src/utils/patterns/checkIns.ts');
const { sampleLife } = await load('/src/utils/patterns/sample.ts');
const { readPatterns, patternSnapshot, savedExperimentOutput } = await load('/src/services/patternTools.ts');
const { prepareMutation, applyMutation, executeRead } = await load('/src/services/brainTools.ts');
const { approvalReason, describeMutation, toolTier } = await load('/src/services/actionPolicy.ts');
const { normalizeTask, setTaskStatus, withFinishTime } = await load('/src/utils/taskState.ts');
const { rollRepeats, shiftDate } = await load('/src/utils/repeat.ts');
const { getLocalDateString } = await load('/src/utils/habitStreaks.ts');
const { RecordSync } = await load('/src/services/recordSync.ts');
const { conversationAreas } = await load('/src/services/toolRouting.ts');

const END = '2026-12-30', today = getLocalDateString();
const empty = () => ({ userId: 'u', tasks: [], habits: [], journalEntries: [], knowledgeItems: [], events: [], trackerItems: [], workspaces: [], noteFolders: [], sections: ['Academic'], subsections: {}, chatHistory: [], conversations: [], study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, openRouterKey: '', selectedModel: '', theme: 'light' });
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} should be within ${by} of ${b}`);

test('the distributions match published tables', () => {
  near(S.tTest(2.086, 20), 0.05, 0.0005); near(S.tTest(3.850, 20), 0.001, 0.0001); near(S.tTest(1.96, 1e6), 0.05, 0.0002);
  near(S.tCritical(0.1, 6), 1.943, 0.002); near(S.fTest(2.25, 6, 60), 0.05, 0.002);
  assert.deepEqual(S.falseDiscovery([0.01, 0.02, 0.03, 0.5]).map(q => Math.round(q * 100) / 100), [0.04, 0.04, 0.04, 0.5]);
  assert.equal(S.weekdayOfDay(S.dayNumber('2026-12-30')), 3); assert.equal(S.dateOfDay(S.dayNumber('2026-03-01')), '2026-03-01');
  near(X.flipTest([1, 1, 1, 1, 1, 1, 1]), 2 / 128, 1e-9);
});

test('days that only share a weekday routine, a season or carry-over are not a pattern', () => {
  let any = 0, plain = 0;
  for (let i = 0; i < 80; i++) {
    const w = world(300 + i, { n: 100, carry: 0.6, week: 1.1, wave: 1.1 });
    any += analyseSignals(w, END).findings.length > 0;
    for (const l of w.filter(s => s.lever).slice(0, 3)) for (const o of w.filter(s => s.outcome).slice(0, 3)) {
      const xs = [], ys = []; for (const [d, v] of l.values) if (o.values.has(d)) { xs.push(v); ys.push(o.values.get(d)); }
      plain += S.tTest(Math.abs(S.pearson(S.ranks(xs), S.ranks(ys))) * Math.sqrt(xs.length), xs.length) < 0.05;
    }
  }
  assert.ok(any <= 12, `${any} of 80 made-up lives with nothing in them showed a pattern`);
  assert.ok(plain > 100, `the same days fool a plain correlation (${plain} of 720), so this is a real test`);
});

test('a real effect is found, the right way round, and never backwards', () => {
  let hit = 0, wrong = 0;
  for (let i = 0; i < 30; i++) for (const f of analyseSignals(world(700 + i, { n: 100, effects: [[9, 0, 1], [10, 1, -1]] }), END).findings) {
    if (f.id === 'l9>o0') { hit++; if (!f.helps || f.high.value <= f.low.value) wrong++; }
    if (f.id === 'l10>o1') { hit++; if (f.helps || f.high.value >= f.low.value) wrong++; }
  }
  assert.ok(hit >= 50, `found ${hit} of 60`); assert.equal(wrong, 0);
});

test('a made-up life gives back what was put into it', () => {
  let truths = 0, sleepEnergy = 0, moodWorkout = 0;
  for (let seed = 100; seed < 115; seed++) {
    const p = analyseSignals(collectSignals({ ...empty(), ...sampleLife(END, 120, seed) }, END), END), ids = p.findings.map(f => f.id);
    sleepEnergy += ids.some(id => /^(sleep|bedtime)>energy$/.test(id)); moodWorkout += ids.some(id => /^(workout|habit:sample-gym)>mood$/.test(id)); truths += ids.length;
    assert.ok(p.byLuck >= 1 && p.compared > 50);
  }
  assert.ok(sleepEnergy >= 14 && moodWorkout >= 14, `sleep and energy ${sleepEnergy}, workouts and mood ${moodWorkout}, of 15`);
});

test('what one lever explains is said so', () => {
  const r = (() => { let a = 5; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })(), noise = k => (r() + r() + r() - 1.5) * k;
  const base = { lever: false, outcome: false, logged: false, kind: 'amount', moves: ['up', 'down'], more: 'more', when: 'day', area: 'body' }, days = Array.from({ length: 120 }, (_, i) => shiftDate(END, i - 120));
  const real = days.map(() => noise(4)), shadow = real.map(v => v + noise(2.4)), y = real.map(v => v + noise(2));
  const of = xs => new Map(days.map((d, i) => [d, 100 + xs[i]]));
  const p = analyseSignals([{ ...base, id: 'real', label: 'Real cause', family: 'a', lever: true, values: of(real) }, { ...base, id: 'shadow', label: 'Shadow', family: 'b', lever: true, values: of(shadow) }, { ...base, id: 'y', label: 'Outcome', family: 'c', area: 'mind', outcome: true, better: 'up', values: of(y) }], END);
  const s = p.findings.find(f => f.id === 'shadow>y');
  assert.equal(s?.explainedBy, 'Real cause'); assert.match(cautions(s)[0], /real cause/); assert.equal(p.findings[0].id, 'real>y');
});

test('things that are the same thing, or rated in one sitting, are never compared', () => {
  const pairs = pairsOf(collectSignals({ ...empty(), ...sampleLife(END) }, END)).map(p => `${p.lever.id}>${p.outcome.id}`);
  for (const bad of ['sleep>bedtime', 'stress>mood', 'habit:sample-gym>habits_kept', 'workout>habits_kept', 'sleep>sleep_score']) assert.ok(!pairs.includes(bad), bad);
  assert.ok(pairs.includes('sleep>energy') && pairs.includes('factor:late caffeine>sleep'));
  assert.ok(!(pairs.includes('stress>tasks') && pairs.includes('tasks>stress')), 'one same-day pair, one test');
});

test('none and not known are told apart', () => {
  const day = n => shiftDate(END, -n), done = (n, i = 0) => ({ id: `t${n}-${i}`, title: 'T', status: 'completed', completed: true, completedAt: `${day(n)}T10:00`, dueDate: '', section: 'Academic' });
  const state = { ...empty(), tasks: [done(10), done(10, 1), done(6)], habits: [{ id: 'h', name: 'Stretch', frequency: 'daily', history: { [day(10)]: true, [day(8)]: true, [day(4)]: true } }],
    journalEntries: [{ id: 'j', date: day(7), mood: 'great', title: '', content: '', wins: [], challenges: [], tags: [] }],
    nutritionLogs: [{ id: 'f', date: day(5), nutrients: { calories: 300 }, meal: 'lunch' }, { id: 'g', date: day(3), nutrients: { calories: 900, proteinG: 40 } }, { id: 'k', date: day(3), nutrients: { calories: 900, proteinG: 50 } }] };
  const at = (id, n) => collectSignals(state, END).find(s => s.id === id)?.values.get(day(n));
  assert.equal(at('tasks', 10), 2); assert.equal(at('tasks', 8), 0, 'the app was used and nothing finished'); assert.equal(at('tasks', 9), undefined, 'the app was never opened');
  assert.equal(at('tasks', 12), undefined, 'before finishing times were kept'); assert.equal(at('tasks', 0), undefined, 'today is not over');
  assert.equal(at('habit:h', 7), 0); assert.equal(at('habit:h', 9), undefined);
  assert.equal(at('protein', 3), 90); assert.equal(at('protein', 5), undefined, 'one snack is not a day of food'); assert.equal(at('mood', 7), 4);
});

test('a habit nobody ticks any more is lapsed, not failed', () => {
  const day = n => shiftDate(END, -n), history = {}; for (let n = 60; n > 40; n--) history[day(n)] = true;
  const s = collectSignals({ ...empty(), habits: [{ id: 'h', name: 'Stretch', frequency: 'daily', history }], checkIns: Array.from({ length: 60 }, (_, n) => ({ id: `checkin-${day(n)}`, date: day(n), energy: 3, factors: [] })) }, END).find(x => x.id === 'habit:h');
  assert.equal(s.values.get(day(35)), 0); assert.equal(s.values.get(day(10)), undefined);
});

test('finishing a task keeps when, and reopening it forgets', () => {
  const open = normalizeTask({ id: 'a', title: 'A' }), done = setTaskStatus(open, 'completed');
  assert.match(done.completedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/); assert.equal(setTaskStatus(done, 'completed').completedAt, done.completedAt);
  assert.equal(setTaskStatus(done, 'not_started').completedAt, undefined); assert.equal(normalizeTask(done).completedAt, done.completedAt);
  const old = { ...open, status: 'completed', completed: true };
  assert.equal(withFinishTime({ ...old, title: 'B' }, old).completedAt, undefined, 'renaming an old finished task does not date it today');
  const rolled = rollRepeats([setTaskStatus({ ...open, dueDate: '2026-12-01', repeat: { every: 'day' } }, 'completed')]);
  assert.equal(rolled.length, 2); assert.equal(rolled[0].completedAt, undefined); assert.ok(rolled[1].completedAt);
  const s = applyMutation({ ...empty(), tasks: [open] }, prepareMutation('update_task', { taskId: 'a', status: 'completed' }, { ...empty(), tasks: [open] }));
  assert.ok(s.tasks[0].completedAt);
  const log = finishedTasks({ ...empty(), tasks: [old], auditLog: [{ id: '1', timestamp: '2026-12-05T17:00:00.000Z', action: 'Completed Task', entityType: 'task', entityTitle: 'A' }] });
  assert.equal([...log.byDay.values()][0], 1, 'the activity log dates tasks finished before this was kept');
});

test('an experiment gives every weekday the change once in each two weeks, by chance', () => {
  for (let i = 0; i < 200; i++) {
    const plan = X.makePlan(4); assert.equal(plan.length, 28); assert.doesNotMatch(plan, /1{5}|0{5}/);
    for (const block of [plan.slice(0, 14), plan.slice(14)]) for (let d = 0; d < 7; d++) assert.notEqual(block[d], block[d + 7]);
  }
  assert.ok(new Set(Array.from({ length: 50 }, () => X.makePlan(2))).size > 20);
});

const trial = (effect, seed, weeks = 4, extra = {}) => {
  const r = S.seeded(seed), start = '2026-10-05', e = X.newExperiment({ title: 'T', change: 'C', outcome: 'energy', outcomeLabel: 'Energy', lag: 0, weeks }, start, r), values = new Map();
  for (let i = -40; i < weeks * 7; i++) values.set(shiftDate(start, i), 3 + (r() + r() + r() + r() - 2) * 1.2 + (new Date(`${shiftDate(start, i)}T12:00:00`).getDay() === 1 ? -1 : 0) + (i >= 0 && e.plan[i] === '1' ? effect : 0));
  return { e, signal: { id: 'energy', label: 'Energy', kind: 'rating', when: 'day', better: 'up', outcome: true, values }, ...extra };
};
test('experiments call real effects, and are rarely fooled when there is none', () => {
  let hits = 0, fooled = 0, backwards = 0;
  for (let i = 0; i < 150; i++) {
    const a = trial(1, i), b = trial(0, 1000 + i), ra = X.resultOf(a.e, [a.signal], END), rb = X.resultOf(b.e, [b.signal], END);
    hits += ra.verdict === 'worked'; backwards += ra.verdict === 'backfired'; fooled += rb.verdict === 'worked' || rb.verdict === 'backfired';
  }
  assert.ok(hits >= 125, `${hits} of 150 real effects called`); assert.equal(backwards, 0); assert.ok(fooled <= 24, `${fooled} of 150 empty ones called (15 expected)`);
});
test('an experiment waits for its end, drops left-out days with their pair, and says when there is too little', () => {
  const { e, signal } = trial(1.5, 3), mid = shiftDate(e.startsOn, 20);
  const early = X.resultOf(e, [signal], mid); assert.equal(early.stage, 'running'); assert.equal(early.verdict, 'too_early'); assert.match(X.verdictText(e, early, signal), /at the end/);
  const full = X.resultOf(e, [signal], END); assert.equal(full.pairs, 14); assert.equal(full.verdict, 'worked'); assert.match(X.verdictText(e, full, signal), /higher/);
  assert.equal(X.resultOf(X.markDay(e, e.startsOn, { skipped: true }), [signal], END).pairs, 13);
  assert.equal(X.resultOf({ ...e, stoppedOn: shiftDate(e.startsOn, 9) }, [signal], END).verdict, 'unclear');
  assert.equal(X.resultOf(e, [], END).verdict, 'unclear');
  const missed = X.markDay(e, e.startsOn, { done: e.plan[0] === '0' }); assert.equal(X.resultOf(missed, [signal], END).pairs, 14, 'a day counts by the plan even when it was not followed');
});
test('tonight is judged tomorrow, and a tracked change marks itself', () => {
  const e = X.normalizeExperiment({ id: 'e', title: 'T', change: 'Bed by 11', outcome: 'energy', lag: 1, startsOn: '2026-12-01', weeks: 2, plan: '10101010101010'.slice(0, 14), track: { signal: 'bedtime', op: '<=', value: 1380 } });
  const bed = { id: 'bedtime', when: 'night', values: new Map([['2026-12-02', 1370], ['2026-12-03', 1500]]) }, energy = { id: 'energy', kind: 'rating', when: 'day', better: 'up', values: new Map([['2026-12-02', 5]]) };
  const r = X.resultOf(e, [bed, energy], '2026-12-04'); assert.equal(r.days[0].value, 5); assert.equal(r.days[0].happened, true); assert.equal(r.days[1].happened, false);
  assert.equal(X.stageOf(e, '2026-12-15'), 'running', 'the last night still has a morning to come'); assert.equal(X.stageOf(e, '2026-12-16'), 'finished');
});

test('no experiment is ever suggested that would harm', () => {
  const lever = (id, extra) => ({ id, label: id, family: id, kind: 'amount', when: 'day', lever: true, better: 'up', values: new Map(Array.from({ length: 40 }, (_, i) => [shiftDate(END, -i), 100 + i])), ...extra }), energy = lever('energy', { kind: 'rating' });
  const idea = (l, helps) => X.ideaFrom({ id: 'f', lever: l, outcome: energy, helps, lag: 0, difference: 1 }, [l, energy]);
  assert.equal(idea(lever('sleep', { family: 'sleep', kind: 'hm', when: 'night' }), false), undefined, 'less sleep');
  assert.equal(idea(lever('alcohol', { family: 'alcohol', better: 'down' }), true), undefined); assert.equal(idea(lever('factor:late caffeine', { family: 'caffeine', kind: 'yesno', better: undefined }), true), undefined);
  assert.equal(idea(lever('calories'), false), undefined); assert.match(idea(lever('factor:late caffeine', { family: 'caffeine', kind: 'yesno', better: undefined, label: 'Late caffeine' }), false).change, /^Skip/);
  const s = idea(lever('sleep', { family: 'sleep', kind: 'hm', when: 'night' }), true); assert.equal(s.lag, 1); assert.equal(s.track.op, '>=');
});

test('check-ins merge by day, clean up, and offer the user\'s own factors first', () => {
  let s = withCheckIn(empty(), today, { mood: 4 }); s = withCheckIn(s, today, { factors: ['Tea', 'tea', ' '] });
  assert.equal(s.checkIns.length, 1); assert.deepEqual(s.checkIns[0].factors, ['Tea']); assert.equal(s.checkIns[0].mood, 4); assert.equal(factorChoices(s)[0], 'Tea');
  assert.equal(withCheckIn(withCheckIn(s, today, { mood: undefined }), today, { factors: [] }).checkIns.length, 0);
  assert.deepEqual(normalizeCheckIns([{ date: 'nope' }, { date: '2026-12-01', mood: 9, energy: '3', stress: null }]).map(c => [c.mood, c.energy, c.stress]), [[undefined, 3, undefined]]);
});

test('Iris keeps check-ins and runs experiments, and deleting waits for a yes', async () => {
  let s = { ...empty(), ...sampleLife(today) };
  const run = (tool, args) => { const m = prepareMutation(tool, args, s); assert.ok(describeMutation(tool, m).summary); assert.equal(toolTier(tool, args), 'internal'); s = applyMutation(s, m); return m; };
  const old = shiftDate(today, -200); run('log_check_in', { date: old, energy: 2, factors: ['late CAFFEINE'] });
  assert.deepEqual(s.checkIns.find(c => c.date === old).factors, ['Late caffeine'], "keeps the user's own spelling"); assert.equal(s.checkIns.at(-1).id.startsWith('checkin-'), true);
  run('update_check_in', { date: old, mood: 5, clearRatings: ['energy'], removeFactors: ['Late caffeine'] }); const c = s.checkIns.find(x => x.date === old); assert.deepEqual([c.mood, c.energy, c.factors], [5, undefined, []]);
  assert.throws(() => prepareMutation('log_check_in', {}, s), /rating/); assert.throws(() => prepareMutation('log_check_in', { date: old }, s), /rating/); assert.throws(() => prepareMutation('log_check_in', { date: shiftDate(today, 1), mood: 3 }, s), /earlier/);
  const read = (await executeRead('life_patterns', { about: 'why am I so tired' }, s, '')).output; assert.ok(read.patterns.length && read.patterns.every(p => /energy|sleep|bedtime/i.test(p.pattern + p.sameStoryIn)));
  const tested = read.patterns.find(p => p.experiment), m = run('create_experiment', { patternId: tested.id }); assert.equal(m.record.patternId, tested.id); assert.equal(m.record.startsOn, shiftDate(today, 1)); assert.equal(savedExperimentOutput(m.record, s).changeDays.length, m.record.weeks * 7 / 2);
  run('create_experiment', { change: 'Phone away for the first hour', outcome: 'focus', startsOn: today, title: 'Phone' }); const id = s.experiments.at(-1).id;
  run('update_experiment', { experimentId: id, done: true }); assert.equal(s.experiments.at(-1).done[today], true); assert.ok(patternSnapshot(s, today).some(l => l.includes(id)));
  assert.throws(() => prepareMutation('update_experiment', { experimentId: id, done: true, date: shiftDate(today, 3) }, s), /hasn't happened/);
  run('update_experiment', { experimentId: id, stop: true }); assert.throws(() => prepareMutation('update_experiment', { experimentId: id, stop: true }, s), /already ended/);
  assert.throws(() => prepareMutation('create_experiment', { change: 'x', outcome: 'luck' }, s), /outcome must be one of/);
  const ctx = { untrustedRead: false, changes: 0, askBeforeChanges: false };
  for (const t of ['delete_experiment', 'delete_check_in']) assert.match(approvalReason(t, ctx), /approval/);
  run('delete_experiment', { experimentId: id }); run('delete_check_in', { date: old }); assert.ok(!s.experiments.some(e => e.id === id) && !s.checkIns.some(x => x.date === old));
  run('hide_pattern', { patternId: tested.id }); assert.ok(!findPatterns(s, today).findings.some(f => f.id === tested.id)); run('hide_pattern', { patternId: tested.id, hidden: false }); assert.ok(findPatterns(s, today).findings.some(f => f.id === tested.id));
});
test('a running experiment never leaks how it is going, and nothing says one thing causes another', () => {
  const out = readPatterns({ ...empty(), ...sampleLife(today) }), now = out.experiments.find(e => e.id === 'sample-night'), done = out.experiments.find(e => e.id === 'sample-walk');
  assert.equal(now.stage, 'running'); assert.equal(now.result, undefined); assert.equal(now.withTheChange, undefined); assert.equal(done.verdict, 'worked');
  assert.doesNotMatch(JSON.stringify(out), /\b(causes|boosts|improves|makes you)\b/); assert.match(out.note, /not proof/);
  assert.equal(readPatterns(empty()).patterns.length, 0); assert.equal(readPatterns(empty()).notEnoughYet.length, 4);
});
test('Patterns tools come up when the conversation is about them', () => {
  for (const q of ['why am I so tired lately', 'what affects my focus?', 'my mood was a 4 today', 'any patterns?', 'test if walking helps me sleep']) assert.ok(conversationAreas(q, []).has('patterns'), q);
  assert.ok(!conversationAreas('add milk to my list', []).has('patterns'));
});
test('ranges and values read the way people say them', () => {
  assert.equal(formatSignal({ kind: 'hm' }, 39), '39 min'); assert.equal(formatSignal({ kind: 'count', unit: 'tasks' }, 1), '1 task'); assert.equal(formatSignal({ kind: 'clock' }, 1488), '12:48 AM');
  assert.equal(rangeText({ range: [-0.9, -0.4], outcome: { kind: 'rating' } }), '0.4 to 0.9 points'); assert.equal(rangeText({ range: [45, 60], outcome: { kind: 'clock' } }), '45 min to 1h 00m'); assert.match(rangeText({ range: [-1, 1], outcome: { kind: 'rating' } }), /nothing/);
});

test('a database without the new tables still saves everything else, and says what is waiting', async () => {
  const saved = [], sync = new RecordSync({ migrate: async () => 'ready', readPreferences: async () => ({ state: {}, revision: 1, layout: 2 }), readRecords: async () => [], savePreferences: async (_, b) => b + 1,
    saveRecords: async list => { const bad = list.find(r => ['checkIns', 'experiments', 'studioFiles'].includes(r.collection)); if (bad) throw new Error(`invalid record ${bad.collection}`); saved.push(...list.map(r => r.collection)); return { saved: list.map((r, i) => ({ collection: r.collection, id: r.id, revision: 1, seq: saved.length + i })), conflicts: [] }; } });
  await sync.load();
  const s = withCheckIn({ ...empty(), tasks: [normalizeTask({ id: 'a', title: 'A' })] }, today, { mood: 3 }), e = X.newExperiment(X.STARTER_IDEAS[0], today);
  await assert.rejects(sync.save({ ...s, experiments: [e], studioFiles: [{ id: 'f', title: 'F' }] }), /check-ins/i); assert.deepEqual(saved, ['tasks']);
});

test('the database takes real check-ins and experiments, and refuses broken ones', async () => {
  const { db, asUser } = await supabaseLikeDatabase();
  try {
    await asUser(owner);
    await db.query('select public.save_brain($1::jsonb, 0, $2::uuid)', [JSON.stringify({ tasks: [], goals: [], habits: [], journalEntries: [], knowledgeItems: [], chatHistory: [], sections: ['Work'], subsections: { Work: ['General'] }, selectedModel: 'test/model', theme: 'dark' }), owner]); await db.query('select public.migrate_brain_to_records()');
    const save = (collection, data) => db.query('select public.save_records($1::jsonb) as r', [JSON.stringify([{ collection, id: data.id, baseRevision: 0, data }])]).then(r => r.rows[0].r.saved.length);
    const life = sampleLife(today); let n = 0;
    for (const c of life.checkIns.slice(0, 5)) n += await save('checkIns', c);
    for (const e of [...life.experiments, ...X.STARTER_IDEAS.map(i => X.newExperiment({ ...i, weeks: 6 }, today))]) n += await save('experiments', e);
    n += await save('checkIns', withCheckIn(empty(), today, { note: 'Only a note' }).checkIns[0]); n += await save('studioFiles', { id: 'f', title: 'F', kind: 'code', content: '', createdAt: '', updatedAt: '' });
    assert.equal(n, 5 + 6 + 1 + 1);
    const good = life.checkIns[6], e = { ...life.experiments[0], id: 'x' };
    for (const [c, bad] of [['checkIns', { ...good, mood: 7 }], ['checkIns', { ...good, id: 'other' }], ['checkIns', { ...good, factors: 'tea' }], ['experiments', { ...e, plan: '0101' }], ['experiments', { ...e, change: ' ' }], ['experiments', { ...e, lag: 3 }]])
      await assert.rejects(save(c, bad), new RegExp(`invalid record ${c}`, "i"));
  } finally { await db.close(); }
});
