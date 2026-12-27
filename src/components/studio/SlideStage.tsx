import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CHART_COLORS, chartSvg } from "../../utils/chartSpec";
import { deckTheme, type DeckTheme, type Slide } from "../../utils/slides";
import { drawSlide, STAGE, type SlideElement } from "../../utils/slideLayout";
import { Runs, StudioImage } from "./DocumentView";

function Element({ e, theme }: { e: SlideElement; theme: DeckTheme }) {
  const box: React.CSSProperties = { position: "absolute", left: e.x, top: e.y, width: e.w, height: e.h };
  switch (e.k) {
    case "rect": return <div style={{ ...box, background: e.fill, borderRadius: e.radius }} />;
    case "chart": return <div style={box} dangerouslySetInnerHTML={{ __html: chartSvg(e.chart, { ink: theme.ink, muted: theme.muted, line: theme.line, surface: theme.background, colors: CHART_COLORS[theme.dark ? "dark" : "light"], font: `${theme.body}, sans-serif` }, Math.round(e.w), Math.max(120, Math.round(e.h))) }} />;
    case "image": return <div style={{ ...box, display: "grid", placeItems: "center" }}><StudioImage src={e.src} alt={e.alt} className="studio-slide-image" /></div>;
    case "table": return <table style={{ ...box, height: "auto", borderCollapse: "collapse", tableLayout: "fixed", fontSize: e.size, color: theme.ink }}><tbody>{e.rows.map((row, r) => <tr key={r} style={{ height: e.rowHeight, borderBottom: `1.5px solid ${theme.line}` }}>
      {row.map((cell, c) => <td key={c} style={{ fontWeight: r ? 400 : 700, padding: "4px 12px 4px 0", verticalAlign: "middle", lineHeight: 1.3 }}><Runs runs={cell} /></td>)}</tr>)}</tbody></table>;
    case "text": {
      const font = e.font === "mono" ? "Consolas, ui-monospace, Menlo, monospace" : `${e.font === "heading" ? theme.heading : theme.body}, ${theme.heading === "Georgia" && e.font === "heading" ? "serif" : "sans-serif"}`;
      return <div style={{ ...box, display: "flex", flexDirection: "column", justifyContent: e.valign === "bottom" ? "flex-end" : e.valign === "middle" ? "center" : "flex-start", textAlign: e.align, fontFamily: font, lineHeight: e.line, whiteSpace: e.font === "mono" ? "pre-wrap" : undefined }}>
        {e.paras.map((p, i) => <div key={i} style={{ fontSize: p.size, color: p.color, fontWeight: p.bold ? 700 : 400, marginBottom: p.gap, letterSpacing: p.size > 40 ? "-0.015em" : undefined, ...(p.bullet !== undefined ? { paddingLeft: 34 * ((p.level || 0) + 1), position: "relative" } : {}) }}>
          {p.bullet !== undefined && <span aria-hidden="true" style={{ position: "absolute", left: 34 * (p.level || 0), color: theme.accent, fontVariantNumeric: "tabular-nums" }}>{p.bullet === "dot" ? "•" : `${p.bullet}.`}</span>}
          <Runs runs={p.runs} /></div>)}
      </div>;
    }
  }
}

/** One slide drawn at its full size; `SlideStage` scales it to fit. */
export const SlideFace = React.memo(function SlideFace({ slide, theme: name, index, total }: { slide: Slide; theme?: string; index: number; total: number }) {
  const theme = deckTheme(name), drawing = useMemo(() => drawSlide(slide, theme, index, total), [slide, theme, index, total]);
  return <div className="studio-slide-face" style={{ width: STAGE.width, height: STAGE.height, background: drawing.background, color: drawing.ink }}>{drawing.elements.map((e, i) => <Element key={i} e={e} theme={theme} />)}</div>;
}, (a, b) => a.theme === b.theme && a.index === b.index && a.total === b.total && (a.slide === b.slide || JSON.stringify(a.slide) === JSON.stringify(b.slide)));

export function SlideStage({ fit = "width", label, ...face }: { slide: Slide; theme?: string; index: number; total: number; fit?: "width" | "both"; label?: string }) {
  const frame = useRef<HTMLDivElement>(null), [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current!, measure = () => setScale(fit === "both" ? Math.min(element.clientWidth / STAGE.width, element.clientHeight / STAGE.height) : element.clientWidth / STAGE.width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);
  return <div ref={frame} className={`studio-stage fit-${fit}`} style={fit === "width" ? { height: STAGE.height * scale } : undefined} aria-label={label} role={label ? "group" : undefined}>
    <div style={{ width: STAGE.width * scale, height: STAGE.height * scale, overflow: "hidden", flex: "none" }}><div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: STAGE.width, height: STAGE.height }}><SlideFace {...face} /></div></div>
  </div>;
}
