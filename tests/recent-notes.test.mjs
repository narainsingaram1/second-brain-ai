import test from "node:test";
import assert from "node:assert/strict";
import { cleanOpened, groupByDay, recentNotes, withOpened, RECENT_LIMIT } from "../src/utils/recentNotes.ts";

const note = (id, updatedAt) => ({ id, title: id, updatedAt });

test("recent notes order by the later of opened and edited", () => {
  const notes = [note("a", "2026-01-01T00:00:00Z"), note("b", "2026-01-03T00:00:00Z"), note("c"), note("d", "not a date")];
  const list = recentNotes(notes, { a: Date.parse("2026-01-04T00:00:00Z"), gone: 9e12 });
  assert.deepEqual(list.map(r => [r.note.id, r.action]), [["a", "Opened"], ["b", "Edited"]]);
  assert.equal(recentNotes(notes, {}, 1).length, 1);
});

test("opened history survives bad data and stays bounded", () => {
  assert.deepEqual(cleanOpened(["x"]), {});
  assert.deepEqual(cleanOpened(null), {});
  assert.deepEqual(cleanOpened({ a: "1", b: 2, c: null }), { b: 2 });
  let opened = {};
  for (let i = 1; i <= RECENT_LIMIT + 5; i++) opened = withOpened(opened, `n${i}`, i);
  assert.equal(Object.keys(opened).length, RECENT_LIMIT);
  assert.ok(!("n1" in opened) && `n${RECENT_LIMIT + 5}` in opened);
});

test("recent notes group by calendar day", () => {
  const now = new Date(2026, 5, 15, 9);
  const at = (d, h) => new Date(2026, 5, d, h).getTime();
  const items = [at(15, 1), at(14, 23), at(14, 0), at(8, 0), at(7, 23)].map(t => ({ note: note("x"), at: t, action: "Opened" }));
  assert.deepEqual(groupByDay(items, now).map(g => [g.label, g.items.length]), [["Today", 1], ["Yesterday", 2], ["Previous 7 days", 1], ["Earlier", 1]]);
});
