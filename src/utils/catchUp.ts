import type { BrainState } from "../types";

/** When Catch up was last closed on this device. The first time, the last three days count as new. */
const key = (user: string) => `synapse_last_look_${user}`;
export function lastLook(user: string, now = Date.now()): string {
  const first = new Date(now - 3 * 86_400_000).toISOString();
  try { const at = localStorage.getItem(key(user)); return at && Number.isFinite(Date.parse(at)) ? at : first; } catch { return first; }
}
export function markLooked(user: string): void { try { localStorage.setItem(key(user), new Date().toISOString()); } catch { /* Shown again next time. */ } }

const LISTS = ["tasks", "habits", "trackerItems", "followUps"] as const;
/** Opens Catch up from anywhere. */
export const openCatchUp = () => window.dispatchEvent(new Event("synapse-catch-up"));

/** Reverses exactly what one step changed, so undoing it later keeps everything done since. */
export function undoOf(before: BrainState, after: BrainState): (state: BrainState) => BrainState {
  const lists = LISTS.filter((l) => before[l] !== after[l]).map((l) => {
    const old = new Map(((before[l] || []) as { id: string }[]).map((r) => [r.id, r])), now = (after[l] || []) as { id: string }[];
    return { l, added: new Set(now.filter((r) => !old.has(r.id)).map((r) => r.id)), changed: new Map(now.flatMap((r) => { const was = old.get(r.id); return was && was !== r ? [[r.id, was] as const] : []; })) };
  });
  const radar = before.preferences?.radar !== after.preferences?.radar ? { was: before.preferences?.radar?.snoozed || {}, set: Object.keys(after.preferences?.radar?.snoozed || {}).filter((k) => before.preferences?.radar?.snoozed?.[k] !== after.preferences?.radar?.snoozed?.[k]) } : null;
  return (state) => {
    let next = state;
    for (const { l, added, changed } of lists) next = { ...next, [l]: ((next[l] || []) as { id: string }[]).filter((r) => !added.has(r.id)).map((r) => changed.get(r.id) || r) } as BrainState;
    if (radar) {
      const snoozed = { ...next.preferences?.radar?.snoozed };
      for (const k of radar.set) { if (radar.was[k]) snoozed[k] = radar.was[k]; else delete snoozed[k]; }
      next = { ...next, preferences: { ...next.preferences, radar: { snoozed } } };
    }
    return next;
  };
}
