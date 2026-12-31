import { normalizeAgentMemory } from "../services/agentMemory";
import type { BrainState, KnowledgeItem, NoteFiling } from "../types";
import { filingText } from "./noteFiling";
import { extractLinksFromText, extractNoteLinks, noteTitleOf } from "./noteLinks";

/**
 * How notes relate, and why. Three sources, strongest first: links the user wrote, what Iris worked out when a note was
 * filed, and distinctive words two notes share. Being in the same folder is not a connection: the map shows folders as places.
 */
export type ConnectionKind = "linked" | "iris" | "similar";
export interface ConnectionReason {
  kind: ConnectionKind;
  /** In a few words, read from `from` to the other end: "Links to", "Builds on". */
  label: string;
  why: string;
  /** The end it starts from. Without one it reads the same both ways. */
  from?: string;
  /** Iris found that the two disagree. */
  clash?: boolean;
}
export interface NoteConnection {
  id: string;
  /** Both ends as type:ID, e.g. knowledge:abc. */
  a: string;
  b: string;
  /** Its strongest source, which is how it is drawn. */
  kind: ConnectionKind;
  /** 0 to 1, to order a note's connections. */
  strength: number;
  reasons: ConnectionReason[];
}

/** The kinds of record besides notes that the map can show, when they are connected to a note. */
export const RECORD_KINDS = ["task", "event", "journal", "tracker", "memory"] as const;
export type RecordKind = typeof RECORD_KINDS[number];

const RANK: Record<ConnectionKind, number> = { linked: 0, iris: 1, similar: 2 };
const RELATION: Record<NoteFiling["related"][number]["kind"], string> = { extends: "Builds on", contradicts: "Disagrees with", repeats: "Repeats", related: "Related to" };
const noteKey = (id: string) => `knowledge:${id}`;

/** Collects reasons per pair, so two notes never have more than one line between them. */
function collector() {
  const pairs = new Map<string, NoteConnection>();
  return {
    add(from: string, to: string, strength: number, reason: ConnectionReason) {
      if (from === to) return;
      const [a, b] = [from, to].sort(), id = `${a}|${b}`, known = pairs.get(id);
      if (!known) { pairs.set(id, { id, a, b, kind: reason.kind, strength, reasons: [reason] }); return; }
      if (!known.reasons.some(r => r.kind === reason.kind && r.label === reason.label && r.from === reason.from)) known.reasons.push(reason);
      known.reasons.sort((x, y) => RANK[x.kind] - RANK[y.kind]);
      known.kind = known.reasons[0].kind;
      known.strength = Math.max(known.strength, strength);
    },
    list: () => [...pairs.values()].sort((x, y) => RANK[x.kind] - RANK[y.kind] || y.strength - x.strength),
  };
}

/** The line a link was written on, with its markup taken out. */
function around(text: string, start: number, end: number): string {
  const from = text.lastIndexOf("\n", start - 1) + 1, stop = text.indexOf("\n", end), to = stop < 0 ? text.length : stop;
  const near = `${start - from > 90 ? "…" : ""}${text.slice(Math.max(from, start - 90), Math.min(to, end + 90))}${to - end > 90 ? "…" : ""}`;
  return near.replace(/@\[([^\]\n]+)\]\([^)\s]*\)?/g, "$1").replace(/\[\[(?:[a-z]+:[^|\]]+\|)?([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, name, alias) => alias || name)
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+(\[[ x]\]\s+)?/i, "").replace(/(\*\*|__|`|~~)/g, "").replace(/\s+/g, " ").trim();
}

// ---- Shared words ----

/** Words that turn up in notes about anything. */
const EVERYDAY = new Set(("note notes lecture class chapter section page week day today example question answer problem solution summary overview introduction topic idea thing people way time part case kind type lot point number "
  + "use used using make made need want know see look get got give take let also just like one two three first second third next last new old good bad big small same different many much more most other another each every all any some "
  + "very really only even still well then than now here there because since while after before between within without about over under again back down out off through during both either not don doesn isn aren won "
  + "mean means called define definition important key main general basic common work works working find show shows start end step steps true false yes would should may might must shall will "
  + "a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or our so that the their them these they this to too was we were what when where which who why with you your").split(" "));
const MAX_TERMS = 60, MIN_TERMS = 10, MIN_SHARED = 3, MIN_LIKENESS = 0.16, PER_NOTE = 3, MAX_SPREAD = 80, OWN_WORDS = 0.35;
const fold = (word: string) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);

interface Words { counts: Map<string, number>; shown: Map<string, string> }
const wordCache = new WeakMap<KnowledgeItem, Words>();
/** A note's own words, from all of it. The title and tags count for more. Saved notes are new objects, so this never goes stale. */
function wordsOf(note: KnowledgeItem): Words {
  const cached = wordCache.get(note);
  if (cached) return cached;
  const counts = new Map<string, number>(), shown = new Map<string, string>();
  const read = (text: string, weight: number) => {
    for (const word of text.toLocaleLowerCase().match(/[\p{L}][\p{L}\p{N}]+/gu) || []) {
      if (word.length < 3 || EVERYDAY.has(word)) continue;
      const key = fold(word);
      counts.set(key, (counts.get(key) || 0) + weight);
      if (!shown.has(key)) shown.set(key, word);
    }
  };
  read(noteTitleOf(note), 3);
  read((note.tags || []).join(" "), 2);
  read(filingText(note, 60_000).replace(/https?:\/\/\S+/g, " "), 1);
  const words = { counts, shown };
  wordCache.set(note, words);
  return words;
}

interface Likeness { a: KnowledgeItem; b: KnowledgeItem; score: number; words: string[] }
/** Pairs of notes about the same thing, each note's closest few. Compares by what is distinctive among all the notes. */
function similarNotes(notes: KnowledgeItem[]): Likeness[] {
  const docs = notes.filter(n => !n.synthesis).map(note => ({ note, words: wordsOf(note) })).filter(d => d.words.counts.size >= MIN_TERMS);
  if (docs.length < 2) return [];
  const spread = new Map<string, number>();
  for (const d of docs) for (const term of d.words.counts.keys()) spread.set(term, (spread.get(term) || 0) + 1);
  // A word in much of the collection (a template's headings, the course name) says nothing about two notes in particular.
  const tooCommon = docs.length < 8 ? Infinity : Math.max(4, docs.length * 0.35);
  const vectors = docs.map(d => {
    const weights = [...d.words.counts].filter(([term]) => spread.get(term)! <= tooCommon)
      .map(([term, n]): [string, number] => [term, (1 + Math.log(n)) * Math.log(1 + docs.length / spread.get(term)!)]).sort((x, y) => y[1] - x[1]);
    // Words no other note has can't match, so they only make a note count as being about more. Less than fully: a long note is full of them.
    const shared = weights.filter(([term]) => spread.get(term)! > 1).slice(0, MAX_TERMS), own = weights.filter(([term]) => spread.get(term) === 1).slice(0, MAX_TERMS);
    const square = (list: [string, number][]) => list.reduce((n, [, w]) => n + w * w, 0);
    const size = Math.sqrt(square(shared) + square(own) * OWN_WORDS) || 1;
    return new Map(shared.map(([term, w]) => [term, w / size]));
  });
  const holders = new Map<string, number[]>();
  vectors.forEach((v, i) => { for (const term of v.keys()) { const list = holders.get(term); if (list) list.push(i); else holders.set(term, [i]); } });
  const scores = new Map<number, number>();
  for (const [term, list] of holders) {
    if (list.length < 2 || list.length > MAX_SPREAD) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const key = list[i] * docs.length + list[j];
      scores.set(key, (scores.get(key) || 0) + vectors[list[i]].get(term)! * vectors[list[j]].get(term)!);
    }
  }
  const taken = new Array<number>(docs.length).fill(0), found: Likeness[] = [];
  for (const [key, score] of [...scores].filter(([, s]) => s >= MIN_LIKENESS).sort((x, y) => y[1] - x[1])) {
    const i = Math.floor(key / docs.length), j = key % docs.length;
    if (taken[i] >= PER_NOTE && taken[j] >= PER_NOTE) continue;
    const shared = [...vectors[i].keys()].filter(t => vectors[j].has(t)).sort((x, y) => vectors[j].get(y)! * vectors[i].get(y)! - vectors[j].get(x)! * vectors[i].get(x)!);
    if (shared.length < MIN_SHARED) continue;
    taken[i]++; taken[j]++;
    found.push({ a: docs[i].note, b: docs[j].note, score, words: shared.slice(0, 5).map(t => docs[i].words.shown.get(t) || t) });
  }
  return found;
}

// ---- Connections ----

const connectionCache = new WeakMap<KnowledgeItem[], NoteConnection[]>();
/** Every connection between two notes, strongest first. */
export function noteConnections(state: BrainState): NoteConnection[] {
  const notes = state.knowledgeItems || [], cached = connectionCache.get(notes);
  if (cached) return cached;
  const pairs = collector(), known = new Set(notes.map(n => n.id)), lookup = { knowledgeItems: notes } as BrainState;
  for (const note of notes) {
    // Only notes are looked up: links to other records are drawn when those are shown (recordConnections).
    for (const link of extractNoteLinks(note, lookup))
      if (link.type === "knowledge" && link.id && known.has(link.id))
        pairs.add(noteKey(note.id), noteKey(link.id), 1, { kind: "linked", label: "Links to", why: around(note.content || "", link.start, link.end), from: noteKey(note.id) });
    if (note.filing && note.filing.status !== "dismissed") for (const r of note.filing.related)
      if (known.has(r.id)) pairs.add(noteKey(note.id), noteKey(r.id), 0.8, { kind: "iris", label: RELATION[r.kind], why: r.why, from: noteKey(note.id), ...(r.kind === "contradicts" ? { clash: true } : {}) });
  }
  for (const s of similarNotes(notes))
    pairs.add(noteKey(s.a.id), noteKey(s.b.id), Math.min(0.75, s.score), { kind: "similar", label: "Similar to", why: `Both mention ${s.words.slice(0, -1).join(", ")} and ${s.words.at(-1)}.` });
  const list = pairs.list();
  connectionCache.set(notes, list);
  return list;
}

export interface MapRecord { id: string; kind: RecordKind; recordId: string; title: string; detail: string; text?: string }
const mapRecords: Record<RecordKind, (state: BrainState) => MapRecord[]> = {
  task: s => s.tasks.map(t => ({ id: `task:${t.id}`, kind: "task", recordId: t.id, title: t.title, detail: t.completed ? "Done" : t.dueDate ? `Due ${t.dueDate}` : "", text: t.description })),
  event: s => (s.events || []).map(e => ({ id: `event:${e.id}`, kind: "event", recordId: e.id, title: e.title, detail: e.date, text: e.notes })),
  journal: s => (s.journalEntries || []).map(j => ({ id: `journal:${j.id}`, kind: "journal", recordId: j.id, title: j.title || j.date, detail: j.date, text: [j.content, ...(j.wins || []), ...(j.challenges || [])].join("\n") })),
  tracker: s => (s.trackerItems || []).map(t => ({ id: `tracker:${t.id}`, kind: "tracker", recordId: t.id, title: t.kind === "job_application" && t.subject ? `${t.title}, ${t.subject}` : t.title, detail: t.status.replace(/_/g, " "), text: t.notes })),
  memory: s => normalizeAgentMemory(s.agentMemory).entries.filter(m => !m.expiresAt || Date.parse(m.expiresAt) > Date.now())
    .map(m => ({ id: `memory:${m.id}`, kind: "memory", recordId: m.id, title: m.topic, detail: m.category, text: m.content })),
};

/** Tasks, events and the rest that a note links to or that link to a note. Those with no note are left out. */
export function recordConnections(state: BrainState, kinds: ReadonlySet<RecordKind>): { records: MapRecord[]; connections: NoteConnection[] } {
  if (!kinds.size) return { records: [], connections: [] };
  const all = new Map(RECORD_KINDS.filter(k => kinds.has(k)).flatMap(k => mapRecords[k](state)).map(r => [r.id, r]));
  const pairs = collector(), known = new Set(state.knowledgeItems.map(n => n.id));
  for (const note of state.knowledgeItems) for (const link of extractNoteLinks(note, state)) {
    const id = `${link.type}:${link.id}`;
    if (all.has(id)) pairs.add(noteKey(note.id), id, 1, { kind: "linked", label: "Links to", why: around(note.content || "", link.start, link.end), from: noteKey(note.id) });
  }
  for (const record of all.values()) for (const link of extractLinksFromText(record.text, state))
    if (link.type === "knowledge" && link.id && known.has(link.id)) pairs.add(record.id, noteKey(link.id), 1, { kind: "linked", label: "Links to", why: around(record.text || "", link.start, link.end), from: record.id });
  if (kinds.has("memory")) for (const m of normalizeAgentMemory(state.agentMemory).entries) for (const r of m.records || [])
    if (r.type === "knowledge" && known.has(r.id) && all.has(`memory:${m.id}`)) pairs.add(`memory:${m.id}`, noteKey(r.id), 0.8, { kind: "iris", label: "Remembered from", why: m.content.slice(0, 160), from: `memory:${m.id}` });
  const connections = pairs.list(), used = new Set(connections.flatMap(c => [c.a, c.b]));
  return { records: [...all.values()].filter(r => used.has(r.id)), connections };
}

/** A reason in words, seen from one end: "Builds on" from the note that does, "Built on by" from the other. */
const REVERSED: Record<string, string> = { "Links to": "Linked from", "Builds on": "Built on by", "Remembered from": "In Iris's memory" };
export const reasonLabel = (reason: ConnectionReason, seenFrom: string): string =>
  reason.from && reason.from !== seenFrom ? REVERSED[reason.label] || reason.label : reason.label;
