// Habits: schedules and streaks, how days join into a chain, today's count, and clearing a habit's time of day from chat.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
after(() => vite.close());
const { calculateHabitStreak, calculateBestStreak } = await vite.ssrLoadModule('/src/utils/habitStreaks.ts');
const { addDays, daysEnding, habitDay, habitRate, habitsByPart, habitsToday } = await vite.ssrLoadModule('/src/utils/habitBoard.ts');
const { prepareMutation } = await vite.ssrLoadModule('/src/services/brainTools.ts');

const on = (...dates) => Object.fromEntries(dates.map(d => [d, true]));
const habit = (id, frequency, history = {}, over = {}) => ({ id, name: id, frequency, streak: 0, bestStreak: 0, history, ...over });
// 2026-12-05 is a Saturday, 2026-12-09 a Wednesday.

test('a weekend habit keeps its streak through the week', () => {
  const history = on('2026-12-05', '2026-12-06', '2026-11-28', '2026-11-29');
  assert.equal(calculateHabitStreak(history, 'weekends', '2026-12-09'), 4);
  assert.equal(calculateBestStreak(history, 'weekends', '2026-12-09'), 4);
  assert.equal(calculateHabitStreak(on('2026-12-05'), 'weekends', '2026-12-09'), 0);
});

test('weekday and daily streaks are unchanged', () => {
  assert.equal(calculateHabitStreak(on('2026-12-03', '2026-12-04', '2026-12-07'), 'weekdays', '2026-12-08'), 3);
  assert.equal(calculateHabitStreak(on('2026-12-07', '2026-12-08'), 'daily', '2026-12-09'), 2);
  assert.equal(calculateBestStreak(on('2026-12-01', '2026-12-02', '2026-12-04'), 'daily', '2026-12-09'), 2);
});

test('done days join, across days off but not across a missed day', () => {
  const h = habit('a', 'weekdays', on('2026-12-03', '2026-12-04', '2026-12-07', '2026-12-09'));
  const joined = d => { const { before, after } = habitDay(h, d); return [before, after]; };
  assert.deepEqual(joined('2026-12-03'), [false, true]);
  assert.deepEqual(joined('2026-12-04'), [true, true]);
  assert.deepEqual(joined('2026-12-05'), [true, true]);
  assert.deepEqual(joined('2026-12-07'), [true, false]);
  assert.deepEqual(joined('2026-12-08'), [false, false]);
  assert.equal(habitDay(h, '2026-12-05').due, false);
});

test('days step by date across clock changes and year ends', () => {
  assert.equal(addDays('2026-03-07', 2), '2026-03-09');
  assert.equal(addDays('2026-11-02', -2), '2026-10-31');
  assert.deepEqual(daysEnding('2027-01-01', 3), ['2026-12-30', '2026-12-31', '2027-01-01']);
});

test("the rate starts at the first check-in and leaves out today until it's done", () => {
  assert.deepEqual(habitRate(habit('a', 'daily', on('2026-12-06', '2026-12-08')), '2026-12-09', 30), { done: 2, of: 3 });
  assert.deepEqual(habitRate(habit('a', 'daily'), '2026-12-09', 30), { done: 0, of: 0 });
});

test("today counts only what's scheduled, and the rest is listed last", () => {
  const habits = [habit('Hike', 'weekends'), habit('Read', 'daily', on('2026-12-09'), { timeOfDay: 'evening' }), habit('Water', 'daily'), habit('Run', 'weekdays', {}, { timeOfDay: 'morning' })];
  assert.deepEqual(habitsToday(habits, '2026-12-09'), { done: 1, due: 3 });
  assert.deepEqual(habitsByPart(habits, '2026-12-09').map(p => [p.id, p.habits[0].id]), [['morning', 'Run'], ['evening', 'Read'], ['anytime', 'Water'], ['off', 'Hike']]);
});

test('the assistant can clear a time of day, as the form can', () => {
  const state = { habits: [habit('Read', 'daily', {}, { timeOfDay: 'evening' })] };
  assert.equal(prepareMutation('update_habit', { habitId: 'Read', timeOfDay: 'any' }, state).record.timeOfDay, undefined);
  assert.equal(prepareMutation('update_habit', { habitId: 'Read', timeOfDay: 'morning' }, state).record.timeOfDay, 'morning');
});
