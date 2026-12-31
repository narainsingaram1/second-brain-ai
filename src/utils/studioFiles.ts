import type { StudioFile, StudioFileKind, StudioFileVersion } from "../types";
import { cellsIn, editSheetCells } from "./sheet";

/**
 * Files Iris makes with the user: documents, spreadsheets, slide decks, interactive pages and code. Every kind is
 * stored as plain text (Markdown, CSV, HTML…), so a file can be searched, edited a phrase at a time, compared and
 * restored the same way whatever it is. Word, Excel, PowerPoint and PDF copies are made from that text on download.
 * Pure: no I/O, shared by the app and the server.
 */
export const FILE_KINDS: readonly StudioFileKind[] = ["document", "sheet", "slides", "page", "code"];
export const FILE_KIND_LABELS: Record<StudioFileKind, string> = { document: "Document", sheet: "Spreadsheet", slides: "Slides", page: "Interactive page", code: "Code" };

/** The database refuses records over 512 KB; the text gets most of that and earlier versions share the rest. */
export const MAX_FILE_BYTES = 280_000;
const MAX_RECORD_BYTES = 480_000;
export const MAX_FILE_VERSIONS = 20;
/** The user's own typing makes one version per sitting, not one per pause. */
const OWN_VERSION_GAP_MS = 10 * 60_000;
export const MAX_FILE_TITLE = 160;

const encoder = new TextEncoder();
/** Size as stored: JSON, so quotes and newlines count twice. */
export const storedBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

export function cleanFileTitle(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_FILE_TITLE) : "";
}
export function checkFileContent(content: string): string {
  const size = storedBytes(content);
  if (size > MAX_FILE_BYTES) throw new Error(`That file is too long to save (${Math.ceil(size / 1000)} KB; the most is ${MAX_FILE_BYTES / 1000} KB). Split it into two files.`);
  return content;
}

/** Drops the oldest versions until the record fits. */
function fitVersions(file: StudioFile): StudioFile {
  let versions = (file.versions || []).slice(-MAX_FILE_VERSIONS);
  const { versions: _, ...bare } = file;
  let room = MAX_RECORD_BYTES - storedBytes(bare);
  const kept: StudioFileVersion[] = [];
  for (const version of [...versions].reverse()) {
    room -= storedBytes(version) + 1;
    if (room < 0) break;
    kept.unshift(version);
  }
  versions = kept;
  return versions.length ? { ...bare, versions } : bare;
}

export interface FileChange { title?: string; content?: string; language?: string; theme?: string }
/** The file with a change made, keeping what it replaced as a version that can be brought back. */
export function changeFile(file: StudioFile, change: FileChange, by: "iris" | "you", note?: string, now = new Date()): StudioFile {
  const content = change.content !== undefined ? checkFileContent(change.content) : file.content;
  const next: StudioFile = { ...file, title: cleanFileTitle(change.title) || file.title, content, updatedAt: now.toISOString(), updatedBy: by,
    ...(change.language !== undefined ? { language: change.language } : {}), ...(change.theme !== undefined ? { theme: change.theme } : {}) };
  if (content === file.content) return next;
  const lastAt = Date.parse(file.versions?.at(-1)?.at || file.createdAt);
  // Typing on: the version from the start of this sitting already covers it. A change with a note is a step of its own.
  const sameSitting = !note && by === "you" && file.updatedBy === "you" && now.getTime() - lastAt < OWN_VERSION_GAP_MS && !!file.versions?.length;
  if (sameSitting || !file.content.trim()) return fitVersions(next);
  return fitVersions({ ...next, versions: [...(file.versions || []), { at: now.toISOString(), by: file.updatedBy || "iris", title: file.title, content: file.content, ...(note ? { note: note.slice(0, 160) } : {}) }] });
}

export interface TextEdit { find: string; replace: string; all?: boolean }
/** Exact replacements, in order. Each must match once, so an edit can't land in the wrong place. */
export function applyTextEdits(content: string, edits: TextEdit[]): string {
  return edits.reduce((text, { find, replace, all }, i) => {
    const label = edits.length > 1 ? `Edit ${i + 1}: ` : "";
    if (!find) throw new Error(`${label}find can't be empty.`);
    const count = text.split(find).length - 1;
    if (!count) throw new Error(`${label}"${find.slice(0, 80)}" is not in the file. Copy the text exactly as it is stored (read_record shows it), including punctuation and line breaks.`);
    if (count > 1 && !all) throw new Error(`${label}"${find.slice(0, 80)}" appears ${count} times. Include more of the text around it, or set all to change every one.`);
    return all ? text.split(find).join(replace) : text.replace(find, () => replace);
  }, content);
}

export { cellsIn, editSheetCells };

const KINDS = new Set<string>(FILE_KINDS);
const iso = (value: unknown, fallback: string) => typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : fallback;
/** Stored files checked on load. The same object comes back when nothing needs fixing, so sync sees no change. */
export function normalizeStudioFiles(value: unknown): StudioFile[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((raw): StudioFile[] => {
    const f = raw as StudioFile;
    if (!f || typeof f !== "object" || typeof f.id !== "string" || !f.id || seen.has(f.id) || !KINDS.has(f.kind) || typeof f.content !== "string") return [];
    seen.add(f.id);
    if (typeof f.title === "string" && f.title.trim() && iso(f.createdAt, "") && iso(f.updatedAt, "") && (f.versions === undefined || Array.isArray(f.versions))) return [f];
    const now = new Date().toISOString();
    return [{ ...f, title: cleanFileTitle(f.title) || "Untitled", createdAt: iso(f.createdAt, now), updatedAt: iso(f.updatedAt, now), ...(Array.isArray(f.versions) ? {} : { versions: undefined }) }];
  });
}

const CODE_EXTENSIONS: Record<string, string> = { python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts", tsx: "tsx", jsx: "jsx", java: "java", c: "c", cpp: "cpp", "c++": "cpp", csharp: "cs",
  go: "go", rust: "rs", ruby: "rb", swift: "swift", kotlin: "kt", sql: "sql", html: "html", css: "css", json: "json", yaml: "yml", bash: "sh", shell: "sh", sh: "sh", markdown: "md", latex: "tex", tex: "tex", r: "r", csv: "csv", text: "txt" };
export const codeExtension = (language?: string) => CODE_EXTENSIONS[(language || "").toLowerCase()] || "txt";
/** "Q3 plan: draft/2" → "Q3 plan draft 2.docx" */
export function fileName(title: string, extension: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 100) || "Untitled";
  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
}

/** A line or two that says what is in a file, for cards and lists. */
export function fileSummary(file: Pick<StudioFile, "kind" | "content" | "language">): string {
  if (file.kind === "sheet") { const { sheets, rows, columns } = cellsIn(file.content); return `${sheets > 1 ? `${sheets} sheets, ` : ""}${rows} row${rows === 1 ? "" : "s"}, ${columns} column${columns === 1 ? "" : "s"}`; }
  if (file.kind === "slides") { const n = file.content.split(/^\s*---\s*$/m).filter(s => s.trim()).length; return `${n} slide${n === 1 ? "" : "s"}`; }
  if (file.kind === "document") { const n = file.content.replace(/```[\s\S]*?(```|$)/g, " ").split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length; return `${n.toLocaleString("en-US")} word${n === 1 ? "" : "s"}`; }
  const lines = file.content ? file.content.split("\n").length : 0;
  return `${lines} line${lines === 1 ? "" : "s"}${file.kind === "code" && file.language ? ` of ${file.language}` : ""}`;
}
