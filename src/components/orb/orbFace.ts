/**
 * Iris's face: a few numbers describe an expression, and the face eases toward each phase's mood with blinks,
 * glances and small passing expressions on top so it never looks frozen. It draws on its own small canvas layer
 * and only redraws when something visible changed.
 */

export type OrbPhase = "idle" | "listening" | "transcribing" | "thinking" | "working" | "speaking" | "waiting";

export interface Expression {
  /** Eye height, 1 = relaxed. */
  open: number;
  /** 0..1: eyes curve into happy crescents. */
  happy: number;
  /** Mouth curve: positive smiles, negative frowns. */
  smile: number;
  /** Mouth width, 1 = full. */
  mouthW: number;
  /** 0..1: mouth opening (speech, surprise). */
  mouthOpen: number;
  /** Head roll in radians. */
  tilt: number;
  /** Right eye height relative to the left (a skeptical squint when < 1). */
  wink: number;
}

export const MOODS: Record<OrbPhase, Expression> = {
  idle: { open: 1, happy: 0, smile: 0.6, mouthW: 0.78, mouthOpen: 0, tilt: 0, wink: 1 },
  listening: { open: 1.14, happy: 0, smile: 0.38, mouthW: 0.6, mouthOpen: 0.06, tilt: 0.05, wink: 1 },
  transcribing: { open: 0.84, happy: 0, smile: 0.22, mouthW: 0.5, mouthOpen: 0, tilt: 0, wink: 1 },
  thinking: { open: 0.8, happy: 0, smile: 0.08, mouthW: 0.46, mouthOpen: 0, tilt: 0.07, wink: 0.82 },
  working: { open: 0.62, happy: 0, smile: 0.16, mouthW: 0.5, mouthOpen: 0, tilt: 0, wink: 1 },
  speaking: { open: 1, happy: 0.12, smile: 0.42, mouthW: 0.72, mouthOpen: 0, tilt: 0, wink: 1 },
  waiting: { open: 1.16, happy: 0, smile: 0.04, mouthW: 0.4, mouthOpen: 0.36, tilt: -0.1, wink: 1 },
};

const MICROS: Array<{ ms: number; face: Partial<Expression> }> = [
  { ms: 1500, face: { happy: 1, smile: 0.85, mouthW: 0.85 } }, // a warm smile with crescent eyes
  { ms: 1700, face: { tilt: 0.13, open: 1.1, smile: 0.5 } }, // a curious head tilt
  { ms: 1700, face: { tilt: -0.12, open: 1.08 } },
  { ms: 1300, face: { smile: 0.9, mouthW: 0.95, mouthOpen: 0.12 } }, // a grin
];

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const EASED = ["open", "happy", "smile", "mouthW", "tilt", "wink"] as const;

export class OrbFace {
  expr: Expression = { ...MOODS.idle };
  gazeX = 0;
  gazeY = 0;
  blink = 1;
  /** 0..1: the face appearing with its eyes shut, then opening them. */
  awake = 1;
  private gazeTX = 0;
  private gazeTY = 0;
  private mouth = 0;
  private lastPhase: OrbPhase = "idle";
  private nextBlink = performance.now() + rand(1200, 3500);
  private blinkAt = -1;
  private blinksLeft = 0;
  private nextGlance = 0;
  private glanceSide = 1;
  private micro: (typeof MICROS)[number] | null = null;
  private microUntil = 0;
  private nextMicro = performance.now() + rand(5000, 10000);
  private drawn = "";

  /** A quick happy look, when something nice happens. */
  smile(now: number, ms = 1300) {
    this.micro = MICROS[0];
    this.microUntil = now + ms;
    this.nextMicro = Math.max(this.nextMicro, now + ms + 4000);
  }

  /**
   * Advances the face by `delta` seconds. `pointer` is where the user's cursor suggests looking (-1..1), or null.
   * With `still`, it settles on the mood at once with no blinking.
   */
  update(now: number, delta: number, phase: OrbPhase, voice: number, pointer: { x: number; y: number } | null, still: boolean) {
    if (phase !== this.lastPhase) {
      // Finishing a reply earns a quick happy look.
      if (this.lastPhase === "speaking" && phase === "idle") { this.micro = MICROS[0]; this.microUntil = now + 1200; }
      else if (phase !== "idle") this.micro = null;
      this.lastPhase = phase;
      this.nextGlance = now + 250;
    }
    if (still) {
      Object.assign(this.expr, MOODS[phase]);
      this.mouth = this.expr.mouthOpen;
      this.gazeX = this.gazeY = 0;
      this.blink = 1;
      return;
    }
    if (this.micro && now > this.microUntil) this.micro = null;
    if (!this.micro && (phase === "idle" || phase === "speaking") && now > this.nextMicro) {
      this.micro = phase === "speaking" ? MICROS[3] : MICROS[Math.floor(Math.random() * MICROS.length)];
      this.microUntil = now + this.micro.ms;
      this.nextMicro = now + (phase === "speaking" ? rand(5000, 9000) : rand(7000, 14000));
    }

    const mood = MOODS[phase];
    const target = this.micro ? { ...mood, ...this.micro.face } : mood;
    const ease = 1 - Math.exp(-delta * 9);
    for (const key of EASED) this.expr[key] += (target[key] - this.expr[key]) * ease;
    // The mouth follows the voice quickly when it opens and relaxes a little slower, like real speech.
    const talk = phase === "speaking" ? clamp(voice * 1.5, 0, 1) : 0;
    const mouthTarget = Math.max(target.mouthOpen, talk);
    this.mouth += (mouthTarget - this.mouth) * (1 - Math.exp(-delta * (mouthTarget > this.mouth ? 30 : 14)));
    this.expr.mouthOpen = this.mouth;

    // Glances: where the eyes wander depends on what Iris is doing.
    if (pointer && (phase === "idle" || phase === "listening")) {
      this.gazeTX = pointer.x;
      this.gazeTY = pointer.y;
    } else if (now > this.nextGlance) {
      switch (phase) {
        case "thinking":
        case "transcribing":
          this.glanceSide = -this.glanceSide;
          this.gazeTX = this.glanceSide * rand(0.35, 0.6); this.gazeTY = rand(-0.6, -0.4);
          this.nextGlance = now + rand(1400, 2600);
          break;
        case "working":
          this.gazeTX = rand(-0.45, 0.45); this.gazeTY = rand(0.15, 0.35);
          this.nextGlance = now + rand(700, 1500);
          break;
        case "listening":
        case "waiting":
          this.gazeTX = rand(-0.1, 0.1); this.gazeTY = rand(-0.08, 0.05);
          this.nextGlance = now + rand(1500, 3000);
          break;
        case "speaking":
          if (Math.random() < 0.3) { this.gazeTX = rand(-0.3, 0.3); this.gazeTY = rand(-0.2, 0.1); }
          else { this.gazeTX = rand(-0.06, 0.06); this.gazeTY = 0; }
          this.nextGlance = now + rand(1600, 3200);
          break;
        default:
          if (Math.random() < 0.35) { this.gazeTX = 0; this.gazeTY = 0; }
          else { this.gazeTX = rand(-0.55, 0.55); this.gazeTY = rand(-0.35, 0.3); }
          this.nextGlance = now + rand(1800, 4200);
      }
    }
    // Eyes jump to a new point quickly (a saccade); following the cursor is a little softer.
    const dart = 1 - Math.exp(-delta * (pointer ? 10 : 16));
    this.gazeX += (this.gazeTX - this.gazeX) * dart;
    this.gazeY += (this.gazeTY - this.gazeY) * dart;

    // Blinks, sometimes doubled; less often while focused on work.
    if (this.blinkAt < 0 && now > this.nextBlink) {
      this.blinkAt = now;
      this.blinksLeft = Math.random() < 0.18 ? 1 : 0;
    }
    this.blink = 1;
    if (this.blinkAt >= 0) {
      const t = (now - this.blinkAt) / 150;
      if (t >= 1) {
        if (this.blinksLeft > 0) { this.blinksLeft--; this.blinkAt = now + 70; }
        else { this.blinkAt = -1; this.nextBlink = now + (phase === "working" ? rand(3500, 7000) : rand(2200, 5800)); }
      } else if (t > 0) this.blink = 1 - Math.sin(Math.PI * t) * 0.92;
    }
  }

  /** Where the face sits, as an offset from the orb's centre in pixels (the dots behind it make room). */
  center(radius: number, bob: number): { x: number; y: number } {
    return {
      x: radius * 0.6 * Math.sin(this.gazeX * 0.34),
      y: radius * 0.52 * Math.sin(this.gazeY * 0.24 + bob) + radius * 0.03,
    };
  }

  /** Draws the face; returns without touching the canvas when nothing visible changed since the last draw. */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, radius: number, dark: boolean, bob: number) {
    const e = this.expr;
    const q = (v: number) => Math.round(v * 400);
    const key = [w, h, q(radius / 100), dark ? 1 : 0, q(this.gazeX), q(this.gazeY), q(bob), q(this.blink),
      q(e.open), q(e.happy), q(e.smile), q(e.mouthW), q(e.mouthOpen), q(e.tilt), q(e.wink), q(this.awake)].join(",");
    if (key === this.drawn) return;
    this.drawn = key;

    ctx.clearRect(0, 0, w, h);
    if (this.awake <= 0) return;
    const shown = Math.min(1, this.awake * 2.5), opened = clamp((this.awake - 0.45) / 0.55, 0, 1);
    const yaw = this.gazeX * 0.34;
    const cosYaw = Math.cos(yaw);
    const { x: ox, y: oy } = this.center(radius, bob);
    const color = dark ? "#ffffff" : "#111111";
    // A soft glow from two wider, faint passes: far cheaper than a canvas blur.
    const glow = "rgba(255, 255, 255, 1)";
    const passes: Array<{ color: string; alpha: number; grow: number }> = [
      { color: glow, alpha: dark ? 0.12 : 0.2, grow: radius * 0.07 },
      { color: glow, alpha: dark ? 0.22 : 0.32, grow: radius * 0.035 },
      { color, alpha: 1, grow: 0 },
    ];

    ctx.save();
    ctx.translate(w / 2 + ox, h / 2 + oy);
    ctx.rotate(e.tilt);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Eyes: rounded pills, the nearer one a touch larger when the head turns.
    const spacing = radius * 0.21 * cosYaw;
    const eyes = [-1, 1].map((side) => {
      const near = 1 + 0.13 * Math.sin(yaw) * side;
      const ew = radius * 0.13 * near * Math.sqrt(cosYaw);
      const asym = side > 0 ? e.wink : 1;
      const eh = Math.max(ew * 0.22, radius * 0.27 * e.open * this.blink * opened * asym * near);
      return { x: side * spacing + this.gazeX * radius * 0.035, y: -radius * 0.09 + this.gazeY * radius * 0.03, w: ew, h: eh };
    });
    for (const pass of passes) {
      ctx.globalAlpha = pass.alpha * shown;
      ctx.fillStyle = pass.color;
      ctx.strokeStyle = pass.color;
      ctx.lineWidth = pass.grow * 2;
      for (const eye of eyes) {
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(eye.x - eye.w / 2, eye.y - eye.h / 2, eye.w, eye.h, Math.min(eye.w, eye.h) / 2);
        else ctx.ellipse(eye.x, eye.y, eye.w / 2, eye.h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        if (pass.grow) ctx.stroke();
      }
    }
    if (e.happy > 0.02) {
      // Happy eyes: a cheek rises from below and leaves an arch ("^").
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "destination-out";
      for (const eye of eyes) {
        const ry = eye.h * 0.56 + radius * 0.07;
        const top = eye.y + eye.h * 0.56 + (-eye.h * 0.76) * Math.min(1, e.happy);
        ctx.beginPath();
        ctx.ellipse(eye.x, top + ry, eye.w * 1.15 + radius * 0.07, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
    }

    // Mouth: a curve that smiles, and opens into a rounded shape when speaking. When it opens, the top lip lifts a
    // little too, so it rounds out ("o") instead of hinging down.
    const mw = radius * 0.32 * e.mouthW * cosYaw * (0.5 + 0.5 * opened);
    const my = radius * 0.155;
    const sag = e.smile * radius * 0.085;
    const open = e.mouthOpen * radius * 0.15;
    const lift = open * 0.55;
    const mx = this.gazeX * radius * 0.02;
    const thick = radius * 0.048;
    for (const pass of passes) {
      ctx.globalAlpha = pass.alpha * shown;
      ctx.fillStyle = pass.color;
      ctx.strokeStyle = pass.color;
      ctx.lineWidth = thick + pass.grow * 2;
      ctx.beginPath();
      ctx.moveTo(mx - mw / 2, my);
      ctx.quadraticCurveTo(mx, my + (sag - lift) * 2, mx + mw / 2, my);
      if (open > 0.6) {
        ctx.quadraticCurveTo(mx, my + (sag + open) * 2, mx - mw / 2, my);
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Forces the next draw (after a resize or theme change). */
  invalidate() {
    this.drawn = "";
  }
}
