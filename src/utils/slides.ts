import { parseChart, type ChartSpec } from "./chartSpec";

/**
 * A slide deck as Markdown: slides are separated by a line of `---`. What a slide holds decides how it is laid out, so
 * the model writes content and never positions anything. The same parse feeds the screen, PowerPoint and PDF.
 */
export interface SlideItem { text: string; level: number }
export type SlideBlock =
  | { t: "text"; text: string } | { t: "heading"; text: string } | { t: "list"; ordered: boolean; items: SlideItem[] }
  | { t: "table"; rows: string[][] } | { t: "chart"; chart: ChartSpec } | { t: "code"; code: string; language: string }
  | { t: "image"; src: string; alt: string } | { t: "stats"; items: Array<{ value: string; label: string }> } | { t: "quote"; text: string; by: string };
export type SlideLayout = "title" | "section" | "content" | "columns" | "stats" | "quote" | "visual";
export interface Slide { layout: SlideLayout; title: string; subtitle: string; blocks: SlideBlock[]; right: SlideBlock[]; notes: string }

export interface DeckTheme { name: string; background: string; ink: string; muted: string; accent: string; onAccent: string; line: string; panel: string; heading: string; body: string; dark: boolean }
export const DECK_THEMES: Record<string, DeckTheme> = {
  paper: { name: "Paper", background: "#FBFAF7", ink: "#1D1B18", muted: "#6B665E", accent: "#1F5F4A", onAccent: "#FFFFFF", line: "#DDD8CE", panel: "#F1EEE7", heading: "Georgia", body: "Calibri", dark: false },
  plain: { name: "Plain", background: "#FFFFFF", ink: "#16181D", muted: "#5F6673", accent: "#1C5BD9", onAccent: "#FFFFFF", line: "#DEE2E9", panel: "#F3F5F9", heading: "Arial", body: "Arial", dark: false },
  night: { name: "Night", background: "#14171C", ink: "#F2F3F5", muted: "#A3A9B5", accent: "#F2B84B", onAccent: "#1A1710", line: "#333944", panel: "#1F242C", heading: "Arial", body: "Arial", dark: true },
  brick: { name: "Brick", background: "#FFF8F3", ink: "#2B1A14", muted: "#7A6156", accent: "#B3401F", onAccent: "#FFFFFF", line: "#EBD9CE", panel: "#F9EBE1", heading: "Trebuchet MS", body: "Trebuchet MS", dark: false },
};
export const deckTheme = (name?: string): DeckTheme => DECK_THEMES[name || ""] || DECK_THEMES.paper;

const STAT = /^\*\*([^*]{1,14})\*\*\s*[:–—-]?\s+(.{1,90})$/;
const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
function parseBlocks(lines: string[]): SlideBlock[] {
  const blocks: SlideBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], trimmed = line.trim();
    if (!trimmed) continue;
    const fence = /^```\s*([\w+#-]*)/.exec(trimmed);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i]);
      const code = body.join("\n"), chart = fence[1].toLowerCase() === "chart" ? parseChart(code) : null;
      // A chart still being written is left out until it can be drawn.
      if (chart) blocks.push({ t: "chart", chart }); else if (fence[1].toLowerCase() !== "chart") blocks.push({ t: "code", code, language: fence[1] });
      continue;
    }
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (image) { blocks.push({ t: "image", alt: image[1], src: image[2] }); continue; }
    if (trimmed.startsWith("|") && /^\|?\s*:?-{2,}/.test((lines[i + 1] || "").trim())) {
      const rows = [cells(trimmed)];
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ t: "table", rows: rows.map(r => rows[0].map((_, c) => r[c] || "")) });
      continue;
    }
    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i].trim().startsWith(">"); i++) quote.push(lines[i].trim().replace(/^>\s?/, ""));
      i--;
      const by = quote.length > 1 && /^\s*(?:[—–]|--?)\s*\S/.test(quote[quote.length - 1]) ? quote.pop()!.replace(/^\s*(?:[—–]|--?)\s*/, "") : "";
      blocks.push({ t: "quote", text: quote.filter(Boolean).join(" "), by });
      continue;
    }
    const item = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      const last = blocks[blocks.length - 1], level = Math.min(2, Math.floor(item[1].replace(/\t/g, "  ").length / 2)), ordered = item[2] !== undefined;
      if (last?.t === "list" && (level > 0 || last.ordered === ordered)) last.items.push({ text: item[3], level }); else blocks.push({ t: "list", ordered, items: [{ text: item[3], level }] });
      continue;
    }
    const stat = STAT.exec(trimmed);
    if (stat) { const last = blocks[blocks.length - 1], entry = { value: stat[1], label: stat[2] }; if (last?.t === "stats") last.items.push(entry); else blocks.push({ t: "stats", items: [entry] }); continue; }
    const heading = /^#{2,4}\s+(.*)$/.exec(trimmed);
    if (heading) { blocks.push({ t: "heading", text: heading[1] }); continue; }
    const last = blocks[blocks.length - 1];
    if (last?.t === "text" && lines[i - 1]?.trim()) last.text += ` ${trimmed}`; else blocks.push({ t: "text", text: trimmed });
  }
  return blocks;
}

function parseSlide(source: string, index: number): Slide {
  const lines = source.split("\n"), at = lines.findIndex(l => /^\s*(?:speaker )?notes?:/i.test(l));
  const notes = at < 0 ? "" : lines.slice(at).join("\n").replace(/^\s*(?:speaker )?notes?:\s*/i, "").trim();
  const body = at < 0 ? lines : lines.slice(0, at), first = body.findIndex(l => l.trim()), heading = first < 0 ? null : /^#{1,3}\s+(.*)$/.exec(body[first].trim());
  const rest = heading ? body.slice(first + 1) : body, split = rest.findIndex(l => /^\s*\|\|\|\s*$/.test(l));
  let blocks = parseBlocks(split < 0 ? rest : rest.slice(0, split));
  const right = split < 0 ? [] : parseBlocks(rest.slice(split + 1)), title = heading?.[1].trim() || "", only = blocks[0];
  let layout: SlideLayout = "content", subtitle = "";
  const plain = blocks.every(b => b.t === "text") && blocks.length <= 2;
  if (right.length) layout = "columns";
  else if (title && plain && (index === 0 || blocks.length <= 1 && (blocks[0]?.t !== "text" || blocks[0].text.length < 120))) { layout = index === 0 ? "title" : "section"; subtitle = blocks.map(b => (b as { text: string }).text).join("\n"); blocks = []; }
  else if (blocks.length === 1 && only.t === "quote") layout = "quote";
  else if (only?.t === "stats" && only.items.length > 1 && blocks.length <= 2) layout = "stats";
  else if (blocks.some(b => b.t === "chart" || b.t === "image") && blocks.length <= 2) layout = "visual";
  return { layout, title, subtitle, blocks, right, notes };
}

/** Splits on `---` lines, ignoring any inside a code or chart block. */
export function slideSources(content: string): string[] {
  const out: string[] = [];
  let current: string[] = [], fenced = false;
  for (const line of content.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && /^\s*-{3,}\s*$/.test(line)) { out.push(current.join("\n")); current = []; } else current.push(line);
  }
  out.push(current.join("\n"));
  return out.filter(s => s.trim());
}
export const parseSlides = (content: string): Slide[] => slideSources(content).map(parseSlide);

export interface TextRun { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; href?: string }
/** Bold, italic, code, strikethrough and links in a line of Markdown, as plain runs. */
export function inlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = [], pattern = /`([^`]+)`|\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|__(.+?)__|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)|~~(.+?)~~|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g;
  let at = 0;
  const push = (run: TextRun) => { if (run.text) runs.push(run); };
  for (const m of text.matchAll(pattern)) {
    push({ text: text.slice(at, m.index) });
    if (m[1] !== undefined) push({ text: m[1], code: true });
    else if (m[2] !== undefined) push({ text: m[2], bold: true, italic: true });
    else if (m[8] !== undefined) push({ text: m[8], href: m[9] });
    else {
      const [inner, style] = m[3] ?? m[4] ? [m[3] ?? m[4], { bold: true }] : m[5] ?? m[6] ? [m[5] ?? m[6], { italic: true }] : [m[7], { strike: true }];
      inlineRuns(inner).forEach(run => push({ ...run, ...style }));
    }
    at = m.index + m[0].length;
  }
  push({ text: text.slice(at) });
  return runs.map(r => r.code ? r : { ...r, text: r.text.replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, "$1") });
}
export const plainInline = (text: string) => inlineRuns(text).map(r => r.text).join("");
