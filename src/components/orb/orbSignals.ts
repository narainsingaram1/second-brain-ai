/**
 * The orb's nerve signals: arcs of light that leap between two points on the sphere and ripple across the surface
 * where they land. This only keeps a few numbers per signal; the dots' vertex shader draws them.
 */
import type { OrbPhase } from "./orbFace";

export type Vec3 = [number, number, number];
/** How many arcs and ripples can be alive at once (the shader's array size). */
export const SIGNALS = 6;
const RIPPLE_SECONDS = 2.2;
/** An arc's head arrives at 1; it stays alive a little longer so its tail can finish. */
const ARC_END = 1.7;

/** Seconds between signals the orb fires by itself: a slow drift of thought at rest, a storm while thinking. */
const EVERY: Record<OrbPhase, [number, number]> = {
  idle: [0.5, 1.4], listening: [1.2, 2.4], transcribing: [0.3, 0.6], thinking: [0.16, 0.4], working: [0.14, 0.32],
  speaking: [0.6, 1.3], waiting: [2.5, 4.5],
};

const unit = ([x, y, z]: Vec3): Vec3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

export class OrbSignals {
  /** x, y, z of where each ripple started, and its age in seconds (below 0: unused). */
  readonly ripples = new Float32Array(SIGNALS * 4).fill(-1);
  /** x, y, z of where each arc starts, and how far its head has travelled (below 0: unused). */
  readonly arcFrom = new Float32Array(SIGNALS * 4).fill(-1);
  readonly arcTo = new Float32Array(SIGNALS * 3);
  private readonly pace = new Float32Array(SIGNALS);
  private nextRipple = 0;
  private nextArc = 0;
  private wait = 0.6;
  private readonly random: () => number;

  constructor(random: () => number = Math.random) { this.random = random; }

  /** A ripple spreading over the surface from `at`. The oldest one gives way when all are in use. */
  ripple(at: Vec3) {
    this.ripples.set([...unit(at), 0], this.nextRipple * 4);
    this.nextRipple = (this.nextRipple + 1) % SIGNALS;
  }

  /** A signal from one point to another, in sphere radii. `from` may be off the sphere, for something flying in. */
  arc(from: Vec3, to: Vec3, seconds = 0.8) {
    const i = this.nextArc;
    this.arcFrom.set([...from, 0], i * 4);
    this.arcTo.set(unit(to), i * 3);
    this.pace[i] = 1 / seconds;
    this.nextArc = (i + 1) % SIGNALS;
  }

  update(delta: number, phase: OrbPhase) {
    for (let i = 0; i < SIGNALS; i++) {
      const r = i * 4 + 3;
      if (this.ripples[r] >= 0 && (this.ripples[r] += delta) > RIPPLE_SECONDS) this.ripples[r] = -1;
      const before = this.arcFrom[r];
      if (before < 0) continue;
      const now = before + delta * this.pace[i];
      if (before < 1 && now >= 1) this.ripple([this.arcTo[i * 3], this.arcTo[i * 3 + 1], this.arcTo[i * 3 + 2]]);
      this.arcFrom[r] = now > ARC_END ? -1 : now;
    }
    const [least, most] = EVERY[phase];
    this.wait = Math.min(this.wait - delta, most);
    if (this.wait > 0) return;
    this.wait = least + this.random() * (most - least);
    const from = this.point(), near = this.point();
    // Lean the far end toward the start, so an arc never has to cut through the middle of the sphere.
    this.arc(from, [near[0] + from[0] * 0.8, near[1] + from[1] * 0.8, near[2] + from[2] * 0.8], 0.6 + this.random() * 0.5);
  }

  private point(): Vec3 {
    const y = this.random() * 1.7 - 0.85, a = this.random() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  }
}

/**
 * The sphere's rotation, column by column as WebGL wants it: spin around the vertical axis, a fixed roll, then a nod.
 * Its x points right, y down and z toward the viewer.
 */
export function orbRotation(angle: number, nod: number, out: Float32Array = new Float32Array(9)): Float32Array {
  const c = Math.cos(angle), s = Math.sin(angle), tc = 0.98722, ts = -0.15932, cn = Math.cos(nod), sn = Math.sin(nod);
  out[0] = tc * c; out[3] = -ts; out[6] = tc * s;
  out[1] = cn * ts * c + sn * s; out[4] = cn * tc; out[7] = cn * ts * s - sn * c;
  out[2] = sn * ts * c - cn * s; out[5] = sn * tc; out[8] = sn * ts * s + cn * c;
  return out;
}

/** Turns a direction as seen on screen into the sphere's own coordinates. */
export function toSphere(m: Float32Array, [x, y, z]: Vec3): Vec3 {
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}
