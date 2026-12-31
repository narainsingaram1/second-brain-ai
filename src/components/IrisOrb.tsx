import "../iris-orb.css";
import React, { useEffect, useRef, type RefObject } from "react";
import { createGlDots, create2dDots, type DotRenderer } from "./orb/orbDots";
import { OrbSignals, orbRotation, toSphere, type Vec3 } from "./orb/orbSignals";
import { VoiceWave } from "./orb/voiceWave";
import { MOODS, OrbFace, type OrbPhase } from "./orb/orbFace";

export type IrisOrbPhase = OrbPhase;
export { MOODS };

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
  /** Home's orb: gathers itself from loose dots, has motes drifting around it, and reacts to typing and pointing. */
  lively?: boolean;
  /** Voice mode's orb: gathers itself quickly, and the voice travels through rings of dots around it. */
  stage?: boolean;
}

/** How much wider than the orb the dots' canvas is on Home, so motes and signals have somewhere to be. */
const ROOM = 2.4;
/** The same for voice mode, where the voice rings need it. */
const STAGE_ROOM = 2.2;
/** The full entrance plays once each time the app opens. Coming back to Home gets a short one. */
let introduced = false;
export const orbIntroduced = () => introduced;
const GATHER_SECONDS = { first: 1.7, again: 0.8, stage: 0.75 };
/** Slower than this, on average, and the dots are drawn at a lower resolution to keep the motion smooth. */
const SLOW_FRAME_MS = 24;
const LEAST_QUALITY = 0.5;

const MOTION: Record<IrisOrbPhase, { speed: number; intensity: number; pulse: number }> = {
  idle: { speed: 0.2, intensity: 0.86, pulse: 0.015 },
  listening: { speed: 0.36, intensity: 1, pulse: 0.022 },
  transcribing: { speed: 0.6, intensity: 0.85, pulse: 0.022 },
  thinking: { speed: 0.34, intensity: 0.92, pulse: 0.05 },
  working: { speed: 0.8, intensity: 0.96, pulse: 0.03 },
  speaking: { speed: 0.4, intensity: 1, pulse: 0.026 },
  waiting: { speed: 0.12, intensity: 0.7, pulse: 0.01 },
};

/** Frames closer together than this are skipped, so a 120 Hz screen draws at a smooth 60 instead of doubling the work. */
const MIN_FRAME_MS = 1000 / 62;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export const IrisOrb = React.memo(function IrisOrb({
  phase, level = 0, audioLevel, paused = false, onClick, disabled, label, face = true, lively = false, stage = false,
}: IrisOrbProps) {
  const room = lively ? ROOM : stage ? STAGE_ROOM : 1;
  const button = useRef<HTMLButtonElement>(null);
  const dotsCanvas = useRef<HTMLCanvasElement>(null);
  const faceCanvas = useRef<HTMLCanvasElement>(null);
  const signal = useRef({ phase, level, audioLevel, paused, face });
  const sync = useRef<(() => void) | undefined>(undefined);
  signal.current = { phase, level, audioLevel, paused, face };

  useEffect(() => {
    const dotsEl = dotsCanvas.current;
    const faceEl = faceCanvas.current;
    const control = button.current;
    if (!dotsEl || !faceEl || !control) return;

    let dots: DotRenderer | null = null;
    let faceCtx: CanvasRenderingContext2D | null = null;
    const faceModel = new OrbFace();
    const signals = new OrbSignals();
    const rotation = orbRotation(0.32, 0);
    const wave = stage ? new VoiceWave() : null;
    const gatherSeconds = stage ? GATHER_SECONDS.stage : introduced ? GATHER_SECONDS.again : GATHER_SECONDS.first;
    let gather = lively || stage ? 0 : 1;
    if (gather < 1) faceModel.awake = 0;
    /** Extra spin from brushing the cursor across the orb, in radians per second. */
    let spin = 0;
    const lean = { x: 0, y: 0 };
    const touch = { x: 0, y: 0, strength: 0 };
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let ready = false;
    let inView = typeof IntersectionObserver === "undefined";
    let last = 0;
    let lastDraw = 0;
    let pace = MIN_FRAME_MS;
    let paced = 0;
    let quality = 1;
    let angle = 0.32;
    let elapsed = 0;
    let speed = MOTION.idle.speed;
    let intensity = MOTION.idle.intensity;
    let pulse = MOTION.idle.pulse;
    let audio = 0;
    let width = 0;
    let height = 0;
    let dark = document.documentElement.classList.contains("dark");

    // The cursor, as where the eyes should look (-1..1 around the orb) and where it presses on the sphere (in radii).
    // The orb's position is cached, not measured every frame.
    let box: DOMRect | null = null;
    let boxAt = 0;
    const pointer = { x: 0, y: 0, at: 0, overX: 9, overY: 9 };
    const measure = (now: number) => {
      if (!box || now - boxAt > 500) { box = control.getBoundingClientRect(); boxAt = now; }
      return box;
    };
    const look = (x: number, y: number, now: number) => {
      const { left, top, width: size, height: tall } = measure(now), reach = Math.max(size, 1) * 2.2;
      pointer.x = clamp((x - (left + size / 2)) / reach, -0.75, 0.75);
      pointer.y = clamp((y - (top + tall / 2)) / reach, -0.6, 0.6);
      pointer.at = now;
    };
    const inRadii = (x: number, y: number, now: number) => {
      const { left, top, width: size, height: tall } = measure(now), r = Math.max(size, 1) * 0.365;
      return { x: (x - left - size / 2) / r, y: (y - top - tall / 2) / r };
    };
    const onPointer = (e: PointerEvent) => {
      const now = performance.now();
      look(e.clientX, e.clientY, now);
      const at = inRadii(e.clientX, e.clientY, now);
      const inside = Math.hypot(at.x, at.y) < 1.05, was = Math.hypot(pointer.overX, pointer.overY) < 1.05;
      if (inside && was) spin = clamp(spin + (at.x - pointer.overX) * 1.6, -5, 5);
      if (inside && !was && e.pointerType === "mouse" && signal.current.phase === "idle") faceModel.smile(now, 1000);
      pointer.overX = at.x; pointer.overY = at.y;
    };
    const onPointerGone = () => { pointer.overX = pointer.overY = 9; pointer.at = 0; };
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerGone);
    const onPress = (e: PointerEvent) => {
      const at = inRadii(e.clientX, e.clientY, performance.now()), flat = Math.min(1, at.x * at.x + at.y * at.y);
      signals.ripple(toSphere(rotation, [at.x, at.y, Math.sqrt(1 - flat)]));
    };
    control.addEventListener("pointerdown", onPress);

    /** Sends a spark from a place on the page into the orb. */
    let sentAt = 0;
    const send = (x: number, y: number, gap: number) => {
      const now = performance.now();
      if (now - sentAt < gap || !canDraw() || !canAnimate() || gather < 1) return;
      sentAt = now;
      const at = inRadii(x, y, now), far = Math.hypot(at.x, at.y) || 1, start = Math.min(far, 3);
      const from: Vec3 = [(at.x / far) * start, (at.y / far) * start, 0.5];
      signals.arc(toSphere(rotation, from), toSphere(rotation, [(at.x / far) * 0.5 + Math.random() * 0.7 - 0.35, (at.y / far) * 0.75, 0.6]), 0.55);
    };
    // What you type goes into Iris, who looks down at it.
    const onType = (e: Event) => {
      const field = e.target as HTMLElement | null;
      if (!field?.closest?.(".chat-composer")) return;
      const now = performance.now();
      if (now - sentAt < 110) return;
      const at = field.getBoundingClientRect(), x = at.left + at.width * (0.15 + Math.random() * 0.7);
      look(x, at.top, now);
      send(x, at.top, 110);
    };
    const onOver = (e: PointerEvent) => {
      const choice = (e.target as HTMLElement | null)?.closest?.(".chat-suggestion, .home-tools button");
      if (!choice || e.pointerType !== "mouse" || choice.contains(e.relatedTarget as Node | null)) return;
      const at = choice.getBoundingClientRect();
      send(at.left + at.width / 2, at.top, 160);
    };
    if (lively) {
      document.addEventListener("input", onType, { passive: true });
      document.addEventListener("pointerover", onOver, { passive: true });
    }

    const canDraw = () => inView && !document.hidden && width > 0 && height > 0;
    const canAnimate = () => !motion.matches && !signal.current.paused;

    const draw = (now: number) => {
      dots ??= createGlDots(dotsEl) ?? create2dDots(dotsEl);
      if (!dots) return false;
      const current = signal.current;
      const still = !canAnimate();
      const delta = last && !still ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      const target = MOTION[current.phase];
      const blend = 1 - Math.exp(-delta * 8);
      const responsive = current.phase === "speaking" || current.phase === "listening";
      const rawLevel = clamp(current.audioLevel?.current ?? current.level, 0, 1);
      speed += (target.speed - speed) * blend;
      intensity += (target.intensity - intensity) * blend;
      pulse += (target.pulse - pulse) * blend;
      audio += ((responsive ? rawLevel : 0) - audio) * (1 - Math.exp(-delta * 12));
      elapsed += delta;
      spin *= Math.exp(-delta * 1.7);
      angle += (speed + spin) * delta;
      if (gather < 1) {
        gather = still ? 1 : Math.min(1, gather + delta / gatherSeconds);
        faceModel.awake = clamp((gather - 0.62) / 0.38, 0, 1);
        if (gather === 1) { if (lively) introduced = true; if (!still) { faceModel.smile(now); signals.ripple([0, 0, 1]); } }
      }
      const fresh = !still && now - pointer.at < 2500 ? pointer : null;
      const follow = 1 - Math.exp(-delta * 5);
      lean.x += ((fresh?.x ?? 0) * 0.5 - lean.x) * follow;
      lean.y += ((fresh?.y ?? 0) * 0.45 - lean.y) * follow;
      const over = !still && Math.hypot(pointer.overX, pointer.overY) < 1.25;
      const press = 1 - Math.exp(-delta * 10);
      if (over) {
        // Rise under the cursor where it arrives, rather than sliding over from where it last was.
        const jump = touch.strength < 0.05 ? 1 : 1 - Math.exp(-delta * 16);
        touch.x += (pointer.overX - touch.x) * jump;
        touch.y += (pointer.overY - touch.y) * jump;
      }
      touch.strength += ((over ? 1 : 0) - touch.strength) * press;
      wave?.update(delta, audio, current.phase !== "speaking");
      if (!still) signals.update(gather < 1 ? 0 : delta, current.phase);
      orbRotation(angle + lean.x, -lean.y, rotation);

      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (!w || !h) return false;
      const dotRoom = room * quality, dw = Math.round(w * dotRoom), dh = Math.round(h * dotRoom);
      if (dotsEl.width !== dw || dotsEl.height !== dh) { dotsEl.width = dw; dotsEl.height = dh; }
      if (faceEl.width !== w || faceEl.height !== h) { faceEl.width = w; faceEl.height = h; faceModel.invalidate(); }
      const scale = Math.min(w, h) / 2;
      const radius = scale * (0.73 + (still ? 0 : Math.sin(elapsed * 1.8) * pulse + audio * 0.07));

      let faceAt: { x: number; y: number } | null = null;
      let bob = 0;
      if (current.face) {
        faceModel.update(now, delta, current.phase, rawLevel, fresh, still);
        // A small nod while talking or while the user talks, and a slow breath otherwise.
        bob = still ? 0 : responsive ? Math.sin(elapsed * 5.2) * 0.03 * audio : Math.sin(elapsed * 1.1) * 0.012;
        faceAt = faceModel.center(radius, bob);
      }

      if (faceAt && quality < 1) faceAt = { x: faceAt.x * quality, y: faceAt.y * quality };
      dots.draw({ w: dw, h: dh, scale: scale * quality, radius: radius * quality, rotation, time: elapsed, pulse: still ? 0 : pulse, exposure: still ? target.intensity : intensity,
        dark, face: faceAt, gather, touch, ripples: signals.ripples, arcFrom: signals.arcFrom, arcTo: signals.arcTo, wave, level: wave ? audio : 0 });

      faceCtx ??= faceEl.getContext("2d");
      if (faceCtx) {
        if (current.face) faceModel.draw(faceCtx, w, h, radius, dark, bob);
        else { faceCtx.clearRect(0, 0, w, h); faceModel.invalidate(); }
      }
      return true;
    };

    const render = (now: number) => {
      frame = 0;
      if (!canDraw()) return;
      const animate = canAnimate();
      if (animate && lastDraw && now - lastDraw < MIN_FRAME_MS) {
        frame = requestAnimationFrame(render);
        return;
      }
      // A machine that can't keep up gets fewer pixels, not fewer frames.
      if (stage && animate && lastDraw && now - lastDraw < 200) {
        pace += (now - lastDraw - pace) * 0.08;
        if (++paced > 40 && pace > SLOW_FRAME_MS && quality > LEAST_QUALITY) { quality = Math.max(LEAST_QUALITY, quality * 0.75); paced = 0; pace = MIN_FRAME_MS; }
      }
      lastDraw = now;
      if (!draw(now) || !animate) return;
      frame = requestAnimationFrame(render);
    };

    const syncAnimation = () => {
      cancelAnimationFrame(frame);
      last = 0;
      lastDraw = 0;
      const visible = canDraw();
      control.toggleAttribute("data-visible", visible);
      if (ready && visible) frame = requestAnimationFrame(render);
    };

    sync.current = syncAnimation;
    const resize = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      box = null;
      syncAnimation();
    });
    resize.observe(faceEl);
    const intersection = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncAnimation();
    });
    intersection?.observe(control);
    const theme = new MutationObserver(() => {
      dark = document.documentElement.classList.contains("dark");
      faceModel.invalidate();
      syncAnimation();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const onScroll = () => { box = null; };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    document.addEventListener("visibilitychange", syncAnimation);
    motion.addEventListener("change", syncAnimation);

    const start = () => {
      ready = true;
      syncAnimation();
    };
    // Setting up the renderer and the first draw can wait until the welcome screen has painted.
    const idle = !stage && typeof requestIdleCallback === "function";
    const startup = idle ? requestIdleCallback(start, { timeout: 500 }) : window.setTimeout(start, stage ? 0 : 120);
    return () => {
      sync.current = undefined;
      if (idle) cancelIdleCallback(startup);
      else window.clearTimeout(startup);
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection?.disconnect();
      theme.disconnect();
      window.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("visibilitychange", syncAnimation);
      motion.removeEventListener("change", syncAnimation);
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onPointerGone);
      control.removeEventListener("pointerdown", onPress);
      document.removeEventListener("input", onType);
      document.removeEventListener("pointerover", onOver);
      dots?.dispose();
    };
  }, [lively, stage]);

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
      data-lively={lively || undefined}
      data-stage={stage || undefined}
      className="iris-voice-orb"
    >
      {!stage && <span className="iris-orb-halo" aria-hidden="true" />}
      {!stage && <span className="iris-orb-ripple" aria-hidden="true" />}
      <canvas ref={dotsCanvas} aria-hidden="true" className="iris-orb-dots" style={room > 1 ? { inset: `${(1 - room) * 50}%`, width: `${room * 100}%`, height: `${room * 100}%` } : undefined} />
      <canvas ref={faceCanvas} className="iris-orb-face" aria-hidden="true" />
    </button>
  );
});
