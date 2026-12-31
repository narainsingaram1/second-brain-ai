import React, { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ChartNoAxesColumn, Table2 } from "lucide-react";
import type { BrainState } from "../../types";
import { axisTicks } from "../../utils/chartSpec";
import { bins, flowLayout, showNumber, solveChart, treemap, type SolvedChart, type SolvedSeries, type ViewChart } from "../../utils/viewChart";
import { rangeText } from "../../utils/viewSpec";
import { SOURCES } from "../../utils/viewData";
import { fill, type Scope } from "../../utils/viewExpr";

const MAX_SERIES = 8, CHAR = 6.3;
const color = (i: number) => `var(--viz-${i % MAX_SERIES + 1})`;
/** One hue, from the empty step to full. Two hues around a neutral middle when values go below zero. */
const shade = (v: number, low: number, high: number) => low < 0 ? `color-mix(in oklab, ${v < 0 ? "var(--viz-8)" : "var(--viz-1)"} ${Math.round(8 + 84 * Math.min(1, Math.abs(v) / Math.max(-low, high, 1e-9)))}%, var(--viz-empty))` : `color-mix(in oklab, var(--viz-1) ${v <= 0 ? 0 : Math.round(14 + 80 * Math.min(1, high > 0 ? v / high : 0))}%, var(--viz-empty))`;
const cut = (s: string, n: number) => s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s;
/** Whether a line comes down to its end, so its label belongs underneath. */
const falling = (run: Array<[number, number, number]>) => run.length > 1 && run[run.length - 2][1] < run[run.length - 1][1];
const f = (n: number) => Math.round(n * 100) / 100;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null), [width, setWidth] = useState(620);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const w = Math.floor(el.clientWidth); if (w > 40) setWidth(had => had === w ? had : w); };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width];
}

interface TipRow { color?: string; name: string; value: string }
interface Tip { x: number; y: number; title: string; rows: TipRow[] }
function Tooltip({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const right = tip.x > width / 2;
  return <div className="viz-tip" role="status" style={{ top: Math.max(0, tip.y), ...(right ? { right: width - tip.x + 12 } : { left: tip.x + 12 }) }}>
    {tip.title && <strong>{tip.title}</strong>}
    {tip.rows.map((r, i) => <span key={i}>{r.color && <i style={{ background: r.color }} />}<em>{r.name}</em><b>{r.value}</b></span>)}
  </div>;
}

type Drawn = SolvedSeries & { i: number };
interface PlotProps { c: SolvedChart; series: Drawn[]; width: number; height: number; floats?: Array<{ from: number; to: number; tone: "up" | "down" | "total" }>; tight?: boolean }

/** Bars, lines and areas on one pair of axes. */
function XYPlot({ c, series, width, height, floats, tight }: PlotProps) {
  const [active, setActive] = useState<number | null>(null), gradient = useId().replace(/:/g, ""), n = c.labels.length;
  const m = useMemo(() => {
    const kindOf = (s: Drawn) => s.as || (c.kind === "line" || c.kind === "area" ? c.kind : "bar"), bars = series.filter(s => kindOf(s) === "bar"), areas = series.filter(s => kindOf(s) === "area"), lines = series.filter(s => kindOf(s) !== "bar");
    const totals = c.labels.map((_, i) => series.reduce((t, s) => t + Math.abs(s.values[i] || 0), 0)), stackable = c.stacked && !floats, value = (s: Drawn, i: number) => { const v = s.values[i]; return v === null || v === undefined ? null : c.percent && stackable ? totals[i] ? v / totals[i] * 100 : 0 : v; };
    // Where each stacked piece starts and ends.
    const spans = new Map<Drawn, Array<[number, number] | null>>();
    for (const group of [bars, areas]) { const up = new Array(n).fill(0), down = new Array(n).fill(0); for (const s of group) spans.set(s, c.labels.map((_, i) => { const v = value(s, i); if (v === null) return null; if (!stackable) return [0, v]; const at = v < 0 ? down : up, from = at[i]; at[i] += v; return [from, at[i]]; })); }
    const plain = lines.filter(s => !spans.has(s) || !stackable), seen = [...(floats ? floats.flatMap(x => [x.from, x.to]) : [...spans].flatMap(([s, list]) => bars.includes(s) || stackable ? list.flatMap(x => x || []) : [])), ...plain.flatMap(s => s.values.map((_, i) => value(s, i)).filter((v): v is number => v !== null)), ...c.marks.map(x => x.value)];
    let low = seen.length ? Math.min(...seen) : 0, high = seen.length ? Math.max(...seen) : 1;
    const log = c.log && low > 0 && !bars.length;
    if (!log && (bars.length || areas.length || low > 0 && low < (high - low) * 1.5)) { low = Math.min(0, low); high = Math.max(0, high); }
    const unit = c.percent && stackable ? "%" : series[0]?.unit || c.unit;
    let ticks = log ? Array.from({ length: Math.ceil(Math.log10(high)) - Math.floor(Math.log10(low)) + 1 }, (_, k) => 10 ** (Math.floor(Math.log10(low)) + k)) : axisTicks(low, high, height < 170 ? 3 : 4);
    if (log && ticks.length < 2) ticks = [ticks[0], ticks[0] * 10];
    if (c.percent && stackable) ticks = ticks.filter(t => t <= 100);
    const min = ticks[0], max = ticks[ticks.length - 1], names = ticks.map(t => showNumber(t, unit.length > 3 ? "" : unit, true)), left = Math.min(width * 0.3, Math.max(...names.map(t => t.length)) * 6.9 + 12), right = width - (lines.length ? 14 : 4), top = 14, bottom = height - (c.xLabel ? 42 : 26);
    const y = (v: number) => log ? bottom - (Math.log10(Math.max(v, min)) - Math.log10(min)) / (Math.log10(max) - Math.log10(min)) * (bottom - top) : bottom - (v - min) / (max - min || 1) * (bottom - top), band = (right - left) / Math.max(1, n);
    const xs = !bars.length && c.xs ? c.xs : undefined, reach = xs ? xs[xs.length - 1] - xs[0] || 1 : 1;
    const x = (i: number) => xs ? left + (xs[i] - xs[0]) / reach * (right - left) : lines.length && !bars.length && n > 1 ? left + 6 + i / (n - 1) * (right - left - 6) : left + band * (i + 0.5);
    // Round positions along a number line; otherwise as many names as fit side by side.
    let marksX: Array<{ at: number; text: string }>;
    if (xs && c.xScale === "number") { const t = axisTicks(xs[0], xs[xs.length - 1], clamp(Math.floor(width / 90), 2, 8)).filter(v => v >= xs[0] - 1e-9 && v <= xs[xs.length - 1] + 1e-9); marksX = t.map(v => ({ at: left + (v - xs[0]) / reach * (right - left), text: showNumber(v) })); }
    else {
      const text = (i: number) => xs ? new Date(xs[i]).toLocaleDateString(undefined, reach > 86400_000 * 400 ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" }) : c.labels[i];
      const wide = Math.min(90, Math.max(...c.labels.slice(0, 200).map((_, i) => text(i).length)) * CHAR + 10), step = (right - left) / Math.max(1, n), every = Math.max(1, Math.ceil(Math.min(wide, 76) / step)), room = Math.max(3, Math.floor(step * every / CHAR) - 1);
      marksX = [];
      for (let i = 0, last = -999; i < n; i += xs ? 1 : every) { const at = x(i); if (at - last < Math.min(wide, 76)  && xs) continue; marksX.push({ at, text: cut(text(i), room) }); last = at; }
      if (xs) marksX = marksX.map(q => ({ ...q, text: cut(q.text, 14) }));
    }
    return { kindOf, bars, lines, stackable, value, spans, unit, ticks, names, left, right, top, bottom, y, band, x, marksX, base: y(clamp(0, min, max)), log };
  }, [c, series, width, height, floats, n]);
  const { left, right, top, bottom, x, y, base, bars, lines, band, unit } = m;
  const nearest = (px: number) => { let best = 0, gap = Infinity; for (let i = 0; i < n; i++) { const d = Math.abs(x(i) - px); if (d < gap) { gap = d; best = i; } } return best; };
  const move = (e: PointerEvent<SVGSVGElement>) => { const box = e.currentTarget.getBoundingClientRect(); setActive(nearest((e.clientX - box.left) * width / box.width)); };
  const key = (e: KeyboardEvent) => { const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (step) { e.preventDefault(); setActive(a => clamp((a ?? (step > 0 ? -1 : n)) + step, 0, n - 1)); } else if (e.key === "Escape") setActive(null); };
  const slot = m.stackable ? 1 : Math.max(1, bars.length), gap = tight ? 1 : band < 6 ? 0.5 : 2, thick = Math.max(1, tight ? band - gap : Math.min(width < 420 ? 22 : 28, (band * 0.76 - gap * (slot - 1)) / slot)), group = thick * slot + gap * (slot - 1);
  const single = series.length === 1, capped = single && bars.length === 1 && !tight && n <= 14 && band > Math.max(...series[0].values.map(v => showNumber(v, unit.length > 3 ? "" : unit, true).length)) * CHAR;
  const faded = (i: number, s?: Drawn) => c.highlight ? c.labels.includes(c.highlight) ? c.labels[i] !== c.highlight : !!s && s.name !== c.highlight : false;
  const bar = (at: number, from: number, to: number, cap: boolean) => { const a = y(from), b = y(to), h = Math.abs(a - b), r = cap ? Math.min(4, thick / 2, h) : 0, up = b <= a, s = up ? 1 : -1; return `M${f(at)} ${f(a)}V${f(b + s * r)}Q${f(at)} ${f(b)} ${f(at + r)} ${f(b)}H${f(at + thick - r)}Q${f(at + thick)} ${f(b)} ${f(at + thick)} ${f(b + s * r)}V${f(a)}Z`; };
  const tip: Tip | null = active === null || active >= n ? null : { x: x(active), y: top - 6, title: c.xs && c.xScale === "date" ? new Date(c.xs[active]).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : `${c.over ? `${c.xLabel || c.over.name} ${showNumber(c.xs![active])}` : c.labels[active]}`,
    rows: floats ? [{ name: floats[active].tone === "total" ? "Total" : "Change", value: showNumber(floats[active].tone === "total" ? floats[active].to : floats[active].to - floats[active].from, unit) }, ...(floats[active].tone === "total" ? [] : [{ name: "Running total", value: showNumber(floats[active].to, unit) }])]
      : [...series.map(s => ({ color: color(s.i), name: s.name, value: `${showNumber(s.values[active], s.unit)}${c.percent && m.stackable ? ` (${Math.round(m.value(s, active) || 0)}%)` : ""}` })), ...(m.stackable && !c.percent && series.length > 1 ? [{ name: "Total", value: showNumber(series.reduce((t, s) => t + (s.values[active] || 0), 0), unit) }] : [])] };
  return <div className="viz-plot">
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} tabIndex={0} role="img" aria-label={`${c.title || "Chart"}. ${c.labels.slice(0, 12).map((l, i) => `${l}: ${series.map(s => showNumber(s.values[i], s.unit)).join(", ")}`).join("; ")}`}
      onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={key}>
      {m.ticks.map((t, i) => <g key={i}><line className="viz-grid" x1={left} x2={right} y1={f(y(t))} y2={f(y(t))} /><text className="viz-tick" x={left - 8} y={f(y(t) + 3.5)} textAnchor="end">{m.names[i]}</text></g>)}
      {m.marksX.map((t, i) => <text key={i} className="viz-tick" x={f(t.at)} y={bottom + 18} textAnchor={lines.length && !bars.length ? t.at + t.text.length * CHAR / 2 > width ? "end" : t.at - t.text.length * CHAR / 2 < 0 ? "start" : "middle" : "middle"}>{t.text}</text>)}
      {c.xLabel && <text className="viz-tick" x={f((left + right) / 2)} y={height - 6} textAnchor="middle">{c.xLabel}</text>}
      {active !== null && active < n && bars.length > 0 && <rect className="viz-band" x={f(left + band * active)} y={top} width={f(band)} height={bottom - top} rx={4} />}
      {floats ? floats.map((s, i) => { const h = Math.abs(y(s.from) - y(s.to)); return <g key={i}><rect className="viz-bar" style={{ transformOrigin: `0 ${f(base)}px` }} x={f(x(i) - thick / 2)} y={f(Math.min(y(s.from), y(s.to)))} width={thick} height={f(Math.max(1, h))} rx={Math.min(3, h / 2)} fill={s.tone === "total" ? "var(--viz-total)" : s.tone === "up" ? "var(--viz-1)" : "var(--viz-8)"} />{i < n - 1 && <line className="viz-link" x1={f(x(i) + thick / 2)} x2={f(x(i + 1) - thick / 2)} y1={f(y(s.to))} y2={f(y(s.to))} />}{band > Math.max(...floats.map(q => showNumber(q.to - q.from, unit, true).length + 1)) * CHAR + 4 && <text className="viz-value" x={f(x(i))} y={f(Math.min(y(s.from), y(s.to)) - 6)} textAnchor="middle">{s.tone === "total" ? showNumber(s.to, unit, true) : `${s.to >= s.from ? "+" : ""}${showNumber(s.to - s.from, unit, true)}`}</text>}</g>; })
        : bars.map((s, k) => <g key={s.i} fill={color(s.i)}>{m.spans.get(s)!.map((span, i) => {
          if (!span || span[0] === span[1]) return null;
          const last = !m.stackable || !bars.slice(k + 1).some(o => { const p = m.spans.get(o)![i]; return p && p[0] !== p[1] && p[1] >= 0 === span[1] >= 0; }), at = x(i) - group / 2 + (m.stackable ? 0 : k * (thick + gap)), from = m.stackable && k && span[0] !== 0 ? span[0] : span[0];
          return <path key={i} className={`viz-bar ${faded(i, s) ? "is-faded" : ""}`} style={{ transformOrigin: `0 ${f(base)}px`, animationDelay: `${Math.min(i * 14, 260)}ms` }} d={bar(at, from, span[1], last)} {...(m.stackable && bars.length > 1 ? { stroke: "var(--viz-surface)", strokeWidth: 1.5 } : {})} />;
        })}</g>)}
      {capped && !floats && series[0].values.map((v, i) => v === null ? null : <text key={i} className="viz-value" x={f(x(i))} y={f(v < 0 ? y(v) + 14 : y(v) - 6)} textAnchor="middle">{showNumber(v, unit.length > 3 ? "" : unit, true)}</text>)}
      {active !== null && active < n && !bars.length && <line className="viz-cross" x1={f(x(active))} x2={f(x(active))} y1={top} y2={bottom} />}
      {lines.map(s => {
        const area = m.kindOf(s) === "area", spans = area && m.stackable ? m.spans.get(s)! : null, runs: Array<Array<[number, number, number]>> = [[]];
        s.values.forEach((_, i) => { const v = spans ? spans[i]?.[1] ?? null : m.value(s, i); if (v === null || m.log && v <= 0) { if (runs[runs.length - 1].length) runs.push([]); } else runs[runs.length - 1].push([f(x(i)), f(y(v)), spans ? f(y(spans[i]![0])) : f(base)]); });
        const shown = runs.filter(r => r.length), path = (r: typeof shown[number]) => r.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(""), end = shown[shown.length - 1]?.at(-1), last = [...s.values].reverse().find(v => v !== null);
        return <g key={s.i} className={faded(-1, s) ? "is-faded" : ""}>
          {area && <><defs><linearGradient id={`${gradient}-${s.i}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color(s.i)} stopOpacity={spans ? 0.42 : 0.24} /><stop offset="1" stopColor={color(s.i)} stopOpacity={spans ? 0.3 : 0.02} /></linearGradient></defs>
            {shown.map((r, i) => <path key={i} className="viz-area" fill={`url(#${gradient}-${s.i})`} d={`${path(r)}${[...r].reverse().map(p => `L${p[0]} ${p[2]}`).join("")}Z`} />)}</>}
          {shown.map((r, i) => r.length > 1 ? <path key={i} className="viz-line" pathLength={1} stroke={color(s.i)} d={path(r)} /> : <circle key={i} cx={r[0][0]} cy={r[0][1]} r={4} fill={color(s.i)} />)}
          {end && !bars.length && <circle className="viz-dot" cx={end[0]} cy={end[1]} r={4} fill={color(s.i)} />}
          {end && single && last !== undefined && active === null && <text className="viz-value is-haloed" x={Math.min(end[0], right) - 2} y={falling(shown.at(-1)!) && end[1] + 20 < bottom ? end[1] + 18 : Math.max(11, end[1] - 10)} textAnchor="end">{showNumber(last, unit, true)}</text>}
        </g>;
      })}
      {c.marks.map((k, i) => <g key={i}><line className="viz-mark" x1={left} x2={right} y1={f(y(k.value))} y2={f(y(k.value))} /><text className="viz-mark-name" x={left + 4} y={f(y(k.value) - 5)}>{[k.label, showNumber(k.value, unit)].filter(Boolean).join(" ")}</text></g>)}
      {active !== null && active < n && lines.map(s => { const v = m.kindOf(s) === "area" && m.stackable ? m.spans.get(s)![active]?.[1] ?? null : m.value(s, active); return v === null || m.log && v <= 0 ? null : <circle key={s.i} className="viz-dot" cx={f(x(active))} cy={f(y(v))} r={4.5} fill={color(s.i)} />; })}
    </svg>
    <Tooltip tip={tip} width={width} />
  </div>;
}

/** Bars lying down, for long names: plain HTML, so names wrap and nothing is measured. */
function RowBars({ c, series, funnel }: { c: SolvedChart; series: Drawn[]; funnel?: boolean }) {
  const totals = c.labels.map((_, i) => series.reduce((n, s) => n + Math.max(0, s.values[i] || 0), 0)), high = c.stacked ? Math.max(...totals, 1e-9) : Math.max(...series.flatMap(s => s.values.map(v => v || 0)), 1e-9);
  return <div className={`viz-rows ${funnel ? "is-funnel" : ""}`}>{c.labels.map((label, i) => <div key={i} className="viz-row">
    <span className="viz-row-name" title={label}>{label}</span>
    <div className="viz-row-bars">{c.stacked ? <div className="viz-row-line"><div className="viz-row-stack" style={{ width: `${c.percent ? 100 : totals[i] / high * 100}%` }}>{series.map(s => (s.values[i] || 0) > 0 && <span key={s.i} title={`${s.name}: ${showNumber(s.values[i], s.unit)}`} style={{ flexGrow: s.values[i]!, background: color(s.i) }} />)}</div>{!c.percent && <b>{showNumber(totals[i], c.unit, true)}</b>}</div>
      : series.map(s => <div key={s.i} className="viz-row-line" title={`${label}, ${s.name}: ${showNumber(s.values[i], s.unit)}`}><span className={c.highlight && c.highlight !== label && c.labels.includes(c.highlight) ? "is-faded" : ""} style={{ width: `calc((100% - 64px) * ${Math.max(0, s.values[i] || 0) / high})`, background: color(s.i), animationDelay: `${Math.min(i * 30, 300)}ms` }} /><b>{showNumber(s.values[i], s.unit, true)}</b></div>)}</div>
    {funnel && <small>{i && series[0].values[i - 1] ? `${Math.round((series[0].values[i] || 0) / series[0].values[i - 1]! * 100)}%` : ""}</small>}
  </div>)}</div>;
}

function Scatter({ c, width, height }: { c: SolvedChart; width: number; height: number }) {
  const [active, setActive] = useState<number | null>(null), points = c.points!, groups = [...new Set(points.map(p => p.group || ""))];
  const m = useMemo(() => {
    const span = (v: number[]) => { const a = Math.min(...v), b = Math.max(...v), pad = (b - a || Math.abs(a) || 1) * 0.06; return axisTicks(a >= 0 && a < (b - a) * 0.6 ? 0 : a - pad, b + pad, clamp(Math.floor(width / 110), 3, 6)); };
    const tx = span(points.map(p => p.x)), ty = span([...points.map(p => p.y), ...c.marks.map(k => k.value)]), left = Math.max(...ty.map(t => showNumber(t, c.unit.length > 3 ? "" : c.unit, true).length)) * 6.9 + 12, right = width - 10, bottom = height - (c.xLabel ? 42 : 26), top = 12, big = Math.max(...points.map(p => p.size || 0), 0);
    return { tx, ty, left, right, bottom, top, x: (v: number) => left + (v - tx[0]) / (tx[tx.length - 1] - tx[0]) * (right - left), y: (v: number) => bottom - (v - ty[0]) / (ty[ty.length - 1] - ty[0]) * (bottom - top), r: (s?: number) => s && big ? 4 + 18 * Math.sqrt(s / big) : points.length > 200 ? 3 : 4.5 };
  }, [c, points, width, height]);
  const move = (e: PointerEvent<SVGSVGElement>) => { const box = e.currentTarget.getBoundingClientRect(), px = (e.clientX - box.left) * width / box.width, py = (e.clientY - box.top) * height / box.height; let best = -1, gap = 40 * 40; points.forEach((p, i) => { const d = (m.x(p.x) - px) ** 2 + (m.y(p.y) - py) ** 2; if (d < gap) { gap = d; best = i; } }); setActive(best < 0 ? null : best); };
  const key = (e: KeyboardEvent) => { const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (step) { e.preventDefault(); setActive(a => clamp((a ?? -1) + step, 0, points.length - 1)); } };
  const p = active === null ? undefined : points[active], tint = (g?: string) => color(Math.min(MAX_SERIES - 1, groups.indexOf(g || "")));
  return <div className="viz-plot"><svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} tabIndex={0} role="img" aria-label={`${c.title || "Scatter chart"}, ${points.length} points`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={key}>
    {m.ty.map(t => <g key={t}><line className="viz-grid" x1={m.left} x2={m.right} y1={f(m.y(t))} y2={f(m.y(t))} /><text className="viz-tick" x={m.left - 8} y={f(m.y(t) + 3.5)} textAnchor="end">{showNumber(t, c.unit.length > 3 ? "" : c.unit, true)}</text></g>)}
    {m.tx.map(t => <text key={t} className="viz-tick" x={f(m.x(t))} y={m.bottom + 18} textAnchor="middle">{showNumber(t, "", true)}</text>)}
    {c.xLabel && <text className="viz-tick" x={f((m.left + m.right) / 2)} y={height - 6} textAnchor="middle">{c.xLabel}</text>}
    {c.marks.map((k, i) => <g key={i}><line className="viz-mark" x1={m.left} x2={m.right} y1={f(m.y(k.value))} y2={f(m.y(k.value))} /><text className="viz-mark-name" x={m.left + 4} y={f(m.y(k.value) - 5)}>{[k.label, showNumber(k.value, c.unit)].filter(Boolean).join(" ")}</text></g>)}
    {points.map((q, i) => <circle key={i} className={`viz-point ${active === i ? "is-active" : ""}`} cx={f(m.x(q.x))} cy={f(m.y(q.y))} r={f(m.r(q.size))} fill={tint(q.group)} />)}
    {points.length <= 12 && points.map((q, i) => q.label && active !== i ? <text key={i} className="viz-value" x={f(m.x(q.x))} y={f(m.y(q.y) - m.r(q.size) - 5)} textAnchor={m.x(q.x) > m.right - 40 ? "end" : m.x(q.x) < m.left + 40 ? "start" : "middle"}>{cut(q.label, 18)}</text> : null)}
  </svg><Tooltip width={width} tip={p ? { x: m.x(p.x), y: clamp(m.y(p.y) - 30, 0, height - 90), title: p.label || p.group || "", rows: [{ name: c.xLabel || "x", value: showNumber(p.x) }, { name: c.yLabel || "y", value: showNumber(p.y, c.unit) }, ...(p.size ? [{ name: "Size", value: showNumber(p.size) }] : [])] } : null} /></div>;
}

function Donut({ c, width }: { c: SolvedChart; width: number }) {
  const [active, setActive] = useState<number | null>(null), parts = useMemo(() => {
    const all = c.labels.map((name, i) => ({ name, v: Math.max(0, c.series[0]?.values[i] || 0) })).filter(p => p.v);
    if (all.length <= 6) return all;
    const sorted = [...all].sort((a, b) => b.v - a.v), rest = sorted.splice(5);
    return [...sorted, { name: `Other (${rest.length})`, v: rest.reduce((n, p) => n + p.v, 0) }];
  }, [c]), total = parts.reduce((n, p) => n + p.v, 0), size = Math.min(188, width - 24), R = size / 2, r = R * 0.66, at = (rad: number, a: number) => `${f(R + rad * Math.sin(a))} ${f(R - rad * Math.cos(a))}`;
  let angle = 0;
  const on = active === null ? null : parts[active], unit = c.series[0]?.unit || c.unit;
  return <div className="viz-donut"><div className="viz-donut-ring" style={{ width: size, height: size }}><svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${c.title || "Share"}: ${parts.map(p => `${p.name} ${Math.round(p.v / total * 100)}%`).join(", ")}`}>
    {parts.map((p, i) => { const sweep = p.v / total * Math.PI * 2, gap = parts.length > 1 ? 2 / R : 0, a = angle + gap / 2, b = Math.max(a + 0.004, angle + Math.min(sweep, Math.PI * 2 - 0.0002) - gap / 2), big = b - a > Math.PI ? 1 : 0; angle += sweep; return <path key={i} className={`viz-slice ${active !== null && active !== i ? "is-faded" : ""}`} fill={color(i)} d={`M${at(R, a)}A${R} ${R} 0 ${big} 1 ${at(R, b)}L${at(r, b)}A${f(r)} ${f(r)} 0 ${big} 0 ${at(r, a)}Z`} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)} />; })}
  </svg><div className="viz-donut-mid"><strong>{on ? unit === "%" ? showNumber(on.v, "%") : `${Math.round(on.v / total * 100)}%` : showNumber(total, unit, true)}</strong><span>{on ? cut(on.name, 18) : "Total"}</span></div></div>
    <ul>{parts.map((p, i) => <li key={i} className={active === i ? "is-on" : ""} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}><i style={{ background: color(i) }} /><span>{p.name}</span><b>{showNumber(p.v, unit, true)}</b>{unit !== "%" && <small>{Math.round(p.v / total * 100)}%</small>}</li>)}</ul></div>;
}

function Heat({ c, width }: { c: SolvedChart; width: number }) {
  const all = c.series.flatMap(s => s.values.filter((v): v is number => v !== null)), low = Math.min(...all, 0), high = Math.max(...all, 0), names = Math.min(120, Math.max(...c.series.map(s => s.name.length)) * CHAR + 10), cell = (width - names) / c.labels.length, wide = cell < 22, every = Math.max(1, Math.ceil(Math.min(60, Math.max(...c.labels.map(l => l.length)) * CHAR + 4) / Math.max(cell, 22)));
  const strong = (v: number) => Math.abs(v) / Math.max(-low, high, 1e-9) > 0.62;
  return <><div className="viz-scroll"><div className="viz-heat" role="table" aria-label={c.title || "Heatmap"} style={{ gridTemplateColumns: `${names}px repeat(${c.labels.length}, minmax(${wide ? 22 : 0}px, 1fr))` }}>
    {c.series.map((s, r) => <React.Fragment key={r}><span className="viz-heat-name" title={s.name}>{s.name}</span>{s.values.map((v, i) => <span key={i} className={`viz-heat-cell ${v !== null && strong(v) ? "is-strong" : ""}`} title={`${s.name}, ${c.labels[i]}: ${showNumber(v, s.unit)}`} style={{ background: v === null ? "transparent" : shade(v, low, high) }}>{cell > 38 && v !== null ? showNumber(v, s.unit.length > 1 ? "" : s.unit, true) : ""}</span>)}</React.Fragment>)}
    <span />{c.labels.map((l, i) => <span key={i} className="viz-heat-label">{i % every ? "" : l}</span>)}
  </div></div><Scale low={low} high={high} unit={c.unit} /></>;
}
const Scale = ({ low, high, unit }: { low: number; high: number; unit: string }) => <div className="viz-scale" aria-hidden="true"><span>{showNumber(low, unit, true)}</span>{(low < 0 ? [-1, -0.5, 0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map(k => <i key={k} style={{ background: shade(k < 0 ? k * -low : k * high, low, high) }} />)}<span>{showNumber(high, unit, true)}</span></div>;

function CalendarHeat({ c, width }: { c: SolvedChart; width: number }) {
  const scroll = useRef<HTMLDivElement>(null), days = useMemo(() => {
    const dates = c.keys || c.labels, map = new Map(dates.map((d, i) => [d.slice(0, 10), c.series[0]?.values[i] ?? null])), sorted = [...map.keys()].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    if (!sorted.length) return [];
    const at = new Date(`${sorted[0]}T12:00:00`), end = new Date(`${sorted[sorted.length - 1]}T12:00:00`), out: Array<{ d: string; v: number | null; week: number; dow: number; month?: string }> = [];
    at.setDate(at.getDate() - (at.getDay() + 6) % 7);
    for (let i = 0; at <= end && i < 800; i++, at.setDate(at.getDate() + 1)) { const d = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; out.push({ d, v: map.get(d) ?? null, week: Math.floor(i / 7), dow: i % 7, ...(at.getDate() <= 7 && i % 7 === 0 ? { month: at.toLocaleDateString(undefined, { month: "short" }) } : {}) }); }
    return out;
  }, [c]), weeks = days.length ? days[days.length - 1].week + 1 : 1, size = clamp((width - 34) / weeks, 12, 20), high = Math.max(...days.map(d => d.v || 0), 0), low = Math.min(...days.map(d => d.v || 0), 0);
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth; }, [weeks, size]);
  if (!days.length) return <p className="viz-empty">No dates to show yet</p>;
  return <><div className="viz-scroll" ref={scroll}><svg width={34 + weeks * size} height={20 + size * 7} role="img" aria-label={c.title || "Calendar"}>
    {["Mon", "", "Wed", "", "Fri", "", ""].map((d, i) => <text key={i} className="viz-tick" x={0} y={f(20 + size * i + size * 0.68)}>{d}</text>)}
    {days.map(d => <React.Fragment key={d.d}>{d.month && <text className="viz-tick" x={f(34 + d.week * size)} y={11}>{d.month}</text>}<rect x={f(34 + d.week * size)} y={f(20 + d.dow * size)} width={f(size - 2.5)} height={f(size - 2.5)} rx={3} style={{ fill: shade(d.v || 0, low, high) }}><title>{`${new Date(`${d.d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${showNumber(d.v ?? 0, c.series[0]?.unit)}`}</title></rect></React.Fragment>)}
  </svg></div><Scale low={low} high={high} unit={c.unit} /></>;
}

function Radar({ c, series, width }: { c: SolvedChart; series: Drawn[]; width: number }) {
  const [active, setActive] = useState<number | null>(null), height = Math.min(320, width * 0.8), cx = width / 2, cy = height / 2, R = height / 2 - 30, n = c.labels.length, peak = Math.max(...series.flatMap(s => s.values.map(v => v || 0))), high = axisTicks(0, peak > 0 ? peak : 1, 4).at(-1) || 1;
  const at = (i: number, k: number) => { const a = i / n * Math.PI * 2; return [f(cx + Math.sin(a) * R * k), f(cy - Math.cos(a) * R * k)]; }, ring = (k: number) => `M${c.labels.map((_, i) => at(i, k).join(" ")).join("L")}Z`;
  return <div className="viz-plot"><svg width={width} height={height} role="img" aria-label={`${c.title || "Radar"}: ${series.map(s => `${s.name} ${c.labels.map((l, i) => `${l} ${showNumber(s.values[i], s.unit)}`).join(", ")}`).join("; ")}`} onPointerLeave={() => setActive(null)}
    onPointerMove={e => { const b = e.currentTarget.getBoundingClientRect(), a = Math.atan2(e.clientX - b.left - cx, cy - (e.clientY - b.top)); setActive(Math.round(((a + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * n) % n); }}>
    {[0.25, 0.5, 0.75, 1].map(k => <path key={k} className="viz-grid" fill="none" d={ring(k)} />)}{c.labels.map((_, i) => <line key={i} className="viz-grid" x1={cx} y1={cy} x2={at(i, 1)[0]} y2={at(i, 1)[1]} />)}
    {series.map(s => <path key={s.i} className="viz-web" fill={color(s.i)} stroke={color(s.i)} d={`M${s.values.map((v, i) => at(i, clamp((v || 0) / high, 0, 1)).join(" ")).join("L")}Z`} />)}
    {series.map(s => s.values.map((v, i) => { const [px, py] = at(i, clamp((v || 0) / high, 0, 1)); return <circle key={`${s.i}-${i}`} className="viz-dot" cx={px} cy={py} r={active === i ? 5 : 3.5} fill={color(s.i)} />; }))}
    {c.labels.map((l, i) => { const [px, py] = at(i, 1.13); return <text key={i} className="viz-value" x={px} y={py + 4} textAnchor={Math.abs(px - cx) < 12 ? "middle" : px > cx ? "start" : "end"}>{cut(l, Math.max(8, Math.floor((width / 2 - R) / CHAR) - 3))}</text>; })}
  </svg><Tooltip width={width} tip={active === null ? null : { x: at(active, 0.7)[0], y: at(active, 0.7)[1], title: c.labels[active], rows: series.map(s => ({ color: color(s.i), name: s.name, value: showNumber(s.values[active], s.unit) })) }} /></div>;
}

function Tree({ c, width }: { c: SolvedChart; width: number }) {
  const values = c.labels.map((_, i) => Math.max(0, c.series[0]?.values[i] || 0)), height = clamp(width * 0.46, 200, 320), total = values.reduce((a, b) => a + b, 0), high = Math.max(...values), unit = c.series[0]?.unit || c.unit;
  return <div className="viz-tree" role="list" aria-label={c.title || "Treemap"} style={{ height }}>{treemap(values, width, height).map(b => <div key={b.i} role="listitem" title={`${c.labels[b.i]}: ${showNumber(values[b.i], unit)} (${Math.round(values[b.i] / total * 100)}%)`} className={values[b.i] / high > 0.62 ? "is-strong" : ""} style={{ left: b.x, top: b.y, width: Math.max(1, b.w - 2), height: Math.max(1, b.h - 2), background: shade(values[b.i], 0, high) }}>
    {b.w > 52 && b.h > 26 && <><span>{c.labels[b.i]}</span>{b.h > 44 && <b>{showNumber(values[b.i], unit, true)}</b>}</>}</div>)}</div>;
}

function Ranges({ c }: { c: SolvedChart }) {
  const list = c.ranges!, a = Math.min(...list.map(r => r.start)), z = Math.max(...list.map(r => r.end)), day = c.rangeScale === "date" ? 86400_000 : 0, span = z + day - a || 1, groups = [...new Set(list.map(r => r.group || ""))], now = c.rangeScale === "date" ? Date.now() : NaN;
  return <div className="viz-ranges">{list.map((r, i) => { const left = (r.start - a) / span * 100, w = Math.max(1.2, (r.end + day - r.start) / span * 100); return <div key={i} className="viz-range"><span title={r.label}>{r.label}</span><div><i title={`${r.label}: ${rangeText(r.start, c.rangeScale)} to ${rangeText(r.end, c.rangeScale)}`} style={{ left: `${left}%`, width: `${Math.min(w, 100 - left)}%`, background: color(Math.min(7, groups.indexOf(r.group || ""))) }} />{now > a && now < z + day && <em style={{ left: `${(now - a) / span * 100}%` }} />}</div></div>; })}
    <div className="viz-range is-axis"><span /><div><small>{rangeText(a, c.rangeScale)}</small><small>{rangeText((a + z) / 2, c.rangeScale)}</small><small>{rangeText(z, c.rangeScale)}</small></div></div></div>;
}

function Flow({ c, width }: { c: SolvedChart; width: number }) {
  const [active, setActive] = useState<number | null>(null), steps = new Set(c.links!.flatMap(l => [l.from, l.to])).size, height = clamp(steps * 34, 180, 420), { nodes, bands, columns } = useMemo(() => flowLayout(c.links!, height - 8), [c.links, height]);
  const names = [...new Set(c.links!.flatMap(l => [l.from, l.to]))], w = 10, x = (col: number) => col / Math.max(1, columns - 1) * (width - w), by = new Map(nodes.map(n => [names.indexOf(n.name), n]));
  // The last column's names point back toward the one before; where two would meet, the last one steps aside.
  const nameAt = (n: typeof nodes[number]) => { const mid = 4 + n.y + n.h / 2 + 4, near = n.column === columns - 1 && width / columns < 200 ? nodes.map(o => o.column === columns - 2 ? 4 + o.y + o.h / 2 + 4 - mid : 99).find(d => Math.abs(d) < 15) : undefined; return near === undefined ? mid : mid + near + (near > 0 ? -15 : 15); };
  return <div className="viz-plot"><svg width={width} height={height} role="img" aria-label={`${c.title || "Flow"}: ${c.links!.map(l => `${l.from} to ${l.to} ${showNumber(l.value, c.unit)}`).join("; ")}`}>
    {bands.map((b, i) => { const p = by.get(b.from), q = by.get(b.to); if (!p || !q) return null; const x0 = x(p.column) + w, x1 = x(q.column), mid = (x0 + x1) / 2, y0 = 4 + b.y0 + b.h / 2, y1 = 4 + b.y1 + b.h / 2; return <path key={i} className={`viz-flow ${active !== null && active !== b.from && active !== b.to ? "is-faded" : ""}`} stroke={color(Math.min(7, b.from))} strokeWidth={Math.max(1, b.h)} d={`M${f(x0)} ${f(y0)}C${f(mid)} ${f(y0)} ${f(mid)} ${f(y1)} ${f(x1)} ${f(y1)}`}><title>{`${p.name} → ${q.name}: ${showNumber(b.value, c.unit)}`}</title></path>; })}
    {nodes.map(n => { const i = names.indexOf(n.name), end = n.column === columns - 1; return <g key={n.name} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}><rect x={f(x(n.column))} y={f(4 + n.y)} width={w} height={f(Math.max(2, n.h))} rx={3} fill={color(Math.min(7, i))} /><text className="viz-value is-haloed" x={f(end ? x(n.column) - 7 : x(n.column) + w + 7)} y={f(nameAt(n))} textAnchor={end ? "end" : "start"}>{cut(n.name, Math.max(8, Math.floor(width / columns / CHAR) - 5))} <tspan>{showNumber(n.value, c.unit, true)}</tspan></text></g>; })}
  </svg></div>;
}

function Numbers({ c }: { c: SolvedChart }) {
  const head = c.points ? ["", c.xLabel || "x", c.yLabel || "y"] : c.ranges ? ["", "From", "To"] : c.links ? ["From", "To", "Value"] : ["", ...c.series.map(s => s.name)];
  const rows = c.points ? c.points.map(p => [p.label || p.group || "", showNumber(p.x), showNumber(p.y, c.unit)]) : c.ranges ? c.ranges.map(r => [r.label, rangeText(r.start, c.rangeScale), rangeText(r.end, c.rangeScale)]) : c.links ? c.links.map(l => [l.from, l.to, showNumber(l.value, c.unit)]) : c.labels.map((l, i) => [l, ...c.series.map(s => showNumber(s.values[i], s.unit))]);
  return <div className="view-table-wrap"><table className="view-table"><thead><tr>{head.map((h, i) => <th key={i} className={i ? "is-number" : ""}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, k) => <td key={k} className={k ? "is-number" : ""}>{v}</td>)}</tr>)}</tbody></table></div>;
}

/** Any chart a card can hold: sized to its space, with a tooltip, a legend that hides series, and its numbers a press away. */
export const ChartView = React.memo(function ChartView({ chart, scope, state }: { chart: ViewChart; scope: Scope; state?: BrainState | null }) {
  const [ref, width] = useWidth<HTMLDivElement>(), [hidden, setHidden] = useState<ReadonlySet<number>>(new Set()), [numbers, setNumbers] = useState(false);
  const c = useMemo(() => solveChart(chart, scope, state), [chart, scope, state]);
  const all = useMemo(() => c.series.map((s, i): Drawn => ({ ...s, i })), [c]), tall = width < 420 ? 208 : 244;
  const drawn = useMemo(() => all.slice(0, MAX_SERIES).filter(s => !hidden.has(s.i)), [all, hidden]);
  const xy = c.kind === "bar" || c.kind === "line" || c.kind === "area", grouped = c.kind === "scatter" ? [...new Set(c.points!.map(p => p.group || ""))] : [];
  const empty = c.points ? !c.points.length : c.ranges ? !c.ranges.length : c.links ? !c.links.length : !c.series.some(s => s.values.some(v => v !== null)) || !!c.live && !c.records || (c.kind === "donut" || c.kind === "treemap") && !c.series[0].values.some(v => v && v > 0);
  const lying = c.kind === "bar" && !c.over && !drawn.some(s => s.as || s.values.some(v => (v || 0) < 0)) && !c.marks.length && c.labels.length <= 40 && (c.horizontal ?? (!c.time && !c.xs && c.labels.length > 1 && Math.max(...c.labels.map(l => l.length)) * CHAR > (width - 40) / c.labels.length * 1.15));
  const body = (): ReactNode => {
    if (empty) return <p className="viz-empty">{c.live ? `Nothing in your ${SOURCES[c.live.from].label} for this yet` : "Nothing to draw with these values"}</p>;
    switch (c.kind) {
      case "scatter": return <Scatter c={c} width={width} height={Math.max(tall, 260)} />;
      case "donut": return <Donut c={c} width={width} />;
      case "heatmap": return <Heat c={c} width={width} />;
      case "calendar": return <CalendarHeat c={c} width={width} />;
      case "radar": return c.labels.length < 3 ? <RowBars c={c} series={drawn} /> : <Radar c={c} series={drawn} width={width} />;
      case "funnel": return <RowBars c={c} series={all.slice(0, 1)} funnel />;
      case "treemap": return <Tree c={c} width={width} />;
      case "range": return <Ranges c={c} />;
      case "flow": return <Flow c={c} width={width} />;
      case "histogram": { const b = bins(c.series[0].values.filter((v): v is number => v !== null), axisTicks), solved = { ...c, kind: "bar" as const, labels: b.labels, xs: undefined, stacked: false }; return <XYPlot tight c={solved} series={[{ name: "Count", unit: "", values: b.values, i: 0 }]} width={width} height={tall} />; }
      case "waterfall": {
        let run = 0;
        const values = c.series[0].values.map(v => v || 0), floats: NonNullable<PlotProps["floats"]> = [], labels = [...c.labels];
        values.forEach((v, i) => { if (i && i === values.length - 1 && /total|net|end|final|left|remaining|balance/i.test(labels[i]) && Math.abs(v - run) <= Math.abs(run) * 0.01 + 1e-6) floats.push({ from: 0, to: v, tone: "total" }); else { floats.push({ from: run, to: run + v, tone: v >= 0 ? "up" : "down" }); run += v; } });
        if (floats.at(-1)?.tone !== "total") { floats.push({ from: 0, to: run, tone: "total" }); labels.push("Total"); }
        return <XYPlot c={{ ...c, kind: "bar", labels, xs: undefined }} series={[{ ...all[0], values: floats.map(x => x.to) }]} floats={floats} width={width} height={tall} />;
      }
      default: {
        if (!drawn.length) return <p className="viz-empty">Every series is hidden</p>;
        if (lying) return <RowBars c={c} series={drawn} />;
        // Two units never share an axis: each gets its own plot, one above the other.
        const units = [...new Set(drawn.map(s => s.unit))];
        return units.length < 2 ? <XYPlot c={c} series={drawn} width={width} height={tall} /> : units.slice(0, 4).map(u => { const part = drawn.filter(s => s.unit === u); return <div key={u} className="viz-facet"><span>{part.map(s => s.name).join(", ")}{u ? ` (${u})` : ""}</span><XYPlot c={{ ...c, marks: u === c.unit ? c.marks : [] }} series={part} width={width} height={164} /></div>; });
      }
    }
  };
  const legend = (xy || c.kind === "radar") && all.length > 1 && !empty, toggle = (i: number) => setHidden(had => { const next = new Set(had); if (!next.delete(i)) next.add(i); return next; });
  return <figure className="viz">
    <figcaption className="viz-head"><div>{c.title && <strong>{fill(c.title, scope)}</strong>}{c.yLabel && xy && <span>{c.yLabel}</span>}</div>
      {!empty && <button type="button" className="viz-switch" aria-pressed={numbers} aria-label={numbers ? "Show the chart" : "Show the numbers"} title={numbers ? "Show the chart" : "Show the numbers"} onClick={() => setNumbers(!numbers)}>{numbers ? <ChartNoAxesColumn size={14} aria-hidden="true" /> : <Table2 size={14} aria-hidden="true" />}</button>}</figcaption>
    {legend && !numbers && <div className="viz-legend" role="group" aria-label="Series">{all.slice(0, MAX_SERIES).map(s => <button type="button" key={s.i} aria-pressed={!hidden.has(s.i)} onClick={() => toggle(s.i)}><i style={{ background: color(s.i) }} />{s.name}</button>)}{all.length > MAX_SERIES && <span>and {all.length - MAX_SERIES} more in the numbers</span>}</div>}
    {grouped.length > 1 && !numbers && <div className="viz-legend">{grouped.slice(0, MAX_SERIES).map((g, i) => <span key={g}><i style={{ background: color(i) }} />{g || "Other"}</span>)}</div>}
    <div ref={ref} className="viz-body">{numbers ? <Numbers c={c} /> : body()}</div>
    {c.note && <p className="viz-note">{fill(c.note, scope)}</p>}
  </figure>;
});
