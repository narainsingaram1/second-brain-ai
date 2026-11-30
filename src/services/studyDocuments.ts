import { getSupabase, managedAuthEnabled } from "./managedAuth";

/**
 * Extracted text of course documents, kept outside the synced snapshot.
 * - IndexedDB is the local store (per account).
 * - With managed accounts, a private Supabase table mirrors it so other devices can read it.
 * - An in-memory map lets synchronous code (assistant retrieval) read loaded text instantly.
 */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
let dbPromise: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("synapse_study_v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("texts");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
const slot = (userId: string, id: string) => `${userId || "guest"}|${id}`;
async function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const database = await db();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction("texts", mode);
      const req = run(tx.objectStore("texts"));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return undefined;
  }
}
function changed() {
  for (const listener of listeners) listener();
}
export function onDocumentTextChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Text already loaded into memory, or undefined. Synchronous for retrieval. */
export const cachedDocumentText = (id: string) => memory.get(id);

export async function saveDocumentText(userId: string, id: string, hash: string, text: string): Promise<void> {
  memory.set(id, text);
  await idb("readwrite", (store) => store.put(text, slot(userId, id)));
  changed();
  if (managedAuthEnabled) {
    // Local copy is authoritative for this device; a failed upload only limits other devices.
    const { error } = await getSupabase().from("study_documents").upsert({ user_id: userId, id, hash, content: text, updated_at: new Date().toISOString() });
    if (error) console.warn("[Study] Cloud copy of document text failed:", error.message);
  }
}

export async function deleteDocumentTexts(userId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  for (const id of ids) {
    memory.delete(id);
    await idb("readwrite", (store) => store.delete(slot(userId, id)));
  }
  changed();
  if (managedAuthEnabled) {
    const { error } = await getSupabase().from("study_documents").delete().eq("user_id", userId).in("id", ids);
    if (error) console.warn("[Study] Could not remove cloud document text:", error.message);
  }
}

async function idbGetMany(keys: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (!keys.length) return found;
  try {
    const database = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction("texts", "readonly");
      const store = tx.objectStore("texts");
      for (const key of keys) {
        const req = store.get(key) as IDBRequest<string | undefined>;
        req.onsuccess = () => { if (typeof req.result === "string") found.set(key, req.result); };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch { /* Unavailable IndexedDB falls back to cloud/on-demand load. */ }
  return found;
}
async function idbPutMany(entries: Array<[string, string]>): Promise<void> {
  if (!entries.length) return;
  try {
    const database = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction("texts", "readwrite");
      const store = tx.objectStore("texts");
      for (const [key, value] of entries) store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch { /* In-memory copy remains populated for this session. */ }
}

/** Loads every listed document's text into memory: IndexedDB first, then the cloud for anything missing. */
export async function hydrateDocumentTexts(userId: string, ids: string[]): Promise<void> {
  const uncached = ids.filter(id => !memory.has(id));
  if (!uncached.length) return;
  const local = await idbGetMany(uncached.map(id => slot(userId, id)));
  const missing: string[] = [];
  for (const id of uncached) {
    const text = local.get(slot(userId, id));
    if (text !== undefined) memory.set(id, text);
    else missing.push(id);
  }
  if (missing.length && managedAuthEnabled) {
    const batches: string[][] = [];
    for (let i = 0; i < missing.length; i += 20) batches.push(missing.slice(i, i + 20));
    const fetched: Array<[string, string]> = [];
    for (let i = 0; i < batches.length; i += 3) {
      const results = await Promise.all(
        batches.slice(i, i + 3).map(batch =>
          getSupabase().from("study_documents").select("id,content").eq("user_id", userId).in("id", batch),
        ),
      );
      for (const { data, error } of results) {
        if (error) continue;
        for (const row of data || []) {
          memory.set(row.id, row.content);
          fetched.push([slot(userId, row.id), row.content]);
        }
      }
    }
    await idbPutMany(fetched);
  }
  changed();
}

/** Text for one document, loading it on demand. */
export async function loadDocumentText(userId: string, id: string): Promise<string | undefined> {
  if (!memory.has(id)) await hydrateDocumentTexts(userId, [id]);
  return memory.get(id);
}
