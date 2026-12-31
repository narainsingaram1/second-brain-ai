import type { BrainState } from "../types";
import { legacyMemoryRecord, type AgentMemory } from "./agentMemory";
import {
  applyStoredRecord, applyStoredRecords, assembleState, collectionRecords, createSerializer, diffRecords, preferencesOf, RECORD_COLLECTIONS, recordKey,
  type RecordChange, type RecordCollection, type StoredRecord, type SyncedRecord,
} from "./brainRecords";

export class PreferencesConflict extends Error {}

/** Storage operations the sync engine needs; implemented over Supabase, and over PGlite in tests. */
export interface RecordTransport {
  /** Moves the account to per-record storage if needed; "unsupported" when the database has no records support yet. */
  migrate(): Promise<"records" | "unsupported">;
  /** `layout` is 2 once the account is on per-record storage (when the transport can tell). */
  readPreferences(): Promise<{ state: Record<string, unknown>; revision: number; layout?: number }>;
  preferencesRevision(): Promise<number>;
  /** Live records, or every change (including deletions) after `sinceSeq`. Implementations page internally. */
  readRecords(sinceSeq?: number): Promise<StoredRecord[]>;
  saveRecords(changes: Array<{ collection: string; id: string; data: object | null; baseRevision: number }>): Promise<{
    saved: Array<{ collection: string; id: string; revision: number; seq: number; deleted: boolean }>;
    conflicts: Array<{ collection: string; id: string; current: { data: Record<string, unknown> | null; revision: number; seq: number; deleted: boolean } | null }>;
  }>;
  /** Throws PreferencesConflict when another device saved preferences first. */
  savePreferences(state: Record<string, unknown>, revision: number): Promise<number>;
  /**
   * Saves only `changes` (merged into the stored preferences) and drops `removed`, under the same revision check.
   * Returns "unsupported" when the database predates it; the engine then sends whole preferences instead.
   */
  savePreferencesPatch?(changes: Record<string, unknown>, removed: string[], revision: number): Promise<number | "unsupported">;
}

/** A record write confirmed by the server, with the data that was written (null for a deletion). */
export interface SavedRecord { collection: RecordCollection; id: string; revision: number; seq: number; data: object | null }

const BATCH_RECORDS = 200;
const BATCH_BYTES = 1_500_000;

/**
 * The database refused a save. `collection` is the kind of record it named; without one, it doesn't know a kind of
 * record in the save (its newest migrations haven't run), which has nothing to do with the record's size.
 */
export class RecordRefused extends Error {
  constructor(readonly collection?: string) {
    super(collection ? `Your account's database refused a record (${collection}). It may be damaged or over the size limit.`
      : "Your account's database doesn't accept this kind of record yet. It needs its latest update.");
  }
}
/** The collection a refusal names, "" when it names none, or undefined when the error is something else. */
function refusedCollection(error: unknown): string | undefined {
  if (error instanceof RecordRefused) return error.collection ?? "";
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? "");
  return /invalid record (\w+)/i.exec(message)?.[1] ?? (/invalid change$/i.test(message) ? "" : undefined);
}

/** Collections added by the latest migrations, by the name a person knows them by. */
const NEWER_COLLECTIONS: Record<string, string> = { studioFiles: "files", checkIns: "check-ins", experiments: "experiments" };

/**
 * Keeps a workspace in sync with per-record cloud storage. Saves send only records that changed since the
 * server last confirmed them, one save at a time. When two devices edit the same record, the version
 * already on the server is kept and the local copy is replaced on the next refresh. Preferences merge per
 * field: a field changed on this device wins, everything else follows the server.
 */
export class RecordSync {
  private synced = new Map<string, SyncedRecord>();
  private conflicted = new Map<string, { collection: RecordCollection; id: string; current: StoredRecord | null }>();
  private ownSeqs = new Set<number>();
  private prefsJson = new Map<string, string>();
  private remotePrefs: Record<string, unknown> | null = null;
  /** False once the database turned out not to support preference patches. */
  private patchPrefs = true;
  private prefsRevision = 0;
  private lastSeq = 0;
  private serialize = createSerializer();
  private savedLog: SavedRecord[] = [];
  private savedPrefs: Record<string, unknown> = {};
  private queued: Partial<BrainState> | undefined;
  /** Set when this database turns out not to accept connected memories yet. */
  private legacyMemory = false;
  /** Kinds of record this database does not accept yet (its newest migrations haven't run): everything else still saves. */
  private held = new Set<string>();
  private running: Promise<void> | undefined;
  /** Records replaced by another device's version during the last refresh. */
  lastRefreshConflicts = 0;

  constructor(private transport: RecordTransport, private onRemoteChange: () => void = () => {}) {}

  get saving() { return !!this.running; }
  get pendingConflicts() { return this.conflicted.size; }

  /** Loads the workspace, or returns null if the database does not support records yet. */
  async load(): Promise<Partial<BrainState> | null> {
    // Accounts already on per-record storage (nearly all loads) read preferences and records together and skip
    // the migration call, which locks the account row. Otherwise migrate first, then read.
    const [early, earlyRows] = await Promise.all([
      this.transport.readPreferences().catch(() => null),
      this.transport.readRecords().catch(() => null),
    ]);
    let prefs: { state: Record<string, unknown>; revision: number };
    let rows: StoredRecord[];
    if (early?.layout === 2 && earlyRows) {
      prefs = early;
      rows = earlyRows;
    } else {
      if (await this.transport.migrate() === "unsupported") return null;
      prefs = await this.transport.readPreferences();
      rows = await this.transport.readRecords();
    }
    this.synced.clear(); this.conflicted.clear(); this.ownSeqs.clear(); this.prefsJson.clear();
    this.prefsRevision = prefs.revision;
    for (const [key, value] of Object.entries(prefs.state)) this.prefsJson.set(key, JSON.stringify(value));
    for (const row of rows) {
      this.lastSeq = Math.max(this.lastSeq, row.seq);
      if (row.data) this.synced.set(recordKey(row.collection, row.id), { revision: row.revision, json: this.serialize(row.data) });
    }
    return assembleState(prefs.state, rows);
  }

  /** Saves the latest state. Calls made while a save is running are coalesced into one follow-up save. */
  save(state: Partial<BrainState>): Promise<void> {
    this.queued = state;
    return this.running ??= this.drain().finally(() => { this.running = undefined; });
  }

  private async drain() {
    while (this.queued) {
      const state = this.queued;
      this.queued = undefined;
      try { await this.saveOnce(state); }
      catch (error) { this.queued ??= state; throw error; }
    }
  }

  private async saveOnce(state: Partial<BrainState>) {
    const changes = diffRecords(state, this.synced, this.serialize).filter(c => !this.conflicted.has(recordKey(c.collection, c.id)));
    for (const whole of batches(changes)) {
      const result = await this.saveBatch(whole);
      const batch = this.held.size ? whole.filter(c => !this.held.has(c.collection)) : whole;
      const byKey = new Map(batch.map(c => [recordKey(c.collection, c.id), c]));
      for (const saved of result.saved) {
        const key = recordKey(saved.collection, saved.id);
        this.synced.set(key, { revision: saved.revision, json: saved.deleted ? null : byKey.get(key)?.json ?? null });
        this.ownSeqs.add(saved.seq);
        this.savedLog.push({ collection: saved.collection as RecordCollection, id: saved.id, revision: saved.revision, seq: saved.seq, data: saved.deleted ? null : byKey.get(key)?.data ?? null });
      }
      for (const conflict of result.conflicts) {
        const key = recordKey(conflict.collection, conflict.id);
        if (!conflict.current) {
          // The record vanished from the server without a tombstone; save it again as new.
          this.synced.delete(key);
          this.queued ??= state;
          continue;
        }
        this.conflicted.set(key, { collection: conflict.collection as RecordCollection, id: conflict.id,
          current: { collection: conflict.collection as RecordCollection, id: conflict.id, ...conflict.current } });
      }
    }
    // Saves are not reported back for deletions of records the server never had.
    for (const change of changes) if (change.baseRevision === 0 && change.data === null) this.synced.delete(recordKey(change.collection, change.id));
    if (this.conflicted.size) this.onRemoteChange();
    await this.savePreferences(state);
    const waiting = [...new Set(changes.filter(c => c.data && this.held.has(c.collection)).map(c => NEWER_COLLECTIONS[c.collection]!))];
    if (waiting.length) throw new Error(`${waiting.join(" and ").replace(/^./, c => c.toUpperCase())} can't be saved to your account until its database is updated. Everything else is saved.`);
  }

  private async saveBatch(whole: RecordChange[]): ReturnType<RecordTransport["saveRecords"]> {
    const batch = this.held.size ? whole.filter(c => !this.held.has(c.collection)) : whole;
    if (!batch.length) return { saved: [], conflicts: [] };
    const wire = (legacy: boolean) => batch.map(({ collection, id, data, baseRevision }) => ({ collection, id, baseRevision,
      data: legacy && collection === "memory" && data ? legacyMemoryRecord(data as unknown as AgentMemory) : data }));
    try {
      return await this.transport.saveRecords(wire(this.legacyMemory));
    } catch (error) {
      const refused = refusedCollection(error);
      if (refused === "") {
        // Nothing was saved, and the database didn't say which kind it doesn't know: send each newer kind on its own.
        const newer = [...new Set(batch.map(c => c.collection).filter(c => Object.hasOwn(NEWER_COLLECTIONS, c)))];
        if (!newer.length) throw error;
        const rest = batch.filter(c => !newer.includes(c.collection));
        if (newer.length === 1 && !rest.length) { this.held.add(newer[0]); return { saved: [], conflicts: [] }; }
        const saved: Awaited<ReturnType<RecordTransport["saveRecords"]>> = { saved: [], conflicts: [] };
        for (const part of [rest, ...newer.map(kind => batch.filter(c => c.collection === kind))]) {
          const result = await this.saveBatch(part);
          saved.saved.push(...result.saved);
          saved.conflicts.push(...result.conflicts);
        }
        return saved;
      }
      if (refused && Object.hasOwn(NEWER_COLLECTIONS, refused) && !this.held.has(refused)) {
        this.held.add(refused);
        return this.saveBatch(whole);
      }
      // A database still on the older memory rules rejects the whole batch, so retrying without the new fields also rescues the other records.
      if (this.legacyMemory || !batch.some(c => c.collection === "memory") || refused !== "memory") throw error;
      this.legacyMemory = true;
      return this.transport.saveRecords(wire(true));
    }
  }

  /** The open chat is a preference and can be large; like records, a value that is the same object is serialized once. */
  private prefJson(value: unknown): string { return value && typeof value === "object" ? this.serialize(value) : JSON.stringify(value); }

  private async savePreferences(state: Partial<BrainState>) {
    const prefs = preferencesOf(state);
    const json = new Map(Object.entries(prefs).map(([key, value]) => [key, this.prefJson(value)]));
    const changed = [...json].filter(([key, value]) => this.prefsJson.get(key) !== value).map(([key]) => key);
    if (!changed.length) return;
    // Only the changed fields go over the wire: every edit adds an audit entry, and sending all preferences
    // re-uploaded the whole active chat with it. Fields this device no longer has are dropped on the server.
    let removed = [...this.prefsJson.keys()].filter(key => !json.has(key));
    let base = this.prefsRevision;
    let payload: Record<string, unknown> = prefs;
    let remoteState: Record<string, unknown> | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        let revision: number | "unsupported" = "unsupported";
        if (this.patchPrefs && this.transport.savePreferencesPatch) {
          revision = await this.transport.savePreferencesPatch(Object.fromEntries(changed.map(key => [key, prefs[key as keyof typeof prefs]])), removed, base);
          if (revision === "unsupported") this.patchPrefs = false;
        }
        if (revision === "unsupported") revision = await this.transport.savePreferences(payload, base);
        this.prefsRevision = revision;
        // After a conflict, fields this device did not change keep their last-saved value here on purpose: the
        // local state still holds it, so `refresh` sees them as unedited and takes the other device's value.
        // Recording the other device's value instead made the stale local one look like an edit, and the next
        // save sent it back. What `refresh` applies is the merged result, so this device's winning values stay.
        if (remoteState) this.remotePrefs = { ...remoteState, ...Object.fromEntries(changed.map(key => [key, prefs[key as keyof typeof prefs]])) };
        for (const key of removed) this.prefsJson.delete(key);
        for (const key of changed) this.prefsJson.set(key, json.get(key)!);
        for (const key of changed) this.savedPrefs[key] = prefs[key as keyof typeof prefs];
        return;
      } catch (error) {
        if (!(error instanceof PreferencesConflict) || attempt > 0) throw error;
        // Keep this device's changed fields, take everything else from the server.
        const remote = await this.transport.readPreferences();
        remoteState = remote.state;
        payload = { ...remote.state, ...Object.fromEntries(changed.map(key => [key, prefs[key as keyof typeof prefs]])) };
        removed = [];
        base = remote.revision;
        this.remotePrefs = remote.state;
        this.onRemoteChange();
      }
    }
  }

  /**
   * Applies changes saved by other devices. `latest` is read after the network calls, and everything after
   * that is synchronous, so edits made while changes were downloading are never overwritten.
   * Returns the updated state, or null if nothing changed.
   */
  async refresh<T extends Partial<BrainState>>(latest: () => T | null | undefined): Promise<T | null> {
    if (this.running) return null;
    const rows = await this.transport.readRecords(this.lastSeq);
    let prefsRemote = this.remotePrefs;
    this.remotePrefs = null;
    const revision = await this.transport.preferencesRevision();
    if (revision !== this.prefsRevision) {
      const remote = await this.transport.readPreferences();
      prefsRemote = remote.state;
      this.prefsRevision = remote.revision;
    }
    const current = latest();
    if (this.running || !current) return null; // A save started while reading; refresh again later.
    let next = current;
    this.lastRefreshConflicts = 0;
    // Kept up to date as rows are applied. Rebuilding it after each one made catching up on many changes quadratic.
    const local = new Map<string, object>();
    if (rows.length) indexLocal(next, local);
    const apply: StoredRecord[] = [];
    for (const row of rows) {
      this.lastSeq = Math.max(this.lastSeq, row.seq);
      if (this.ownSeqs.delete(row.seq)) continue;
      const key = recordKey(row.collection, row.id);
      const item = local.get(key);
      const known = this.synced.get(key)?.json ?? null;
      const localJson = item ? this.serialize(item) : null;
      // An unsaved local edit is left alone; saving it conflicts, and the server version is applied then.
      const wasConflict = this.conflicted.has(key);
      if (!wasConflict && known !== localJson) continue;
      if (wasConflict) this.lastRefreshConflicts++;
      const data = row.deleted ? null : row.data;
      this.synced.set(key, { revision: row.revision, json: data ? this.serialize(data) : null });
      this.conflicted.delete(key);
      if (data) local.set(key, data); else local.delete(key);
      apply.push(row);
    }
    next = applyStoredRecords(next, apply);
    for (const [key, conflict] of this.conflicted) {
      if (conflict.current) next = this.applyRow(next, conflict.current);
      this.conflicted.delete(key);
      this.lastRefreshConflicts++;
    }
    if (prefsRemote) {
      for (const [key, value] of Object.entries(prefsRemote)) {
        const remoteJson = JSON.stringify(value);
        const localJson = JSON.stringify((next as Record<string, unknown>)[key]);
        if (localJson === remoteJson) { this.prefsJson.set(key, remoteJson); continue; }
        if (localJson !== this.prefsJson.get(key)) continue; // Changed here too: this device's value is saved next.
        next = { ...next, [key]: value };
        this.prefsJson.set(key, remoteJson);
      }
    }
    return next === current ? null : next;
  }

  private applyRow<T extends Partial<BrainState>>(state: T, row: StoredRecord): T {
    const key = recordKey(row.collection, row.id);
    const data = row.deleted ? null : row.data;
    this.synced.set(key, { revision: row.revision, json: data ? this.serialize(data) : null });
    this.conflicted.delete(key);
    return applyStoredRecord(state, row.collection, row.id, data);
  }

  /** Record writes confirmed since the last call (used by the server agent to tell the browser what it saved). */
  takeSaved(): SavedRecord[] {
    const saved = this.savedLog;
    this.savedLog = [];
    return saved;
  }

  /** Preference fields this engine changed on the server since the last call. */
  takeSavedPreferences(): Record<string, unknown> {
    const saved = this.savedPrefs;
    this.savedPrefs = {};
    return saved;
  }

  /**
   * Applies records and preferences another writer (the server agent) already saved for this account, and
   * records them as in sync, so they are neither uploaded again nor reported as conflicts.
   */
  adopt<T extends Partial<BrainState>>(state: T, rows: SavedRecord[], prefs: Record<string, unknown> = {}): T {
    let next = state;
    for (const row of rows) {
      this.ownSeqs.add(row.seq);
      const key = recordKey(row.collection, row.id);
      const known = this.synced.get(key);
      if (known && known.revision > row.revision) continue; // Already have something newer.
      this.synced.set(key, { revision: row.revision, json: row.data ? this.serialize(row.data) : null });
      this.conflicted.delete(key);
      next = applyStoredRecord(next, row.collection, row.id, row.data);
    }
    for (const [key, value] of Object.entries(prefs)) {
      this.prefsJson.set(key, JSON.stringify(value));
      next = { ...next, [key]: value };
    }
    return next;
  }

  /** True when the state has record or preference edits the server has not confirmed. */
  hasUnsavedChanges(state: Partial<BrainState>): boolean {
    if (this.running || this.queued || this.conflicted.size) return true;
    if (diffRecords(state, this.synced, this.serialize).length) return true;
    return Object.entries(preferencesOf(state)).some(([key, value]) => this.prefsJson.get(key) !== this.prefJson(value));
  }
}

function indexLocal(state: Partial<BrainState>, into: Map<string, object>) {
  for (const collection of RECORD_COLLECTIONS)
    for (const { id, data } of collectionRecords(state, collection)) into.set(recordKey(collection, id), data);
}

function batches(changes: RecordChange[]): RecordChange[][] {
  const result: RecordChange[][] = [];
  let current: RecordChange[] = [], bytes = 0;
  for (const change of changes) {
    const size = change.json?.length || 0;
    if (current.length && (current.length >= BATCH_RECORDS || bytes + size > BATCH_BYTES)) { result.push(current); current = []; bytes = 0; }
    current.push(change);
    bytes += size;
  }
  if (current.length) result.push(current);
  return result;
}
