import { parseCsv, readCell } from "./sheet";

/**
 * A chart written as text, in a ```chart block of a document or slide: a few "key: value" lines, then CSV whose first
 * column is the labels and whose other columns are the series. Drawn as SVG on screen and in Word and PDF, and as a
 * real, editable chart in PowerPoint.
 */
export type ChartType = "bar" | "line" | "area" | "pie";
export interface ChartSeries { name: string; values: Array<number | null> }
export interface ChartSpec { type: ChartType; title: string; unit: string; labels: string[]; series: ChartSeries[] }

/** Colorblind-checked, in a fixed order; a series keeps its color whatever else is shown. */
export const CHART_COLORS = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
} as const;
const MAX_SERIES = 8, MAX_POINTS = 200, MAX_SLICES = 6;

export function parseChart(source: string): ChartSpec | null {
  const meta: Record<string, string> = {}, lines = source.split("\n");
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^\s*(type|title|unit)\s*:\s*(.*)$/i.exec(lines[i]);
    if (m) meta[m[1].toLowerCase()] = m[2].trim(); else if (lines[i].trim()) break;
  }
  const rows = parseCsv(lines.slice(i).join("\n")).filter(r => r.some(Boolean));
  if (rows.length < 2 || rows[0].length < 2) return null;
  const type = /pie|donut|doughnut/i.test(meta.type || "") ? "pie" : /line/i.test(meta.type || "") ? "line" : /area/i.test(meta.type || "") ? "area" : "bar";
  let unit = meta.unit || "";
  const body = rows.slice(1, MAX_POINTS + 1);
  const series = rows[0].slice(1, type === "pie" ? 2 : MAX_SERIES + 1).map((name, c): ChartSeries => ({ name: name || `Series ${c + 1}`, values: body.map(r => {
    const { value, format } = readCell(r[c + 1] || "");
    if (!unit && format.kind === "currency") unit = format.symbol || "$";
    if (!unit && format.kind === "percent") unit = "%";
    return typeof value !== "number" ? null : format.kind === "percent" ? value * 100 : value;
  }) }));
  if (!series.some(s => s.values.some(v => v !== null))) return null;
  let labels = body.map(r => r[0] || "");
  if (type === "pie" && labels.length > MAX_SLICES) {
    // Past six slices nobody can compare them: the small ones become "Other".
    const sorted = labels.map((label, k) => ({ label, value: Math.max(0, series[0].values[k] || 0) })).sort((a, b) => b.value - a.value), rest = sorted.splice(MAX_SLICES - 1);
    sorted.push({ label: "Other", value: rest.reduce((n, r) => n + r.value, 0) });
    labels = sorted.map(s => s.label); series[0].values = sorted.map(s => s.value);
  }
  return { type, title: meta.title || "", unit, labels, series };
}

export function chartNumber(value: number, unit: string, compact = false): string {
  const a = Math.abs(value);
  const text = compact && a >= 10_000 ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(a) : a.toLocaleString("en-US", { maximumFractionDigits: a < 10 ? 2 : a < 1000 ? 1 : 0 });
  const sign = value < 0 ? "-" : "";
  return /^[$€£¥₹]$/.test(unit) ? `${sign}${unit}${text}` : unit === "%" ? `${sign}${text}%` : `${sign}${text}`;
}
/** Round axis steps that cover the data and always include zero for bars. */
export function axisTicks(min: number, max: number, count = 4): number[] {
  if (min === max) max = min + 1;
  const rough = (max - min) / count, power = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= rough - 1e-12)!;
  const ticks: number[] = [];
  for (let k = Math.floor(min / step + 1e-9); ; k++) { ticks.push(Number((k * step).toPrecision(12))); if (k * step >= max - 1e-9) return ticks; }
}

export interface ChartLook { ink: string; muted: string; line: string; surface: string; colors: readonly string[]; font: string }
export const CHART_LOOKS: Record<"light" | "dark", ChartLook> = {
  light: { ink: "#191919", muted: "#666666", line: "#e4e4e4", surface: "#ffffff", colors: CHART_COLORS.light, font: "Geist, -apple-system, Segoe UI, sans-serif" },
  dark: { ink: "#efefef", muted: "#9c9c9c", line: "#333333", surface: "#141414", colors: CHART_COLORS.dark, font: "Geist, -apple-system, Segoe UI, sans-serif" },
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (s: string, n: number) => s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s;
const f = (n: number) => Number(n.toFixed(2));

/** The chart as an SVG string. Every mark carries a <title>, so hovering names its value. */
export function chartSvg(spec: ChartSpec, look: ChartLook, width = 720, height = 380): string {
  const size = Math.max(11, Math.round(width / 56)), parts: string[] = [], { labels, series, unit } = spec;
  const text = (x: number, y: number, value: string, opts: { anchor?: string; color?: string; weight?: number; size?: number } = {}) =>
    `<text x="${f(x)}" y="${f(y)}" text-anchor="${opts.anchor || "start"}" fill="${opts.color || look.muted}" font-size="${opts.size || size}"${opts.weight ? ` font-weight="${opts.weight}"` : ""}>${esc(value)}</text>`;
  let top = 6;
  if (spec.title) { parts.push(text(0, top + size * 1.15, spec.title, { color: look.ink, weight: 600, size: Math.round(size * 1.2) })); top += size * 2.1; }
  const color = (i: number) => look.colors[i % look.colors.length];
  const legend = (names: string[], x: number, y: number) => {
    let at = x, line = y;
    names.forEach((name, i) => {
      const label = cut(name, 28), w = label.length * size * 0.56 + size * 2.2;
      if (at > x && at + w > width) { at = x; line += size * 1.7; }
      parts.push(`<rect x="${f(at)}" y="${f(line - size * 0.72)}" width="${f(size * 0.8)}" height="${f(size * 0.8)}" rx="2" fill="${color(i)}"/>`, text(at + size * 1.2, line, label));
      at += w;
    });
    return line + size;
  };

  if (spec.type === "pie") {
    const values = series[0].values.map(v => Math.max(0, v || 0)), total = values.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min((height - top - 8) / 2, width * 0.24), cx = r + 8, cy = top + r + 2, inner = r * 0.6, gap = values.filter(Boolean).length > 1 ? 1.5 / r : 0;
    let angle = -Math.PI / 2;
    const point = (rad: number, a: number) => `${f(cx + rad * Math.cos(a))} ${f(cy + rad * Math.sin(a))}`;
    values.forEach((v, i) => {
      if (!v) return;
      const sweep = Math.min(v / total * Math.PI * 2, Math.PI * 2 - 0.0001), a = angle + gap / 2, b = Math.max(a + 0.001, angle + sweep - gap / 2), big = b - a > Math.PI ? 1 : 0;
      parts.push(`<path d="M${point(r, a)}A${f(r)} ${f(r)} 0 ${big} 1 ${point(r, b)}L${point(inner, b)}A${f(inner)} ${f(inner)} 0 ${big} 0 ${point(inner, a)}Z" fill="${color(i)}"><title>${esc(`${labels[i]}: ${chartNumber(v, unit)} (${Math.round(v / total * 100)}%)`)}</title></path>`);
      angle += sweep;
    });
    const x = cx + r + size * 2.4, step = Math.min(size * 2.4, (height - top) / labels.length);
    labels.forEach((label, i) => {
      const y = cy - (labels.length - 1) * step / 2 + i * step + size * 0.35;
      parts.push(`<rect x="${f(x)}" y="${f(y - size * 0.72)}" width="${f(size * 0.8)}" height="${f(size * 0.8)}" rx="2" fill="${color(i)}"/>`,
        text(x + size * 1.3, y, cut(label, 30), { color: look.ink }), text(width - 4, y, `${chartNumber(values[i], unit, true)}${unit === "%" ? "" : `  ${Math.round(values[i] / total * 100)}%`}`, { anchor: "end" }));
    });
  } else {
    if (series.length > 1) top = legend(series.map(s => s.name), 0, top + size) + size * 0.4;
    const all = series.flatMap(s => s.values.filter((v): v is number => v !== null)), lines = spec.type === "line";
    const low = Math.min(...all), high = Math.max(...all), zero = !lines || low < 0 && high > 0 || low >= 0 && low < (high - low) * 1.5;
    const ticks = axisTicks(zero ? Math.min(0, low) : low, zero ? Math.max(0, high) : high), min = ticks[0], max = ticks[ticks.length - 1];
    const tickText = ticks.map(t => chartNumber(t, unit, high >= 10_000)), left = Math.max(...tickText.map(t => t.length)) * size * 0.6 + size;
    const direct = series.length === 1 && labels.length <= 12, bottom = height - size * 2.1, plotTop = top + (direct ? size * 1.4 : size * 0.6), right = width - (lines ? size : 4);
    const y = (v: number) => bottom - (v - min) / (max - min) * (bottom - plotTop), band = (right - left) / labels.length, base = y(Math.min(Math.max(0, min), max));
    ticks.forEach((t, i) => parts.push(`<line x1="${f(left)}" x2="${f(right)}" y1="${f(y(t))}" y2="${f(y(t))}" stroke="${look.line}" stroke-width="1"/>`, text(left - size * 0.6, y(t) + size * 0.35, tickText[i], { anchor: "end" })));
    const room = Math.max(3, Math.floor(band / (size * 0.56))), every = Math.max(1, Math.ceil(Math.min(Math.max(...labels.map(l => l.length)), 10) / room));
    const x = (i: number) => left + band * (i + 0.5);
    labels.forEach((label, i) => { if (i % every === 0) parts.push(text(x(i), height - size * 0.5, cut(label, Math.max(room * every - 1, 3)), { anchor: "middle" })); });
    if (spec.type === "bar") {
      const thick = Math.min(series.length === 1 ? width / 22 : width / 30, (band * 0.72 - 2 * (series.length - 1)) / series.length), group = thick * series.length + 2 * (series.length - 1);
      series.forEach((s, k) => s.values.forEach((v, i) => {
        if (v === null) return;
        const w = Math.max(1, thick), bx = x(i) - group / 2 + k * (thick + 2), by = y(v), h = Math.abs(by - base), r = Math.min(4, w / 2, h);
        const d = v >= 0 ? `M${f(bx)} ${f(base)}V${f(by + r)}Q${f(bx)} ${f(by)} ${f(bx + r)} ${f(by)}H${f(bx + w - r)}Q${f(bx + w)} ${f(by)} ${f(bx + w)} ${f(by + r)}V${f(base)}Z`
          : `M${f(bx)} ${f(base)}V${f(by - r)}Q${f(bx)} ${f(by)} ${f(bx + r)} ${f(by)}H${f(bx + w - r)}Q${f(bx + w)} ${f(by)} ${f(bx + w)} ${f(by - r)}V${f(base)}Z`;
        parts.push(`<path d="${d}" fill="${color(k)}"><title>${esc(`${labels[i]}${series.length > 1 ? `, ${s.name}` : ""}: ${chartNumber(v, unit)}`)}</title></path>`);
        if (direct && band > size * 2.6) parts.push(text(x(i), v >= 0 ? by - size * 0.5 : by + size * 1.2, chartNumber(v, unit, true), { anchor: "middle", color: look.ink }));
      }));
    } else series.forEach((s, k) => {
      const runs: Array<Array<[number, number, number]>> = [[]];
      s.values.forEach((v, i) => { if (v === null) runs.push([]); else runs[runs.length - 1].push([x(i), y(v), i]); });
      for (const run of runs.filter(r => r.length)) {
        const path = run.map(([px, py], i) => `${i ? "L" : "M"}${f(px)} ${f(py)}`).join("");
        if (spec.type === "area") parts.push(`<path d="${path}L${f(run[run.length - 1][0])} ${f(base)}L${f(run[0][0])} ${f(base)}Z" fill="${color(k)}" fill-opacity="0.1"/>`);
        parts.push(`<path d="${path}" fill="none" stroke="${color(k)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
        const dots = labels.length <= 24;
        for (const [px, py, i] of run) parts.push(`<circle cx="${f(px)}" cy="${f(py)}" r="${dots ? 4 : 7}" fill="${dots ? color(k) : "transparent"}"${dots ? ` stroke="${look.surface}" stroke-width="2"` : ""}><title>${esc(`${labels[i]}${series.length > 1 ? `, ${s.name}` : ""}: ${chartNumber(s.values[i]!, unit)}`)}</title></circle>`);
        if (direct) { const [px, py, i] = run[run.length - 1]; parts.push(text(Math.min(px, right - size), py - size * 0.8, chartNumber(s.values[i]!, unit, true), { anchor: "middle", color: look.ink })); }
      }
    });
  }
  const summary = `${spec.title || "Chart"}: ${labels.slice(0, 12).map((l, i) => `${l} ${series.map(s => s.values[i] === null ? "none" : chartNumber(s.values[i]!, unit)).join(", ")}`).join("; ")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(summary)}" font-family="${esc(look.font)}">${parts.join("")}</svg>`;
}
