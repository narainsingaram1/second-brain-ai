// Voice mode's rings: the voice's last second, as the orb's shader reads it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { VoiceWave, WAVE_SAMPLES } from "../src/components/orb/voiceWave.ts";

test("a loud moment travels along the wave and leaves it", () => {
  const wave = new VoiceWave();
  for (let i = 0; i < 6; i++) wave.update(1 / 60, 1, true);
  const peak = () => wave.levels.indexOf(Math.max(...wave.levels));
  for (let i = 0; i < 30; i++) wave.update(1 / 60, 0, true);
  assert.ok(peak() > 5, `the peak moved to ${peak()}`);
  for (let i = 0; i < 90; i++) wave.update(1 / 60, 0, true);
  assert.ok(wave.levels.every((v) => v < 0.01));
  assert.equal(wave.levels.length, WAVE_SAMPLES);
});

test("the wave turns around only after the old voice has faded, even if the new one is already loud", () => {
  const wave = new VoiceWave();
  for (let i = 0; i < 60; i++) wave.update(1 / 60, 0.8, true);
  wave.update(1 / 60, 0.8, false);
  assert.equal(wave.inward, 1);
  for (let i = 0; i < 120; i++) wave.update(1 / 60, 0.8, false);
  assert.equal(wave.inward, 0);
});
