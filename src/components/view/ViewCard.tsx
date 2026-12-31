import "../../view.css";
import React, { useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronDown, CircleAlert, CircleCheck, Info, RotateCcw, Search, TriangleAlert } from "lucide-react";
import type { BrainState } from "../../types";
import type { IrisCardState, IrisUiSpec } from "../../utils/irisUi";
import type { IrisCardActions } from "../IrisCard";
import { referenceTitle } from "../../utils/chatPresentation";
import { showNumber } from "../../utils/viewChart";
import { runLive, SOURCES, type Row } from "../../utils/viewData";
import { fill, type Scalar, type Scope } from "../../utils/viewExpr";
import { eachBlock, isShown, liveNumber, metricText, solveCell, tableRows, viewQueries, viewScope, type InputItem, type InputValues, type MetricItem, type TableColumn, type ViewBlock, type ViewSpec } from "../../utils/viewSpec";
import { MermaidDiagram, studyFence } from "../academic/StudyDiagram";
import { MarkdownView } from "../MarkdownView";
import { ChartView } from "./ChartView";
import { CustomFigure } from "./CustomFigure";

type RenderCard = (spec: IrisUiSpec, saved: IrisCardState, actions: IrisCardActions) => ReactNode;
interface Context { scope: Scope; inputs: InputValues; setInput: (id: string, value: Scalar) => void; state?: BrainState | null; saved: IrisCardState; saveNested: (path: string, next: IrisCardState) => void; actions: IrisCardActions; card: RenderCard; writing: boolean }

const Text = React.memo(function Text({ text, onOpen, state }: { text: string; onOpen?: IrisCardActions["onOpenRecord"]; state?: BrainState | null }) {
  return <MarkdownView className="view-text" content={text} renderFence={studyFence} renderReference={(type, id) => { const title = referenceTitle(type, id, undefined, state); return <button type="button" className="view-ref" onClick={() => onOpen?.(type, id, title)}>{title}</button>; }} />;
});
/** Short text that may hold a little Markdown; plain words skip the Markdown work. */
const Inline = ({ text }: { text: string }) => /[*`[$_~]/.test(text) ? <MarkdownView className="view-inline" content={text} /> : <>{text}</>;
const words = (v: string) => /^([a-z]+|\w+_\w+)$/.test(v) ? v.replace(/_/g, " ").replace(/^./, c => c.toUpperCase()) : v;

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const low = Math.min(...values), high = Math.max(...values), at = values.map((v, i) => [i / (values.length - 1) * 96 + 2, 25 - (v - low) / (high - low || 1) * 20]);
  return <svg className="view-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path className="is-fill" d={`M${at.map(p => p.join(" ")).join("L")}L98 30L2 30Z`} /><path d={`M${at.map(p => p.join(" ")).join("L")}`} /></svg>;
}
function Metric({ m, scope, state }: { m: MetricItem; scope: Scope; state?: BrainState | null }) {
  const trend = useMemo(() => m.trendLive ? state ? (runLive(state, { ...m.trendLive, by: m.trendLive.by || "week" }).series[0]?.values || []).filter((v): v is number => v !== null) : [] : m.trend || [], [m, state]);
  const delta = m.delta === undefined ? null : solveCell(m.delta, scope), better = delta === null || !delta || !m.good ? "" : delta > 0 === (m.good === "up") ? "is-good" : "is-bad";
  return <div className="view-metric">
    <dt>{fill(m.label, scope)}</dt>
    <dd className="view-metric-value"><span>{metricText(m, scope, state)}</span>{delta !== null && <small className={better}>{delta > 0 ? <ArrowUp size={12} aria-label="up" /> : delta < 0 ? <ArrowDown size={12} aria-label="down" /> : null}{showNumber(Math.abs(delta), m.deltaUnit ?? (m.unit === "%" ? "pts" : m.unit), true)}</small>}</dd>
    {m.detail && <dd className="view-metric-detail">{fill(m.detail, scope)}</dd>}
    {trend.length > 1 && <dd aria-hidden="true"><Spark values={trend} /></dd>}
  </div>;
}

const isEmpty = (v: Row[string]) => v === null || v === undefined || v === "";
function TableView({ b, scope, state, onOpen }: { b: Extract<ViewBlock, { t: "table" }>; scope: Scope; state?: BrainState | null; onOpen?: IrisCardActions["onOpenRecord"] }) {
  const [sort, setSort] = useState<{ key: string; down: boolean } | null>(null), [find, setFind] = useState(""), [all, setAll] = useState(false);
  const { rows, more } = useMemo(() => tableRows(b, scope, state), [b, scope, state]);
  const shown = useMemo(() => {
    const needle = find.trim().toLowerCase(), list = needle ? rows.filter(r => b.columns.some(c => String(r[c.key] ?? "").toLowerCase().includes(needle))) : rows;
    if (!sort) return list;
    const as = (v: Row[string]) => typeof v === "string" && /^[$€£¥₹+-]*[\d.,]+\s*%?$/.test(v) ? Number(v.replace(/[^\d.-]/g, "")) : v;
    return [...list].sort((x, y) => { const p = as(x[sort.key]), q = as(y[sort.key]); if (isEmpty(p) || isEmpty(q)) return Number(isEmpty(p)) - Number(isEmpty(q)); const d = typeof p === "number" && typeof q === "number" ? p - q : String(p).localeCompare(String(q), undefined, { numeric: true }); return sort.down ? -d : d; });
  }, [rows, find, sort, b.columns]);
  const high = useMemo(() => new Map(b.columns.filter(c => c.kind === "bar").map(c => [c.key, Math.max(...rows.map(r => Number(r[c.key]) || 0), 1e-9)])), [rows, b.columns]), limit = 12, seen = all ? shown : shown.slice(0, limit);
  const cell = (c: TableColumn, r: Row, i: number): ReactNode => {
    const v = r[c.key];
    if (isEmpty(v)) return <span className="view-none">–</span>;
    if (Array.isArray(v)) return v.map(x => <span key={x} className="view-tag">{x}</span>);
    if (c.kind === "bar") return <span className="view-cell-bar"><i style={{ width: `${Math.max(0, Number(v) || 0) / high.get(c.key)! * 100}%` }} /><b>{showNumber(Number(v), c.unit, true)}</b></span>;
    if (c.kind === "check" || typeof v === "boolean") return v && v !== "false" ? <Check size={14} aria-label="Yes" /> : <span className="view-none" aria-label="No">–</span>;
    if (c.kind === "tag") return <span className="view-tag">{words(String(v))}</span>;
    if (c.kind === "date" && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(String(v).slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: "numeric" }) });
    if (typeof v === "number") return showNumber(v, c.unit);
    const text = b.live ? words(v) : v, at = b.live && !i && typeof r.id === "string" ? r.id.indexOf(":") : -1;
    return at > 0 && onOpen ? <button type="button" className="view-open" onClick={() => onOpen((r.id as string).slice(0, at), (r.id as string).slice(at + 1), text)}>{text}</button> : <Inline text={text} />;
  };
  if (!rows.length) return <div>{b.title && <h4 className="view-label">{b.title}</h4>}<p className="viz-empty">Nothing here yet</p></div>;
  return <div className="view-data">
    {(b.title || rows.length > limit) && <div className="view-data-head">{b.title ? <h4 className="view-label">{fill(b.title, scope)}</h4> : <span />}{rows.length > limit && <label><Search size={13} aria-hidden="true" /><input type="search" value={find} placeholder="Find" aria-label="Find in this table" onChange={e => setFind(e.target.value)} /></label>}</div>}
    <div className="view-table-wrap"><table className="view-table"><thead><tr>{b.columns.map(c => <th key={c.key} className={c.kind === "number" ? "is-number" : ""} aria-sort={sort?.key === c.key ? sort.down ? "descending" : "ascending" : undefined}><button type="button" onClick={() => setSort(had => had?.key !== c.key ? { key: c.key, down: c.kind === "number" || c.kind === "bar" } : had.down === (c.kind === "number" || c.kind === "bar") ? { key: c.key, down: !had.down } : null)}>{c.label}{sort?.key === c.key && (sort.down ? <ArrowDown size={11} aria-hidden="true" /> : <ArrowUp size={11} aria-hidden="true" />)}</button></th>)}</tr></thead>
      <tbody>{seen.map((r, i) => <tr key={i}>{b.columns.map((c, k) => <td key={c.key} className={c.kind === "number" ? "is-number" : ""}>{cell(c, r, k)}</td>)}</tr>)}</tbody></table></div>
    {!shown.length && <p className="viz-empty">No rows match “{find}”</p>}
    {(shown.length > limit || more > 0) && <div className="view-more">{shown.length > limit && <button type="button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shown.length}`}</button>}{more > 0 && <span>{more} more not listed</span>}</div>}
  </div>;
}

function Input({ item, value, set }: { item: InputItem; value: Scalar; set: (v: Scalar) => void }) {
  const id = React.useId();
  if (item.kind === "toggle") return <label className="view-input is-toggle"><span>{item.label}</span><input type="checkbox" role="switch" checked={!!value} onChange={e => set(e.target.checked)} /><i aria-hidden="true" /></label>;
  if (item.kind === "select") return item.options.length <= 4 && item.options.every(o => o.label.length <= 16)
    ? <div className="view-input"><span id={id}>{item.label}</span><div className="view-segments" role="radiogroup" aria-labelledby={id}>{item.options.map(o => <button type="button" role="radio" aria-checked={value === o.value} key={o.value} onClick={() => set(o.value)}>{o.label}</button>)}</div></div>
    : <div className="view-input"><label htmlFor={id}>{item.label}</label><div className="view-select"><select id={id} value={String(value)} onChange={e => set(e.target.value)}>{item.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select><ChevronDown size={14} aria-hidden="true" /></div></div>;
  if (item.kind === "text") return <div className="view-input"><label htmlFor={id}>{item.label}</label><input id={id} type="text" value={String(value ?? "")} maxLength={200} onChange={e => set(e.target.value)} /></div>;
  const n = Number(value) || 0;
  if (item.kind === "number") return <div className="view-input"><label htmlFor={id}>{item.label}{item.unit ? ` (${item.unit})` : ""}</label><input id={id} type="number" inputMode="decimal" min={item.min} max={item.max} step="any" value={value === null ? "" : n} onChange={e => set(e.target.value === "" ? null : Number(e.target.value))} /></div>;
  return <div className="view-input"><label htmlFor={id}>{item.label}<output>{showNumber(n, item.unit)}</output></label><input id={id} type="range" min={item.min} max={item.max} step={item.step} value={n} style={{ "--fill": `${(n - item.min) / (item.max - item.min || 1) * 100}%` } as CSSProperties} aria-valuetext={showNumber(n, item.unit)} onChange={e => set(Number(e.target.value))} /></div>;
}

function Tabs({ b, path, ctx }: { b: Extract<ViewBlock, { t: "tabs" }>; path: string; ctx: Context }) {
  const [open, setOpen] = useState(0), list = useRef<HTMLDivElement>(null), id = React.useId(), at = Math.min(open, b.tabs.length - 1);
  const go = (i: number) => { const next = (i + b.tabs.length) % b.tabs.length; setOpen(next); (list.current?.children[next] as HTMLElement | undefined)?.focus(); };
  return <div className="view-tabs"><div ref={list} role="tablist" className="view-tablist" onKeyDown={e => { if (e.key === "ArrowRight") go(at + 1); else if (e.key === "ArrowLeft") go(at - 1); }}>{b.tabs.map((t, i) => <button type="button" role="tab" key={i} id={`${id}-${i}`} aria-selected={i === at} aria-controls={`${id}-panel`} tabIndex={i === at ? 0 : -1} onClick={() => setOpen(i)}>{t.label}</button>)}</div>
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${at}`} className="view-stack" key={at}><Blocks blocks={b.tabs[at].blocks} path={`${path}.${at}`} ctx={ctx} /></div></div>;
}

const TONES = { info: Info, good: CircleCheck, warn: TriangleAlert, bad: CircleAlert };
function Block({ b, path, ctx }: { b: ViewBlock; path: string; ctx: Context }): ReactNode {
  const { scope, state, actions } = ctx, say = (t: string) => fill(t, scope);
  switch (b.t) {
    case "text": return <Text text={say(b.text)} state={state} onOpen={actions.onOpenRecord} />;
    case "metrics": return <dl className={`view-metrics ${b.items.length === 1 ? "is-single" : ""}`}>{b.items.map((m, i) => <Metric key={i} m={m} scope={scope} state={state} />)}</dl>;
    case "chart": return <ChartView chart={b.chart} scope={scope} state={b.chart.live ? state : undefined} />;
    case "table": return <TableView b={b} scope={scope} state={b.live ? state : undefined} onOpen={actions.onOpenRecord} />;
    case "progress": return <div>{b.title && <h4 className="view-label">{say(b.title)}</h4>}<div className={b.ring ? "view-rings" : "view-progress"}>{b.items.map((p, i) => {
      const value = p.live ? liveNumber(p.live, state) ?? 0 : solveCell(p.value, scope) ?? 0, max = solveCell(p.max, scope) || 1, part = Math.min(1, Math.max(0, value / max)), label = say(p.label), figure = p.unit === "%" && max === 100 ? showNumber(value, "%") : `${showNumber(value, /^[$€£¥₹]$/.test(p.unit || "") ? p.unit : "", true)} / ${showNumber(max, p.unit, true)}`, meter = { role: "meter", "aria-label": label, "aria-valuenow": value, "aria-valuemin": 0, "aria-valuemax": max, "aria-valuetext": figure } as const;
      return b.ring ? <div key={i} className="view-ring" {...meter}><div><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34" /><circle className="is-value" cx="40" cy="40" r="34" pathLength={100} strokeDasharray={`${part * 100} 100`} style={{ opacity: part ? 1 : 0 }} /></svg><strong>{Math.round(value / max * 100)}%</strong></div><span>{label}</span><small>{p.detail ? say(p.detail) : p.unit === "%" && max === 100 ? "" : figure}</small></div>
        : <div key={i} className="view-bar" {...meter}><div><span>{label}</span><b>{figure}</b></div><i><i style={{ width: `${part * 100}%` }} /></i>{p.detail && <small>{say(p.detail)}</small>}</div>;
    })}</div></div>;
    case "timeline": return <div>{b.title && <h4 className="view-label">{say(b.title)}</h4>}<ol className="view-timeline">{b.items.map((i, k) => <li key={k} className={i.state ? `is-${i.state}` : ""}><i aria-hidden="true">{i.state === "done" && <Check size={10} strokeWidth={3} />}</i>{i.when && <time>{say(i.when)}</time>}<strong><Inline text={say(i.title)} /></strong>{i.detail && <div><Inline text={say(i.detail)} /></div>}</li>)}</ol></div>;
    case "callout": { const Icon = TONES[b.tone]; return <aside className={`view-callout is-${b.tone}`}><Icon size={16} aria-hidden="true" /><div>{b.title && <strong>{say(b.title)}</strong>}<Text text={say(b.text)} state={state} onOpen={actions.onOpenRecord} /></div></aside>; }
    case "tags": return <div className="view-tags">{b.items.map((t, i) => <span key={i} className="view-tag">{say(t)}</span>)}</div>;
    case "tabs": return <Tabs b={b} path={path} ctx={ctx} />;
    case "columns": return <div className="view-columns">{b.columns.map((c, i) => <div key={i} className="view-stack" style={{ flexGrow: b.widths[i], flexBasis: `${Math.max(180, 220 * Math.min(1.6, b.widths[i]))}px` }}><Blocks blocks={c} path={`${path}.${i}`} ctx={ctx} /></div>)}</div>;
    case "section": return <details className="view-section" open={b.open}><summary><ChevronDown size={14} aria-hidden="true" />{say(b.title)}</summary><div className="view-stack"><Blocks blocks={b.blocks} path={path} ctx={ctx} /></div></details>;
    case "inputs": return <div className="view-inputs">{b.items.map(item => <Input key={item.id} item={item} value={Object.prototype.hasOwnProperty.call(ctx.inputs, item.id) ? ctx.inputs[item.id] : item.value} set={v => ctx.setInput(item.id, v)} />)}</div>;
    case "buttons": return <div className="view-buttons">{b.items.map((x, i) => <button type="button" key={i} className={i ? "iris-secondary" : "iris-primary"} disabled={!actions.interactive || !actions.onReply} onClick={() => actions.onReply?.(say(x.send))}>{say(x.label)}<ArrowUpRight size={13} aria-hidden="true" /></button>)}</div>;
    case "diagram": return ctx.writing ? <div className="ac-diagram is-loading" aria-label="Drawing diagram" /> : <div className="view-diagram"><MermaidDiagram code={b.code} /></div>;
    case "code": return <MarkdownView className="view-code" content={`\`\`\`${b.language}\n${b.code}\n\`\`\``} />;
    case "custom": return ctx.writing ? <div className="view-pending" role="status">Drawing {b.title.toLowerCase() === "interactive figure" ? "the figure" : b.title}…</div> : <CustomFigure html={b.html} title={b.title} height={b.height} />;
    case "divider": return <hr className="view-divider" />;
    case "card": return <div className="view-nested">{ctx.card(b.spec, ctx.saved.nested?.[path] || {}, { ...actions, onChange: actions.onChange && (next => ctx.saveNested(path, next)), onAddTasks: actions.onAddTasks && ((spec, indexes) => actions.onAddTasks!(spec, indexes, path)) })}</div>;
  }
}
/** One block failing to draw never takes the rest of the reply with it. */
class Guard extends React.Component<{ children: ReactNode; block: ViewBlock }, { broken: boolean; block: ViewBlock }> {
  state = { broken: false, block: this.props.block };
  static getDerivedStateFromError() { return { broken: true }; }
  static getDerivedStateFromProps(props: { block: ViewBlock }, state: { block: ViewBlock }) { return props.block === state.block ? null : { broken: false, block: props.block }; }
  componentDidCatch(error: unknown) { console.warn("A card block could not be drawn.", error); }
  render() { return this.state.broken ? <p className="viz-empty">This part couldn’t be displayed</p> : this.props.children; }
}
const Blocks = ({ blocks, path, ctx }: { blocks: ViewBlock[]; path: string; ctx: Context }) => <>{blocks.map((b, i) => isShown(b, ctx.scope) ? <Guard key={i} block={b}><Block b={b} path={path ? `${path}.${i}` : String(i)} ctx={ctx} /></Guard> : null)}</>;

/** A card composed of blocks. Its inputs, live figures and formulas all read from one set of values. */
export function ViewCard({ view, state, saved, actions, card, writing = false }: { view: ViewSpec; state?: BrainState | null; saved: IrisCardState; actions: IrisCardActions; card: RenderCard; writing?: boolean }) {
  const [inputs, setInputs] = useState<InputValues>(saved.inputs || {}), newest = useRef(saved), change = useRef(actions.onChange), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), waiting = useRef<InputValues | null>(null);
  newest.current = saved; change.current = actions.onChange;
  const keep = () => { clearTimeout(timer.current); if (waiting.current) { const values = waiting.current; waiting.current = null; change.current?.({ ...newest.current, inputs: values }); } };
  useEffect(() => keep, []);
  const setInput = (id: string, value: Scalar) => { const next = { ...inputs, [id]: value }; setInputs(next); waiting.current = next; clearTimeout(timer.current); timer.current = setTimeout(keep, 600); };
  // Dragging a slider stays smooth: the slider moves at once and heavier charts follow as fast as they can.
  const settled = useDeferredValue(inputs), from = useMemo(() => [...new Set(viewQueries(view).map(q => SOURCES[q.from].label))], [view]), source = from.length ? state : undefined;
  const scope = useMemo(() => viewScope(view, settled, source), [view, settled, source]);
  const items = useMemo(() => { const list: InputItem[] = []; eachBlock(view.blocks, b => { if (b.t === "inputs") list.push(...b.items); }); return list; }, [view]);
  const moved = items.some(i => Object.prototype.hasOwnProperty.call(inputs, i.id) && inputs[i.id] !== i.value);
  const ctx: Context = { scope, inputs, setInput, state, saved, actions, card, writing, saveNested: (path, next) => { const values = waiting.current; waiting.current = null; clearTimeout(timer.current); change.current?.({ ...newest.current, ...(values ? { inputs: values } : {}), nested: { ...newest.current.nested, [path]: next } }); } };
  const only = view.blocks.length === 1 ? view.blocks[0] : undefined;
  if (only?.t === "card" && !view.title) return <Block b={only} path="0" ctx={ctx} />;
  return <section className="iris-card view" aria-label={view.title || "Card"}>
    {(view.title || moved) && <header className="view-head"><div>{view.title && <h3>{fill(view.title, scope)}</h3>}{view.subtitle && <p>{fill(view.subtitle, scope)}</p>}</div>
      {moved && <button type="button" className="viz-switch" aria-label="Reset the values" title="Reset the values" onClick={() => { setInputs({}); waiting.current = {}; keep(); }}><RotateCcw size={14} aria-hidden="true" /></button>}</header>}
    <div className="view-stack"><Blocks blocks={view.blocks} path="" ctx={ctx} /></div>
    {from.length > 0 && <p className="view-source">Live from your {from.length > 1 ? `${from.slice(0, -1).join(", ")} and ${from[from.length - 1]}` : from[0]}</p>}
  </section>;
}
