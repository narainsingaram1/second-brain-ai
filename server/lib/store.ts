import type { SupabaseClient } from "@supabase/supabase-js";
import type { RecordTransport } from "../../src/services/recordSync";
import { supabaseRecordTransport } from "../../src/services/supabaseBrain";
import type { AppUpdate, FollowUp } from "../../src/types";
import { HttpError } from "./http";

/** Runs `work` over `items`, at most `limit` at a time, and waits for all of them; the first error is rethrown. */
async function inBatches<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += limit) await Promise.all(items.slice(i, i + limit).map(work));
}

export type ActionTier = "internal" | "external_reversible" | "external_irreversible";
export type ActionStatus = "proposed" | "approved" | "rejected" | "executing" | "executed" | "failed";
export interface ActionRow {
  id: string; tool: string; tier: ActionTier; summary: string; reason: string; payload: Record<string, unknown>; payload_hash: string;
  status: ActionStatus; conversation_id: string | null; message_id: string | null; created_at: string; expires_at: string; result: unknown;
}
export interface SealedRow { ciphertext: string; iv: string; keyVersion: number; hint: string; updatedAt: string }
/** A connected app: google, github or mcp:<name>. accountEmail is the account there, or the server's host. */
export interface ConnectionRow { provider: string; label: string; watch: boolean; config: Record<string, unknown> | null; accountEmail: string; scopes: string[]; status: "active" | "needs_reconnect"; connectedAt: string; lastUsedAt: string | null; lastError: string | null }
export type NewConnection = Pick<ConnectionRow, "provider" | "accountEmail" | "scopes" | "status"> & Partial<Pick<ConnectionRow, "label" | "config">>;
export type NewUpdate = Omit<AppUpdate, "id" | "status" | "createdAt"> & { externalId: string };
export interface TelegramLinkRow { linked: boolean; username: string | null; timeZone: string; briefEnabled: boolean; briefHour: number; alertsEnabled: boolean }
export interface TelegramPrefs { timeZone?: string; briefEnabled?: boolean; briefHour?: number; alertsEnabled?: boolean }
export interface HealthSyncRow { hint: string; createdAt: string; lastSyncAt: string | null; lastSyncDays: number | null; lastSyncSource: string | null }
export type RoutineRunStatus = "running" | "done" | "skipped" | "failed";
export interface RoutineRunRow { id: string; routineId: string; slot: string; status: RoutineRunStatus; summary: string | null; changes: number; approvals: number; startedAt: string; finishedAt: string | null }
export interface AuditInput { actor: "user" | "assistant" | "system"; action: string; entityType?: string; entityId?: string; title?: string; actionId?: string; metadata?: Record<string, unknown> }

/** Everything the server reads or writes for one signed-in user. Supabase in production, memory in tests. */
export interface ServerStore {
  userId: string;
  records: RecordTransport;
  getSecret(name: string): Promise<SealedRow | null>;
  putSecret(name: string, row: Omit<SealedRow, "updatedAt">): Promise<void>;
  deleteSecret(name: string): Promise<void>;
  appendAudit(entry: AuditInput): Promise<void>;
  /** How many audit entries with this action were written since the given time (used for rate limits). */
  countAudit(action: string, sinceIso: string): Promise<number>;
  proposeAction(input: { tool: string; tier: ActionTier; summary: string; reason: string; payload: Record<string, unknown>; conversationId?: string; messageId?: string }): Promise<ActionRow>;
  getAction(id: string): Promise<ActionRow | null>;
  listPendingActions(): Promise<ActionRow[]>;
  decideAction(id: string, decision: "approve" | "reject", payloadHash: string): Promise<ActionRow>;
  claimAction(id: string): Promise<ActionRow>;
  completeAction(id: string, ok: boolean, result: unknown): Promise<void>;
  getEmbedding(key: string): Promise<number[] | undefined>;
  putEmbedding(key: string, vector: number[]): Promise<void>;
  /** Cached vectors for many keys in a few queries (a search looks up every passage at once). */
  getEmbeddings(keys: string[]): Promise<Map<string, number[]>>;
  putEmbeddings(entries: Array<[string, number[]]>): Promise<void>;
  documentTexts(ids: string[]): Promise<Map<string, string>>;
  getConnection(provider: string): Promise<ConnectionRow | null>;
  /** Every connected app, oldest first. */
  listConnections(): Promise<ConnectionRow[]>;
  putConnection(row: NewConnection): Promise<void>;
  markConnection(provider: string, patch: { status?: ConnectionRow["status"]; lastError?: string | null; used?: boolean; watch?: boolean }): Promise<void>;
  deleteConnection(provider: string): Promise<void>;
  /** Takes the right to check every app last checked before this time, so two checks never run at once. */
  claimChecks(beforeIso: string): Promise<string[]>;
  /** Which of these were already stored. */
  knownUpdates(source: string, externalIds: string[]): Promise<Set<string>>;
  /** Stores what is new and returns how many were. */
  addUpdates(updates: NewUpdate[]): Promise<number>;
  /** News not dealt with yet, newest first. */
  listUpdates(limit: number): Promise<AppUpdate[]>;
  setUpdates(ids: string[], status: AppUpdate["status"]): Promise<number>;
  pruneUpdates(beforeIso: string): Promise<void>;
  /** Live follow-ups, without loading the rest of the workspace. */
  listFollowUps(): Promise<Array<{ data: FollowUp; revision: number }>>;
  getTelegramLink(): Promise<TelegramLinkRow | null>;
  beginTelegramLink(codeHash: string, timeZone: string): Promise<void>;
  setTelegramPrefs(prefs: TelegramPrefs): Promise<void>;
  deleteTelegramLink(): Promise<void>;
  getHealthSync(): Promise<HealthSyncRow | null>;
  /** Replaces the account's phone sync token (only its hash is stored). */
  setHealthSyncToken(tokenHash: string, hint: string): Promise<void>;
  deleteHealthSync(): Promise<void>;
  /** Starts the run for this routine and slot. Null if that slot already ran (or is running). */
  claimRoutineRun(routineId: string, slot: string): Promise<string | null>;
  finishRoutineRun(id: string, outcome: { status: Exclude<RoutineRunStatus, "running">; summary: string; changes?: number; approvals?: number }): Promise<void>;
  /** The most recent runs, newest first. */
  listRoutineRuns(limit: number): Promise<RoutineRunRow[]>;
  /** Runs that used the assistant (not skipped) since the given time, for the daily limit. */
  countRoutineRuns(sinceIso: string): Promise<number>;
  /** Stores an image into the private note-images bucket (optional in test stores). */
  putNoteImage?(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

const EMBEDDING_KEYS_PER_QUERY = 150;
const EMBEDDING_QUERIES_AT_ONCE = 4;

/** Maps a Postgres error from one of our RPCs to a message the user can act on. */
function rpcError(error: { code?: string; message?: string } | null, fallback: string): never {
  if (error?.code === "40001") throw new HttpError(409, error.message || fallback);
  if (error?.code === "54000") throw new HttpError(429, error.message || fallback);
  if (error?.code === "22023" || error?.code === "23514") throw new HttpError(400, fallback);
  throw new HttpError(502, fallback);
}

export const routineRun = (r: Record<string, any>): RoutineRunRow => ({ id: r.id, routineId: r.routine_id, slot: r.slot, status: r.status, summary: r.summary ?? null,
  changes: Number(r.changes) || 0, approvals: Number(r.approvals) || 0, startedAt: new Date(r.started_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null });

/** Works before the migration that adds label, watch and config too: they are simply absent. */
export const connectionRow = (r: Record<string, any>): ConnectionRow => ({ provider: r.provider, label: r.label || (r.provider === "google" ? "Google" : r.provider), watch: r.watch === true, config: r.config ?? null, accountEmail: r.account_email, scopes: r.scopes,
  status: r.status, connectedAt: r.connected_at, lastUsedAt: r.last_used_at, lastError: r.last_error });
const time = (v: unknown) => new Date(v as string).toISOString();
export const updateRow = (r: Record<string, any>): AppUpdate => ({ id: r.id, source: r.source, kind: r.kind, title: r.title, detail: r.detail, ...(r.link ? { link: r.link } : {}), ...(r.ref ? { ref: r.ref } : {}),
  importance: r.importance, why: r.why, next: r.next, status: r.status, happenedAt: time(r.happened_at), createdAt: time(r.created_at) });
export const updateColumns = (u: NewUpdate) => ({ source: u.source, external_id: u.externalId, kind: u.kind, title: u.title.slice(0, 300), detail: u.detail.slice(0, 500), link: u.link?.startsWith("https://") ? u.link.slice(0, 2000) : null,
  ref: u.ref?.slice(0, 300) ?? null, importance: u.importance, why: u.why.slice(0, 200), next: u.next, happened_at: u.happenedAt });

export function supabaseStore(userId: string, client: SupabaseClient): ServerStore {
  return {
    userId,
    records: supabaseRecordTransport(userId, client),
    async getSecret(name) {
      const { data, error } = await client.from("user_secrets").select("ciphertext,iv,key_version,hint,updated_at").eq("user_id", userId).eq("name", name).maybeSingle();
      if (error) rpcError(error, "Could not read your stored credentials.");
      return data ? { ciphertext: data.ciphertext, iv: data.iv, keyVersion: data.key_version, hint: data.hint, updatedAt: data.updated_at } : null;
    },
    async putSecret(name, row) {
      const { error } = await client.from("user_secrets").upsert({ user_id: userId, name, ciphertext: row.ciphertext, iv: row.iv, key_version: row.keyVersion, hint: row.hint, updated_at: new Date().toISOString() });
      if (error) rpcError(error, "Could not store the credential.");
    },
    async deleteSecret(name) {
      const { error } = await client.from("user_secrets").delete().eq("user_id", userId).eq("name", name);
      if (error) rpcError(error, "Could not remove the credential.");
    },
    async appendAudit(e) {
      const { error } = await client.rpc("append_audit", { p_actor: e.actor, p_action: e.action, p_entity_type: e.entityType ?? null, p_entity_id: e.entityId ?? null,
        p_title: e.title ?? null, p_action_id: e.actionId ?? null, p_metadata: e.metadata ?? {} });
      if (error) rpcError(error, "Could not write the audit log.");
    },
    async countAudit(action, sinceIso) {
      const { count, error } = await client.from("audit_events").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("action", action).gte("at", sinceIso);
      if (error) rpcError(error, "Could not check recent activity.");
      return count || 0;
    },
    async proposeAction(input) {
      const { data, error } = await client.rpc("propose_action", { p_tool: input.tool, p_tier: input.tier, p_summary: input.summary, p_reason: input.reason,
        p_payload: input.payload, p_conversation_id: input.conversationId ?? null, p_message_id: input.messageId ?? null });
      if (error) rpcError(error, "Could not ask for your approval.");
      return data as ActionRow;
    },
    async getAction(id) {
      const { data, error } = await client.from("agent_actions").select("*").eq("id", id).maybeSingle();
      if (error) rpcError(error, "Could not load the action.");
      return data as ActionRow | null;
    },
    async listPendingActions() {
      const { data, error } = await client.from("agent_actions").select("*").eq("status", "proposed").gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(50);
      if (error) rpcError(error, "Could not load actions waiting for approval.");
      return (data || []) as ActionRow[];
    },
    async decideAction(id, decision, payloadHash) {
      const { data, error } = await client.rpc("decide_action", { p_id: id, p_decision: decision, p_payload_hash: payloadHash });
      if (error) rpcError(error, "This action is no longer waiting for a decision.");
      return data as ActionRow;
    },
    async claimAction(id) {
      const { data, error } = await client.rpc("claim_action", { p_id: id });
      if (error) rpcError(error, "This action is not approved or has already run.");
      return data as ActionRow;
    },
    async completeAction(id, ok, result) {
      const { error } = await client.rpc("complete_action", { p_id: id, p_ok: ok, p_result: result ?? null });
      if (error) rpcError(error, "Could not record the action result.");
    },
    async getEmbedding(key) {
      const { data } = await client.from("passage_embeddings").select("vector").eq("user_id", userId).eq("key", key).maybeSingle();
      return data?.vector as number[] | undefined;
    },
    async putEmbedding(key, vector) {
      await client.from("passage_embeddings").upsert({ user_id: userId, key, vector });
    },
    async getEmbeddings(keys) {
      const found = new Map<string, number[]>();
      // Keys are 64-character hashes; 150 per query keeps the request URL well under proxy limits.
      const chunks: string[][] = [];
      for (let i = 0; i < keys.length; i += EMBEDDING_KEYS_PER_QUERY) chunks.push(keys.slice(i, i + EMBEDDING_KEYS_PER_QUERY));
      for (let i = 0; i < chunks.length; i += EMBEDDING_QUERIES_AT_ONCE) {
        await Promise.all(chunks.slice(i, i + EMBEDDING_QUERIES_AT_ONCE).map(async chunk => {
          const { data, error } = await client.from("passage_embeddings").select("key,vector").eq("user_id", userId).in("key", chunk);
          if (error) return; // Missing vectors are embedded again; a cache miss never fails the search.
          for (const row of data || []) found.set(row.key as string, row.vector as number[]);
        }));
      }
      return found;
    },
    async putEmbeddings(entries) {
      const batches: Array<Array<[string, number[]]>> = [];
      for (let i = 0; i < entries.length; i += 100) batches.push(entries.slice(i, i + 100));
      // A few batches at a time instead of one after another. A failed write is only a cache miss (the passage is
      // embedded again on a later search), so it is logged rather than failing a search that already has vectors.
      await inBatches(batches, EMBEDDING_QUERIES_AT_ONCE, async batch => {
        const { error } = await client.from("passage_embeddings").upsert(batch.map(([key, vector]) => ({ user_id: userId, key, vector })));
        if (error) console.warn("[store] Could not cache passage embeddings:", error.message);
      });
    },
    async getConnection(provider) {
      const { data, error } = await client.from("connections").select("*").eq("user_id", userId).eq("provider", provider).maybeSingle();
      if (error) rpcError(error, "Could not read your connections.");
      return data ? connectionRow(data) : null;
    },
    async listConnections() {
      const { data, error } = await client.from("connections").select("*").eq("user_id", userId).order("connected_at");
      if (error) rpcError(error, "Could not read your connections.");
      return (data || []).map(connectionRow);
    },
    async putConnection(row) {
      const { error } = await client.from("connections").upsert({ user_id: userId, provider: row.provider, account_email: row.accountEmail, scopes: row.scopes,
        status: row.status, connected_at: new Date().toISOString(), last_error: null,
        ...(row.label ? { label: row.label } : {}), ...(row.config ? { config: row.config } : {}) });
      if (error) rpcError(error, "Could not save the connection.");
    },
    async markConnection(provider, patch) {
      const update: Record<string, unknown> = {};
      if (patch.status) update.status = patch.status;
      if (patch.lastError !== undefined) update.last_error = patch.lastError?.slice(0, 500) ?? null;
      if (patch.used) update.last_used_at = new Date().toISOString();
      if (patch.watch !== undefined) update.watch = patch.watch;
      if (!Object.keys(update).length) return;
      const { error } = await client.from("connections").update(update).eq("user_id", userId).eq("provider", provider);
      if (error && patch.watch !== undefined) rpcError(error, "Could not change what is watched.");
    },
    async deleteConnection(provider) {
      const { error } = await client.from("connections").delete().eq("user_id", userId).eq("provider", provider);
      if (error) rpcError(error, "Could not remove the connection.");
    },
    async claimChecks(beforeIso) {
      const { data, error } = await client.from("connections").update({ checked_at: new Date().toISOString() }).eq("user_id", userId).eq("status", "active").or(`checked_at.is.null,checked_at.lt.${beforeIso}`).select("provider");
      if (error) rpcError(error, "Could not check your apps.");
      return (data || []).map(r => r.provider as string);
    },
    async knownUpdates(source, externalIds) {
      if (!externalIds.length) return new Set();
      const { data, error } = await client.from("app_updates").select("external_id").eq("user_id", userId).eq("source", source).in("external_id", externalIds);
      if (error) rpcError(error, "Could not read your updates.");
      return new Set((data || []).map(r => r.external_id as string));
    },
    async addUpdates(updates) {
      if (!updates.length) return 0;
      const { data, error } = await client.from("app_updates").upsert(updates.map(u => ({ user_id: userId, ...updateColumns(u) })), { onConflict: "user_id,source,external_id", ignoreDuplicates: true }).select("id");
      if (error) rpcError(error, "Could not save your updates.");
      return data?.length || 0;
    },
    async listUpdates(limit) {
      const { data, error } = await client.from("app_updates").select("*").eq("user_id", userId).neq("status", "done").order("created_at", { ascending: false }).limit(limit);
      if (error) rpcError(error, "Could not load your updates.");
      return (data || []).map(updateRow);
    },
    async setUpdates(ids, status) {
      if (!ids.length) return 0;
      const { data, error } = await client.from("app_updates").update({ status }).eq("user_id", userId).in("id", ids).select("id");
      if (error) rpcError(error, "Could not change your updates.");
      return data?.length || 0;
    },
    async pruneUpdates(beforeIso) {
      await client.from("app_updates").delete().eq("user_id", userId).lt("created_at", beforeIso);
    },
    async listFollowUps() {
      const { data, error } = await client.from("brain_records").select("data,revision").eq("user_id", userId).eq("collection", "followUps").eq("deleted", false).order("id").limit(1000);
      if (error) rpcError(error, "Could not read your follow-ups.");
      return (data || []).map(r => ({ data: r.data as FollowUp, revision: Number(r.revision) }));
    },
    async getTelegramLink() {
      const { data, error } = await client.from("telegram_links").select("chat_id,username,time_zone,brief_enabled,brief_hour,alerts_enabled").eq("user_id", userId).maybeSingle();
      if (error) rpcError(error, "Could not read your Telegram connection.");
      return data ? { linked: data.chat_id !== null, username: data.username, timeZone: data.time_zone, briefEnabled: data.brief_enabled, briefHour: data.brief_hour, alertsEnabled: data.alerts_enabled } : null;
    },
    async beginTelegramLink(codeHash, timeZone) {
      const { error } = await client.rpc("begin_telegram_link", { p_code_hash: codeHash, p_time_zone: timeZone });
      if (error) rpcError(error, "Could not start connecting Telegram.");
    },
    async setTelegramPrefs(prefs) {
      const { error } = await client.rpc("set_telegram_prefs", { p_time_zone: prefs.timeZone ?? null, p_brief_enabled: prefs.briefEnabled ?? null, p_brief_hour: prefs.briefHour ?? null, p_alerts_enabled: prefs.alertsEnabled ?? null });
      if (error) rpcError(error, "Could not save your Telegram settings.");
    },
    async deleteTelegramLink() {
      const { error } = await client.from("telegram_links").delete().eq("user_id", userId);
      if (error) rpcError(error, "Could not disconnect Telegram.");
    },
    async getHealthSync() {
      const { data, error } = await client.from("health_sync_tokens").select("hint,created_at,last_sync_at,last_sync_days,last_sync_source").eq("user_id", userId).maybeSingle();
      if (error) rpcError(error, "Could not read your health sync settings.");
      return data ? { hint: data.hint, createdAt: data.created_at, lastSyncAt: data.last_sync_at, lastSyncDays: data.last_sync_days, lastSyncSource: data.last_sync_source } : null;
    },
    async setHealthSyncToken(tokenHash, hint) {
      const { error } = await client.rpc("set_health_sync_token", { p_token_hash: tokenHash, p_hint: hint });
      if (error) rpcError(error, "Could not create a sync token.");
    },
    async deleteHealthSync() {
      const { error } = await client.from("health_sync_tokens").delete().eq("user_id", userId);
      if (error) rpcError(error, "Could not turn off health sync.");
    },
    async claimRoutineRun(routineId, slot) {
      const { data, error } = await client.from("routine_runs").upsert({ user_id: userId, routine_id: routineId, slot }, { onConflict: "user_id,routine_id,slot", ignoreDuplicates: true }).select("id");
      if (error) rpcError(error, "Could not start the routine.");
      return (data?.[0]?.id as string | undefined) ?? null;
    },
    async finishRoutineRun(id, outcome) {
      const { error } = await client.from("routine_runs").update({ status: outcome.status, summary: outcome.summary.slice(0, 4000), changes: outcome.changes ?? 0,
        approvals: outcome.approvals ?? 0, finished_at: new Date().toISOString() }).eq("id", id).eq("user_id", userId);
      if (error) rpcError(error, "Could not record the routine run.");
    },
    async listRoutineRuns(limit) {
      const { data, error } = await client.from("routine_runs").select("*").eq("user_id", userId).order("started_at", { ascending: false }).limit(limit);
      if (error) rpcError(error, "Could not load routine runs.");
      return (data || []).map(routineRun);
    },
    async countRoutineRuns(sinceIso) {
      const { count, error } = await client.from("routine_runs").select("id", { count: "exact", head: true }).eq("user_id", userId).neq("status", "skipped").gte("started_at", sinceIso);
      if (error) rpcError(error, "Could not check recent routine runs.");
      return count || 0;
    },
    async documentTexts(ids) {
      const texts = new Map<string, string>();
      const batches: string[][] = [];
      for (let i = 0; i < ids.length; i += 50) batches.push(ids.slice(i, i + 50));
      await inBatches(batches, EMBEDDING_QUERIES_AT_ONCE, async batch => {
        const { data, error } = await client.from("study_documents").select("id,content").eq("user_id", userId).in("id", batch);
        if (error) rpcError(error, "Could not load course documents.");
        for (const row of data || []) texts.set(row.id, row.content);
      });
      return texts;
    },
    async putNoteImage(key, bytes, contentType) {
      const { error } = await client.storage.from("note-images").upload(`${userId}/${key}`, bytes, { contentType, upsert: false });
      if (error && !/exists|duplicate/i.test(error.message)) rpcError(error, "Could not store the uploaded image.");
    },
  };
}
