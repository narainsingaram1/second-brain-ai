import type { ChartSpec } from "./chartSpec";
import { docRuns, runText, type DocRun } from "./docBlocks";
import type { DeckTheme, Slide, SlideBlock } from "./slides";

/**
 * Where everything on a slide goes, in pixels on a 1280 × 720 stage. The screen, PowerPoint and PDF all draw this same
 * list, so a deck looks the same wherever it is opened. Text shrinks a little when a slide holds more than usual.
 */
export const STAGE = { width: 1280, height: 720 } as const;
export interface SlidePara { runs: DocRun[]; size: number; color: string; bold?: boolean; bullet?: "dot" | number; level?: number; gap?: number }
interface Box { x: number; y: number; w: number; h: number }
export type SlideElement = Box & (
  | { k: "text"; paras: SlidePara[]; font: "heading" | "body" | "mono"; align?: "left" | "center" | "right"; valign?: "top" | "middle" | "bottom"; line: number }
  | { k: "rect"; fill: string; radius?: number } | { k: "chart"; chart: ChartSpec } | { k: "image"; src: string; alt: string }
  | { k: "table"; rows: DocRun[][][]; size: number; rowHeight: number });
export interface SlideDrawing { background: string; ink: string; elements: SlideElement[] }

const MARGIN = 80, WIDTH = STAGE.width - MARGIN * 2, FOOT = 664;
const runs = (text: string) => docRuns(text);
/** Lines a paragraph wraps to. Rough on purpose, and a touch generous: a little air beats a clipped line. */
const linesOf = (text: string, size: number, width: number, wide = 0.53) => text.split("\n").reduce((n, part) => n + Math.max(1, Math.ceil(part.length * size * wide / width)), 0);
const INDENT = 34;

/** Lays blocks down a column at one scale. Charts and pictures share whatever height the text leaves. */
function column(blocks: SlideBlock[], box: Box, theme: DeckTheme, scale: number): { elements: SlideElement[]; used: number } {
  const elements: SlideElement[] = [], s = (n: number) => Math.round(n * scale), gap = s(22);
  const fixed = (b: SlideBlock): { h: number; draw: (y: number, h: number) => SlideElement[] } | null => {
    const text = (paras: SlidePara[], font: "heading" | "body" | "mono" = "body", line = 1.36, inset = 0) => {
      const h = paras.reduce((n, p) => n + linesOf(runText(p.runs), p.size, box.w - inset * 2 - (p.bullet !== undefined ? INDENT * ((p.level || 0) + 1) : 0), font === "mono" ? 0.6 : 0.5) * p.size * line + (p.gap || 0), 0) + inset * 2;
      return { h, draw: (y: number): SlideElement[] => [...(inset ? [{ k: "rect" as const, x: box.x, y, w: box.w, h, fill: theme.panel, radius: 10 }] : []), { k: "text", x: box.x + inset, y: y + inset, w: box.w - inset * 2, h: h - inset * 2, paras, font, line }] };
    };
    switch (b.t) {
      case "text": return text([{ runs: runs(b.text), size: s(25), color: theme.ink }]);
      case "heading": return text([{ runs: runs(b.text), size: s(27), color: theme.ink, bold: true }]);
      case "list": { let n = 0; return text(b.items.map((item, i): SlidePara => ({ runs: runs(item.text), size: s(item.level ? 22 : 25), color: item.level ? theme.muted : theme.ink, bullet: b.ordered && !item.level ? ++n : "dot", level: item.level, gap: i < b.items.length - 1 ? s(item.level ? 7 : 13) : 0 }))); }
      case "quote": return text([{ runs: runs(b.text), size: s(28), color: theme.ink }, ...(b.by ? [{ runs: runs(b.by), size: s(20), color: theme.muted }] : [])], "heading", 1.4, s(26));
      case "code": return text(b.code.split("\n").map(l => ({ runs: [{ text: l || " " }], size: s(18), color: theme.ink })), "mono", 1.5, s(22));
      case "stats": {
        const w = box.w / b.items.length, value = Math.min(s(64), Math.floor((w - 24) / (Math.max(...b.items.map(i => i.value.length)) * 0.6))), label = s(20);
        const h = value * 1.15 + 10 + Math.max(...b.items.map(i => linesOf(i.label, label, w - 28))) * label * 1.35;
        return { h, draw: y => b.items.flatMap((item, i): SlideElement[] => [
          { k: "text", x: box.x + i * w, y, w: w - 28, h: value * 1.15, paras: [{ runs: [{ text: item.value }], size: value, color: theme.accent, bold: true }], font: "heading", line: 1.1 },
          { k: "text", x: box.x + i * w, y: y + value * 1.15 + 10, w: w - 28, h: h - value * 1.15 - 10, paras: [{ runs: runs(item.label), size: label, color: theme.muted }], font: "body", line: 1.35 }]) };
      }
      case "table": {
        const size = s(b.rows.length > 8 ? 17 : 20), cell = box.w / b.rows[0].length - 24, tall = Math.max(1, ...b.rows.flatMap(r => r.map(c => linesOf(c, size, cell)))), rowHeight = Math.round(size * 1.35 * Math.min(tall, 3) + s(18));
        return { h: rowHeight * b.rows.length, draw: (y, h) => [{ k: "table", x: box.x, y, w: box.w, h, rows: b.rows.map(r => r.map(runs)), size, rowHeight }] };
      }
      default: return null;
    }
  };
  const parts = blocks.map(b => ({ b, part: fixed(b) })), open = parts.filter(p => !p.part).length;
  const taken = parts.reduce((n, p) => n + (p.part?.h || 0), 0) + gap * Math.max(0, blocks.length - 1), each = open ? Math.max(0, (box.h - taken) / open) : 0;
  let y = box.y;
  for (const { b, part } of parts) {
    const h = part?.h ?? each;
    if (part) elements.push(...part.draw(y, h));
    else if (b.t === "chart") elements.push({ k: "chart", x: box.x, y, w: box.w, h, chart: b.chart });
    else if (b.t === "image") elements.push({ k: "image", x: box.x, y, w: box.w, h, src: b.src, alt: b.alt });
    y += h + gap;
  }
  return { elements, used: open && each < 200 * scale ? box.h + 1 : taken };
}
function fit(blocks: SlideBlock[], box: Box, theme: DeckTheme): SlideElement[] {
  // A slide with little on it says it larger, as long as there is still air around it.
  const words = blocks.every(b => b.t === "text" || b.t === "list" || b.t === "heading" || b.t === "table");
  let last: ReturnType<typeof column> | undefined;
  for (const scale of [...(words ? [1.44, 1.3] : []), 1.16, 1.06, 1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52]) {
    last = column(blocks, box, theme, scale);
    if (last.used <= box.h * (scale > 1.16 ? 0.62 : 1)) break;
  }
  return last!.elements;
}

export function drawSlide(slide: Slide, theme: DeckTheme, index: number, total: number): SlideDrawing {
  const elements: SlideElement[] = [], add = (...e: SlideElement[]) => elements.push(...e);
  const heading = (text: string, x: number, y: number, w: number, size: number, color: string, valign: "top" | "bottom" | "middle" = "top"): { element: SlideElement; h: number } => {
    const h = linesOf(text, size, w, 0.52) * size * 1.14;
    return { h, element: { k: "text", x, y: valign === "bottom" ? y - h : y, w, h, paras: [{ runs: runs(text), size, color, bold: true }], font: "heading", line: 1.14, valign } };
  };
  const number = (color: string) => { if (index > 0) add({ k: "text", x: STAGE.width - MARGIN - 80, y: 672, w: 80, h: 24, align: "right", font: "body", line: 1.2, paras: [{ runs: [{ text: String(index + 1) }], size: 16, color }] }); };

  if (slide.layout === "title" || slide.layout === "section") {
    const first = slide.layout === "title", ink = first ? theme.onAccent : theme.ink, size = slide.title.length > 60 ? 60 : first ? 84 : 68;
    const title = heading(slide.title, MARGIN, first ? 470 : 400, WIDTH - 80, size, ink, "bottom");
    add(title.element);
    if (slide.subtitle) add({ k: "text", x: MARGIN, y: first ? 496 : 424, w: 860, h: 120, font: "body", line: 1.4, paras: slide.subtitle.split("\n").map(t => ({ runs: runs(t), size: 28, color: first ? theme.onAccent : theme.muted })) });
    if (!first) number(theme.muted);
    return { background: first ? theme.accent : theme.panel, ink, elements };
  }
  let top = 64;
  if (slide.title) { const title = heading(slide.title, MARGIN, top, WIDTH, slide.title.length > 70 ? 36 : 44, theme.ink); add(title.element); top += title.h + 34; }
  const box: Box = { x: MARGIN, y: top, w: WIDTH, h: FOOT - top - 24 };

  if (slide.layout === "stats") {
    const stats = slide.blocks[0] as Extract<SlideBlock, { t: "stats" }>, rest = slide.blocks.slice(1), perRow = stats.items.length > 4 ? Math.ceil(stats.items.length / 2) : stats.items.length, rows = Math.ceil(stats.items.length / perRow);
    const area = rest.length ? box.h * 0.62 : box.h, w = WIDTH / perRow, h = area / rows, size = Math.min(rows > 1 ? 76 : 112, Math.floor((w - 48) / (Math.max(...stats.items.map(i => i.value.length)) * 0.62)));
    stats.items.forEach((item, i) => {
      const x = MARGIN + (i % perRow) * w, y = top + Math.floor(i / perRow) * h + (rows > 1 ? 0 : (h - size * 1.1 - 90) / 2.6);
      if (i % perRow) add({ k: "rect", x: x - 24, y: y + 8, w: 1.5, h: size * 1.1 + 76, fill: theme.line });
      add({ k: "text", x, y, w: w - 48, h: size * 1.1, font: "heading", line: 1.1, paras: [{ runs: [{ text: item.value }], size, color: theme.accent, bold: true }] },
        { k: "text", x, y: y + size * 1.1 + 12, w: w - 48, h: 90, font: "body", line: 1.35, paras: [{ runs: runs(item.label), size: 24, color: theme.muted }] });
    });
    if (rest.length) add(...fit(rest, { ...box, y: top + area + 12, h: box.h - area - 12 }, theme));
  } else if (slide.layout === "quote") {
    const quote = slide.blocks[0] as Extract<SlideBlock, { t: "quote" }>, size = quote.text.length > 220 ? 36 : quote.text.length > 110 ? 44 : 54, h = linesOf(quote.text, size, 1000, 0.5) * size * 1.3, y = Math.max(top, (STAGE.height - h - 60) / 2);
    add({ k: "text", x: MARGIN, y, w: 1000, h, font: "heading", line: 1.3, paras: [{ runs: runs(quote.text), size, color: theme.ink }] });
    if (quote.by) add({ k: "text", x: MARGIN, y: y + h + 26, w: 1000, h: 40, font: "body", line: 1.3, paras: [{ runs: runs(quote.by), size: 24, color: theme.accent }] });
  } else if (slide.layout === "columns") {
    const w = (WIDTH - 64) / 2;
    add(...fit(slide.blocks, { ...box, w }, theme), ...fit(slide.right, { ...box, x: MARGIN + w + 64, w }, theme));
  } else add(...fit(slide.blocks, box, theme));
  if (total > 1) number(theme.muted);
  return { background: theme.background, ink: theme.ink, elements };
}
