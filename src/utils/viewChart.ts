import type { BrainState } from "../types";
import { parseCsv } from "./sheet";
import type { ChartSpec } from "./chartSpec";
import { evaluate, isFormula, type Scope } from "./viewExpr";
import { runLive, type LiveQuery } from "./viewData";

/** The charts of interactive cards: what the model may write, cleaned up, and the numbers it stands for right now. */
export const CHART_KINDS = ["bar", "line", "area", "scatter", "donut", "heatmap", "calendar", "radar", "funnel", "treemap", "waterfall", "histogram", "range", "flow"] as const;
export type ChartKind = typeof CHART_KINDS[number];
/** A number, a gap, or a formula worked out from the card's inputs. */
export type Cell = number | null | string;
export interface ViewSeries { name: string; values: Cell[]; formula?: string; unit?: string; as?: "bar" | "line" | "area" }
export interface ViewPoint { x: Cell; y: Cell; size?: number; label?: string; group?: string }
export interface ViewRange { label: string; start: number; end: number; group?: string }
export interface ViewLink { from: string; to: string; value: Cell }
export interface ViewChart {
  kind: ChartKind; title?: string; note?: string; unit: string;
  labels: string[]; series: ViewSeries[]; points?: ViewPoint[]; ranges?: ViewRange[]; rangeScale?: "number" | "date" | "time"; links?: ViewLink[];
  /** A curve drawn from formulas over a stretch of x. */
  over?: { name: string; from: Cell; to: Cell; steps: number; step?: number };
  xLabel?: string; yLabel?: string; marks: Array<{ value: Cell; label: string }>;
  stacked: boolean; percent: boolean; horizontal?: boolean; log: boolean; highlight?: string;
  live?: LiveQuery;
}

const str = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) || undefined : typeof v === "number" ? String(v) : undefined;
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export function toCell(v: unknown): Cell | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v === null || v === "") return null;
  if (typeof v === "boolean") return Number(v);
  if (typeof v !== "string") return undefined;
  const text = v.trim(), plain = Number(text.replace(/^[^\d.+-]{0,3}(?=[\d.])|[,\s]|%$/g, ""));
  if (/^[$€£¥₹+-]*\s*[\d.,]+\s*%?$/.test(text) && Number.isFinite(plain)) return /^-|^\D-/.test(text) ? -Math.abs(plain) : plain;
  return text.length <= 600 && isFormula(text) && /^=|[a-z_]/i.test(text) ? text.replace(/^=/, "") : undefined;
}
const cells = (v: unknown): Cell[] | undefined => Array.isArray(v) ? v.slice(0, 1000).map(x => toCell(obj(x) ? x.value ?? x.y : x) ?? null) : undefined;

const KIND_NAMES: Record<string, ChartKind> = { column: "bar", columns: "bar", bars: "bar", stacked: "bar", stacked_bar: "bar", horizontal_bar: "bar", grouped_bar: "bar", combo: "bar", lines: "line", spline: "line", curve: "line", function: "line", plot: "line", stacked_area: "area", bubble: "scatter", points: "scatter", pie: "donut", doughnut: "donut", matrix: "heatmap", heat_map: "heatmap",
  calendar_heatmap: "calendar", contributions: "calendar", spider: "radar", distribution: "histogram", gantt: "range", timeline: "range", sankey: "flow", tree_map: "treemap", bridge: "waterfall" };
export function chartKind(v: unknown): ChartKind | undefined {
  if (typeof v !== "string") return undefined;
  const key = v.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_chart$/, "");
  return (CHART_KINDS as readonly string[]).includes(key) ? key as ChartKind : Object.prototype.hasOwnProperty.call(KIND_NAMES, key) ? KIND_NAMES[key] : undefined;
}

const LABEL_KEYS = ["label", "name", "x", "category", "date", "day", "week", "month", "year", "key", "title"];
/** Rows of objects ({month:"Jan", sales:4}), pairs, a map or CSV: whichever the model chose, as labels and series. */
function table(data: unknown): { labels: string[]; series: ViewSeries[] } | undefined {
  if (typeof data === "string") { const rows = parseCsv(data).filter(r => r.some(Boolean)); return rows.length > 1 ? table(rows.slice(1).map(r => Object.fromEntries(rows[0].map((h, i) => [h || `Column ${i + 1}`, r[i] ?? null])))) : undefined; }
  if (obj(data)) { const entries = Object.entries(data).slice(0, 1000); return entries.length && entries.every(([, v]) => toCell(v) !== undefined) ? { labels: entries.map(e => e[0]), series: [{ name: "Value", values: entries.map(e => toCell(e[1])!) }] } : undefined; }
  if (!Array.isArray(data) || !data.length) return undefined;
  const rows = data.slice(0, 1000);
  if (rows.every(r => !obj(r) && !Array.isArray(r))) return { labels: rows.map((_, i) => String(i + 1)), series: [{ name: "Value", values: cells(rows)! }] };
  if (rows.every(Array.isArray)) return { labels: rows.map(r => String((r as unknown[])[0] ?? "")), series: Array.from({ length: Math.min(40, Math.max(...rows.map(r => (r as unknown[]).length)) - 1) }, (_, i) => ({ name: `Series ${i + 1}`, values: rows.map(r => toCell((r as unknown[])[i + 1]) ?? null) })) };
  const list = rows.filter(obj), keys = [...new Set(list.flatMap(r => Object.keys(r)))];
  const labelKey = LABEL_KEYS.find(k => keys.some(x => x.toLowerCase() === k)) || keys.find(k => list.some(r => typeof r[k] === "string" && toCell(r[k]) === undefined));
  const real = keys.find(k => k.toLowerCase() === labelKey?.toLowerCase());
  const number = (v: unknown) => typeof v === "number" || typeof v === "string" && (typeof toCell(v) === "number" || /^\s*=/.test(v));
  const values = keys.filter(k => k !== real && list.some(r => number(r[k])));
  return values.length ? { labels: list.map((r, i) => real ? String(r[real] ?? "") : String(i + 1)), series: values.slice(0, 40).map(k => ({ name: k === "value" || k === "y" || k === "count" ? k.replace(/^./, c => c.toUpperCase()) : k, values: list.map(r => toCell(r[k]) ?? null) })) } : undefined;
}

const instant = (v: unknown): { at: number; scale: "number" | "date" | "time" } | undefined => {
  if (typeof v === "number" && Number.isFinite(v)) return { at: v, scale: "number" };
  if (typeof v !== "string") return undefined;
  const clock = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (clock) return { at: Number(clock[1]) * 60 + Number(clock[2]), scale: "time" };
  if (/^\d{4}-\d{2}/.test(v)) { const at = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : /^\d{4}-\d{2}$/.test(v) ? `${v}-01T00:00:00` : v).getTime(); return Number.isNaN(at) ? undefined : { at, scale: "date" }; }
  return v.trim() && Number.isFinite(Number(v)) ? { at: Number(v), scale: "number" } : undefined;
};

/** A clean chart, or the reason it can't be drawn (which goes back to the model). */
export function parseViewChart(raw: Record<string, unknown>, live: LiveQuery | undefined): ViewChart | string {
  const named = raw.kind ?? raw.chart ?? raw.chartType ?? raw.style, kind = chartKind(named) || (raw.points ? "scatter" : raw.ranges ? "range" : raw.links ? "flow" : raw.x && obj(raw.x) ? "line" : named === undefined ? "bar" : undefined);
  if (!kind) return `unknown chart kind "${String(named).slice(0, 40)}"; use ${CHART_KINDS.join(", ")}`;
  const word = String(named ?? "").toLowerCase();
  const chart: ViewChart = { kind, unit: str(raw.unit, 16) || "", labels: [], series: [], marks: [], percent: raw.percent === true || raw.stacked === "percent", stacked: !!raw.stacked || raw.percent === true || word.includes("stacked"), log: raw.log === true || raw.scale === "log",
    ...(raw.horizontal === true || word.includes("horizontal") ? { horizontal: true } : raw.horizontal === false ? { horizontal: false } : {}) };
  for (const [key, from, max] of [["title", raw.title, 140], ["note", raw.note ?? raw.caption, 300], ["xLabel", raw.xLabel ?? raw.x_label, 60], ["yLabel", raw.yLabel ?? raw.y_label, 60], ["highlight", raw.highlight, 80]] as const) { const v = str(from, max); if (v) chart[key] = v; }
  for (const m of Array.isArray(raw.marks ?? raw.lines) ? (raw.marks ?? raw.lines) as unknown[] : []) { const value = toCell(obj(m) ? m.value ?? m.y : m); if (value !== undefined && value !== null && chart.marks.length < 4) chart.marks.push({ value, label: obj(m) && str(m.label, 40) || "" }); }
  if (live) { chart.live = live; return chart; }

  const data = raw.data ?? raw.rows;
  if (kind === "scatter") {
    const list = Array.isArray(raw.points) ? raw.points : Array.isArray(data) ? data : Array.isArray(raw.series) ? raw.series.flatMap((s: any) => (Array.isArray(s?.points ?? s?.data) ? s.points ?? s.data : []).map((p: any) => Array.isArray(p) ? { x: p[0], y: p[1], group: s.name } : { ...p, group: p?.group ?? s.name })) : [];
    chart.points = list.slice(0, 2000).flatMap((p: any): ViewPoint[] => { const x = toCell(Array.isArray(p) ? p[0] : p?.x), y = toCell(Array.isArray(p) ? p[1] : p?.y), size = toCell(p?.size ?? p?.r), label = str(p?.label ?? p?.name, 80), group = str(p?.group, 40);
      return x === undefined || x === null || y === undefined || y === null ? [] : [{ x, y, ...(typeof size === "number" && size > 0 ? { size } : {}), ...(label ? { label } : {}), ...(group ? { group } : {}) }]; });
    return chart.points.length ? chart : "a scatter chart needs points: [{\"x\":1,\"y\":2,\"label\":\"A\"}]";
  }
  if (kind === "range") {
    const list = raw.ranges ?? data ?? raw.items;
    let scale: ViewChart["rangeScale"];
    chart.ranges = (Array.isArray(list) ? list : []).slice(0, 100).flatMap((r: any): ViewRange[] => { const label = str(r?.label ?? r?.name ?? r?.title, 100), a = instant(r?.start ?? r?.from ?? r?.low), b = instant(r?.end ?? r?.to ?? r?.high ?? r?.start), group = str(r?.group, 40); if (!label || !a || !b || a.scale !== b.scale || scale && scale !== a.scale) return []; scale = a.scale; return [{ label, start: Math.min(a.at, b.at), end: Math.max(a.at, b.at), ...(group ? { group } : {}) }]; });
    chart.rangeScale = scale;
    return chart.ranges.length ? chart : "a range chart needs ranges: [{\"label\":\"Draft\",\"start\":\"2026-03-01\",\"end\":\"2026-03-09\"}]";
  }
  if (kind === "flow") {
    const list = raw.links ?? raw.flows ?? data;
    chart.links = (Array.isArray(list) ? list : []).slice(0, 80).flatMap((l: any): ViewLink[] => { const from = str(l?.from ?? l?.source, 60), to = str(l?.to ?? l?.target, 60), value = toCell(l?.value ?? 1); return from && to && from !== to && value !== undefined && value !== null ? [{ from, to, value }] : []; });
    return chart.links.length ? chart : "a flow chart needs links: [{\"from\":\"Applied\",\"to\":\"Interview\",\"value\":12}]";
  }
  const given = Array.isArray(raw.series) ? raw.series.slice(0, 40) : [], over = obj(raw.x) && (raw.x.from !== undefined || raw.x.to !== undefined) ? raw.x : undefined;
  if (over) {
    const from = toCell(over.from ?? 0), to = toCell(over.to), step = toCell(over.step), span = typeof from === "number" && typeof to === "number" && typeof step === "number" && step > 0 ? Math.round((to - from) / step) : 60;
    const curves = (given.length ? given : [raw]).flatMap((s: any): ViewSeries[] => { const f = typeof s === "string" ? s : s?.formula ?? s?.y ?? s?.value; return typeof f === "string" && isFormula(f) ? [{ name: str(s?.name, 60) || chart.title || "Value", values: [], formula: f.replace(/^\s*=/, ""), ...(str(s?.unit, 16) ? { unit: str(s.unit, 16) } : {}) }] : []; });
    if (from === undefined || from === null || to === undefined || to === null || !curves.length) return "a formula chart needs x: {\"name\":\"t\",\"from\":0,\"to\":10} and series with a readable formula";
    if (kind !== "area") chart.kind = kind === "bar" && span <= 40 ? "bar" : "line";
    return { ...chart, over: { name: str(over.name ?? over.id, 30)?.replace(/\W/g, "_") || "x", from, to, steps: Math.min(200, Math.max(2, span)), ...(typeof step === "number" && step > 0 ? { step } : {}) }, series: curves, xLabel: chart.xLabel || str(over.label, 60) };
  }
  const labels = raw.labels ?? raw.categories ?? raw.x;
  const parts = given.flatMap((s: any, i): ViewSeries[] => {
    const as = chartKind(s?.as ?? s?.kind ?? s?.type), rest = { ...(str(s?.unit, 16) ? { unit: str(s.unit, 16) } : {}), ...(as === "line" || as === "bar" || as === "area" ? { as } : {}) }, name = str(s?.name ?? s?.label, 60) || `Series ${i + 1}`;
    if (typeof s?.formula === "string" && isFormula(s.formula)) return [{ name, values: [], formula: s.formula.replace(/^\s*=/, ""), ...rest }];
    const values = Array.isArray(s) ? cells(s) : cells(s?.values ?? s?.data); return values?.some(v => v !== null) ? [{ name, values, ...rest }] : [];
  });
  if (parts.some(p => p.values.length) || parts.length && Array.isArray(labels)) { chart.series = parts; if (!Array.isArray(labels) && Array.isArray((given[0] as any)?.data)) chart.labels = (given[0] as any).data.map((p: any, i: number) => String(p?.x ?? p?.label ?? i + 1)); }
  else if (Array.isArray(raw.values)) chart.series = Array.isArray(raw.values[0]) ? (raw.values as unknown[][]).slice(0, 60).map((v, i) => ({ name: str((raw.rows as unknown[])?.[i], 60) || `Row ${i + 1}`, values: cells(v)! })) : [{ name: chart.yLabel || chart.title || "Value", values: cells(raw.values)! }];
  else { const read = table(data ?? raw.items ?? raw.values); if (read) { chart.labels = read.labels; chart.series = read.series; if (chart.series.length === 1 && chart.series[0].name === "Value" && (chart.yLabel || chart.title)) chart.series[0].name = (chart.yLabel || chart.title)!; } }
  if (Array.isArray(labels)) chart.labels = labels.slice(0, 1000).map(l => String(l ?? "").slice(0, 80));
  if (!chart.series.length) return "a chart needs labels with series: [{\"name\":\"Hours\",\"values\":[3,5,4]}], or live: {\"from\":\"tasks\",\"by\":\"section\"}";
  const length = Math.max(chart.labels.length, ...chart.series.map(s => s.values.length));
  while (chart.labels.length < length) chart.labels.push(String(chart.labels.length + 1));
  if (!length) return "a chart needs labels";
  return chart;
}

export interface SolvedSeries { name: string; values: Array<number | null>; unit: string; as?: "bar" | "line" | "area" }
export interface SolvedChart extends Omit<ViewChart, "series" | "points" | "links" | "marks"> {
  series: SolvedSeries[]; points?: Array<{ x: number; y: number; size?: number; label?: string; group?: string }>; links?: Array<{ from: string; to: string; value: number }>; marks: Array<{ value: number; label: string }>;
  /** Positions along x when the labels are numbers or dates, so uneven gaps look uneven. */
  xs?: number[]; xScale?: "number" | "date"; keys?: string[]; time?: boolean; records?: number;
}
const solve = (c: Cell, scope: Scope): number | null => { if (typeof c !== "string") return c; const v = evaluate(c, scope); return typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : v === null || !v.trim() || !Number.isFinite(Number(v)) ? null : Number(v); };

/** The chart with every formula and live query worked out. */
export function solveChart(chart: ViewChart, scope: Scope, state?: BrainState | null): SolvedChart {
  const base = { ...chart, points: chart.points?.flatMap(p => { const x = solve(p.x, scope), y = solve(p.y, scope); return x === null || y === null ? [] : [{ ...p, x, y }]; }), links: chart.links?.map(l => ({ ...l, value: Math.max(0, solve(l.value, scope) || 0) })).filter(l => l.value > 0),
    marks: chart.marks.flatMap(m => { const value = solve(m.value, scope); return value === null ? [] : [{ ...m, value }]; }) };
  if (chart.live) {
    const live = state ? runLive(state, chart.live.by || chart.kind !== "calendar" ? chart.live : { ...chart.live, by: "day" }) : { labels: [], keys: [], series: [], time: false, records: 0 };
    return { ...base, labels: live.labels, keys: live.keys, time: live.time, records: live.records, series: live.series.map(s => ({ ...s, unit: chart.unit })) };
  }
  if (chart.over) {
    const { name, step } = chart.over, a = solve(chart.over.from, scope) ?? 0, b = Math.max(a + 1e-9, solve(chart.over.to, scope) ?? 1), steps = step ? Math.min(200, Math.max(1, Math.round((b - a) / step))) : chart.over.steps, xs = Array.from({ length: steps + 1 }, (_, i) => Number((a + (b - a) * i / steps).toPrecision(10)));
    return { ...base, xs, xScale: "number", labels: xs.map(x => String(Number(x.toPrecision(5)))), series: chart.series.map(s => ({ name: s.name, unit: s.unit ?? chart.unit, values: xs.map(x => solve(s.formula!, { ...scope, [name]: x })) })) };
  }
  const series = chart.series.map(s => ({ name: s.name, unit: s.unit ?? chart.unit, ...(s.as ? { as: s.as } : {}), values: chart.labels.map((label, i) => s.formula ? solve(s.formula, { ...scope, label, x: Number.isFinite(Number(label)) ? Number(label) : i + 1, i: i + 1 }) : solve(s.values[i] ?? null, scope)) }));
  let xs: number[] | undefined, xScale: "number" | "date" | undefined;
  if ((chart.kind === "line" || chart.kind === "area") && chart.labels.length > 1) {
    const read = chart.labels.map(instant);
    if (read.every(r => r && r.scale !== "time" && r.scale === read[0]!.scale) && read.every((r, i) => !i || r!.at > read[i - 1]!.at)) { xs = read.map(r => r!.at); xScale = read[0]!.scale as "number" | "date"; }
  }
  return { ...base, series, ...(xs ? { xs, xScale } : {}) };
}

/** "$1.2K", "42%", "7.5 h": a value the way its unit is written. */
export function showNumber(v: number | null | undefined, unit = "", compact = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const a = Math.abs(v), text = compact && a >= 10_000 ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(a) : a && a < 0.01 ? a.toPrecision(2) : a.toLocaleString("en-US", { maximumFractionDigits: a < 10 ? 2 : a < 1000 ? 1 : 0 });
  const sign = v < 0 ? "−" : "";
  return /^[$€£¥₹]$/.test(unit) ? `${sign}${unit}${text}` : unit === "%" ? `${sign}${text}%` : unit ? `${sign}${text} ${unit}` : `${sign}${text}`;
}

export interface Box { x: number; y: number; w: number; h: number; i: number }
/** A squarified treemap: each value's box, as close to square as the space allows. */
export function treemap(values: number[], width: number, height: number): Box[] {
  const order = values.map((v, i) => ({ v, i })).filter(o => o.v > 0).sort((a, b) => b.v - a.v), total = order.reduce((n, o) => n + o.v, 0), out: Box[] = [];
  if (!total || width <= 0 || height <= 0) return out;
  const area = order.map(o => ({ ...o, a: o.v / total * width * height }));
  let x = 0, y = 0, w = width, h = height, from = 0;
  const worst = (row: typeof area, side: number) => { const s = row.reduce((n, o) => n + o.a, 0); return Math.max(...row.map(o => Math.max(side * side * o.a / (s * s), s * s / (side * side * o.a)))); };
  while (from < area.length) {
    const side = Math.max(1e-6, Math.min(w, h));
    let to = from + 1;
    while (to < area.length && worst(area.slice(from, to + 1), side) <= worst(area.slice(from, to), side)) to++;
    const row = area.slice(from, to), sum = row.reduce((n, o) => n + o.a, 0), thick = sum / side;
    let at = 0;
    for (const o of row) { const long = o.a / thick; out.push(w <= h ? { x: x + at, y, w: long, h: thick, i: o.i } : { x, y: y + at, w: thick, h: long, i: o.i }); at += long; }
    if (w <= h) { y += thick; h -= thick; } else { x += thick; w -= thick; }
    from = to;
  }
  return out;
}

export interface FlowNode { name: string; column: number; value: number; y: number; h: number }
export interface FlowBand { from: number; to: number; value: number; y0: number; y1: number; h: number }
/** Places a flow's steps in columns and its bands between them. Links that would loop back are left out. */
export function flowLayout(links: Array<{ from: string; to: string; value: number }>, height: number, gap = 14): { nodes: FlowNode[]; bands: FlowBand[]; columns: number } {
  const names = [...new Set(links.flatMap(l => [l.from, l.to]))], id = new Map(names.map((n, i) => [n, i])), next: number[][] = names.map(() => []);
  const reaches = (a: number, b: number): boolean => { const seen = new Set<number>(), todo = [a]; while (todo.length) { const n = todo.pop()!; if (n === b) return true; if (seen.has(n)) continue; seen.add(n); todo.push(...next[n]); } return false; };
  const used = links.filter(l => { const a = id.get(l.from)!, b = id.get(l.to)!; if (reaches(b, a)) return false; next[a].push(b); return true; }).map(l => ({ from: id.get(l.from)!, to: id.get(l.to)!, value: l.value }));
  const column = names.map(() => 0);
  for (let pass = 0, moved = true; moved && pass <= names.length; pass++) { moved = false; for (const l of used) if (column[l.to] < column[l.from] + 1) { column[l.to] = column[l.from] + 1; moved = true; } }
  const value = names.map((_, i) => Math.max(used.filter(l => l.from === i).reduce((n, l) => n + l.value, 0), used.filter(l => l.to === i).reduce((n, l) => n + l.value, 0)));
  const columns = Math.max(0, ...column) + 1, lists = Array.from({ length: columns }, (_, c) => names.map((_, i) => i).filter(i => column[i] === c && value[i] > 0));
  const scale = Math.min(...lists.filter(l => l.length).map(l => Math.max(20, height - gap * (l.length - 1)) / l.reduce((n, i) => n + value[i], 0)));
  const nodes: FlowNode[] = names.map((name, i) => ({ name, column: column[i], value: value[i], y: 0, h: value[i] * scale }));
  lists.forEach((list, c) => {
    // Each step sits near where its flow comes from, so bands cross less.
    const pull = (i: number) => { const into = used.filter(l => l.to === i); return into.length ? into.reduce((n, l) => n + (nodes[l.from].y + nodes[l.from].h / 2) * l.value, 0) / into.reduce((n, l) => n + l.value, 0) : 0; };
    if (c) list.sort((a, b) => pull(a) - pull(b)); else list.sort((a, b) => value[b] - value[a]);
    let y = (height - list.reduce((n, i) => n + nodes[i].h, 0) - gap * (list.length - 1)) / 2;
    for (const i of list) { nodes[i].y = Math.max(0, y); y = nodes[i].y + nodes[i].h + gap; }
  });
  const outAt = nodes.map(n => n.y), inAt = nodes.map(n => n.y), bands: FlowBand[] = [];
  for (const l of [...used].sort((a, b) => nodes[a.to].y - nodes[b.to].y)) { const h = l.value * scale; bands.push({ ...l, y0: outAt[l.from], y1: 0, h }); outAt[l.from] += h; }
  for (const b of [...bands].sort((a, z) => nodes[a.from].y - nodes[z.from].y || a.y0 - z.y0)) { b.y1 = inAt[b.to]; inAt[b.to] += b.h; }
  return { nodes: nodes.filter(n => n.value > 0), bands, columns };
}
/** Counts of values in even, round-edged bins. */
export function bins(values: number[], ticks: (min: number, max: number, count: number) => number[]): { labels: string[]; values: number[] } {
  const low = Math.min(...values), high = Math.max(...values), edges = ticks(low, high, Math.min(14, Math.max(4, Math.ceil(Math.sqrt(values.length))))), counts = edges.slice(1).map(() => 0);
  for (const v of values) { let k = edges.findIndex((e, i) => i && v < e) - 1; if (k < 0) k = counts.length - 1; counts[k]++; }
  return { labels: counts.map((_, i) => `${showNumber(edges[i])}–${showNumber(edges[i + 1])}`), values: counts };
}

/** A ```chart block, as written in documents, as one of these charts. */
export const fromDocumentChart = (c: ChartSpec): ViewChart => ({ kind: c.type === "pie" ? "donut" : c.type, ...(c.title ? { title: c.title } : {}), unit: c.unit, labels: c.labels, series: c.series, marks: [], stacked: false, percent: false, log: false });
