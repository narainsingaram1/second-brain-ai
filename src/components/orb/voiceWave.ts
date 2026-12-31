/**
 * The last second of how loud the voice was. The orb's shader draws it as rings of dots: the user's voice travels in
 * from the edge toward Iris, and hers travels out. Only these few numbers change per frame.
 */
export const WAVE_SAMPLES = 24;
const PER_SECOND = 24;

export class VoiceWave {
  /** Newest first. The first value is always the level right now. */
  readonly levels = new Float32Array(WAVE_SAMPLES);
  /** How far (0..1) the wave has moved since the last sample was stored, so it glides instead of stepping. */
  offset = 0;
  /** 1 while the wave travels toward the orb (listening), 0 while it travels away (speaking). */
  inward = 1;

  update(delta: number, level: number, inward: boolean) {
    // Turn around only once the old wave has died down, so it never appears to run backwards. The new voice waits.
    const target = inward ? 1 : 0;
    if (this.inward !== target) {
      const fade = Math.exp(-delta * 14);
      for (let i = 0; i < WAVE_SAMPLES; i++) this.levels[i] *= fade;
      if (this.levels.every((v) => v < 0.08)) this.inward = target;
      return;
    }
    this.offset += delta * PER_SECOND;
    while (this.offset >= 1) {
      this.offset -= 1;
      this.levels.copyWithin(1, 0);
      this.levels[1] = this.levels[0];
    }
    this.levels[0] += (level - this.levels[0]) * (1 - Math.exp(-delta * 30));
  }
}
