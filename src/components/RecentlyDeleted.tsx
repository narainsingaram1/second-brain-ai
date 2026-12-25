import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import type { BrainState } from "../types";
import { canRestore, forget, onHistoryChange, partsOf, readTrash, restoreEntry, TRASH_COLLECTIONS, TRASH_DAYS, type TrashEntry } from "../services/localHistory";
import "../capture.css";

const when = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000); return days < 1 ? "today" : days === 1 ? "yesterday" : `${days} days ago`; };
/** Settings: what was deleted lately on any device while Synapse was open here, to put back. */
export function RecentlyDeleted({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const user = state.userId || "guest";
  const load = useCallback(() => { readTrash(user).then(setEntries).catch(() => setEntries([])); }, [user]);
  useEffect(() => { load(); return onHistoryChange(load); }, [load]);
  const all = entries || [], parts = new Set(all.filter((e) => e.collection === "study.courses" || e.collection === "workspaces").flatMap((e) => partsOf(e, all).map((p) => p.key)));
  const query = search.trim().toLocaleLowerCase(), listed = all.filter((e) => !parts.has(e.key) && (!query || e.title.toLocaleLowerCase().includes(query)));
  const restore = (e: TrashEntry) => { onChange((prev) => restoreEntry(prev, e, all)); setMessage(`Restored "${e.title}".`); };
  const erase = async (list: TrashEntry[]) => {
    if (!confirm(list.length === 1 ? `Delete "${list[0].title}" for good? It can't be restored after this.` : `Delete all ${list.length} items for good? They can't be restored after this.`)) return;
    await forget(list.flatMap((e) => [e.key, ...partsOf(e, all).map((p) => p.key)])).catch(() => {});
    load();
  };
  return <section className="settings-card" aria-labelledby="deleted-heading">
    <div><h3 id="deleted-heading" className="settings-card-title"><Trash2 size={16} /><span>Recently deleted</span></h3>
      <p className="settings-card-desc">Kept on this device for {TRASH_DAYS} days. Other devices keep their own list.</p></div>
    {all.length > 8 && <input className="w-full px-3 py-2 rounded-lg border border-line bg-raised text-ink text-[13px]" aria-label="Search deleted items" placeholder="Search deleted items…" value={search} onChange={(e) => setSearch(e.target.value)} />}
    {entries && !listed.length && <p className="settings-card-desc">{query ? "Nothing deleted matches that." : "Nothing deleted lately."}</p>}
    <ul className="deleted-list">{listed.slice(0, 100).map((e) => { const inside = partsOf(e, all).length, ok = canRestore(state, e); return <li key={e.key}>
      <span><strong>{e.title}</strong><small>{TRASH_COLLECTIONS[e.collection]}{inside ? ` with ${inside} more inside` : ""}, deleted {when(e.at)}{ok ? "" : ". Its course is gone"}</small></span>
      <button type="button" disabled={!ok} onClick={() => restore(e)}><RotateCcw size={13} aria-hidden="true" />Restore</button>
      <button type="button" aria-label={`Delete ${e.title} for good`} onClick={() => void erase([e])}><Trash2 size={14} /></button></li>; })}</ul>
    {listed.length > 1 && !query && <button type="button" className="deleted-all" onClick={() => void erase(listed)}>Delete all for good</button>}
    {message && <p className="settings-card-desc" role="status">{message}</p>}
  </section>;
}
