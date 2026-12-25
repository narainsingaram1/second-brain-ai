import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
after(() => server.close());
const { groupPhoneTasks, phoneDue, rescheduleOptions, swipeOutcome, SWIPE_ACTIONS, SWIPE_COMPLETE } = await server.ssrLoadModule("/src/utils/phoneTasks.ts");

const task = (id, dueDate, more = {}) => ({ id, title: id, dueDate, priority: "medium", section: "Academic", status: "not_started", completed: false, ...more });
const ids = list => list.map(item => item.id);

test("tasks land in one group each, soonest and most pressing first", () => {
  const groups = groupPhoneTasks([
    task("late", "2026-12-20"), task("low", "2026-12-24", { priority: "low" }), task("urgent", "2026-12-24", { priority: "urgent" }),
    task("nine", "2026-12-24", { dueTime: "09:00", priority: "low" }), task("week", "2026-12-31"), task("later", "2027-01-01"),
    task("none", ""), task("missing", undefined), task("done", "2026-12-01", { status: "completed" }), task("legacy", "2026-12-02", { status: undefined, completed: true }),
  ], "2026-12-24");
  assert.deepEqual(ids(groups.overdue), ["late"]);
  assert.deepEqual(ids(groups.today), ["nine", "urgent", "low"]);
  assert.deepEqual(ids(groups.week), ["week"]);
  assert.deepEqual(ids(groups.later), ["later"]);
  assert.deepEqual(ids(groups.none).sort(), ["missing", "none"]);
  assert.deepEqual(ids(groups.done), ["legacy", "done"]);
});

test("a section filter leaves out other sections", () => {
  const groups = groupPhoneTasks([task("a", "2026-12-24"), task("b", "2026-12-24", { section: "Career" })], "2026-12-24", "Career");
  assert.deepEqual(ids(groups.today), ["b"]);
});

test("rows don't repeat what their group already says", () => {
  assert.equal(phoneDue(task("a", "2026-12-24"), "today"), "");
  assert.match(phoneDue(task("a", "2026-12-24", { dueTime: "23:59" }), "today"), /11:59/);
  assert.equal(phoneDue(task("a", "2026-12-26"), "week"), "Sat");
  assert.equal(phoneDue(task("a", "2026-11-04"), "overdue"), "Nov 4");
});

test("quick dates are always ahead and never repeat", () => {
  for (let day = 20; day <= 26; day++) {
    const today = `2026-12-${day}`;
    const dates = rescheduleOptions(today).map(option => option.date);
    assert.equal(new Set(dates).size, dates.length, today);
    assert.ok(dates.slice(1).every(date => date > today), today);
  }
  assert.deepEqual(rescheduleOptions("2026-12-24").map(o => o.date), ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-28"]);
});

test("swipes finish, open and close, and a short nudge does nothing", () => {
  assert.equal(swipeOutcome(SWIPE_COMPLETE, false), "complete");
  assert.equal(swipeOutcome(SWIPE_COMPLETE - 1, false), "closed");
  assert.equal(swipeOutcome(-20, false), "closed");
  assert.equal(swipeOutcome(-60, false), "open");
  assert.equal(swipeOutcome(-SWIPE_ACTIONS, true), "open");
  assert.equal(swipeOutcome(-SWIPE_ACTIONS + 60, true), "closed");
  assert.equal(swipeOutcome(SWIPE_COMPLETE, true), "closed");
});
