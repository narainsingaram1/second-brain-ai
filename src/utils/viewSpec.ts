import type { BrainState } from "../types";
import type { IrisUiSpec } from "./irisUi";
import { evaluate, fill, isFormula, isTrue, showValue, type Scalar, type Scope } from "./viewExpr";
import { liveRows, runLive, sourceName, sourceRows, SOURCES, BUCKETS, type Condition, type LiveQuery, type Row } from "./viewData";
import { chartKind, parseViewChart, showNumber, solveChart, toCell, type Cell, type ViewChart } from "./viewChart";

/**
 * A card the model composes from blocks: any mix, nested any way. Reading is forgiving (common other names for a
 * field are accepted, and a block that can't be used is left out rather than losing the card), but what comes out is
 * always clean, so the components never see the model's raw text as anything but text.
 */
export interface MetricItem { label: string; value: string; unit?: string; detail?: string; delta?: Cell; deltaUnit?: string; good?: "up" | "down"; trend?: number[]; live?: LiveQuery; trendLive?: LiveQuery }
export interface ProgressItem { label: string; value: Cell; max: Cell; detail?: string; unit?: string; live?: LiveQuery }
export interface TimelineItem { title: string; when?: string; detail?: string; state?: "done" | "now" | "next" }
export type ColumnKind = "text" | "number" | "bar" | "date" | "tag" | "check";
export interface TableColumn { key: string; label: string; kind: ColumnKind; unit?: string; formula?: string }
export type InputItem = { id: string; label: string; unit?: string } & (
  | { kind: "slider" | "number"; value: number; min: number; max: number; step: number }
  | { kind: "select"; value: string; options: Array<{ label: string; value: string }> }
  | { kind: "toggle"; value: boolean }
  | { kind: "text"; value: string });
export type ViewBlock = { if?: string } & (
  | { t: "text"; text: string }
  | { t: "metrics"; items: MetricItem[] }
  | { t: "chart"; chart: ViewChart }
  | { t: "table"; title?: string; columns: TableColumn[]; rows: Array<Record<string, Scalar>>; live?: LiveQuery; more: number }
  | { t: "progress"; title?: string; ring: boolean; items: ProgressItem[] }
  | { t: "timeline"; title?: string; items: TimelineItem[] }
  | { t: "callout"; tone: "info" | "good" | "warn" | "bad"; title?: string; text: string }
  | { t: "tags"; items: string[] }
  | { t: "tabs"; tabs: Array<{ label: string; blocks: ViewBlock[] }> }
  | { t: "columns"; columns: ViewBlock[][]; widths: number[] }
  | { t: "section"; title: string; open: boolean; blocks: ViewBlock[] }
  | { t: "inputs"; items: InputItem[] }
  | { t: "buttons"; items: Array<{ label: string; send: string }> }
  | { t: "diagram"; code: string }
  | { t: "code"; code: string; language: string }
  | { t: "custom"; html: string; height?: number; title: string }
  | { t: "divider" }
  | { t: "card"; spec: IrisUiSpec });
export interface ViewSpec { type: "view"; title?: string; subtitle?: string; vars: Array<{ name: string; formula?: string; value?: Scalar; live?: LiveQuery }>; blocks: ViewBlock[] }

const MAX_BLOCKS = 80, MAX_DEPTH = 6, MAX_ROWS = 500;
type Raw = Record<string, unknown>;
const obj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const str = (v: unknown, max: number): string | undefined => { const s = typeof v === "string" ? v.trim() : typeof v === "number" || typeof v === "boolean" ? String(v) : ""; return s ? s.slice(0, max) : undefined; };
const put = <K extends string, V>(key: K, value: V | undefined) => (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
const name = (v: unknown) => str(v, 40)?.replace(/^\$/, "").replace(/\W+/g, "_");
const formula = (v: unknown) => typeof v === "string" && v.length <= 600 && isFormula(v) ? v.replace(/^\s*=/, "") : undefined;

const MEASURES = ["count", "sum", "avg", "min", "max", "median", "last"] as const;
/** {"from":"tasks","by":"week","where":{"status":"completed"}} → a query over the user's records, or why it isn't one. */
export function parseLive(raw: unknown): LiveQuery | string | undefined {
  if (typeof raw === "string") raw = { from: raw };
  if (!obj(raw)) return undefined;
  const from = sourceName(raw.from ?? raw.source);
  if (!from) return `live data needs "from" as one of ${Object.keys(SOURCES).join(", ")}`;
  const where: Record<string, Condition> = {};
  if (obj(raw.where ?? raw.filter)) for (const [k, v] of Object.entries((raw.where ?? raw.filter) as Raw).slice(0, 8)) if (v === null || typeof v !== "object" || Array.isArray(v) && v.every(x => x === null || typeof x !== "object") || obj(v)) where[k] = v as Condition;
  const measure = str(raw.measure ?? raw.agg ?? raw.op, 20)?.toLowerCase().replace("average", "avg").replace("mean", "avg").replace("total", "sum");
  const fields = (Array.isArray(raw.fields) ? raw.fields : [raw.field ?? raw.value]).flatMap(f => str(f, 40) ? [str(f, 40)!] : []).slice(0, 8), count = (v: unknown, max: number) => typeof v === "number" && v >= 1 ? Math.min(max, Math.round(v)) : undefined;
  const by = str(raw.by ?? raw.group ?? raw.groupBy, 40), known = (MEASURES as readonly string[]).includes(measure || "");
  if (known && measure !== "count" && !fields.length) return `live measure "${measure}" needs "field"`;
  const sort = str(raw.sort, 10);
  return { from, ...put("by", by && BUCKETS.includes(by.toLowerCase()) ? by.toLowerCase() : by), ...put("split", str(raw.split ?? raw.series, 40)), ...put("dateField", str(raw.dateField ?? raw.date, 40)), measure: known ? measure as LiveQuery["measure"] : fields.length ? "sum" : "count", fields, where,
    ...put("last", count(raw.last ?? raw.days, 3660)), ...put("next", count(raw.next, 3660)), ...put("limit", count(raw.limit, 200)), ...(sort === "asc" || sort === "desc" || sort === "label" ? { sort } : {}), ...(raw.cumulative === true ? { cumulative: true } : {}) };
}
/** What is wrong with a query against these records: a field nothing has. Null when it can run. */
export function liveProblem(q: LiveQuery, state: BrainState): string | null {
  const rows = sourceRows(state, q.from), known = new Set(["date", "title", ...(SOURCES[q.from].fields.match(/[A-Za-z]\w*/g) || []), ...rows.slice(0, 400).flatMap(r => Object.keys(r))]);
  const bad = [q.by && !BUCKETS.includes(q.by) ? q.by : "", q.split || "", q.dateField || "", ...q.fields, ...Object.keys(q.where)].filter(f => f && !known.has(f));
  return bad.length ? `${q.from} has no field "${bad[0]}". Fields: ${SOURCES[q.from].fields}` : null;
}

const NAMES: Record<string, string> = { markdown: "text", paragraph: "text", heading: "text", list: "text", math: "text", metric: "metrics", stat: "metrics", stats: "metrics", kpi: "metrics", kpis: "metrics", graph: "chart", plot: "chart", grid: "table", data_table: "table", bars: "progress", rings: "progress", ring: "progress", gauge: "progress", meter: "progress", milestones: "timeline",
  note: "callout", alert: "callout", tip: "callout", badges: "tags", chips: "tags", row: "columns", cols: "columns", stack: "section", group: "section", accordion: "section", details: "section", input: "inputs", controls: "inputs", form: "inputs", slider: "inputs", select: "inputs", toggle: "inputs", button: "buttons", actions: "buttons", mermaid: "diagram", html: "custom", embed: "custom", svg: "custom", separator: "divider", rule: "divider" };
const TYPES = ["text", "metrics", "chart", "table", "progress", "timeline", "callout", "tags", "tabs", "columns", "section", "inputs", "buttons", "diagram", "code", "custom", "divider"];
const CARDS = ["records", "schedule", "compare", "steps", "checklist", "choices", "quiz"];
const ALL = [...TYPES, ...CARDS];
const typeOf = (v: unknown): string | undefined => { const key = typeof v === "string" ? v.trim().toLowerCase().replace(/[\s-]+/g, "_") : ""; return ALL.includes(key) ? key : Object.prototype.hasOwnProperty.call(NAMES, key) ? NAMES[key] : chartKind(key) ? "chart" : undefined; };
/** Whether an object describes a card built of blocks, or one block that can stand on its own. */
export const isViewLike = (raw: unknown): boolean => Array.isArray(raw) ? raw.some(b => obj(b) && !!typeOf(b.type)) : obj(raw) && (raw.type === "view" || raw.type === "dashboard" || Array.isArray(raw.blocks) || !!typeOf(raw.type));

function parseInput(raw: unknown, i: number): InputItem | undefined {
  if (!obj(raw)) return undefined;
  const label = str(raw.label ?? raw.name ?? raw.id, 80), id = name(raw.id ?? raw.name ?? raw.label) || `input_${i + 1}`;
  if (!label) return undefined;
  const said = str(raw.kind ?? raw.type ?? raw.input, 20)?.toLowerCase(), start = raw.value ?? raw.default, base = { id, label, ...put("unit", str(raw.unit, 12)) };
  if (Array.isArray(raw.options)) {
    const options = raw.options.slice(0, 40).flatMap(o => { const l = str(obj(o) ? o.label ?? o.value : o, 80), v = str(obj(o) ? o.value ?? o.label : o, 80); return l && v ? [{ label: l, value: v }] : []; });
    if (!options.length) return undefined;
    return { ...base, kind: "select", options, value: options.find(o => o.value === String(start) || o.label === String(start))?.value ?? options[0].value };
  }
  if (typeof start === "boolean" || said === "toggle" || said === "checkbox" || said === "switch") return { ...base, kind: "toggle", value: start === true };
  if (said === "text") return { ...base, kind: "text", value: str(start, 200) || "" };
  const n = (v: unknown) => { const c = toCell(v); return typeof c === "number" ? c : undefined; }, value = n(start) ?? n(raw.min) ?? 0, min = n(raw.min) ?? Math.min(0, value), max = n(raw.max) ?? Math.max(value * 2, min + 10);
  const step = n(raw.step) ?? ((max - min) % 1 || value % 1 || max - min <= 2 ? (max - min) / 100 : 1);
  return { ...base, kind: said === "number" ? "number" : "slider", value: Math.min(Math.max(min, max), Math.max(min, value)), min, max: Math.max(min, max), step: step > 0 ? step : 1 };
}

/**
 * Reads a view. `issues` lists what had to be left out, worded for the model to fix; `card` reads the ready-made
 * cards (records, quiz and so on) that may sit among the blocks.
 */
export function parseView(raw: unknown, card: (raw: Raw) => IrisUiSpec | null, issues: string[] = []): ViewSpec | null {
  let count = 0;
  const children = (v: unknown, at: string, depth: number): ViewBlock[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).flatMap((b, i) => block(b, `${at}[${i}]`, depth));
  const live = (v: unknown, at: string): LiveQuery | undefined => { const q = parseLive(v); if (typeof q === "string") { issues.push(`${at}: ${q}`); return undefined; } return q; };
  function block(b: unknown, at: string, depth: number): ViewBlock[] {
    if (typeof b === "string") return b.trim() ? [{ t: "text", text: b.trim().slice(0, 8000) }] : [];
    if (Array.isArray(b)) return b.flatMap((x, i) => block(x, `${at}[${i}]`, depth));
    if (!obj(b)) return [];
    if (++count > MAX_BLOCKS) { if (count === MAX_BLOCKS + 1) issues.push(`only the first ${MAX_BLOCKS} blocks fit`); return []; }
    if (depth > MAX_DEPTH) { issues.push(`${at}: nested too deep`); return []; }
    const said = String(b.type ?? "").trim().toLowerCase(), type = typeOf(b.type) || (Array.isArray(b.blocks) ? "section" : undefined), when = formula(b.if ?? b.showIf), title = str(b.title, 140);
    const out = (v: ViewBlock): ViewBlock[] => [when ? { ...v, if: when } : v];
    const bad = (why: string): ViewBlock[] => { issues.push(`${at} (${said || "no type"}): ${why}`); return []; };
    switch (type) {
      case "text": {
        const items = arr(b.items).flatMap(i => str(obj(i) ? i.title ?? i.text : i, 600) || []);
        const text = str(b.text ?? b.markdown ?? b.content ?? b.value ?? b.latex, 8000) || items.map(i => `- ${i}`).join("\n");
        return text ? out({ t: "text", text: said === "heading" ? `### ${text}` : said === "math" && !text.includes("$") ? `$$\n${text}\n$$` : text }) : bad("needs text");
      }
      case "metrics": {
        const items = (b.items ? arr(b.items) : [b]).slice(0, 12).flatMap((m, i): MetricItem[] => {
          if (!obj(m)) return [];
          const label = str(m.label ?? m.name ?? m.title, 60), q = m.live === undefined ? undefined : live(m.live, `${at}.items[${i}]`), value = str(m.value, 200);
          if (!label || !q && !value) return [];
          const trendLive = obj(m.trend) ? live(q ? { ...(m.live as Raw), ...m.trend } : m.trend, `${at}.items[${i}].trend`) : undefined, trend = Array.isArray(m.trend) ? m.trend.slice(-60).flatMap(v => { const c = toCell(v); return typeof c === "number" ? [c] : []; }) : [], delta = toCell(m.delta ?? m.change);
          return [{ label, value: value || "", ...put("unit", str(m.unit, 16)), ...put("detail", str(m.detail ?? m.note, 140)), ...(delta !== undefined && delta !== null ? { delta } : {}), ...put("deltaUnit", str(m.deltaUnit, 16) ?? (typeof m.delta === "string" && m.delta.includes("%") ? "%" : undefined)), ...(m.good === "down" || m.good === "up" ? { good: m.good } : {}), ...(trend.length > 1 ? { trend } : {}), ...put("live", q), ...put("trendLive", trendLive) }];
        });
        return items.length ? out({ t: "metrics", items }) : bad("needs items with a label and a value");
      }
      case "chart": {
        const q = b.live === undefined ? undefined : live(b.live, at);
        if (b.live !== undefined && !q) return [];
        const chart = parseViewChart({ ...b, kind: b.kind ?? b.chart ?? (chartKind(b.type) ? b.type : undefined) }, q);
        return typeof chart === "string" ? bad(chart) : out({ t: "chart", chart });
      }
      case "table": {
        const q = b.live === undefined ? undefined : live(b.live, at), given = arr(b.columns ?? b.headers);
        if (b.live !== undefined && !q) return [];
        const list = arr(b.rows ?? b.data), sample = list.find(obj);
        const keys = given.length ? given : sample ? Object.keys(sample) : arr(list[0]).map((_, i) => `Column ${i + 1}`);
        const columns = keys.slice(0, 24).flatMap((c, i): TableColumn[] => {
          const label = str(obj(c) ? c.label ?? c.title ?? c.key : c, 80), key = str(obj(c) ? c.key ?? c.field ?? c.label ?? c.title : c, 80);
          if (!label || !key) return [];
          const kind = obj(c) ? str(c.kind ?? c.type, 12)?.toLowerCase() : undefined, cells = list.slice(0, 60).map(r => Array.isArray(r) ? r[i] : obj(r) ? r[key] : undefined).filter(v => v !== undefined && v !== null && v !== "");
          const f = obj(c) ? formula(c.formula) : undefined, guess: ColumnKind = f || cells.length && cells.every(v => typeof v === "number" || typeof v === "string" && /^[$€£¥₹+-]*[\d.,]+\s*%?$/.test(v.trim())) ? "number" : cells.length && cells.every(v => typeof v === "boolean") ? "check" : cells.length && cells.every(v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) || q && /date|updated|completedAt/i.test(key) ? "date" : "text";
          return [{ key, label: q && !(obj(c) && c.label) ? label.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, x => x.toUpperCase()) : label, kind: kind && ["text", "number", "bar", "date", "tag", "check"].includes(kind) ? kind as ColumnKind : guess, ...put("unit", obj(c) ? str(c.unit, 12) : undefined), ...put("formula", f) }];
        });
        if (q) return out({ t: "table", ...put("title", title), columns: columns.length ? columns : [{ key: "title", label: "Title", kind: "text" }, { key: "date", label: "Date", kind: "date" }], rows: [], live: q, more: 0 });
        const rows = list.slice(0, MAX_ROWS).flatMap(r => Array.isArray(r) || obj(r) ? [Object.fromEntries(columns.map((c, i) => { const v = Array.isArray(r) ? r[i] : (r as Raw)[c.key] ?? (r as Raw)[c.label]; return [c.key, typeof v === "string" ? v.slice(0, 600) : typeof v === "number" || typeof v === "boolean" ? v : Array.isArray(v) ? v.join(", ").slice(0, 600) : null]; })) as Record<string, Scalar>] : []);
        return columns.length && rows.length ? out({ t: "table", ...put("title", title), columns, rows, more: Math.max(0, list.length - MAX_ROWS) }) : bad("needs columns and rows");
      }
      case "progress": {
        const items = (b.items ? arr(b.items) : [b]).slice(0, 24).flatMap((p, i): ProgressItem[] => { if (!obj(p)) return []; const label = str(p.label ?? p.title ?? p.name, 100), q = p.live === undefined ? undefined : live(p.live, `${at}.items[${i}]`), value = toCell(p.value), max = toCell(p.max ?? p.target ?? p.goal ?? p.total); return label && (q || value !== undefined && value !== null) ? [{ label, value: value ?? 0, max: max ?? 100, ...put("detail", str(p.detail ?? p.note, 140)), ...put("unit", str(p.unit, 12) ?? (max === undefined || max === null ? "%" : undefined)), ...put("live", q) }] : []; });
        return items.length ? out({ t: "progress", ring: b.style === "ring" || b.ring === true || said === "ring" || said === "rings" || said === "gauge", ...(b.items ? put("title", title) : {}), items }) : bad("needs items with a label, value and max");
      }
      case "timeline": {
        const items = arr(b.items ?? b.events).slice(0, 60).flatMap((e): TimelineItem[] => { const text = str(obj(e) ? e.title ?? e.label ?? e.event : e, 200); if (!text) return []; const state = obj(e) ? str(e.state ?? e.status, 20)?.toLowerCase() : undefined; return [{ title: text, ...(obj(e) ? { ...put("when", str(e.when ?? e.date ?? e.time, 60)), ...put("detail", str(e.detail ?? e.text ?? e.note, 800)) } : {}), ...(state ? { state: /done|complete|past/.test(state) ? "done" as const : /now|current|active|progress/.test(state) ? "now" as const : "next" as const } : {}) }]; });
        return items.length ? out({ t: "timeline", ...put("title", title), items }) : bad("needs items with a title");
      }
      case "callout": { const text = str(b.text ?? b.content ?? b.message, 2000) || title, tone = str(b.tone ?? b.level ?? b.variant, 12)?.toLowerCase() || said; return text ? out({ t: "callout", tone: /good|success|positive/.test(tone) ? "good" : /warn|caution/.test(tone) ? "warn" : /bad|error|danger|critical|alert/.test(tone) ? "bad" : "info", ...(title && title !== text ? { title } : {}), text }) : bad("needs text"); }
      case "tags": { const items = arr(b.items ?? b.tags).slice(0, 40).flatMap(i => str(obj(i) ? i.label : i, 60) || []); return items.length ? out({ t: "tags", items }) : bad("needs items"); }
      case "tabs": {
        const tabs = arr(b.tabs ?? b.items).slice(0, 12).flatMap((x, i) => { if (!obj(x)) return []; const blocks = children(x.blocks ?? x.content ?? x.body, `${at}.tabs[${i}]`, depth + 1); return blocks.length ? [{ label: str(x.label ?? x.title ?? x.name, 60) || `Tab ${i + 1}`, blocks }] : []; });
        return tabs.length ? out({ t: "tabs", tabs }) : bad("needs tabs, each with a label and blocks");
      }
      case "columns": {
        const list = arr(b.columns ?? b.blocks ?? b.items).slice(0, 6), columns = list.map((c, i) => children(obj(c) && !typeOf(c.type) && Array.isArray(c.blocks) ? c.blocks : c, `${at}.columns[${i}]`, depth + 1));
        const keep = columns.map((c, i) => ({ c, w: typeof arr(b.widths)[i] === "number" ? Math.min(6, Math.max(0.3, arr(b.widths)[i] as number)) : 1 })).filter(x => x.c.length);
        return keep.length ? out({ t: "columns", columns: keep.map(k => k.c), widths: keep.map(k => k.w) }) : bad("needs columns, each a list of blocks");
      }
      case "section": { const blocks = children(b.blocks ?? b.content ?? b.items, `${at}.blocks`, depth + 1); return !blocks.length ? bad("needs blocks") : title ? out({ t: "section", title, open: b.open !== false && b.collapsed !== true, blocks }) : when ? blocks.map(x => ({ ...x, if: x.if ? `(${when}) && (${x.if})` : when })) : blocks; }
      case "inputs": { const items = (b.items || b.inputs ? arr(b.items ?? b.inputs) : [{ ...b, kind: said }]).slice(0, 16).flatMap((x, i) => parseInput(x, i) || []); return items.length ? out({ t: "inputs", items }) : bad("needs items with an id, label and starting value"); }
      case "buttons": { const items = (b.items ? arr(b.items) : [b]).slice(0, 8).flatMap(x => { const label = str(obj(x) ? x.label ?? x.title : x, 60), send = str(obj(x) ? x.send ?? x.prompt ?? x.message ?? x.label : x, 1000); return label && send ? [{ label, send }] : []; }); return items.length ? out({ t: "buttons", items }) : bad("needs items with a label and what to send"); }
      case "diagram": { const code = str(b.code ?? b.mermaid ?? b.text ?? b.content, 20_000)?.replace(/^```\w*\n|\n```$/g, ""); return code ? out({ t: "diagram", code }) : bad("needs Mermaid code"); }
      case "code": { const code = str(b.code ?? b.text ?? b.content, 20_000); return code ? out({ t: "code", code, language: str(b.language ?? b.lang, 20) || "" }) : bad("needs code"); }
      case "custom": { const html = str(b.html ?? b.svg ?? b.code ?? b.content, 120_000), height = toCell(b.height); return html ? out({ t: "custom", html, title: title || "Interactive figure", ...(typeof height === "number" ? { height: Math.min(1200, Math.max(60, height)) } : {}) }) : bad("needs html"); }
      case "divider": return out({ t: "divider" });
      case undefined: return bad(`unknown block type; use ${ALL.join(", ")}`);
      default: { const spec = card(b); return spec && (spec.type as string) !== "view" ? out({ t: "card", spec }) : bad(`the ${type} card is missing a field`); }
    }
  }
  const root: Raw = Array.isArray(raw) ? { blocks: raw } : obj(raw) ? raw : {}, whole = Array.isArray(root.blocks) || root.type === "view" || root.type === "dashboard";
  // One block on its own is a card too. Its title names the card.
  const blocks = whole ? children(root.blocks ?? root.body ?? root.content ?? root.items, "blocks", 0) : block(root, "card", 0);
  const vars = (whole && obj(root.vars ?? root.data) ? Object.entries((root.vars ?? root.data) as Raw) : []).slice(0, 40).flatMap(([k, v]): ViewSpec["vars"] => {
    const id = name(k);
    if (!id) return [];
    if (obj(v)) { const q = live(v, `vars.${k}`); return q ? [{ name: id, live: q }] : []; }
    if (typeof v === "string") { const f = formula(v); return [f ? { name: id, formula: f } : { name: id, value: v }]; }
    return typeof v === "number" || typeof v === "boolean" ? [{ name: id, value: v }] : [];
  });
  if (!blocks.length) return null;
  return { type: "view", ...(whole ? { ...put("title", str(root.title, 140)), ...put("subtitle", str(root.subtitle ?? root.summary ?? root.description, 300)) } : {}), vars, blocks };
}

export function eachBlock(blocks: ViewBlock[], visit: (b: ViewBlock) => void): void {
  for (const b of blocks) { visit(b); if (b.t === "tabs") b.tabs.forEach(t => eachBlock(t.blocks, visit)); else if (b.t === "columns") b.columns.forEach(c => eachBlock(c, visit)); else if (b.t === "section") eachBlock(b.blocks, visit); }
}
export function viewQueries(view: ViewSpec): LiveQuery[] {
  const out = view.vars.flatMap(v => v.live || []);
  eachBlock(view.blocks, b => { if (b.t === "chart" && b.chart.live) out.push(b.chart.live); else if (b.t === "table" && b.live) out.push(b.live); else if (b.t === "metrics") b.items.forEach(i => out.push(...[i.live, i.trendLive].flatMap(q => q || []))); else if (b.t === "progress") b.items.forEach(i => { if (i.live) out.push(i.live); }); });
  return out;
}
export const liveNumber = (q: LiveQuery, state?: BrainState | null): number | null => state ? runLive(state, { ...q, by: undefined, split: undefined }).series[0]?.values[0] ?? (q.measure === "count" || q.measure === "sum" ? 0 : null) : null;

export type InputValues = Record<string, Scalar>;
/** Every name a formula in this view can use: the inputs as they stand, then the named values worked out from them. */
export function viewScope(view: ViewSpec, inputs: InputValues = {}, state?: BrainState | null): Scope {
  const scope: Record<string, Scalar> = Object.create(null);
  eachBlock(view.blocks, b => { if (b.t === "inputs") for (const i of b.items) scope[i.id] = Object.prototype.hasOwnProperty.call(inputs, i.id) ? inputs[i.id] : i.value; });
  for (const v of view.vars) scope[v.name] = v.live ? liveNumber(v.live, state) : v.formula !== undefined ? evaluate(v.formula, scope) : v.value ?? null;
  return scope;
}
export const isShown = (b: ViewBlock, scope: Scope) => !b.if || isTrue(b.if, scope);
export function metricText(m: MetricItem, scope: Scope, state?: BrainState | null): string {
  if (m.live) return showNumber(liveNumber(m.live, state), m.unit, true);
  const text = fill(m.value, scope), n = Number(text.replace(/,/g, ""));
  return m.unit && text.trim() && Number.isFinite(n) ? showNumber(n, m.unit, true) : typeof toCell(m.value) === "number" && /^-?\d+(\.\d+)?$/.test(m.value) ? showNumber(n, "", true) : text;
}
export const solveCell = (c: Cell, scope: Scope): number | null => { const v = typeof c === "string" ? evaluate(c, scope) : c; return v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v); };
export function tableRows(b: Extract<ViewBlock, { t: "table" }>, scope: Scope, state?: BrainState | null): { rows: Row[]; more: number } {
  let rows: Row[] = b.rows, more = b.more;
  if (b.live) {
    rows = state ? liveRows(state, b.live) : [];
    const field = b.live.by && !BUCKETS.includes(b.live.by) ? b.live.by : b.live.dateField || "date", order = b.live.sort === "desc" || !b.live.sort && !!b.live.last ? -1 : 1;
    rows = [...rows].sort((x, y) => { const a = x[field], c = y[field]; return a === c ? 0 : a === null || a === undefined ? 1 : c === null || c === undefined ? -1 : (typeof a === "number" && typeof c === "number" ? a - c : String(a).localeCompare(String(c))) * order; });
    const limit = b.live.limit || 100; more = Math.max(0, rows.length - limit); rows = rows.slice(0, limit);
  }
  const worked = b.columns.filter(c => c.formula);
  return { rows: worked.length ? rows.map(r => { const next: Row = { ...r }, named = { ...scope } as Record<string, Scalar>; for (const c of b.columns) { const v = r[c.key]; if (v !== undefined && !Array.isArray(v)) named[c.key.replace(/\W+/g, "_")] = v; } for (const c of worked) { next[c.key] = evaluate(c.formula!, named); named[c.key.replace(/\W+/g, "_")] = next[c.key] as Scalar; } return next; }) : rows, more };
}

const cell = (v: Row[string]) => (Array.isArray(v) ? v.join(", ") : showValue(v ?? null)).replace(/\|/g, "\\|").replace(/\n/g, " ");
const grid = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map(r => `| ${r.join(" | ")} |`)].join("\n");
/** The view as Markdown, for copying, notes and chats that can't draw it. */
export function describeView(view: ViewSpec, card: (spec: IrisUiSpec) => string, state?: BrainState | null): string {
  const scope = viewScope(view, {}, state), say = (text: string) => fill(text, scope);
  const list = (blocks: ViewBlock[]): string => blocks.filter(b => isShown(b, scope)).map(one).filter(Boolean).join("\n\n");
  const titled = (title: string | undefined, body: string) => title ? `**${say(title)}**\n${body}` : body;
  const one = (b: ViewBlock): string => {
    switch (b.t) {
      case "text": return say(b.text);
      case "metrics": return b.items.map(m => `- ${m.label}: ${m.live && !state ? "from your records" : metricText(m, scope, state)}${m.detail ? ` (${say(m.detail)})` : ""}`).join("\n");
      case "chart": {
        if (b.chart.live && !state) return titled(b.chart.title, `A chart of your ${SOURCES[b.chart.live.from].label}, in Synapse.`);
        const c = solveChart(b.chart, scope, state), step = Math.max(1, Math.ceil(c.labels.length / 40)), pick = c.labels.map((_, i) => i).filter(i => i % step === 0);
        const body = c.points ? grid(["", "x", "y"], c.points.slice(0, 40).map(p => [p.label || p.group || "", showNumber(p.x), showNumber(p.y, c.unit)])) : c.ranges ? c.ranges.map(r => `- ${r.label}: ${rangeText(r.start, c.rangeScale)} to ${rangeText(r.end, c.rangeScale)}`).join("\n") : c.links ? c.links.map(l => `- ${l.from} → ${l.to}: ${showNumber(l.value, c.unit)}`).join("\n")
          : c.series.length ? `\n${grid(["", ...c.series.map(s => s.name)], pick.map(i => [c.labels[i], ...c.series.map(s => showNumber(s.values[i], s.unit))]))}` : "No records yet.";
        return titled(c.title, body) + (c.note ? `\n\n${say(c.note)}` : "");
      }
      case "table": { if (b.live && !state) return titled(b.title, `A list from your ${SOURCES[b.live.from].label}, in Synapse.`); return titled(b.title, `\n${grid(b.columns.map(c => c.label), tableRows(b, scope, state).rows.map(r => b.columns.map(c => cell(r[c.key]))))}`); }
      case "progress": return titled(b.title, b.items.map(p => `- ${p.label}: ${showNumber(p.live ? liveNumber(p.live, state) : solveCell(p.value, scope), p.unit)}${p.unit === "%" && p.max === 100 ? "" : ` of ${showNumber(solveCell(p.max, scope), p.unit)}`}`).join("\n"));
      case "timeline": return titled(b.title, b.items.map(i => `- ${i.when ? `${i.when}: ` : ""}${i.title}${i.detail ? ` — ${i.detail}` : ""}`).join("\n"));
      case "callout": return `> ${b.title ? `**${say(b.title)}** ` : ""}${say(b.text).replace(/\n/g, "\n> ")}`;
      case "tags": return b.items.join(", ");
      case "tabs": return b.tabs.map(t => `**${t.label}**\n\n${list(t.blocks)}`).join("\n\n");
      case "columns": return b.columns.map(list).join("\n\n");
      case "section": return `**${say(b.title)}**\n\n${list(b.blocks)}`;
      case "inputs": return b.items.map(i => `- ${i.label}: ${i.kind === "select" ? i.options.find(o => o.value === i.value)?.label : showValue(i.value)}${i.unit ? ` ${i.unit}` : ""}`).join("\n");
      case "diagram": return `\`\`\`mermaid\n${b.code}\n\`\`\``;
      case "code": return `\`\`\`${b.language}\n${b.code}\n\`\`\``;
      case "custom": return `(${b.title}: an interactive figure, in Synapse)`;
      case "card": return card(b.spec);
      default: return "";
    }
  };
  return [view.title && `**${say(view.title)}**`, view.subtitle && say(view.subtitle), list(view.blocks)].filter(Boolean).join("\n\n");
}
export function rangeText(at: number, scale: ViewChart["rangeScale"]): string {
  if (scale === "time") return new Date(2000, 0, 1, 0, at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return scale === "date" ? new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : showNumber(at);
}
