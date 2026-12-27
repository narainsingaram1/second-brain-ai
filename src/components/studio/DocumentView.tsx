import React, { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { CHART_LOOKS, chartNumber, chartSvg, type ChartSpec } from "../../utils/chartSpec";
import { parseDocument, type DocBlock, type DocListItem, type DocRun } from "../../utils/docBlocks";
import { splitWithReferences } from "./references";
import { cachedImageUrl, isImageRef, resolveImageUrl } from "../../services/noteImageStore";
import { MermaidDiagram } from "../academic/StudyDiagram";
import { HighlightedCode } from "../HighlightedCode";
import { MathFormula } from "../MathFormula";
import type { BrainState } from "../../types";

export const useDark = () => {
  const read = () => typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const [dark, setDark] = useState(read);
  useEffect(() => { const o = new MutationObserver(() => setDark(read())); o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] }); return () => o.disconnect(); }, []);
  return dark;
};

/** Text with its formatting. Links open outside; a citation shows the record's title. */
export function Runs({ runs, state }: { runs: DocRun[]; state?: BrainState | null }) {
  return <>{runs.map((r, i) => {
    if ("math" in r) return <MathFormula key={i} latex={r.math} display={r.display} />;
    if (r.code) return <code key={i}>{r.text}</code>;
    let node: React.ReactNode = r.href ? r.text : splitWithReferences(r.text, state);
    if (r.strike) node = <del>{node}</del>;
    if (r.italic) node = <em>{node}</em>;
    if (r.bold) node = <strong>{node}</strong>;
    return r.href ? <a key={i} href={r.href} target="_blank" rel="noreferrer">{node}</a> : <React.Fragment key={i}>{node}</React.Fragment>;
  })}</>;
}

/** A chart, with its numbers a click away for anyone who can't read them off the picture. */
export function ChartFigure({ chart, light = false, plain = false }: { chart: ChartSpec; light?: boolean; plain?: boolean }) {
  const dark = useDark() && !light, svg = useMemo(() => chartSvg(chart, CHART_LOOKS[dark ? "dark" : "light"], 720, 380), [chart, dark]);
  return <figure className="studio-chart">
    <div dangerouslySetInnerHTML={{ __html: svg }} />
    {!plain && <details><summary>Show the numbers</summary><div className="studio-table"><table>
      <thead><tr><th />{chart.series.map((s, i) => <th key={i} className="is-right">{s.name}</th>)}</tr></thead>
      <tbody>{chart.labels.map((label, i) => <tr key={i}><td>{label}</td>{chart.series.map((s, k) => <td key={k} className="is-right">{s.values[i] === null ? "–" : chartNumber(s.values[i]!, chart.unit)}</td>)}</tr>)}</tbody>
    </table></div></details>}
  </figure>;
}

/** One of the user's stored images. A picture from the web is named, never fetched: a file must not call out to a server. */
export function StudioImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const ref = isImageRef(src), [url, setUrl] = useState(() => ref ? cachedImageUrl(src) : undefined), [missing, setMissing] = useState(!ref);
  useEffect(() => {
    if (!ref) { setMissing(true); return; }
    let live = true;
    setMissing(false);
    resolveImageUrl(src).then(u => live && setUrl(u), () => live && setMissing(true));
    return () => { live = false; };
  }, [src, ref]);
  if (missing) return <span className="studio-image-missing">{ref ? "This picture isn't on this device." : "Pictures from the web aren't loaded in files."}{alt ? ` (${alt})` : ""}</span>;
  return url ? <img src={url} alt={alt} className={className} /> : <span className="studio-image-missing" aria-busy="true">Loading picture</span>;
}

function List({ items, state }: { items: DocListItem[]; state?: BrainState | null }) {
  // Items carry a level; nest them back into real lists so screen readers and copying see the structure.
  const build = (from: number, level: number): { node: React.ReactNode; next: number } => {
    const rows: React.ReactNode[] = [], start = items[from];
    let i = from;
    while (i < items.length && items[i].level >= level) {
      if (items[i].level === level && items[i].ordered !== start.ordered) break;
      const item = items[i], children: React.ReactNode[] = [];
      i++;
      while (i < items.length && items[i].level > level) { const inner = build(i, items[i].level); children.push(<React.Fragment key={i}>{inner.node}</React.Fragment>); i = inner.next; }
      rows.push(<li key={i} className={item.checked === undefined ? undefined : "is-check"}>
        {item.checked !== undefined && <span className={`studio-check ${item.checked ? "is-done" : ""}`} role="img" aria-label={item.checked ? "Done" : "Not done"}>{item.checked && <Check size={11} strokeWidth={3} />}</span>}
        <span><Runs runs={item.runs} state={state} /></span>{children}</li>);
    }
    return { node: start.ordered ? <ol start={start.number}>{rows}</ol> : <ul>{rows}</ul>, next: i };
  };
  const out: React.ReactNode[] = [];
  for (let i = 0; i < items.length;) { const { node, next } = build(i, items[i].level); out.push(<React.Fragment key={i}>{node}</React.Fragment>); i = Math.max(next, i + 1); }
  return <>{out}</>;
}

const Block = React.memo(function Block({ block: b, index, state, print }: { block: DocBlock; index: number; state?: BrainState | null; print?: boolean }): React.ReactElement | null {
  switch (b.t) {
    case "heading": { const Tag = `h${b.level}` as "h1"; return <Tag data-block={index}><Runs runs={b.runs} state={state} /></Tag>; }
    case "text": return <p><Runs runs={b.runs} state={state} /></p>;
    case "list": return <List items={b.items} state={state} />;
    case "quote": return <blockquote>{b.blocks.map((inner, i) => <Block key={i} block={inner} index={-1} state={state} print={print} />)}</blockquote>;
    case "table": return <div className="studio-table"><table>
      <thead><tr>{b.head.map((cell, i) => <th key={i} style={{ textAlign: b.align[i] }}><Runs runs={cell} state={state} /></th>)}</tr></thead>
      <tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} style={{ textAlign: b.align[i] }}><Runs runs={cell} state={state} /></td>)}</tr>)}</tbody>
    </table></div>;
    case "code": return <pre className="code-surface studio-code-block"><HighlightedCode code={b.code} language={b.language} /></pre>;
    case "chart": return <ChartFigure chart={b.chart} light={print} plain={print} />;
    case "diagram": return <figure className="studio-diagram"><MermaidDiagram code={b.code} /></figure>;
    case "math": return <MathFormula latex={b.latex} display />;
    case "image": return <figure><StudioImage src={b.src} alt={b.alt} />{b.alt && <figcaption>{b.alt}</figcaption>}</figure>;
    case "rule": return <hr />;
  }
}, (a, b) => a.index === b.index && a.state === b.state && a.print === b.print && (a.block === b.block || JSON.stringify(a.block) === JSON.stringify(b.block)));

/** A document as a page to read: also what is printed to PDF. */
export function DocumentView({ content, state, print, writing }: { content: string; state?: BrainState | null; print?: boolean; writing?: boolean }) {
  const blocks = useMemo(() => parseDocument(content), [content]);
  return <div className={`studio-doc ${writing ? "is-writing" : ""}`}>{blocks.map((block, i) => <Block key={i} block={block} index={i} state={state} print={print} />)}</div>;
}
