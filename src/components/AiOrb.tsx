import React, { useEffect, useRef } from "react";
import { MODE_FRAMES, resolvePreset, type ModeFrame, type ModeOpts, type OrbFrame, type OrbSize, type OrbState } from "thinking-orbs/engine";
import type { AgentStepKind } from "../types";
import { useAiActivity } from "../utils/aiActivity";

export type { OrbState };

/**
 * The orb that stands for Iris everywhere (logo, chat avatar, live status), using the thinking-orbs geometry.
 * Its animation names what the assistant is doing; `orbStateFor` maps an agent step to that animation.
 */
const STEP_ORBS: Record<AgentStepKind, OrbState> = {
  think: "solving", plan: "weaving", write: "composing",
  prepare: "searching", records: "searching", memory: "searching", web: "searching",
  email: "connecting", calendar: "connecting",
  browser: "working", desktop: "working",
  change: "shaping", image: "shaping",
  approval: "breathing", ask: "breathing",
};
export const orbStateFor = (kind: AgentStepKind | undefined): OrbState => (kind ? STEP_ORBS[kind] : "solving");

/** At rest Iris is a dotted sphere (like the voice orb) with a slow wave rolling through it. */
export const IDLE_ORB: OrbState = "listening";

// One render loop drives every orb on screen: a single rAF at the display's refresh rate (the motion is fast,
// so a lower cap reads as stutter), skipped for orbs that are offscreen, static, or when the tab is hidden. Geometry comes from the engine; painting is ours, in the theme's accent.

interface Look { frame: ModeFrame; opts: ModeOpts; speed: number; preset: OrbSize }
interface Orb {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  size: number;
  look: Look;
  /** The previous look, faded out over FADE_MS after a state change. */
  prev?: Look;
  changedAt: number;
  speed: number;
  animate: boolean;
  visible: boolean;
}

const FADE_MS = 320;
const STILL_T = 0.6;
const orbs = new Set<Orb>();
const byCanvas = new WeakMap<Element, Orb>();
let raf = 0;
/** Every orb shares the accent, so it is read once per theme instead of forcing a style recalc per orb. */
let ink: string | undefined;
let observers: { view?: IntersectionObserver; theme: MutationObserver; motion: MediaQueryList } | undefined;

const presetFor = (size: number): OrbSize => (size >= 48 ? 64 : size >= 26 ? 32 : 20);

function lookFor(state: OrbState, size: number): Look {
  const preset = presetFor(size);
  const { mode, speed, opts } = resolvePreset(state, preset);
  return { frame: MODE_FRAMES[mode], opts, speed, preset };
}

/** The orb's CSS `color` as "r,g,b", so dot alpha can carry the engine's ink weight. */
function readInk(canvas: HTMLCanvasElement): string {
  if (ink) return ink;
  const match = getComputedStyle(canvas).color.match(/[\d.]+/g);
  return ink = match && match.length >= 3 ? match.slice(0, 3).join(",") : "23,106,82";
}

function drawFrame(ctx: CanvasRenderingContext2D, frame: OrbFrame, ink: string, fade: number) {
  // The engine's `white` is paper-ink lightness (0 = darkest). Inverting it into alpha gives the same depth
  // shading on any substrate, so one accent colour works in light and dark themes.
  for (const l of frame.lines) {
    ctx.strokeStyle = `rgba(${ink},${(1 - l.white) * (l.a ?? 1) * fade})`;
    ctx.lineWidth = l.w;
    ctx.beginPath(); ctx.moveTo(l.x1, l.y1); ctx.lineTo(l.x2, l.y2); ctx.stroke();
  }
  for (const d of frame.dots) {
    ctx.fillStyle = `rgba(${ink},${Math.min(1, (1 - Math.min(1, Math.max(0, d.white))) * 1.08) * (d.a ?? 1) * fade})`;
    ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
  }
}

function paint(orb: Orb, now: number) {
  const still = !orb.animate || observers?.motion.matches;
  const seconds = now / 1000;
  const fade = still ? 1 : Math.min(1, (now - orb.changedAt) / FADE_MS);
  if (fade >= 1) orb.prev = undefined;
  const { canvas, ctx, size } = orb;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = Math.round(size * dpr);
  if (canvas.width !== px || canvas.height !== px) { canvas.width = px; canvas.height = px; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, px, px);
  for (const [look, alpha] of [[orb.prev, 1 - fade], [orb.look, fade]] as const) {
    if (!look || alpha <= 0) continue;
    // Each preset is tuned at its own size; scale it to the slot instead of re-tuning.
    const scale = (size / look.preset) * dpr;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawFrame(ctx, look.frame(look.preset, still ? STILL_T : seconds * look.speed * orb.speed, look.opts), readInk(canvas), alpha);
  }
}

const running = (orb: Orb) => orb.visible && (orb.animate || !!orb.prev);

function tick(now: number) {
  raf = 0;
  if (document.hidden || observers?.motion.matches) return;
  for (const orb of orbs) if (running(orb)) paint(orb, now);
  schedule();
}

function schedule() {
  if (raf || document.hidden || observers?.motion.matches) return;
  for (const orb of orbs) if (running(orb)) { raf = requestAnimationFrame(tick); return; }
}

function repaintAll() {
  ink = undefined;
  for (const orb of orbs) paint(orb, performance.now());
  schedule();
}

function watch() {
  if (observers) return observers;
  const view = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(entries => {
    for (const entry of entries) {
      const orb = byCanvas.get(entry.target);
      if (!orb) continue;
      orb.visible = entry.isIntersecting;
      if (orb.visible) paint(orb, performance.now());
    }
    schedule();
  });
  const theme = new MutationObserver(repaintAll);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  motion.addEventListener("change", repaintAll);
  document.addEventListener("visibilitychange", schedule);
  return observers = { view, theme, motion };
}

function unwatch() {
  if (!observers || orbs.size) return;
  observers.view?.disconnect();
  observers.theme.disconnect();
  observers.motion.removeEventListener("change", repaintAll);
  document.removeEventListener("visibilitychange", schedule);
  observers = undefined;
  cancelAnimationFrame(raf);
  raf = 0;
}

interface AiOrbProps {
  state: OrbState;
  /** CSS pixel size of the square slot. */
  size?: number;
  /** False renders one still frame (for past messages, or anything that should not move). */
  animate?: boolean;
  /** Multiplier on the preset's own speed. */
  speed?: number;
  className?: string;
  /** Accessible name; without one the orb is decorative. */
  label?: string;
}

export const AiOrb = React.memo(function AiOrb({ state, size = 20, animate = true, speed = 1, className, label }: AiOrbProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const orb = useRef<Orb | undefined>(undefined);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { view } = watch();
    const entry: Orb = { canvas, ctx, size, look: lookFor(state, size), changedAt: 0, speed, animate, visible: !view };
    orb.current = entry;
    orbs.add(entry);
    byCanvas.set(canvas, entry);
    view?.observe(canvas);
    paint(entry, performance.now());
    schedule();
    return () => {
      view?.unobserve(canvas);
      orbs.delete(entry);
      orb.current = undefined;
      unwatch();
    };
    // State, speed and animate are applied in place below, without re-registering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  useEffect(() => {
    const entry = orb.current;
    if (!entry) return;
    const look = lookFor(state, size);
    if (look.frame !== entry.look.frame || look.opts !== entry.look.opts) {
      entry.prev = entry.animate && animate ? entry.look : undefined;
      entry.look = look;
      entry.changedAt = performance.now();
    }
    entry.speed = speed;
    entry.animate = animate;
    paint(entry, performance.now());
    schedule();
  }, [state, size, speed, animate]);

  return <canvas
    ref={ref}
    className={`ai-orb${className ? ` ${className}` : ""}`}
    data-state={state}
    style={{ width: size, height: size }}
    role={label ? "img" : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  />;
});

/** The logo: idles slowly at rest and mirrors the live run while the assistant works anywhere in the app. */
export function BrandOrb({ size = 22 }: { size?: number }) {
  const live = useAiActivity();
  return <AiOrb state={live ?? IDLE_ORB} size={size} speed={live ? 1 : 0.45} className="brand-orb" />;
}
