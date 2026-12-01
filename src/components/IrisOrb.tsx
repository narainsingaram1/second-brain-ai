import "../iris-orb.css";
import React, { useEffect, useRef, type RefObject } from "react";

export type IrisOrbPhase =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "working"
  | "speaking"
  | "waiting";

interface IrisOrbProps {
  phase: IrisOrbPhase;
  level?: number;
  audioLevel?: RefObject<number>;
  paused?: boolean;
  onClick: () => void;
  disabled?: boolean;
  label: string;
  /** Show Iris's face on the orb. */
  face?: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry: points spread evenly over a sphere (golden-angle spiral), plus a dotted orbit ring.
// ---------------------------------------------------------------------------------------------------------------

const POINT_COUNT = 2600;
const ORBIT_COUNT = 150;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Dots are drawn in batches that share an opacity; this many levels look continuous. */
const ALPHA_LEVELS = 12;

interface Geometry {
  x: Float32Array; y: Float32Array; z: Float32Array; flow: Float32Array; shimmer: Float32Array; rear: Uint8Array;
  orbitX: Float32Array; orbitY: Float32Array;
}

function createGeometry(): Geometry {
  const g: Geometry = {
    x: new Float32Array(POINT_COUNT), y: new Float32Array(POINT_COUNT), z: new Float32Array(POINT_COUNT),
    flow: new Float32Array(POINT_COUNT), shimmer: new Float32Array(POINT_COUNT), rear: new Uint8Array(POINT_COUNT),
    orbitX: new Float32Array(ORBIT_COUNT), orbitY: new Float32Array(ORBIT_COUNT),
  };
  for (let i = 0; i < POINT_COUNT; i++) {
    const y = 1 - (2 * (i + 0.5)) / POINT_COUNT;
    const ring = Math.sqrt(1 - y * y);
    const angle = i * GOLDEN_ANGLE;
    const x = Math.cos(angle) * ring;
    const z = Math.sin(angle) * ring;
    g.x[i] = x; g.y[i] = y; g.z[i] = z;
    g.flow[i] = y * 17 + z * 2.7 + x * 3;
    g.shimmer[i] = Math.sin(angle * 1.74) * 0.5 + 0.5;
    g.rear[i] = i % 5 === 0 ? 1 : 0;
  }
  for (let i = 0; i < ORBIT_COUNT; i++) {
    const a = (i / ORBIT_COUNT) * Math.PI * 2;
    g.orbitX[i] = Math.cos(a);
    g.orbitY[i] = Math.sin(a);
  }
  return g;
}

let geometry: Geometry | undefined;

const MOTION: Record<IrisOrbPhase, { speed: number; intensity: number; pulse: number; fps: number }> = {
  idle: { speed: 0.2, intensity: 0.86, pulse: 0.015, fps: 24 },
  listening: { speed: 0.36, intensity: 1, pulse: 0.022, fps: 30 },
  transcribing: { speed: 0.6, intensity: 0.85, pulse: 0.022, fps: 30 },
  thinking: { speed: 0.62, intensity: 0.88, pulse: 0.022, fps: 30 },
  working: { speed: 0.8, intensity: 0.96, pulse: 0.03, fps: 30 },
  // Lip sync reads better a little smoother.
  speaking: { speed: 0.4, intensity: 1, pulse: 0.026, fps: 40 },
  waiting: { speed: 0.12, intensity: 0.7, pulse: 0.01, fps: 20 },
};

// ---------------------------------------------------------------------------------------------------------------
// Face: a few numbers describe an expression; the face eases toward each phase's mood, with blinks, glances and
// small passing expressions layered on top so it never looks frozen.
// ---------------------------------------------------------------------------------------------------------------

interface Expression {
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

export const MOODS: Record<IrisOrbPhase, Expression> = {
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

export const IrisOrb = React.memo(function IrisOrb({
  phase, level = 0, audioLevel, paused = false, onClick, disabled, label, face = true,
}: IrisOrbProps) {
  const button = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const signal = useRef({ phase, level, audioLevel, paused, face });
  const sync = useRef<(() => void) | undefined>(undefined);
  signal.current = { phase, level, audioLevel, paused, face };

  useEffect(() => {
    const element = canvas.current;
    const control = button.current;
    if (!element || !control) return;
    let context: CanvasRenderingContext2D | null = null;
    let faceLayer: HTMLCanvasElement | null = null;
    let faceContext: CanvasRenderingContext2D | null = null;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let timer = 0;
    let ready = false;
    let inView = typeof IntersectionObserver === "undefined";
    let last = 0;
    let angle = 0.32;
    let elapsed = 0;
    let speed = MOTION.idle.speed;
    let intensity = MOTION.idle.intensity;
    let pulse = MOTION.idle.pulse;
    let audio = 0;
    let mouth = 0;
    let width = 0;
    let height = 0;

    // Per-frame dot buffers, reused.
    const capacity = POINT_COUNT + ORBIT_COUNT * 2;
    const px = new Float32Array(capacity);
    const py = new Float32Array(capacity);
    const ps = new Float32Array(capacity);
    const pb = new Uint8Array(capacity);
    const counts = new Uint16Array(ALPHA_LEVELS * 2);

    // Face state.
    const expr: Expression = { ...MOODS.idle };
    let gazeX = 0, gazeY = 0, gazeTX = 0, gazeTY = 0;
    let lastPhase: IrisOrbPhase = signal.current.phase;
    let nextBlink = performance.now() + rand(1200, 3500);
    let blinkAt = -1;
    let blinksLeft = 0;
    let nextGlance = 0;
    let glanceSide = 1;
    let micro: (typeof MICROS)[number] | null = null;
    let microUntil = 0;
    let nextMicro = performance.now() + rand(5000, 10000);
    const pointer = { x: 0, y: 0, at: 0 };
    const onPointer = (e: PointerEvent) => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.at = performance.now(); };
    window.addEventListener("pointermove", onPointer, { passive: true });

    const canDraw = () => inView && !document.hidden && width > 0 && height > 0;
    const canAnimate = () => !motion.matches && !signal.current.paused;

    /** Eases the face toward the current mood and runs blinks, glances and passing expressions. */
    const updateFace = (now: number, delta: number, phaseNow: IrisOrbPhase, voice: number) => {
      if (phaseNow !== lastPhase) {
        // Finishing a reply earns a quick happy look.
        if (lastPhase === "speaking" && phaseNow === "idle") { micro = MICROS[0]; microUntil = now + 1200; }
        else if (phaseNow !== "idle") micro = null;
        lastPhase = phaseNow;
        nextGlance = now + 250;
      }
      if (micro && now > microUntil) micro = null;
      if (!micro && (phaseNow === "idle" || phaseNow === "speaking") && now > nextMicro) {
        micro = phaseNow === "speaking" ? MICROS[3] : MICROS[Math.floor(Math.random() * MICROS.length)];
        microUntil = now + micro.ms;
        nextMicro = now + (phaseNow === "speaking" ? rand(5000, 9000) : rand(7000, 14000));
      }

      const mood = MOODS[phaseNow];
      const target = micro ? { ...mood, ...micro.face } : mood;
      const ease = 1 - Math.exp(-delta * 9);
      for (const key of ["open", "happy", "smile", "mouthW", "tilt", "wink"] as const) {
        expr[key] += (target[key] - expr[key]) * ease;
      }
      // The mouth follows the voice quickly when it opens and relaxes a little slower, like real speech.
      const talk = phaseNow === "speaking" ? clamp(voice * 1.5, 0, 1) : 0;
      const mouthTarget = Math.max(target.mouthOpen, talk);
      mouth += (mouthTarget - mouth) * (1 - Math.exp(-delta * (mouthTarget > mouth ? 30 : 14)));
      expr.mouthOpen = mouth;

      // Glances: where the eyes wander depends on what Iris is doing.
      const pointerFresh = now - pointer.at < 2500 && (phaseNow === "idle" || phaseNow === "listening");
      if (pointerFresh) {
        const box = control.getBoundingClientRect();
        const reach = Math.max(box.width, 1) * 2.2;
        gazeTX = clamp((pointer.x - (box.left + box.width / 2)) / reach, -0.75, 0.75);
        gazeTY = clamp((pointer.y - (box.top + box.height / 2)) / reach, -0.6, 0.6);
      } else if (now > nextGlance) {
        switch (phaseNow) {
          case "thinking":
          case "transcribing":
            glanceSide = -glanceSide;
            gazeTX = glanceSide * rand(0.35, 0.6); gazeTY = rand(-0.6, -0.4);
            nextGlance = now + rand(1400, 2600);
            break;
          case "working":
            gazeTX = rand(-0.45, 0.45); gazeTY = rand(0.15, 0.35);
            nextGlance = now + rand(700, 1500);
            break;
          case "listening":
          case "waiting":
            gazeTX = rand(-0.1, 0.1); gazeTY = rand(-0.08, 0.05);
            nextGlance = now + rand(1500, 3000);
            break;
          case "speaking":
            if (Math.random() < 0.3) { gazeTX = rand(-0.3, 0.3); gazeTY = rand(-0.2, 0.1); }
            else { gazeTX = rand(-0.06, 0.06); gazeTY = 0; }
            nextGlance = now + rand(1600, 3200);
            break;
          default:
            if (Math.random() < 0.35) { gazeTX = 0; gazeTY = 0; }
            else { gazeTX = rand(-0.55, 0.55); gazeTY = rand(-0.35, 0.3); }
            nextGlance = now + rand(1800, 4200);
        }
      }
      // Eyes jump to a new point quickly (a saccade) rather than drifting.
      const dart = 1 - Math.exp(-delta * 16);
      gazeX += (gazeTX - gazeX) * dart;
      gazeY += (gazeTY - gazeY) * dart;

      // Blinks, sometimes doubled; not while focused on work.
      if (blinkAt < 0 && now > nextBlink) {
        blinkAt = now;
        blinksLeft = Math.random() < 0.18 ? 1 : 0;
      }
      let blink = 1;
      if (blinkAt >= 0) {
        const t = (now - blinkAt) / 150;
        if (t >= 1) {
          if (blinksLeft > 0) { blinksLeft--; blinkAt = now + 70; }
          else { blinkAt = -1; nextBlink = now + (phaseNow === "working" ? rand(3500, 7000) : rand(2200, 5800)); }
        } else if (t > 0) blink = 1 - Math.sin(Math.PI * t) * 0.92;
      }
      return { blink };
    };

    const drawFace = (
      fctx: CanvasRenderingContext2D, w: number, h: number, cx: number, cy: number, radius: number,
      dark: boolean, blink: number, bob: number,
    ) => {
      fctx.clearRect(0, 0, w, h);
      const yaw = gazeX * 0.34;
      const pitch = gazeY * 0.24 + bob;
      const cosYaw = Math.cos(yaw);
      const fx = cx + radius * 0.6 * Math.sin(yaw);
      const fy = cy + radius * 0.52 * Math.sin(pitch) + radius * 0.03;
      const color = dark ? "#effff8" : "#0d4a3c";

      fctx.save();
      fctx.translate(fx, fy);
      fctx.rotate(expr.tilt);
      fctx.fillStyle = color;
      fctx.strokeStyle = color;

      // Eyes: rounded pills, the nearer one a touch larger when the head turns.
      const spacing = radius * 0.21 * cosYaw;
      for (const side of [-1, 1]) {
        const near = 1 + 0.13 * Math.sin(yaw) * side;
        const ew = radius * 0.13 * near * Math.sqrt(cosYaw);
        const asym = side > 0 ? expr.wink : 1;
        const eh = Math.max(ew * 0.22, radius * 0.27 * expr.open * blink * asym * near);
        const ex = side * spacing + gazeX * radius * 0.035;
        const ey = -radius * 0.09 + gazeY * radius * 0.03;
        fctx.beginPath();
        if (fctx.roundRect) fctx.roundRect(ex - ew / 2, ey - eh / 2, ew, eh, Math.min(ew, eh) / 2);
        else fctx.ellipse(ex, ey, ew / 2, eh / 2, 0, 0, Math.PI * 2);
        fctx.fill();
        if (expr.happy > 0.02) {
          // Happy eyes: a soft cheek rises from below and leaves an arch ("^").
          const ry = eh * 0.56;
          const top = ey + eh * 0.56 + (ey - eh * 0.2 - (ey + eh * 0.56)) * Math.min(1, expr.happy);
          fctx.globalCompositeOperation = "destination-out";
          fctx.beginPath();
          fctx.ellipse(ex, top + ry, ew * 1.15, ry, 0, 0, Math.PI * 2);
          fctx.fill();
          fctx.globalCompositeOperation = "source-over";
        }
      }

      // Mouth: a curve that smiles, and opens into a rounded shape when speaking.
      const mw = radius * 0.32 * expr.mouthW * cosYaw;
      const my = radius * 0.155;
      const sag = expr.smile * radius * 0.085;
      const open = expr.mouthOpen * radius * 0.15;
      const mx = gazeX * radius * 0.02;
      const thick = radius * 0.048;
      fctx.lineWidth = thick;
      fctx.lineCap = "round";
      fctx.lineJoin = "round";
      // When the mouth opens the top lip lifts a little too, so it rounds out ("o") instead of hinging down.
      const lift = open * 0.55;
      fctx.beginPath();
      fctx.moveTo(mx - mw / 2, my);
      fctx.quadraticCurveTo(mx, my + (sag - lift) * 2, mx + mw / 2, my);
      if (open > 0.6) {
        fctx.quadraticCurveTo(mx, my + (sag + open) * 2, mx - mw / 2, my);
        fctx.closePath();
        fctx.fill();
      }
      fctx.stroke();
      fctx.restore();
    };

    const draw = (now: number) => {
      context ??= element.getContext("2d");
      if (!context) return false;
      const g = geometry ??= createGeometry();
      const current = signal.current;
      const still = !canAnimate();
      const delta = last && !still ? Math.min((now - last) / 1000, 0.075) : 0;
      last = now;
      const target = MOTION[current.phase];
      const blend = 1 - Math.exp(-delta * 8);
      const responsive = current.phase === "speaking" || current.phase === "listening";
      const rawLevel = clamp(current.audioLevel?.current ?? current.level, 0, 1);
      speed += (target.speed - speed) * blend;
      intensity += (target.intensity - intensity) * blend;
      pulse += (target.pulse - pulse) * blend;
      audio += ((responsive ? rawLevel : 0) - audio) * blend;
      elapsed += delta;
      angle += speed * delta;

      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (element.width !== w || element.height !== h) {
        element.width = w;
        element.height = h;
      }
      if (!w || !h) return false;
      const scale = Math.min(w, h) / 2;
      const radius = scale * (0.73 + (still ? 0 : Math.sin(elapsed * 1.8) * pulse + audio * 0.07));
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const tiltCos = Math.cos(-0.16);
      const tiltSin = Math.sin(-0.16);
      const dark = document.documentElement.classList.contains("dark");
      const exposure = still ? target.intensity : intensity;
      const cx = w / 2;
      const cy = h / 2;
      const flowTime = elapsed * 0.75;

      // Face first, so the dots behind it can make room.
      const showFace = current.face;
      let faceX = cx, faceY = cy, blink = 1, bob = 0;
      if (showFace) {
        const state = updateFace(now, still ? 1 : delta, current.phase, rawLevel);
        blink = still ? 1 : state.blink;
        // A small nod while talking or while the user talks.
        bob = still ? 0 : responsive ? Math.sin(elapsed * 5.2) * 0.03 * audio : Math.sin(elapsed * 1.1) * 0.012;
        faceX = cx + radius * 0.6 * Math.sin(gazeX * 0.34);
        faceY = cy + radius * 0.52 * Math.sin(gazeY * 0.24 + bob) + radius * 0.03;
      }
      const visorX = 1 / (radius * 0.56);
      const visorY = 1 / (radius * 0.44);

      counts.fill(0);
      let n = 0;
      const push = (x: number, y: number, size: number, alpha: number, bright: boolean) => {
        if (alpha <= 0.01) return;
        const levelIndex = Math.min(ALPHA_LEVELS - 1, Math.floor(alpha * ALPHA_LEVELS));
        const bucket = levelIndex * 2 + (bright ? 1 : 0);
        px[n] = x; py[n] = y; ps[n] = size; pb[n] = bucket;
        counts[bucket]++;
        n++;
      };

      // Orbit ring: partial, with a faint second track.
      const orbitRadius = radius * 1.22;
      for (let i = 0; i < ORBIT_COUNT; i++) {
        const ox = g.orbitX[i], oy = g.orbitY[i];
        const arc = 0.5 + 0.5 * (ox * cosine + oy * sine);
        const x = ox * orbitRadius + oy * orbitRadius * 0.12;
        const y = oy * orbitRadius * 0.93;
        const size = scale * (0.006 + arc * 0.005);
        const alpha = (0.07 + arc * arc * 0.33) * exposure;
        push(cx + x, cy + y, size, alpha, false);
        push(cx + x * 1.075, cy + y * 1.075, size * 0.7, alpha * 0.45, false);
      }

      for (let i = 0; i < POINT_COUNT; i++) {
        const X = g.x[i], Y = g.y[i], Z = g.z[i];
        const depth = Z * cosine - X * sine;
        if (depth < 0 && !g.rear[i]) continue;
        const side = X * cosine + Z * sine;
        const x = side * tiltCos - Y * tiltSin;
        const y = side * tiltSin + Y * tiltCos;
        const light = Math.max(0, -0.49 * x - 0.57 * y + 0.66 * depth);
        const l2 = light * light, l4 = l2 * l2, l8 = l4 * l4;
        const specular = l8 * l4 * light;
        const edge = 1 - Math.abs(depth);
        const rim = edge * edge * edge * edge;
        const flow = 0.5 + 0.5 * Math.sin(g.flow[i] - flowTime);
        const wave = still ? 0 : Math.sin(y * 8 + depth * 3 - elapsed * 2.4) * pulse * 0.44;
        const surface = radius * (1 + wave);
        const sx = cx + x * surface;
        const sy = cy + y * surface;
        const size = scale * (0.0075 + light * 0.0045 + specular * 0.01 + rim * 0.002);
        let alpha = (0.23 + 0.35 * light + 0.52 * specular + 0.31 * rim + 0.11 * flow) * (0.78 + 0.22 * g.shimmer[i]);
        alpha = Math.min(1, alpha * exposure * (depth < 0 ? 0.23 : 1.15));
        if (showFace && depth >= 0) {
          // A soft clearing behind the face keeps it readable.
          const dx = (sx - faceX) * visorX, dy = (sy - faceY) * visorY;
          const d2 = dx * dx + dy * dy;
          if (d2 < 1) alpha *= 0.3 + 0.7 * d2;
        }
        push(sx - size / 2, sy - size / 2, size, alpha, dark && (specular > 0.18 || rim > 0.75));
      }

      context.clearRect(0, 0, w, h);
      // One fill per opacity level and colour instead of one per dot.
      for (let bucket = 0; bucket < ALPHA_LEVELS * 2; bucket++) {
        if (!counts[bucket]) continue;
        const bright = (bucket & 1) === 1;
        context.globalAlpha = ((bucket >> 1) + 0.5) / ALPHA_LEVELS;
        context.fillStyle = dark ? (bright ? "#dcfff0" : "#8fdcc2") : "#155c50";
        context.beginPath();
        for (let i = 0; i < n; i++) if (pb[i] === bucket) context.rect(px[i], py[i], ps[i], ps[i]);
        context.fill();
      }
      context.globalAlpha = 1;

      if (showFace) {
        if (!faceLayer) {
          faceLayer = document.createElement("canvas");
          faceContext = faceLayer.getContext("2d");
        }
        if (faceContext && faceLayer) {
          if (faceLayer.width !== w || faceLayer.height !== h) { faceLayer.width = w; faceLayer.height = h; }
          drawFace(faceContext, w, h, cx, cy, radius, dark, blink, bob);
          context.save();
          context.shadowColor = dark ? "rgba(157, 236, 206, 0.9)" : "rgba(255, 255, 255, 0.85)";
          context.shadowBlur = radius * (dark ? 0.12 : 0.08);
          context.drawImage(faceLayer, 0, 0);
          context.restore();
        }
      }
      return true;
    };

    const render = (now: number) => {
      frame = 0;
      if (!canDraw() || !draw(now) || !canAnimate()) return;
      // Wake shortly before the next paint, without requesting every display frame.
      const interval = 1000 / MOTION[signal.current.phase].fps;
      timer = window.setTimeout(() => { frame = requestAnimationFrame(render); },
        Math.max(0, interval - (performance.now() - now) - 4));
    };

    const syncAnimation = () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      last = 0;
      const visible = canDraw();
      control.toggleAttribute("data-visible", visible);
      if (ready && visible) frame = requestAnimationFrame(render);
    };

    sync.current = syncAnimation;
    const resize = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      syncAnimation();
    });
    resize.observe(element);
    const intersection = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncAnimation();
    });
    intersection?.observe(control);
    const theme = new MutationObserver(syncAnimation);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("visibilitychange", syncAnimation);
    motion.addEventListener("change", syncAnimation);

    const start = () => {
      ready = true;
      syncAnimation();
    };
    // Geometry and the first canvas draw can wait until the welcome screen has painted.
    const idle = typeof requestIdleCallback === "function";
    const startup = idle ? requestIdleCallback(start, { timeout: 500 }) : window.setTimeout(start, 120);
    return () => {
      sync.current = undefined;
      if (idle) cancelIdleCallback(startup);
      else window.clearTimeout(startup);
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection?.disconnect();
      theme.disconnect();
      document.removeEventListener("visibilitychange", syncAnimation);
      motion.removeEventListener("change", syncAnimation);
      window.removeEventListener("pointermove", onPointer);
    };
  }, []);

  useEffect(() => {
    sync.current?.();
  }, [paused, phase, face]);

  return (
    <button
      ref={button}
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-phase={phase}
      data-paused={paused || undefined}
      className="iris-voice-orb"
    >
      <span className="iris-orb-halo" aria-hidden="true" />
      <span className="iris-orb-ripple" aria-hidden="true" />
      <canvas ref={canvas} aria-hidden="true" />
    </button>
  );
});
