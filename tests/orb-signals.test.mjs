// The orb's signals and rotation: plain numbers the dots' shader draws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OrbSignals, SIGNALS, orbRotation, toSphere } from "../src/components/orb/orbSignals.ts";

const alive = (list) => Array.from({ length: SIGNALS }, (_, i) => list[i * 4 + 3]).filter((v) => v >= 0).length;

test("a signal ripples where it lands, and both are gone soon after", () => {
  const signals = new OrbSignals(() => 0.5);
  signals.update(0, "waiting");
  signals.arc([0, 3, 0], [2, 0, 0], 0.5);
  signals.update(0.4, "waiting");
  assert.equal(alive(signals.arcFrom), 1);
  assert.equal(alive(signals.ripples), 0);
  signals.update(0.15, "waiting");
  assert.equal(alive(signals.ripples), 1);
  assert.deepEqual([...signals.ripples.slice(0, 3)], [1, 0, 0], "the ripple starts on the surface at the arc's end");
});

test("the orb thinks faster while Iris is working, and never needs more room than the shader has", () => {
  const fired = (phase) => {
    let count = 0;
    const signals = new OrbSignals(), arc = signals.arc.bind(signals);
    signals.arc = (...args) => { count++; arc(...args); };
    for (let i = 0; i < 60 * 20; i++) {
      signals.update(1 / 60, phase);
      assert.ok(signals.arcFrom.every(Number.isFinite) && signals.arcTo.every(Number.isFinite));
    }
    return count;
  };
  const idle = fired("idle"), working = fired("working");
  assert.ok(idle > 8 && idle < 45, `${idle} signals in 20 idle seconds`);
  assert.ok(working > idle * 2, `${working} while working, ${idle} at rest`);
});

test("going from rest to thinking doesn't wait out a long pause", () => {
  const signals = new OrbSignals(() => 1);
  signals.update(1, "waiting");
  const before = alive(signals.arcFrom);
  signals.update(1 / 60, "thinking");
  signals.update(0.41, "thinking");
  assert.equal(alive(signals.arcFrom), before + 1);
});

test("the rotation keeps lengths, and toSphere undoes it", () => {
  const m = orbRotation(1.1, -0.3), p = [0.2, -0.5, 0.8];
  const model = toSphere(m, p), back = [0, 1, 2].map((r) => m[r] * model[0] + m[r + 3] * model[1] + m[r + 6] * model[2]);
  back.forEach((v, i) => assert.ok(Math.abs(v - p[i]) < 1e-4));
  assert.ok(Math.abs(Math.hypot(...model) - Math.hypot(...p)) < 1e-4);
});
