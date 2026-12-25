import React, { useEffect, useRef } from "react";
import { createStars, starCount } from "./orb/stars";
import { orbIntroduced } from "./IrisOrb";

/** A big screen's stars are drawn at fewer pixels than it has; they are too small and soft for it to show. */
const MOST_PIXELS = 5_000_000;
const MIN_FRAME_MS = 1000 / 62;
/** Seconds between the soft glows that travel out from the orb. */
const WAVE_EVERY = 9;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** The stars behind all of Home, up to the sidebar and behind the header. In split screen they stay in their pane. */
export const HomeStars = React.memo(function HomeStars({ paused = false }: { paused?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const isPaused = useRef(paused);
  const sync = useRef<(() => void) | undefined>(undefined);
  isPaused.current = paused;

  useEffect(() => {
    const el = canvas.current, home = el?.parentElement;
    if (!el || !home) return;
    let stars: ReturnType<typeof createStars> | undefined;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const seconds = orbIntroduced() ? 0.9 : 2;
    const at = { x: 0, y: 0, radius: 1, width: 0, height: 0, ratio: 1 };
    const lean = { x: 0, y: 0 }, target = { x: 0, y: 0 };
    let frame = 0, last = 0, time = 0, open = 0, wave = -1, untilWave = seconds * 0.85;

    const measure = () => {
      const orb = home.querySelector(".iris-voice-orb")?.getBoundingClientRect(), box = home.getBoundingClientRect();
      if (!orb || !box.width || !box.height) { at.width = 0; return; }
      const top = home.closest(".split-pane") ? box.top : 0;
      at.width = box.width; at.height = box.bottom - top;
      at.ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MOST_PIXELS / (at.width * at.height)));
      at.x = orb.left + orb.width / 2 - box.left; at.y = orb.top + orb.height / 2 - top; at.radius = orb.width * 0.365;
      // A split pane positions fixed things against itself, so go by where the canvas really is.
      Object.assign(el.style, { left: "0px", top: "0px" });
      const origin = el.getBoundingClientRect();
      Object.assign(el.style, { left: `${box.left - origin.left}px`, top: `${top - origin.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      const w = Math.round(at.width * at.ratio), h = Math.round(at.height * at.ratio);
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
    };
    const render = (now: number) => {
      frame = 0;
      if (document.hidden || !at.width) return;
      const still = motion.matches || isPaused.current;
      if (!still && last && now - last < MIN_FRAME_MS) { frame = requestAnimationFrame(render); return; }
      const delta = last && !still ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      stars ??= createStars(el);
      if (!stars) return;
      time += delta;
      open = motion.matches ? 1 : Math.min(1, open + delta / seconds);
      if (wave >= 0 && (wave += delta) > 5) wave = -1;
      if ((untilWave -= delta) <= 0) { wave = 0; untilWave = WAVE_EVERY; }
      const follow = 1 - Math.exp(-delta * 2.5);
      lean.x += (target.x - lean.x) * follow;
      lean.y += (target.y - lean.y) * follow;
      stars.draw({ w: el.width, h: el.height, x: at.x * at.ratio, y: at.y * at.ratio, radius: at.radius * at.ratio, ratio: at.ratio,
        count: starCount(at.width, at.height), time, open, lean, wave, dark: document.documentElement.classList.contains("dark") });
      if (!still) frame = requestAnimationFrame(render);
    };
    const start = () => { cancelAnimationFrame(frame); last = 0; frame = requestAnimationFrame(render); };
    const place = () => { measure(); start(); };
    sync.current = start;

    const resize = new ResizeObserver(place);
    resize.observe(home);
    // The starters and links loading in can move the orb.
    const content = home.querySelector(".chat-welcome-inner");
    if (content) resize.observe(content);
    const theme = new MutationObserver(start);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      target.x = clamp((e.clientX / innerWidth) * 2 - 1, -1, 1);
      target.y = clamp((e.clientY / innerHeight) * 2 - 1, -1, 1);
    };
    const onPress = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(".iris-voice-orb")) { wave = 0; untilWave = WAVE_EVERY; }
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    home.addEventListener("pointerdown", onPress, { passive: true });
    window.addEventListener("resize", place);
    document.addEventListener("visibilitychange", start);
    motion.addEventListener("change", start);
    return () => {
      sync.current = undefined;
      cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      window.removeEventListener("pointermove", onPointer);
      home.removeEventListener("pointerdown", onPress);
      window.removeEventListener("resize", place);
      document.removeEventListener("visibilitychange", start);
      motion.removeEventListener("change", start);
      stars?.dispose();
    };
  }, []);

  useEffect(() => { sync.current?.(); }, [paused]);
  return <canvas ref={canvas} aria-hidden="true" className="home-stars" />;
});
