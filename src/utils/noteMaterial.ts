import { hideNoteImages } from "./noteImages";

/** The most note text sent for one request about one note; longer notes are sampled evenly from start to end. */
const NOTE_BUDGET = 60_000;
/** Fewer words than this can't support good questions. */
export const MIN_NOTE_WORDS = 25;
export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Text cut to `max` characters by taking even pieces from start to end, so no part of it is always left out. */
export function sampleText(text: string, max: number): string {
  if (text.length <= max) return text;
  const pieces = Math.max(1, Math.min(12, Math.floor(max / 1500))), size = Math.floor(max / pieces), step = pieces > 1 ? (text.length - size) / (pieces - 1) : 0;
  return Array.from({ length: pieces }, (_, i) => text.slice(Math.round(i * step), Math.round(i * step) + size)).join("\n[…]\n");
}

/** Everything a note offers to learn from: its text, plus the recording's transcript when the text alone is thin. */
export function noteText(content: string, transcript = ""): string {
  const text = hideNoteImages(content).replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    // Older notes are stored as HTML. In Markdown notes, <...> is content (vector<int>), so it stays.
    .replace(/^\s*<[a-z][^>]*>[\s\S]*$/i, (html) => html.replace(/<[^>]+>/g, " ")).trim();
  return wordCount(text) < 200 && transcript.trim() ? `${text}\n\nTranscript:\n${transcript.trim()}`.trim() : text;
}
export const noteMaterial = (content: string, transcript = "") => sampleText(noteText(content, transcript), NOTE_BUDGET);
/** Links to other records as just their names. */
export const linksAsNames = (text: string) => text.replace(/\[\[(?:[a-z_]+:[^|\]]+\|)?([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a).replace(/@\[([^\]\n]+)\]\(synapse:[^\s)]+\)/g, "$1");
