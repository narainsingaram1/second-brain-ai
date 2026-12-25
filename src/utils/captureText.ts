import type { KnowledgeItem, NoteSource } from "../types";
import { getLocalDateString } from "./habitStreaks";

/**
 * Turns what was read from a page, PDF or file into a note. Pure, so the app, the assistant and the tests share it.
 */

/** The most text one captured note keeps (about 35,000 words). */
export const MAX_CAPTURE = 200_000;

/** Links in a page are compared without their fragment, tracking parameters, "www." or trailing slash. */
export function sourceKey(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|ref$|ref_src$|mc_)/i.test(k)) u.searchParams.delete(k);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch { return raw.trim(); }
}
export const siteOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

/** The note already holding this page, if the user saved it before. Saved selections don't count: they hold only a part. */
export function noteFromSource(notes: KnowledgeItem[], url: string): KnowledgeItem | undefined {
  const key = sourceKey(url);
  return notes.find((n) => n.source?.url && n.source.kind !== "selection" && sourceKey(n.source.url) === key);
}

/** The first link in what the user typed, and the words around it (their own comment). */
export function linkIn(text: string): { url: string; comment: string } | null {
  const match = text.match(/https?:\/\/[^\s<>"]+/i);
  if (!match) return null;
  let url = match[0].replace(/[.,;:!?'"]+$/, "");
  // A closing bracket belongs to the sentence unless the link opened it (Wikipedia links do).
  while (/[)\]]$/.test(url) && (url.match(/[([]/g) || []).length < (url.match(/[)\]]/g) || []).length) url = url.slice(0, -1);
  try { new URL(url); } catch { return null; }
  const comment = text.replace(url, " ").replace(/[ \t]+/g, " ").replace(/[([<]\s*[)\]>]/g, "").replace(/ +([.,;:!?])/g, "$1").trim();
  return { url, comment: /[\p{L}\p{N}]/u.test(comment) ? comment : "" };
}

/** Page text with one line per block, as Markdown: blocks become paragraphs, and stray "<" can't turn into HTML. */
export function pageMarkdown(text: string): string {
  let fenced = false;
  const out: string[] = [];
  const kind = (line: string) => (/^\s*([-*]|\d+\.) /.test(line) ? "list" : /^\s*\|/.test(line) ? "table" : /^\s*>/.test(line) ? "quote" : "text");
  for (const line of text.replace(/\r/g, "").split("\n")) {
    if (/^\s*```/.test(line)) { if (!fenced && out.length && out[out.length - 1]) out.push(""); fenced = !fenced; out.push(line); if (!fenced) out.push(""); continue; }
    if (fenced) { out.push(line); continue; }
    if (!line.trim()) { if (out.length && out[out.length - 1]) out.push(""); continue; }
    if (/^\s*[-*]\s*$/.test(line)) continue; // An empty bullet.
    const before = out[out.length - 1];
    if (before && !(kind(before) === kind(line) && kind(line) !== "text")) out.push("");
    out.push(line.replace(/(`[^`]*`)|\\?<(?=[a-z/!?])/gi, (_whole, code) => code || "\\<"));
  }
  if (fenced) out.push("```");
  return out.join("\n").trim();
}

/**
 * Leaves out the menus a downloaded page often has around its text: a long run of short scraps before the first real
 * paragraph or after the last one. A few short lines are kept, since they can be a subtitle, a byline or key points.
 */
export function withoutMenus(markdown: string, menu = 8): string {
  const blocks: string[] = [];
  let fence = false;
  for (const part of markdown.split("\n\n")) { // A code block's own blank lines don't split it.
    if (fence) blocks[blocks.length - 1] += `\n\n${part}`; else blocks.push(part);
    if ((part.match(/^\s*```/gm) || []).length % 2) fence = !fence;
  }
  const kept = blocks.filter((b) => !/^\[?\s*edit\s*\]?$/i.test(b));
  const real = (b: string) => b.startsWith("```") || b.startsWith("|") || b.split("\n").some((l) => l.length >= 90 || (l.length >= 45 && /[.!?:]["”')\]]*$/.test(l)));
  const first = kept.findIndex(real), last = kept.findLastIndex(real);
  if (first < 0) return markdown;
  const scraps = (list: string[]) => list.reduce((n, b) => n + b.split("\n").length, 0);
  const start = scraps(kept.slice(0, first)) < menu ? 0 : first - (/^#/.test(kept[first - 1] || "") ? 1 : 0);
  const end = scraps(kept.slice(last + 1)) < menu ? kept.length : last + 1;
  return kept.slice(start, end).join("\n\n");
}

/** The likeliest title among a PDF's first lines: not a notice, an author's address or a stray number. */
export const pdfTitle = (markdown: string): string => markdown.split("\n\n").slice(0, 8).map((b) => b.replace(/^#+\s*/, "").trim())
  .find((b) => b.length >= 8 && b.length <= 160 && /\s/.test(b) && !/[@\n]|https?:|^arxiv|[.;,]$/i.test(b) && /\p{L}{3}/u.test(b)) || "";

/** PDF text as paragraphs: page headings go, and lines broken at the page's width are joined back together. */
export function pdfMarkdown(text: string): string {
  const lines = text.replace(/^## Page \d+\s*$/gm, "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+/g, " ").trim());
  const lengths = lines.filter(Boolean).map((l) => l.length).sort((a, b) => a - b);
  const full = lengths[Math.floor(lengths.length * 0.75)] || 80;
  const paragraphs: string[] = [];
  let current = "", last = "", gap = false;
  const flush = () => { if (current) paragraphs.push(current); current = ""; };
  for (const line of lines) {
    if (!line) { gap = true; continue; }
    if (/^\d{1,4}$/.test(line)) continue; // A page number on its own line.
    const bullet = /^[•▪◦‣–-]\s+\S/.test(line);
    // A sentence that runs over a page break continues; anything else after a gap or a short last line is a new block.
    const ended = /[.!?:;”"]$/.test(last), continues = /^[a-z(]/.test(line) && !ended;
    const isNew = !current || bullet || (gap ? !continues : last.length < full * 0.7 && !continues);
    if (isNew) { flush(); current = bullet ? line.replace(/^[•▪◦‣–-]\s+/, "- ") : line; }
    else current = /[a-z]-$/.test(current) && /^[a-z]/.test(line) ? current.slice(0, -1) + line : `${current} ${line}`;
    last = line; gap = false;
  }
  flush();
  return pageMarkdown(paragraphs.join("\n"));
}

export interface Captured {
  title: string;
  /** Markdown. */
  text: string;
  kind: NoteSource["kind"];
  url?: string;
  /** The file's name, when it came from one. */
  file?: string;
  /** The page was longer than a note keeps, or only partly readable. */
  truncated?: boolean;
}

/** The note for something captured: the user's own words first, then where it came from, then what it says. */
export function captureNote(captured: Captured, options: { id: string; comment?: string; title?: string; folderId?: string | null; domain?: string; tags?: string[]; now?: Date }): KnowledgeItem {
  const now = options.now || new Date(), today = getLocalDateString(now), at = now.toISOString();
  const site = captured.url ? siteOf(captured.url) : "";
  const title = (options.title || captured.title || captured.file || site || "Saved page").replace(/\s+/g, " ").trim().slice(0, 200);
  const cut = captured.text.length > MAX_CAPTURE;
  const text = cut ? `${captured.text.slice(0, MAX_CAPTURE).replace(/\s+\S*$/, "")}…` : captured.text;
  const from = captured.url ? `[${site || "Original"}](${captured.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : captured.file || "";
  const body = captured.kind === "selection" ? text.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n") : text;
  const comment = options.comment?.trim();
  const content = [comment, from && `Saved from ${from}`, body].filter(Boolean).join("\n\n");
  return {
    id: options.id, title, subject: title, content,
    summary: (comment || text).replace(/[#>*`|\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 180),
    folderId: options.folderId || null, tags: options.tags || [], status: "Draft", startDate: today, endDate: today, ...(options.domain ? { domain: options.domain } : {}),
    createdAt: at, updatedAt: at,
    source: { kind: captured.kind, ...(captured.url ? { url: captured.url } : {}), ...(captured.file ? { file: captured.file } : {}), capturedAt: at, ...(cut || captured.truncated ? { truncated: true } : {}) },
  };
}
