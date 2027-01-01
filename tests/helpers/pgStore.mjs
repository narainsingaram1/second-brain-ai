// Server store and record transport over PGlite, calling the same SQL functions the Supabase versions call.
// Tests pass the PreferencesConflict class from the module instance they loaded.

/** The same transport contract as supabaseRecordTransport, over PGlite as the signed-in user. */
export function pgTransport(db, sent, PreferencesConflict = Error, sentPrefs) {
  const rows = r => r.rows.map(x => ({ ...x, revision: Number(x.revision), seq: Number(x.seq), ord: Number(x.ord) }));
  return {
    async migrate() { await db.query('select public.migrate_brain_to_records()'); return 'records'; },
    async readPreferences() { const r = (await db.query('select state, revision, layout from public.brains')).rows[0]; return { state: r.state, revision: Number(r.revision), layout: Number(r.layout) }; },
    async preferencesRevision() { return Number((await db.query('select revision from public.brains')).rows[0].revision); },
    async readRecords(since) {
      return since === undefined
        ? rows(await db.query('select collection, id, data, revision, seq, ord, deleted from public.brain_records where not deleted order by seq'))
        : rows(await db.query('select collection, id, data, revision, seq, ord, deleted from public.brain_records where seq > $1 order by seq', [since]));
    },
    async saveRecords(changes) { sent?.push(changes); return (await db.query('select public.save_records($1::jsonb) as r', [JSON.stringify(changes)])).rows[0].r; },
    async savePreferencesPatch(changes, removed, revision) {
      sentPrefs?.push({ changes, removed });
      try { return Number((await db.query('select public.save_brain_prefs_patch($1::jsonb, $2::text[], $3) as r', [JSON.stringify(changes), removed, revision])).rows[0].r); }
      catch (error) { if (error.code === 'PT409' || error.code === '40001') throw new PreferencesConflict(); throw error; }
    },
    async savePreferences(state, revision) {
      try { return Number((await db.query('select public.save_brain_prefs($1::jsonb, $2) as r', [JSON.stringify(state), revision])).rows[0].r); }
      catch (error) { if (error.code === 'PT409' || error.code === '40001') throw new PreferencesConflict(); throw error; }
    },
  };
}


const connection = r => ({ provider: r.provider, label: r.label || (r.provider === 'google' ? 'Google' : r.provider), watch: r.watch, config: r.config, accountEmail: r.account_email, scopes: r.scopes, status: r.status, connectedAt: String(r.connected_at), lastUsedAt: r.last_used_at && String(r.last_used_at), lastError: r.last_error });

/** A ServerStore (server/lib/store.ts) for one user, backed by PGlite. Call asUser(userId) before using it. */
export function pgStore(db, userId, PreferencesConflict, HttpError) {
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const rpc = async (fn, fallback) => {
    try { return await fn(); }
    catch (error) {
      if (!HttpError) throw error;
      if (error.code === '40001') throw new HttpError(409, error.message || fallback);
      if (error.code === '54000') throw new HttpError(429, error.message);
      throw new HttpError(400, fallback);
    }
  };
  return {
    userId,
    records: pgTransport(db, undefined, PreferencesConflict),
    async getSecret(name) {
      const r = await one('select ciphertext, iv, key_version, hint, updated_at from public.user_secrets where name = $1', [name]);
      return r ? { ciphertext: r.ciphertext, iv: r.iv, keyVersion: r.key_version, hint: r.hint, updatedAt: String(r.updated_at) } : null;
    },
    async putSecret(name, row) {
      await db.query(`insert into public.user_secrets (user_id, name, ciphertext, iv, key_version, hint) values ($1, $2, $3, $4, $5, $6)
        on conflict (user_id, name) do update set ciphertext = excluded.ciphertext, iv = excluded.iv, key_version = excluded.key_version, hint = excluded.hint, updated_at = now()`,
        [userId, name, row.ciphertext, row.iv, row.keyVersion, row.hint]);
    },
    async deleteSecret(name) { await db.query('delete from public.user_secrets where name = $1', [name]); },
    async appendAudit(e) {
      await db.query('select public.append_audit($1, $2, $3, $4, $5, $6, $7::jsonb)', [e.actor, e.action, e.entityType ?? null, e.entityId ?? null, e.title ?? null, e.actionId ?? null, JSON.stringify(e.metadata ?? {})]);
    },
    async countAudit(action, since) { return (await one('select count(*)::int as n from public.audit_events where action = $1 and at >= $2', [action, since])).n; },
    proposeAction: i => rpc(() => one('select * from public.propose_action($1, $2, $3, $4, $5::jsonb, $6, $7)', [i.tool, i.tier, i.summary, i.reason, JSON.stringify(i.payload), i.conversationId ?? null, i.messageId ?? null]), 'Could not ask for approval.'),
    async getAction(id) { return (await one('select * from public.agent_actions where id = $1', [id])) || null; },
    async listPendingActions() { return (await db.query("select * from public.agent_actions where status = 'proposed' and expires_at > now() order by created_at desc")).rows; },
    decideAction: (id, decision, hash) => rpc(() => one('select * from public.decide_action($1, $2, $3)', [id, decision, hash]), 'This action is no longer waiting for a decision.'),
    claimAction: id => rpc(() => one('select * from public.claim_action($1)', [id]), 'This action is not approved or has already run.'),
    async completeAction(id, ok, result) { await db.query('select public.complete_action($1, $2, $3::jsonb)', [id, ok, JSON.stringify(result ?? null)]); },
    async getEmbedding(key) { return (await one('select vector from public.passage_embeddings where key = $1', [key]))?.vector; },
    async putEmbedding(key, vector) { await db.query('insert into public.passage_embeddings (user_id, key, vector) values ($1, $2, $3) on conflict do nothing', [userId, key, vector]); },
    embeddingQueries: 0,
    async getEmbeddings(keys) {
      this.embeddingQueries++;
      const rows = (await db.query('select key, vector from public.passage_embeddings where key = any($1::text[])', [keys])).rows;
      return new Map(rows.map(r => [r.key, r.vector]));
    },
    async putEmbeddings(entries) { for (const [key, vector] of entries) await this.putEmbedding(key, vector); },
    async getConnection(provider) {
      const r = await one('select * from public.connections where provider = $1', [provider]);
      return r ? connection(r) : null;
    },
    async listConnections() { return (await db.query('select * from public.connections order by connected_at')).rows.map(connection); },
    async claimChecks(before) { return (await db.query("update public.connections set checked_at = now() where status = 'active' and (checked_at is null or checked_at < $1) returning provider", [before])).rows.map(r => r.provider); },
    async knownUpdates(source, ids) { return new Set((await db.query('select external_id from public.app_updates where source = $1 and external_id = any($2::text[])', [source, ids])).rows.map(r => r.external_id)); },
    async addUpdates(updates) {
      let added = 0;
      for (const u of updates) added += (await db.query(`insert into public.app_updates (source, external_id, kind, title, detail, link, ref, importance, why, next, happened_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        on conflict (user_id, source, external_id) do nothing returning id`, [u.source, u.externalId, u.kind, u.title, u.detail, u.link ?? null, u.ref ?? null, u.importance, u.why, u.next, u.happenedAt])).rows.length;
      return added;
    },
    async listUpdates(limit) {
      return (await db.query("select * from public.app_updates where status <> 'done' order by created_at desc limit $1", [limit])).rows.map(r => ({ id: r.id, source: r.source, kind: r.kind, title: r.title, detail: r.detail, link: r.link ?? undefined, ref: r.ref ?? undefined,
        importance: r.importance, why: r.why, next: r.next, status: r.status, happenedAt: new Date(r.happened_at).toISOString(), createdAt: new Date(r.created_at).toISOString() }));
    },
    async setUpdates(ids, status) { return (await db.query('update public.app_updates set status = $2 where id = any($1::uuid[]) returning id', [ids, status])).rows.length; },
    async pruneUpdates(before) { await db.query('delete from public.app_updates where created_at < $1', [before]); },
    async listFollowUps() { return (await db.query("select data, revision from public.brain_records where collection = 'followUps' and not deleted order by id")).rows.map(r => ({ data: r.data, revision: Number(r.revision) })); },
    async putConnection(row) {
      await db.query(`insert into public.connections (user_id, provider, account_email, scopes, status, label, config) values ($1, $2, $3, $4, $5, $6, $7::jsonb)
        on conflict (user_id, provider) do update set account_email = excluded.account_email, scopes = excluded.scopes, status = excluded.status, connected_at = now(), last_error = null, label = coalesce(excluded.label, connections.label), config = coalesce(excluded.config, connections.config)`,
        [userId, row.provider, row.accountEmail, row.scopes, row.status, row.label ?? null, row.config ? JSON.stringify(row.config) : null]);
    },
    async markConnection(provider, patch) {
      if (patch.status) await db.query('update public.connections set status = $2 where provider = $1', [provider, patch.status]);
      if (patch.lastError !== undefined) await db.query('update public.connections set last_error = $2 where provider = $1', [provider, patch.lastError]);
      if (patch.watch !== undefined) await db.query('update public.connections set watch = $2 where provider = $1', [provider, patch.watch]);
      if (patch.used) await db.query('update public.connections set last_used_at = now() where provider = $1', [provider]);
    },
    async deleteConnection(provider) { await db.query('delete from public.connections where provider = $1', [provider]); },
    async getTelegramLink() {
      const r = await one('select * from public.telegram_links');
      return r ? { linked: r.chat_id !== null, username: r.username, timeZone: r.time_zone, briefEnabled: r.brief_enabled, briefHour: r.brief_hour, alertsEnabled: r.alerts_enabled } : null;
    },
    async beginTelegramLink(hash, zone) { await db.query('select public.begin_telegram_link($1, $2)', [hash, zone]); },
    async setTelegramPrefs(p) { await db.query('select public.set_telegram_prefs($1, $2, $3, $4)', [p.timeZone ?? null, p.briefEnabled ?? null, p.briefHour ?? null, p.alertsEnabled ?? null]); },
    async deleteTelegramLink() { await db.query('delete from public.telegram_links'); },
    async getHealthSync() {
      const r = await one('select hint, created_at, last_sync_at, last_sync_days, last_sync_source from public.health_sync_tokens');
      return r ? { hint: r.hint, createdAt: String(r.created_at), lastSyncAt: r.last_sync_at && String(r.last_sync_at), lastSyncDays: r.last_sync_days, lastSyncSource: r.last_sync_source } : null;
    },
    async setHealthSyncToken(hash, hint) { await db.query('select public.set_health_sync_token($1, $2)', [hash, hint]); },
    async deleteHealthSync() { await db.query('delete from public.health_sync_tokens'); },
    async claimRoutineRun(routineId, slot) {
      return (await one('insert into public.routine_runs (user_id, routine_id, slot) values ($1, $2, $3) on conflict (user_id, routine_id, slot) do nothing returning id', [userId, routineId, slot]))?.id ?? null;
    },
    async finishRoutineRun(id, o) {
      await db.query('update public.routine_runs set status = $2, summary = $3, changes = $4, approvals = $5, finished_at = now() where id = $1', [id, o.status, o.summary.slice(0, 4000), o.changes ?? 0, o.approvals ?? 0]);
    },
    async listRoutineRuns(limit) {
      return (await db.query('select * from public.routine_runs order by started_at desc limit $1', [limit])).rows.map(r => ({ id: r.id, routineId: r.routine_id, slot: r.slot, status: r.status,
        summary: r.summary, changes: r.changes, approvals: r.approvals, startedAt: new Date(r.started_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null }));
    },
    async countRoutineRuns(since) { return (await one("select count(*)::int as n from public.routine_runs where status <> 'skipped' and started_at >= $1", [since])).n; },
    async documentTexts(ids) { return new Map((await db.query('select id, content from public.study_documents where id = any($1)', [ids])).rows.map(r => [r.id, r.content])); },
  };
}
