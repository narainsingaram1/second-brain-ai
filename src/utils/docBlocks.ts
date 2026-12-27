import { parseChart, type ChartSpec } from "./chartSpec";
import { inlineRuns, type TextRun } from "./slides";
import { matchBlockMathAtStart, splitInlineMathAndCode } from "./math";

/**
 * A document's Markdown as blocks, with real nested lists, tables and charts. The page on screen, the printed PDF and the
 * Word file are all built from this one reading, so they hold the same things.
 */
export type DocRun = TextRun | { math: string; display: boolean };
export interface DocListItem { runs: DocRun[]; level: number; ordered: boolean; number: number; checked?: boolean }
export type DocBlock = { line: number } & (
  | { t: "heading"; level: 1 | 2 | 3 | 4; runs: DocRun[] } | { t: "text"; runs: DocRun[] } | { t: "list"; items: DocListItem[] }
  | { t: "quote"; blocks: DocBlock[] } | { t: "table"; head: DocRun[][]; rows: DocRun[][][]; align: Array<"left" | "center" | "right"> }
  | { t: "code"; code: string; language: string; open: boolean } | { t: "chart"; chart: ChartSpec } | { t: "diagram"; code: string }
  | { t: "math"; latex: string } | { t: "image"; src: string; alt: string } | { t: "rule" });

export function docRuns(text: string): DocRun[] {
  return splitInlineMathAndCode(text).flatMap((s): DocRun[] => s.type === "math" ? [{ math: s.latex, display: s.display }] : s.type === "code" ? [{ text: s.value, code: true }] : inlineRuns(s.value));
}
export const runText = (runs: DocRun[]) => runs.map(r => "math" in r ? r.math : r.text).join("");
const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const STARTS_BLOCK = /^\s*(?:#{1,6}\s|>|```|\$\$|\\\[|\\begin\{|(?:[-*+]|\d{1,9}[.)])\s|(?:-{3,}|\*{3,}|_{3,})\s*$|!\[[^\]]*\]\([^)\s]+\)\s*$)/;

export function parseDocument(content: string, first = 0): DocBlock[] {
  const lines = content.replace(/\r\n?/g, "\n").split("\n"), blocks: DocBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], text = raw.trim(), line = first + i;
    if (!text) continue;
    const fence = /^(`{3,})\s*([^\s`]*)/.exec(text);
    if (fence) {
      const body: string[] = [];
      let open = true;
      for (i++; i < lines.length; i++) { if (lines[i].trim() === fence[1]) { open = false; break; } body.push(lines[i]); }
      const code = body.join("\n"), language = fence[2].toLowerCase(), chart = language === "chart" ? parseChart(code) : null;
      if (chart) blocks.push({ t: "chart", chart, line });
      else if (language === "chart" && open) continue; // Still being written.
      else if (language === "mermaid" && !open) blocks.push({ t: "diagram", code, line });
      else blocks.push({ t: "code", code, language, open, line });
      continue;
    }
    const oneLine = matchBlockMathAtStart(text);
    if (oneLine) { blocks.push({ t: "math", latex: oneLine.latex, line }); continue; }
    const env = /^\\begin\{([a-zA-Z]+\*?)\}/.exec(text), closing = text.startsWith("$$") ? "$$" : text.startsWith("\\[") ? "\\]" : env ? `\\end{${env[1]}}` : "";
    if (closing) {
      const body = [env ? text : text.slice(2)];
      for (i++; i < lines.length; i++) { const l = lines[i].trim(); if (l.endsWith(closing)) { body.push(env ? l : l.slice(0, -2)); break; } body.push(l); }
      blocks.push({ t: "math", latex: body.join("\n").trim(), line });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(text);
    if (heading) { blocks.push({ t: "heading", level: Math.min(4, heading[1].length) as 1, runs: docRuns(heading[2]), line }); continue; }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(text)) { blocks.push({ t: "rule", line }); continue; }
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(text);
    if (image) { blocks.push({ t: "image", alt: image[1], src: image[2], line }); continue; }
    if (text.startsWith(">")) {
      const inner: string[] = [];
      for (; i < lines.length && lines[i].trim().startsWith(">"); i++) inner.push(lines[i].trim().replace(/^>\s?/, ""));
      i--;
      blocks.push({ t: "quote", blocks: parseDocument(inner.join("\n"), line), line });
      continue;
    }
    const separator = (lines[i + 1] || "").trim();
    if (text.includes("|") && separator.includes("-") && /^\|?(?:\s*:?-{2,}:?\s*\|)*\s*:?-{2,}:?\s*\|?$/.test(separator) && cells(text).length === cells(separator).length) {
      const head = cells(text), align = cells(separator).map(c => c.startsWith(":") && c.endsWith(":") ? "center" as const : c.endsWith(":") ? "right" as const : "left" as const), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ t: "table", head: head.map(docRuns), rows: rows.map(r => head.map((_, c) => docRuns(r[c] || ""))), align, line });
      continue;
    }
    if (ITEM.test(raw)) {
      const items: DocListItem[] = [], indents: number[] = [], counts: number[] = [];
      for (; i < lines.length; i++) {
        const m = ITEM.exec(lines[i]);
        if (!m) {
          // An indented line continues its item; a blank line between items doesn't end the list.
          if (!lines[i].trim()) { const next = lines[i + 1]; if (next !== undefined && ITEM.test(next)) continue; break; }
          if (/^\s{2,}\S/.test(lines[i]) && !STARTS_BLOCK.test(lines[i])) { items[items.length - 1].runs.push({ text: " " }, ...docRuns(lines[i].trim())); continue; }
          break;
        }
        const indent = m[1].replace(/\t/g, "    ").length;
        while (indents.length && indent < indents[indents.length - 1]) { indents.pop(); counts.pop(); }
        if (!indents.length || indent > indents[indents.length - 1]) { indents.push(indent); counts.push(0); }
        const level = Math.min(indents.length - 1, 5), ordered = m[2] !== undefined;
        counts[level] = ordered ? counts[level] ? counts[level] + 1 : Number(m[2]) : 0;
        items.push({ runs: docRuns(m[4]), level, ordered, number: counts[level], ...(m[3] !== undefined ? { checked: m[3] !== " " } : {}) });
      }
      i--;
      blocks.push({ t: "list", items, line });
      continue;
    }
    // A paragraph runs until a blank line or another kind of block; a line break inside it is kept.
    const runs = docRuns(text);
    while (i + 1 < lines.length && lines[i + 1].trim() && !STARTS_BLOCK.test(lines[i + 1]) && !(lines[i + 1].includes("|") && /-{2,}/.test(lines[i + 2] || ""))) runs.push({ text: "\n" }, ...docRuns(lines[++i].trim()));
    blocks.push({ t: "text", runs, line });
  }
  return blocks;
}
/** The document's own headings, for finding your way in a long one. */
export const documentOutline = (blocks: DocBlock[]) => blocks.flatMap((b, index) => b.t === "heading" && b.level <= 3 ? [{ index, level: b.level, text: runText(b.runs) }] : []);
