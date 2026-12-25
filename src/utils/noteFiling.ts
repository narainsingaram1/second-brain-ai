import type { BrainState, KnowledgeItem, NoteFiling } from "../types";
import { bm25, tokenize } from "../services/brainRetrieval";
import { folderPath } from "./noteFolders";
import { hideNoteImages } from "./noteImages";
import { stripNoteFormatting } from "./noteFormat";

/** Notes that file themselves: which notes need it, a first guess from the user's own filing, and applying or undoing it. */
const MIN_WORDS = 20, RECENT_DAYS = 3;
/** How long a note has to sit still first, so nothing moves under someone still writing. */
export const SETTLE_MS = 90_000;

/** Notes open in an editor right now. They are filed once they are closed. */
const open = new Map<string, number>();
export function markNoteOpen(id: string): () => void {
  open.set(id, (open.get(id) || 0) + 1);
  return () => { const n = (open.get(id) || 1) - 1; if (n > 0) open.set(id, n); else open.delete(id); };
}
export const isNoteOpen = (id: string) => open.has(id);

export function filingText(note: Pick<KnowledgeItem, "content" | "summary" | "transcript">, max = 6000): string {
  const content = hideNoteImages(note.content || note.summary || "").replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  const text = stripNoteFormatting(/^\s*<[a-z]/i.test(content) ? content.replace(/<[^>]+>/g, " ") : content).trim();
  return (text.split(/\s+/).length < 60 && note.transcript ? `${text}\n${note.transcript}` : text).slice(0, max);
}
const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
export const folderExists = (state: BrainState, id?: string | null) => !!id && (state.noteFolders || []).some((f) => f.id === id);

/** The next note to file: new, with something in it, in no folder, and not being worked on. */
export function noteToFile(state: BrainState, now = Date.now(), tried: ReadonlySet<string> = new Set()): KnowledgeItem | undefined {
  return state.knowledgeItems.find((n) => !n.filing && !n.synthesis && !folderExists(state, n.folderId) && !tried.has(n.id) && !isNoteOpen(n.id)
    && now - Date.parse(n.createdAt || "") < RECENT_DAYS * 86_400_000 && (n.source ? true : now - Date.parse(n.updatedAt || n.createdAt || "") > SETTLE_MS)
    && wordCount(filingText(n)) >= MIN_WORDS);
}

/** How alike two notes' words are, 0 to 1. High means one repeats the other. */
export function overlapOf(a: string, b: string): number {
  const shingles = (s: string) => { const w = tokenize(s), set = new Set<string>(); for (let i = 0; i + 3 <= w.length; i++) set.add(w.slice(i, i + 3).join(" ")); return set; };
  const x = shingles(a), y = shingles(b);
  if (x.size < 8 || y.size < 8) return 0;
  let common = 0;
  for (const s of x) if (y.has(s)) common++;
  return common / Math.min(x.size, y.size);
}

export interface Neighbor { note: KnowledgeItem; score: number }
/** The user's notes most like this one, by words. Scores are relative to the best. */
export function neighborsOf(state: BrainState, note: KnowledgeItem, limit = 12): Neighbor[] {
  const others = state.knowledgeItems.filter((n) => n.id !== note.id && !n.synthesis);
  if (!others.length) return [];
  const title = note.title || note.subject || "", text = filingText(note, 3000);
  const scores = bm25(others.map((n) => tokenize(`${n.title || n.subject} ${(n.tags || []).join(" ")} ${filingText(n, 3000)}`)), [...tokenize(title), ...tokenize(text)]);
  const best = Math.max(...scores);
  return best <= 0 ? [] : others.map((n, i) => ({ note: n, score: scores[i] / best })).filter((x) => x.score > 0.15).sort((a, b) => b.score - a.score).slice(0, limit);
}
/** Without AI: the folder and tags its closest neighbors share, when they agree. */
export function guessFiling(state: BrainState, note: KnowledgeItem): NoteFiling {
  const near = neighborsOf(state, note, 8), votes = new Map<string, number>(), tags = new Map<string, number>();
  for (const { note: n, score } of near) {
    if (folderExists(state, n.folderId)) votes.set(n.folderId!, (votes.get(n.folderId!) || 0) + score);
    for (const t of n.tags || []) tags.set(t, (tags.get(t) || 0) + score);
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]), total = ranked.reduce((n, [, v]) => n + v, 0);
  const text = filingText(note), repeats = near.find((x) => overlapOf(text, filingText(x.note)) > 0.6);
  return { at: new Date().toISOString(), status: "suggested", ...(ranked[0] && ranked[0][1] >= 1.2 && ranked[0][1] / total >= 0.6 ? { folderId: ranked[0][0] } : {}),
    tags: [...tags].filter(([, v]) => v >= 1.5).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t),
    related: repeats ? [{ id: repeats.note.id, kind: "repeats", why: "Most of this is already in that note." }] : [] };
}

export const hasSuggestion = (f: NoteFiling) => !!f.folderId || !!f.newFolder || f.tags.length > 0;
/** Puts the folder and tags on a note. A folder the user chose meanwhile stays, and tags are only ever added. */
export function applyFiling(state: BrainState, id: string, filing: NoteFiling): BrainState {
  return { ...state, knowledgeItems: state.knowledgeItems.map((n) => (n.id !== id ? n
    : { ...n, folderId: folderExists(state, n.folderId) ? n.folderId : folderExists(state, filing.folderId) ? filing.folderId : null, tags: mergeTags(n.tags, filing.tags), filing: { ...filing, status: "applied" as const } })) };
}
export function mergeTags(have: string[] = [], add: string[] = []): string[] {
  const known = new Set(have.map((t) => t.toLocaleLowerCase()));
  return [...have, ...add.filter((t) => !known.has(t.toLocaleLowerCase()) && !!known.add(t.toLocaleLowerCase()))];
}
/** Takes back what filing did, and doesn't try again. */
export function undoFiling(state: BrainState, id: string, before: Pick<KnowledgeItem, "folderId" | "tags">): BrainState {
  return { ...state, knowledgeItems: state.knowledgeItems.map((n) => (n.id !== id || !n.filing ? n
    : { ...n, folderId: n.folderId === n.filing.folderId ? before.folderId || null : n.folderId, tags: (n.tags || []).filter((t) => (before.tags || []).includes(t) || !n.filing!.tags.includes(t)), filing: { ...n.filing, status: "dismissed" as const } })) };
}
export const folderLabel = (state: BrainState, id: string) => folderPath(state.noteFolders || [], id).map((f) => f.name).join(" / ");
/** The related notes as a line of links for the end of the note. */
export const relatedLinks = (state: BrainState, filing: NoteFiling) => {
  const links = filing.related.flatMap((r) => { const n = state.knowledgeItems.find((x) => x.id === r.id); return n ? [`[[knowledge:${n.id}|${(n.title || n.subject).replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim()}]]`] : []; });
  return links.length ? `Related: ${links.join(", ")}` : "";
};
