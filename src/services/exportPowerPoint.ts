import type { StudioFile } from "../types";
import { CHART_COLORS } from "../utils/chartSpec";
import type { DocRun } from "../utils/docBlocks";
import { deckTheme, parseSlides, plainInline } from "../utils/slides";
import { drawSlide, type SlideElement } from "../utils/slideLayout";
import { storedPicture } from "./exportShared";

/** A PowerPoint deck drawn from the same layout as the screen: editable text and tables, native charts, speaker notes. */
const inch = (px: number) => Math.round(px / 96 * 1000) / 1000, points = (px: number) => Math.round(px * 0.75 * 10) / 10, hex = (c: string) => c.replace("#", "");

export async function powerPointFile(file: StudioFile): Promise<Blob> {
  const { default: Pptx } = await import("pptxgenjs");
  const deck = new Pptx(), theme = deckTheme(file.theme), slides = parseSlides(file.content);
  deck.defineLayout({ name: "WIDE", width: inch(1280), height: inch(720) });
  deck.layout = "WIDE"; deck.title = file.title;
  deck.theme = { headFontFace: theme.heading, bodyFontFace: theme.body };
  const fonts = { heading: theme.heading, body: theme.body, mono: "Consolas" };
  type TextProps = import("pptxgenjs").default.TextProps;
  const textOf = (runs: DocRun[], base: Record<string, unknown>): TextProps[] => runs.map(r => "math" in r ? { text: r.math, options: { ...base, italic: true, fontFace: "Cambria Math" } }
    : { text: r.text, options: { ...base, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.strike ? { strike: "sngStrike" as const } : {}), ...(r.code ? { fontFace: "Consolas" } : {}), ...(r.href ? { hyperlink: { url: r.href } } : {}) } });
  for (const [i, source] of slides.entries()) {
    const slide = deck.addSlide(), drawing = drawSlide(source, theme, i, slides.length);
    slide.background = { color: hex(drawing.background) };
    for (const e of drawing.elements) await place(slide, e);
    if (source.notes) slide.addNotes(plainInline(source.notes));
  }
  async function place(slide: ReturnType<typeof deck.addSlide>, e: SlideElement) {
    const at = { x: inch(e.x), y: inch(e.y), w: inch(e.w), h: inch(e.h) };
    if (e.k === "rect") slide.addShape(e.radius ? deck.ShapeType.roundRect : deck.ShapeType.rect, { ...at, fill: { color: hex(e.fill) }, line: { type: "none" }, ...(e.radius ? { rectRadius: inch(e.radius) } : {}) });
    else if (e.k === "text") {
      const props = e.paras.flatMap((p, k): TextProps[] => {
        const base = { fontSize: points(p.size), color: hex(p.color), bold: !!p.bold, fontFace: fonts[e.font] };
        const parts = textOf(p.runs.length ? p.runs : [{ text: " " }], base);
        const para = { ...(p.bullet !== undefined ? { bullet: p.bullet === "dot" ? { indent: 18 } : { type: "number" as const, indent: 22 }, indentLevel: p.level || 0 } : {}), paraSpaceAfter: points(p.gap || 0) };
        parts[0].options = { ...parts[0].options, ...para };
        if (k < e.paras.length - 1) parts[parts.length - 1].options = { ...parts[parts.length - 1].options, breakLine: true };
        return parts.map(part => ({ ...part, options: { ...part.options, ...para } }));
      });
      // PowerPoint measures text a little wider than a browser: give boxes some room so nothing wraps early.
      slide.addText(props, { ...at, w: Math.min(at.w + 0.12, inch(1280) - at.x), margin: 0, align: e.align || "left", valign: e.valign || "top", lineSpacingMultiple: Math.round(e.line / 1.2 * 100) / 100, fit: "shrink", wrap: true });
    } else if (e.k === "table") {
      const line = { type: "solid" as const, pt: 0.75, color: hex(theme.line) }, blank = { type: "none" as const };
      slide.addTable(e.rows.map((row, r) => row.map(cell => ({ text: textOf(cell, { fontSize: points(e.size), color: hex(theme.ink), bold: r === 0, fontFace: fonts.body }), options: { border: [blank, blank, line, blank] as any, valign: "middle" as const, margin: [0, 8, 0, 0] as any } }))),
        { x: at.x, y: at.y, w: at.w, rowH: inch(e.rowHeight), colW: e.rows[0].map(() => at.w / e.rows[0].length) });
    } else if (e.k === "image") {
      const picture = await storedPicture(e.src);
      if (!picture) return;
      const scale = Math.min(e.w / picture.width, e.h / picture.height), w = picture.width * scale, h = picture.height * scale;
      let data = ""; for (let k = 0; k < picture.bytes.length; k += 8192) data += String.fromCharCode(...picture.bytes.subarray(k, k + 8192));
      slide.addImage({ data: `image/${picture.type === "jpg" ? "jpeg" : picture.type};base64,${btoa(data)}`, x: inch(e.x + (e.w - w) / 2), y: inch(e.y + (e.h - h) / 2), w: inch(w), h: inch(h), altText: e.alt });
    } else {
      const { chart } = e, percent = chart.unit === "%", money = /^[$€£¥₹]$/.test(chart.unit), format = percent ? '0.#"%"' : money ? `"${chart.unit}"#,##0.##` : "#,##0.##", muted = hex(theme.muted);
      const kind = chart.type === "pie" ? deck.ChartType.doughnut : chart.type === "line" ? deck.ChartType.line : chart.type === "area" ? deck.ChartType.area : deck.ChartType.bar;
      const colors = CHART_COLORS[theme.dark ? "dark" : "light"].map(hex);
      slide.addChart(kind, chart.series.map(s => ({ name: s.name, labels: chart.labels, values: s.values.map(v => v ?? 0) })), { ...at,
        chartColors: chart.type === "pie" ? colors.slice(0, chart.labels.length) : colors.slice(0, chart.series.length), showTitle: !!chart.title, title: chart.title, titleFontSize: 14, titleColor: hex(theme.ink), titleFontFace: theme.body,
        showLegend: chart.type === "pie" || chart.series.length > 1, legendPos: chart.type === "pie" ? "r" : "t", legendColor: muted, legendFontSize: 12, legendFontFace: theme.body,
        catAxisLabelColor: muted, valAxisLabelColor: muted, catAxisLabelFontSize: 12, valAxisLabelFontSize: 12, catAxisLabelFontFace: theme.body, valAxisLabelFontFace: theme.body, valAxisLabelFormatCode: format, valGridLine: { color: hex(theme.line), size: 0.5 }, catGridLine: { style: "none" }, valAxisLineShow: false,
        barGapWidthPct: 60, lineSize: 2.25, lineDataSymbolSize: 7, holeSize: 60, dataLabelColor: chart.type === "pie" ? "FFFFFF" : hex(theme.ink), dataLabelFontSize: 11, dataLabelFormatCode: chart.type === "pie" ? "0%" : format, showPercent: chart.type === "pie", showValue: chart.type === "bar" && chart.series.length === 1 && chart.labels.length <= 12, dataNoEffects: true } as any);
    }
  }
  // The library lists folders in the archive, which some online viewers refuse. The same file without them opens everywhere.
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await deck.write({ outputType: "arraybuffer" }) as ArrayBuffer), tidy = new JSZip();
  for (const [name, entry] of Object.entries(zip.files)) if (!entry.dir) tidy.file(name, await entry.async("uint8array"), { createFolders: false });
  return tidy.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", compression: "DEFLATE" });
}
