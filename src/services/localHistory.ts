import type { BrainState, KnowledgeItem } from "../types";
import { studyOf } from "../utils/study";

/**
 * Recently deleted records and earlier versions of notes, kept on this device. It watches the workspace itself rather
 * than each delete button, so it catches everything: the app, the assistant, an import, or another device's change.
 * Nothing here syncs, so it can never hold up or break saving.
 */
export const TRASH_DAYS = 30, VERSION_DAYS = 60;
const MAX_TRASH = 400, MAX_VERSIONS = 40, VERSION_GAP_MS = 10 * 60_000;
const DB = "synapse_history_v1";

export const TRASH_COLLECTIONS = { knowledgeItems: "Note", tasks: "Task", events: "Event", habits: "Habit", journalEntries: "Journal entry", trackerItems: "Tracker entry", noteFolders: "Folder", workspaces: "Workspace", routines: "Routine",
  workouts: "Workout", workoutPlans: "Training plan", studioFiles: "File", experiments: "Experiment", "study.courses": "Course", "study.decks": "Flashcard deck", "study.quizzes": "Quiz" } as const;
export type TrashCollection = keyof typeof TRASH_COLLECTIONS;
interface Rec { id: string; title?: string; name?: string; subject?: string; courseId?: string; workspaceId?: string }
export interface TrashEntry { key: string; user: string; collection: TrashCollection; id: string; title: string; at: string; /** Things deleted in the same moment, such as a course and its decks. */ batch: string; record: Rec }
export interface NoteVersion { key: string; user: string; noteId: string; at: string; title: string; content: string }

export function listOf(state: BrainState, collection: TrashCollection): Rec[] {
  if (collection.startsWith("study.")) return (studyListOf(state, collection) || []) as Rec[];
  return ((state as unknown as Record<string, Rec[]>)[collection] || []) as Rec[];
}
const studyListOf = (state: BrainState, collection: TrashCollection) => (state.study as unknown as Record<string, Rec[]> | undefined)?.[collection.slice(6)];
function withList(state: BrainState, collection: TrashCollection, list: Rec[]): BrainState {
  return collection.startsWith("study.") ? { ...state, study: { ...studyOf(state), [collection.slice(6)]: list } } : { ...state, [collection]: list } as BrainState;
}
const titleOf = (r: Rec) => (r.title || r.name || r.subject || "Untitled").slice(0, 200);

/** What disappeared and what came back between two states of the same workspace. */
export function removedRecords(before: BrainState, after: BrainState, at = new Date().toISOString()): { removed: TrashEntry[]; returned: string[] } {
  const removed: TrashEntry[] = [], returned: string[] = [], user = after.userId || "guest";
  for (const collection of Object.keys(TRASH_COLLECTIONS) as TrashCollection[]) {
    const old = listOf(before, collection), now = listOf(after, collection);
    if (old === now || (!old.length && !now.length)) continue;
    const ids = new Set(now.map((r) => r.id)), had = new Set(old.map((r) => r.id));
    for (const r of old) if (!ids.has(r.id)) removed.push({ key: `${user}|${collection}|${r.id}`, user, collection, id: r.id, title: titleOf(r), at, batch: at, record: r });
    for (const r of now) if (!had.has(r.id)) returned.push(`${user}|${collection}|${r.id}`);
  }
  return { removed, returned };
}

/** Whether the words being replaced are worth keeping: the first change in a while, or a lot of text going at once. */
export function worthKeeping(old: KnowledgeItem, now: KnowledgeItem, lastKept: number | undefined, time = Date.now()): boolean {
  const before = old.content || "", after = now.content || "";
  if (before === after || !before.trim()) return false;
  return before.length - after.length > Math.max(200, before.length * 0.3) || lastKept === undefined || time - lastKept > VERSION_GAP_MS;
}

// ---- Storage ----
let opening: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("trash", { keyPath: "key" });
      request.result.createObjectStore("versions", { keyPath: "key" }).createIndex("note", ["user", "noteId"]);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = undefined; reject(request.error); };
  });
}
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
const result = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const kept = new Map<string, number>();
let queue: Promise<unknown> = Promise.resolve();
/** The lists as last read, so the assistant's restore (which can't wait) works from what it just showed. */
let shownTrash: TrashEntry[] = [], shownVersions: NoteVersion[] = [];

const listeners = new Set<() => void>();
/** Told each time something was added to or taken off the lists. */
export function onHistoryChange(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
/** Records what a change removed or replaced. Called after every change to the workspace. */
export function watchChanges(before: BrainState, after: BrainState): void {
  if (typeof indexedDB === "undefined" || before === after || before.userId !== after.userId) return;
  const { removed, returned } = removedRecords(before, after), user = after.userId || "guest", time = Date.now(), versions: NoteVersion[] = [];
  if (before.knowledgeItems !== after.knowledgeItems) {
    const old = new Map(before.knowledgeItems.map((n) => [n.id, n]));
    for (const n of after.knowledgeItems) {
      const was = old.get(n.id), id = `${user}|${n.id}`;
      if (!was || was === n || !worthKeeping(was, n, kept.get(id), time)) continue;
      kept.set(id, time);
      versions.push({ key: `${id}|${time}`, user, noteId: n.id, at: was.updatedAt || new Date(time).toISOString(), title: titleOf(was), content: was.content || "" });
    }
  }
  if (!removed.length && !returned.length && !versions.length) return;
  queue = queue.then(async () => {
    const tx = (await database()).transaction(["trash", "versions"], "readwrite");
    for (const key of returned) tx.objectStore("trash").delete(key);
    for (const e of removed) tx.objectStore("trash").put(e);
    for (const v of versions) tx.objectStore("versions").put(v);
    await done(tx);
    listeners.forEach((l) => l());
    for (const v of versions) await trimVersions(v.user, v.noteId);
  }).catch(() => { /* History is a safety net; never let it get in the way. */ });
}
async function trimVersions(user: string, noteId: string) {
  const db = await database(), all = await result(db.transaction("versions").objectStore("versions").index("note").getAll([user, noteId])) as NoteVersion[];
  if (all.length <= MAX_VERSIONS) return;
  const tx = db.transaction("versions", "readwrite");
  for (const v of all.sort((a, b) => a.key.localeCompare(b.key)).slice(0, all.length - MAX_VERSIONS)) tx.objectStore("versions").delete(v.key);
  await done(tx);
}
/** Drops what is past its time. Once per visit is enough. */
export async function tidyHistory(now = Date.now()): Promise<void> {
  try {
    const db = await database(), trash = await result(db.transaction("trash").objectStore("trash").getAll()) as TrashEntry[], versions = await result(db.transaction("versions").objectStore("versions").getAllKeys()) as string[];
    const old = trash.filter((e) => now - Date.parse(e.at) > TRASH_DAYS * 86_400_000).map((e) => e.key), extra = trash.sort((a, b) => b.at.localeCompare(a.at)).slice(MAX_TRASH).map((e) => e.key);
    const tx = db.transaction(["trash", "versions"], "readwrite");
    for (const key of new Set([...old, ...extra])) tx.objectStore("trash").delete(key);
    for (const key of versions) if (now - Number(key.slice(key.lastIndexOf("|") + 1)) > VERSION_DAYS * 86_400_000) tx.objectStore("versions").delete(key);
    await done(tx);
  } catch { /* Nothing stored yet, or storage is unavailable. */ }
}

/** Recently deleted, newest first. Things deleted along with something else are listed under it. */
export async function readTrash(user: string): Promise<TrashEntry[]> {
  await queue;
  const all = await result((await database()).transaction("trash").objectStore("trash").getAll()) as TrashEntry[];
  return shownTrash = all.filter((e) => e.user === user && Date.now() - Date.parse(e.at) <= TRASH_DAYS * 86_400_000).sort((a, b) => b.at.localeCompare(a.at));
}
export async function readVersions(user: string, noteId: string): Promise<NoteVersion[]> {
  await queue;
  const all = await result((await database()).transaction("versions").objectStore("versions").index("note").getAll([user, noteId])) as NoteVersion[];
  return shownVersions = all.sort((a, b) => b.key.localeCompare(a.key));
}
export async function forget(keys: string[]): Promise<void> {
  const tx = (await database()).transaction("trash", "readwrite");
  for (const key of keys) tx.objectStore("trash").delete(key);
  await done(tx);
}
export const shown = { trash: (key: string) => shownTrash.find((e) => e.key === key), version: (key: string) => shownVersions.find((v) => v.key === key), allTrash: () => shownTrash };

const isPart = (part: TrashEntry, whole: TrashEntry) => part.key !== whole.key && part.batch === whole.batch
  && ((whole.collection === "study.courses" && part.record.courseId === whole.id) || (whole.collection === "workspaces" && part.record.workspaceId === whole.id));
export const partsOf = (whole: TrashEntry, all: TrashEntry[]): TrashEntry[] => { const direct = all.filter((e) => isPart(e, whole)); return [...direct, ...direct.flatMap((d) => all.filter((e) => isPart(e, d)))]; };
/** Puts something back where it was, with whatever was deleted along with it. Existing records are never replaced. */
export function restoreEntry(state: BrainState, entry: TrashEntry, all: TrashEntry[]): BrainState {
  return [entry, ...partsOf(entry, all)].reduce((next, e) => {
    const list = listOf(next, e.collection);
    if (list.some((r) => r.id === e.id)) return next;
    // A note whose folder is gone comes back without one, not hidden.
    const folder = (e.record as KnowledgeItem).folderId, record = e.collection === "knowledgeItems" && folder && !(next.noteFolders || []).some((f) => f.id === folder) ? { ...e.record, folderId: null } : e.record;
    return withList(next, e.collection, [record as Rec, ...list]);
  }, state);
}
/** Whether it still has a home: a deck needs its course. */
export const canRestore = (state: BrainState, e: TrashEntry) => !(e.collection === "study.decks" || e.collection === "study.quizzes") || studyOf(state).courses.some((c) => c.id === e.record.courseId);
