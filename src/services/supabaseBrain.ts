import type { SupabaseClient } from "@supabase/supabase-js";
import { getManagedSession, getSupabase } from "./managedAuth";
import type { BrainState } from "../types";
import type { RecordCollection, StoredRecord } from "./brainRecords";
import { PreferencesConflict, RecordRefused, type RecordTransport } from "./recordSync";
import { legacyMemoryRecord, type AgentMemory } from "./agentMemory";

export async function readManagedBrain(knownRevision?: number) {
  const session = await getManagedSession();
  const user = session.currentUser!;
  const client = getSupabase();
  if (knownRevision !== undefined) {
    const { data, error } = await client.from("brains").select("revision").eq("user_id", user.id).maybeSingle();
    if (error) throw new Error("Could not check cloud records. Try again.");
    if ((data?.revision || 0) === knownRevision) return { unchanged: true as const, user, revision: knownRevision, state: null };
  }
  const { data, error } = await client.from("brains").select("state,revision").eq("user_id", user.id).maybeSingle();
  if (error) throw new Error("Could not load cloud records. Try again.");
  return { user, state: data?.state as Partial<BrainState> | null, revision: Number(data?.revision || 0) };
}
export async function writeManagedBrain(state: unknown, revision: number, ownerId: string, client: SupabaseClient<any> = getSupabase()) {
  // Snapshot databases still require the goals array from when the app had goals.
  if (state && typeof state === "object" && !Array.isArray(state)) state = { goals: [], ...state };
  let { data, error } = await client.rpc("save_brain", { p_state: state, p_revision: revision, p_owner_id: ownerId });
  // Older snapshot databases reject connected-memory fields. Only use the compatibility shape when
  // the database confirms that the original memory fails validation and the legacy shape passes.
  // The failed write is atomic: retry with the same owner and revision, without mutating local memory.
  if (error?.code === "22023" && /invalid agent memory/i.test(error.message) && state && typeof state === "object" && "agentMemory" in state) {
    const memory = state.agentMemory as AgentMemory;
    const original = await client.rpc("valid_agent_memory", { m: memory });
    if (!original.error && original.data === false) {
      const legacy = legacyMemoryRecord(memory);
      const compatible = await client.rpc("valid_agent_memory", { m: legacy });
      if (!compatible.error && compatible.data === true) {
        ({ data, error } = await client.rpc("save_brain", { p_state: { ...state, agentMemory: legacy }, p_revision: revision, p_owner_id: ownerId }));
      }
    }
  }
  if (error?.code === "PT409" || error?.code === "40001") throw new Error("Another device saved changes. Export your work, then reload before editing again.");
  if (error?.code === "42501") throw new Error("Your account changed. Reload and sign in again before saving.");
  if (error?.code === "22023" && /invalid agent memory/i.test(error.message)) throw new Error("Cloud memory validation failed. The database may need a memory update or memory may be full.");
  if (error?.code === "22023" && /invalid workspace page/i.test(error.message)) throw new Error("Cloud database rejected a workspace page. Apply the latest workspace schema update, then retry saving. Your changes are still in this tab.");
  if (error) throw new Error(error.code === "22023" ? "Cloud save rejected: invalid workspace data. Export your work before reloading." : "Cloud save failed. Keep this tab open and retry.");
  return { revision: Number(data) };
}

const PAGE = 1000;
/** Per-record storage over Supabase. Every call runs as the signed-in user, so row-level security applies. */
export function supabaseRecordTransport(userId: string, client: SupabaseClient<any> = getSupabase()): RecordTransport {
  const fail = (what: string) => new Error(`Could not ${what}. Check your connection and try again.`);
  return {
    async migrate() {
      const { error } = await client.rpc("migrate_brain_to_records");
      // PostgREST reports a function that is not in the schema as PGRST202: the migration is not applied yet.
      if (error?.code === "PGRST202" || error?.code === "42883") return "unsupported";
      if (error) throw fail("upgrade cloud storage");
      return "records";
    },
    async readPreferences() {
      const { data, error } = await client.from("brains").select("state,revision,layout").eq("user_id", userId).single();
      if (error || !data) throw fail("load your preferences");
      return { state: (data.state || {}) as Record<string, unknown>, revision: Number(data.revision), layout: Number(data.layout) || undefined };
    },
    async preferencesRevision() {
      const { data, error } = await client.from("brains").select("revision").eq("user_id", userId).single();
      if (error || !data) throw fail("check for changes");
      return Number(data.revision);
    },
    async readRecords(sinceSeq) {
      const rows: StoredRecord[] = [];
      // Keyset pages: each page starts after the last seq seen (seq is unique, from one sequence), so every page
      // is an index range scan on (user_id, seq). Offset pages re-read every earlier row and slow down as accounts grow.
      let cursor = sinceSeq;
      for (;;) {
        let query = client.from("brain_records").select("collection,id,data,revision,seq,ord,deleted").eq("user_id", userId);
        if (sinceSeq === undefined) query = query.eq("deleted", false);
        if (cursor !== undefined) query = query.gt("seq", cursor);
        const { data, error } = await query.order("seq").limit(PAGE);
        if (error) throw fail("load your records");
        const page = (data || []).map(r => ({ ...r, collection: r.collection as RecordCollection, revision: Number(r.revision), seq: Number(r.seq), ord: Number(r.ord) }));
        rows.push(...page);
        if (page.length < PAGE) return rows;
        cursor = page[page.length - 1].seq;
      }
    },
    async saveRecords(changes) {
      const { data, error } = await client.rpc("save_records", { p_changes: changes });
      // The database names the record it refused, or names none when it doesn't know that kind of record at all.
      if (error?.code === "22023") throw new RecordRefused(/invalid record (\S+)/i.exec(error.message)?.[1]);
      if (error) throw fail("save your changes");
      return data as Awaited<ReturnType<RecordTransport["saveRecords"]>>;
    },
    async savePreferencesPatch(changes, removed, revision) {
      const { data, error } = await client.rpc("save_brain_prefs_patch", { p_changes: changes, p_removed: removed, p_revision: revision });
      // PostgREST reports a function that is not in the schema as PGRST202: the migration is not applied yet.
      if (error?.code === "PGRST202" || error?.code === "42883") return "unsupported";
      if (error?.code === "PT409" || error?.code === "40001") throw new PreferencesConflict("Preferences changed on another device.");
      if (error) throw fail("save your preferences");
      return Number(data);
    },
    async savePreferences(state, revision) {
      const { data, error } = await client.rpc("save_brain_prefs", { p_state: state, p_revision: revision });
      if (error?.code === "PT409" || error?.code === "40001") throw new PreferencesConflict("Preferences changed on another device.");
      if (error) throw fail("save your preferences");
      return Number(data);
    },
  };
}
