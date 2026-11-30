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
}

const POINT_COUNT = 4400;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
function createGeometry() {
  const points = Array.from({ length: POINT_COUNT }, (_, index) => {
    const y = 1 - (2 * (index + 0.5)) / POINT_COUNT;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * GOLDEN_ANGLE;
    const x = Math.cos(angle) * ring;
    const z = Math.sin(angle) * ring;
    return {
      x,
      y,
      z,
      flowPhase: y * 17 + z * 2.7 + x * 3,
      shimmer: Math.sin(angle * 1.74) * 0.5 + 0.5,
      rear: index % 5 === 0,
    };
  });
  const orbit = Array.from({ length: 176 }, (_, index) => {
    const angle = index / 176 * Math.PI * 2;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  });
  return { points, orbit };
}

let geometry: ReturnType<typeof createGeometry> | undefined;

const MOTION: Record<IrisOrbPhase, { speed: number; intensity: number; pulse: number }> = {
  idle: { speed: 0.23, intensity: 0.86, pulse: 0.015 },
  listening: { speed: 0.44, intensity: 1, pulse: 0.026 },
  transcribing: { speed: 0.74, intensity: 0.85, pulse: 0.025 },
  thinking: { speed: 0.74, intensity: 0.88, pulse: 0.025 },
  working: { speed: 0.96, intensity: 0.96, pulse: 0.035 },
  speaking: { speed: 0.49, intensity: 1, pulse: 0.03 },
  waiting: { speed: 0.13, intensity: 0.66, pulse: 0.01 },
};

export const IrisOrb = React.memo(function IrisOrb({ phase, level = 0, audioLevel, paused = false, onClick, disabled, label }: IrisOrbProps) {
  const button = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const signal = useRef({ phase, level, audioLevel, paused });
  const sync = useRef<(() => void) | undefined>(undefined);
  signal.current = { phase, level, audioLevel, paused };

  useEffect(() => {
    const element = canvas.current;
    const control = button.current;
    if (!element || !control) return;
    let context: CanvasRenderingContext2D | null = null;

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
    let width = 0;
    let height = 0;

    const canDraw = () => inView && !document.hidden && width > 0 && height > 0;
    const canAnimate = () => !motion.matches && !signal.current.paused && signal.current.phase !== "waiting";

    const draw = (now: number) => {
      context ??= element.getContext("2d");
      if (!context) return false;
      const { points, orbit } = geometry ??= createGeometry();
      const still = !canAnimate();
      const delta = last && !still ? Math.min((now - last) / 1000, 0.075) : 0;
      last = now;
      const current = signal.current;
      const target = MOTION[current.phase];
      const blend = 1 - Math.exp(-delta * 8);
      const responsive = current.phase === "speaking" || current.phase === "listening";
      speed += (target.speed - speed) * blend;
      intensity += (target.intensity - intensity) * blend;
      pulse += (target.pulse - pulse) * blend;
      audio += ((responsive ? Math.min(1, Math.max(0, current.audioLevel?.current ?? current.level)) : 0) - audio) * blend;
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
      const radius = scale * (0.73 + (still ? 0 : Math.sin(elapsed * 1.8) * pulse + audio * 0.095));
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const tilt = -0.16;
      const tiltCos = Math.cos(tilt);
      const tiltSin = Math.sin(tilt);
      const dark = document.documentElement.classList.contains("dark");
      const exposure = still ? target.intensity : intensity;
      const centerX = w / 2;
      const centerY = h / 2;
      const flowTime = elapsed * 0.75;

      context.clearRect(0, 0, w, h);
      context.fillStyle = dark ? "#9decce" : "#155746";
      const orbitRadius = radius * 1.22;
      for (const point of orbit) {
        // The dotted orbit is partial, with a second, faint track outside it.
        const arc = 0.5 + 0.5 * (point.x * cosine + point.y * sine);
        const x = point.x * orbitRadius + point.y * orbitRadius * 0.12;
        const y = point.y * orbitRadius * 0.93;
        const size = scale * (0.006 + arc * 0.005);
        context.globalAlpha = (0.07 + arc * arc * 0.33) * exposure;
        context.fillRect(centerX + x, centerY + y, size, size);
        context.globalAlpha *= 0.45;
        context.fillRect(centerX + x * 1.075, centerY + y * 1.075, size * 0.7, size * 0.7);
      }

      for (const point of points) {
        const depth = point.z * cosine - point.x * sine;
        if (depth < 0 && !point.rear) continue;
        const side = point.x * cosine + point.z * sine;
        const x = side * tiltCos - point.y * tiltSin;
        const y = side * tiltSin + point.y * tiltCos;
        const light = Math.max(0, -0.49 * x - 0.57 * y + 0.66 * depth);
        const specular = light ** 13;
        const rim = (1 - Math.abs(depth)) ** 4;
        const flow = 0.5 + 0.5 * Math.sin(point.flowPhase - flowTime);
        const wave = still ? 0 : Math.sin(y * 8 + depth * 3 - elapsed * 2.4) * pulse * 0.44;
        const surface = radius * (1 + wave);
        const size = scale * (0.006 + light * 0.004 + specular * 0.010 + rim * 0.002);
        const opacity = (0.23 + 0.35 * light + 0.52 * specular + 0.31 * rim + 0.11 * flow) * (0.78 + 0.22 * point.shimmer);
        context.fillStyle = dark
          ? specular > 0.18 || rim > 0.75 ? "#dcfff0" : "#8fdcc2"
          : "#155c50";
        context.globalAlpha = Math.min(1, opacity * exposure * (depth < 0 ? 0.23 : 1.15));
        context.fillRect(centerX + x * surface - size / 2, centerY + y * surface - size / 2, size, size);
      }
      context.globalAlpha = 1;
      return true;
    };

    const render = (now: number) => {
      frame = 0;
      if (!canDraw() || !draw(now) || !canAnimate()) return;
      // Wake shortly before the next paint, without requesting every display frame.
      const interval = signal.current.phase === "idle" ? 1000 / 24 : 1000 / 30;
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
    };
  }, []);

  useEffect(() => {
    sync.current?.();
  }, [paused, phase]);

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
