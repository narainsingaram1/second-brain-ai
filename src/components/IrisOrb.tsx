import "../iris-orb.css";
import React, { useEffect, useRef, type RefObject } from "react";
import { createGlDots, create2dDots, type DotRenderer } from "./orb/orbDots";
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
}

const MOTION: Record<IrisOrbPhase, { speed: number; intensity: number; pulse: number }> = {
  idle: { speed: 0.2, intensity: 0.86, pulse: 0.015 },
  listening: { speed: 0.36, intensity: 1, pulse: 0.022 },
  transcribing: { speed: 0.6, intensity: 0.85, pulse: 0.022 },
  thinking: { speed: 0.62, intensity: 0.88, pulse: 0.022 },
  working: { speed: 0.8, intensity: 0.96, pulse: 0.03 },
  speaking: { speed: 0.4, intensity: 1, pulse: 0.026 },
  waiting: { speed: 0.12, intensity: 0.7, pulse: 0.01 },
};

/** Frames closer together than this are skipped, so a 120 Hz screen draws at a smooth 60 instead of doubling the work. */
const MIN_FRAME_MS = 1000 / 62;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export const IrisOrb = React.memo(function IrisOrb({
  phase, level = 0, audioLevel, paused = false, onClick, disabled, label, face = true,
}: IrisOrbProps) {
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
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let ready = false;
    let inView = typeof IntersectionObserver === "undefined";
    let last = 0;
    let lastDraw = 0;
    let angle = 0.32;
    let elapsed = 0;
    let speed = MOTION.idle.speed;
    let intensity = MOTION.idle.intensity;
    let pulse = MOTION.idle.pulse;
    let audio = 0;
    let width = 0;
    let height = 0;
    let dark = document.documentElement.classList.contains("dark");

    // The cursor, as where the eyes should look (-1..1 around the orb). The orb's position is cached, not measured
    // every frame.
    let box: DOMRect | null = null;
    let boxAt = 0;
    const pointer = { x: 0, y: 0, at: 0 };
    const onPointer = (e: PointerEvent) => {
      const now = performance.now();
      if (!box || now - boxAt > 500) { box = control.getBoundingClientRect(); boxAt = now; }
      const reach = Math.max(box.width, 1) * 2.2;
      pointer.x = clamp((e.clientX - (box.left + box.width / 2)) / reach, -0.75, 0.75);
      pointer.y = clamp((e.clientY - (box.top + box.height / 2)) / reach, -0.6, 0.6);
      pointer.at = now;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });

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
      angle += speed * delta;

      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (!w || !h) return false;
      for (const el of [dotsEl, faceEl]) {
        if (el.width !== w || el.height !== h) { el.width = w; el.height = h; faceModel.invalidate(); }
      }
      const scale = Math.min(w, h) / 2;
      const radius = scale * (0.73 + (still ? 0 : Math.sin(elapsed * 1.8) * pulse + audio * 0.07));

      let faceAt: { x: number; y: number } | null = null;
      let bob = 0;
      if (current.face) {
        const fresh = now - pointer.at < 2500 ? pointer : null;
        faceModel.update(now, delta, current.phase, rawLevel, fresh, still);
        // A small nod while talking or while the user talks, and a slow breath otherwise.
        bob = still ? 0 : responsive ? Math.sin(elapsed * 5.2) * 0.03 * audio : Math.sin(elapsed * 1.1) * 0.012;
        faceAt = faceModel.center(radius, bob);
      }

      dots.draw({ w, h, radius, angle, time: elapsed, pulse: still ? 0 : pulse, exposure: still ? target.intensity : intensity,
        dark, face: faceAt });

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
    resize.observe(dotsEl);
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
    const idle = typeof requestIdleCallback === "function";
    const startup = idle ? requestIdleCallback(start, { timeout: 500 }) : window.setTimeout(start, 120);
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
      dots?.dispose();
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
      <canvas ref={dotsCanvas} aria-hidden="true" />
      <canvas ref={faceCanvas} className="iris-orb-face" aria-hidden="true" />
    </button>
  );
});
