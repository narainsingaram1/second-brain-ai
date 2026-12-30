import { useState } from "react";
import type { Finding, SignalRef } from "../../utils/patterns/engine";
import { formatSignal } from "../../utils/patterns/signals";
import { quantile, seedOf } from "../../utils/patterns/stats";

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const short = (s: SignalRef, v: number) => s.kind === "rating" ? `${Math.round(v * 10) / 10}` : s.kind === "hm" ? `${Math.round(v / 6) / 10}h` : s.kind === "clock" ? formatSignal(s, v).replace(":00", "") : s.kind === "count" ? `${Math.round(v * 10) / 10}` : s.kind === "amount" && v >= 1000 ? `${Math.round(v / 100) / 10}k` : `${Math.round(v)}`;

/** The two sides of a pattern on the outcome's own scale. Dots, not bars: a bedtime has no zero to start from. */
export function Sides({ rows, signal, domain }: { rows: Array<{ label: string; value: number; days: number; main: boolean }>; signal: SignalRef; domain: [number, number] }) {
  const [lo, hi] = domain, at = (v: number) => Math.min(100, Math.max(0, (v - lo) / (hi - lo || 1) * 100));
  return <div className="pt-sides">{rows.map(r => <div key={r.label} className={`pt-side${r.main ? " is-main" : ""}`}>
    <span className="pt-side-label">{r.label}</span>
    <span className="pt-track" aria-hidden="true"><i style={{ left: `${at(r.value)}%` }} /></span>
    <b>{formatSignal(signal, r.value).replace(" of 5", "")}</b><small>{r.days} days</small>
  </div>)}</div>;
}
/** The middle of the outcome's days, widened to hold the averages, so a real gap looks like one. */
export function outcomeDomain(signal: SignalRef, values: number[], shown: number[]): [number, number] {
  if (signal.kind === "rating") return [1, 5];
  const sorted = [...values].sort((a, b) => a - b), lo = Math.min(quantile(sorted, 0.1), ...shown), hi = Math.max(quantile(sorted, 0.9), ...shown);
  return signal.kind === "count" || signal.kind === "percent" ? [0, hi] : [lo, hi];
}

/** Every day behind a pattern, with the average at each step of the lever. */
export function DayDots({ finding: f }: { finding: Finding }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at about the size it is shown, so its text stays the size of the text around it.
  const phone = window.innerWidth < 640, W = phone ? 360 : 800, H = phone ? 220 : 250, L = f.outcome.kind === "clock" ? 74 : f.outcome.kind === "hm" || f.outcome.kind === "amount" ? 48 : 34, R = 14, T = 12, B = 44, yes = f.lever.kind === "yesno";
  const xs = f.points.map(p => p.x), ys = f.points.map(p => p.y), pad = (lo: number, hi: number): [number, number] => { const s = (hi - lo || 1) * 0.06; return [lo - s, hi + s]; };
  const [x0, x1] = yes ? [-0.5, 1.5] : pad(Math.min(...xs), Math.max(...xs)), [y0, y1] = f.outcome.kind === "rating" ? [0.6, 5.4] : pad(Math.min(...ys), Math.max(...ys));
  const sx = (v: number) => L + (W - L - R) * (v - x0) / (x1 - x0), sy = (v: number) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  // Whole-number ratings would sit on top of each other, so each day is nudged a little, always the same way.
  const nudge = (date: string, axis: string, size: number) => ((seedOf(date + axis) % 1000) / 1000 - 0.5) * size;
  const spots = f.points.map(p => ({ ...p, cx: sx(p.x) + (yes ? nudge(p.date, "x", W / 5) : f.lever.kind === "count" || f.lever.kind === "rating" ? nudge(p.date, "x", 12) : 0), cy: sy(p.y) + (f.outcome.kind === "rating" || f.outcome.kind === "count" ? nudge(p.date, "y", 14) : 0) }));
  const averages = yes ? [{ from: -0.3, to: 0.3, value: f.low.value }, { from: 0.7, to: 1.3, value: f.high.value }] : f.steps;
  const even = (s: SignalRef, v: number) => s.kind === "clock" || s.kind === "hm" ? Math.round(v / 30) * 30 : s.kind === "count" ? Math.round(v) : v;
  const spread = (s: SignalRef, lo: number, hi: number) => [...new Set([lo + (hi - lo) * 0.08, (lo + hi) / 2, hi - (hi - lo) * 0.08].map(t => even(s, t)))].filter(t => t >= lo && t <= hi);
  const yTicks = f.outcome.kind === "rating" ? [1, 3, 5] : spread(f.outcome, y0, y1), p = hover === null ? undefined : f.points[hover];
  const nearest = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), x = (e.clientX - box.left) / box.width * W, y = (e.clientY - box.top) / box.height * H;
    let best = -1, far = 26 ** 2; spots.forEach((s, i) => { const d = (s.cx - x) ** 2 + (s.cy - y) ** 2; if (d < far) { far = d; best = i; } });
    setHover(best < 0 ? null : best);
  };
  return <figure className="pt-dots">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${f.outcome.label} on ${f.days} days, by ${f.lever.label.toLocaleLowerCase()}. ${f.high.label}: ${formatSignal(f.outcome, f.high.value)}. ${f.low.label}: ${formatSignal(f.outcome, f.low.value)}.`} onPointerMove={nearest} onPointerDown={nearest} onPointerLeave={() => setHover(null)}>
      {yTicks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} className="pt-grid" /><text x={L - 8} y={sy(t) + 4} textAnchor="end">{short(f.outcome, t)}</text></g>)}
      {(yes ? [[0, f.low.label], [1, f.high.label]] as const : spread(f.lever, x0, x1).map(t => [t, short(f.lever, t)] as const)).map(([v, label], i) => <text key={i} x={sx(v)} y={H - B + 18} textAnchor="middle">{label}</text>)}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle">{f.lever.label}</text>
      {spots.map((s, i) => <circle key={s.date} cx={s.cx} cy={s.cy} r={hover === i ? 5 : 3.5} className={hover === i ? "is-on" : undefined} />)}
      {averages.map((a, i) => <line key={i} x1={Math.min(sx(a.from), sx((a.from + a.to) / 2) - 8)} x2={Math.max(sx(a.to), sx((a.from + a.to) / 2) + 8)} y1={sy(a.value)} y2={sy(a.value)} className="pt-average" />)}
    </svg>
    <figcaption aria-live="polite">{p ? <><b>{dayLabel(p.date)}</b>: {yes ? `${f.lever.label}, ${p.x ? "yes" : "no"}` : `${formatSignal(f.lever, p.x)}${f.lever.kind === "hm" ? ` of ${f.lever.label.toLocaleLowerCase()}` : ""}`}, {f.outcome.label.toLocaleLowerCase()} {formatSignal(f.outcome, p.y)}</> : <>Each dot is one day of {f.outcome.label.toLocaleLowerCase()}. The lines are averages.</>}</figcaption>
  </figure>;
}
