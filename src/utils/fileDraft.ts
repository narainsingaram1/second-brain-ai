import type { StudioFileKind } from "../types";

/** A file as it is being written: what the canvas shows before the finished one is saved. */
export interface FileDraft { id: string; kind: StudioFileKind; title: string; content: string; language?: string; theme?: string; /** An existing file being rewritten. */ fileId?: string }

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
/** Reads a JSON string from `at` (just past its opening quote). `end` is -1 while it is still being written. */
function readString(raw: string, at: number): { value: string; end: number } {
  let out = "", from = at;
  for (let i = at; i < raw.length; i++) {
    const c = raw[i];
    if (c === '"') return { value: out + raw.slice(from, i), end: i + 1 };
    if (c !== "\\") continue;
    out += raw.slice(from, i);
    const next = raw[i + 1];
    if (next === undefined || next === "u" && raw.length < i + 6) return { value: out, end: -1 };
    if (next === "u") { out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16) || 0xfffd); i += 5; } else { out += ESCAPES[next] ?? next; i++; }
    from = i + 1;
  }
  return { value: out + raw.slice(from), end: -1 };
}
/** The top-level text fields of a JSON object that may be cut off anywhere, including the one being written. */
export function partialFields(raw: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let i = raw.indexOf("{") + 1, key: string | null = null, depth = 0;
  if (!i) return fields;
  while (i < raw.length) {
    const c = raw[i];
    if (c === '"') {
      const { value, end } = readString(raw, i + 1);
      if (!depth && key !== null) { fields[key] = value; key = null; } else if (!depth && end > 0) key = value;
      if (end < 0) return fields;
      i = end;
      continue;
    }
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") { if (--depth < 0) return fields; }
    else if (c === "," && !depth) key = null;
    i++;
  }
  return fields;
}

const KINDS = new Set(["document", "sheet", "slides", "page", "code"]);
/** What a half-written create_file or update_file call is making, or null when there is nothing to show yet. */
export function draftFromCall(id: string, tool: string, rawArguments: string, existing: (id: string) => { kind: StudioFileKind; title: string; language?: string; theme?: string } | undefined): FileDraft | null {
  if (tool !== "create_file" && tool !== "update_file") return null;
  const args = partialFields(rawArguments);
  if (!args.content) return null;
  if (tool === "update_file") {
    const file = args.fileId ? existing(args.fileId) : undefined;
    return file ? { id, fileId: args.fileId, kind: file.kind, title: args.newTitle || file.title, content: args.content, language: args.language || file.language, theme: args.theme || file.theme } : null;
  }
  if (!KINDS.has(args.kind)) return null;
  return { id, kind: args.kind as StudioFileKind, title: args.title || "Untitled", content: args.content, ...(args.language ? { language: args.language } : {}), ...(args.theme ? { theme: args.theme } : {}) };
}

/** A draft on its way from the server: only the text added since the last one, so a long file isn't sent over and over. */
export interface DraftEvent { type: "draft"; draft: Omit<FileDraft, "content"> | null; from: number; add: string }
export function draftWriter(send: (event: DraftEvent) => void): (draft: FileDraft | null) => void {
  let last: FileDraft | null = null;
  return draft => {
    if (!draft) { last = null; send({ type: "draft", draft: null, from: 0, add: "" }); return; }
    const { content, ...rest } = draft, from = last?.id === draft.id && content.startsWith(last.content) ? last.content.length : 0;
    last = draft;
    send({ type: "draft", draft: rest, from, add: content.slice(from) });
  };
}
export function draftReader(): (event: DraftEvent) => FileDraft | null {
  let content = "";
  return ({ draft, from, add }) => { if (!draft) { content = ""; return null; } content = content.slice(0, from) + add; return { ...draft, content }; };
}

type Call = { id: string; type: "function"; function: { name: string; arguments: string } };
/** The create_file call a reply was cut off in, when enough of it was written to go on from. Calls before it are whole. */
export function cutFileCall(calls: Call[] | undefined): { call: Call; before: Call[]; args: Record<string, string> } | null {
  const call = calls?.at(-1);
  if (!call || call.function.name !== "create_file") return null;
  try { JSON.parse(call.function.arguments); return null; } catch { /* Cut off, as expected. */ }
  const args = partialFields(call.function.arguments);
  return KINDS.has(args.kind) && args.title?.trim() && args.content?.trim() ? { call, before: calls!.slice(0, -1), args } : null;
}
/** Text to continue from: back to the end of the last whole line, so the rest starts on a fresh one. */
export function wholeLines(text: string): string {
  const end = text.lastIndexOf("\n") + 1;
  return end && text.length - end < 2000 && text.slice(0, end).trim() ? text.slice(0, end) : text;
}
/** Joins the rest of a file to its start, dropping a wrapping fence and any lines the model wrote a second time. */
export function joinFileText(start: string, rest: string): string {
  const more = /^\s*```(?:markdown|md|csv|text)\s*\n([\s\S]*?)\n```\s*$/.exec(rest)?.[1] ?? rest;
  for (let n = Math.min(start.length, more.length, 2000); n >= 20; n--)
    // Repeated markup or spacing alone (a second closing tag) isn't a repeat of the text.
    if (start.endsWith(more.slice(0, n)) && (more.slice(0, n).match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 12) return start + more.slice(n);
  return start + more;
}
