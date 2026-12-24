import type { KnowledgeItem } from "../types";

/** When each note was last opened on this device: note ID to epoch milliseconds. */
export type OpenedNotes = Record<string, number>;
export interface RecentNote { note: KnowledgeItem; at: number; action: "Opened" | "Edited" }

export const RECENT_LIMIT = 50;
const KEY = "synapse.notes.opened";

/** Keeps valid entries only, newest first, up to the limit. */
export function cleanOpened(value: unknown): OpenedNotes {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
    .sort((a, b) => b[1] - a[1])
    .slice(0, RECENT_LIMIT));
}

export const withOpened = (opened: OpenedNotes, id: string, at: number): OpenedNotes => cleanOpened({ ...opened, [id]: at });

/** Notes by when they were last opened or edited (by you, the assistant, or another device), newest first. */
export function recentNotes(notes: KnowledgeItem[], opened: OpenedNotes, limit = RECENT_LIMIT): RecentNote[] {
  const list: RecentNote[] = [];
  for (const note of notes) {
    const edited = Date.parse(note.updatedAt || note.createdAt || "") || 0;
    const seen = opened[note.id] || 0;
    const at = Math.max(edited, seen);
    if (at) list.push({ note, at, action: edited > seen ? "Edited" : "Opened" });
  }
  return list.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Splits a newest-first list under "Today", "Yesterday", "Previous 7 days" and "Earlier". */
export function groupByDay(list: RecentNote[], now = new Date()): { label: string; items: RecentNote[] }[] {
  const daysAgo = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).getTime();
  const [today, yesterday, week] = [daysAgo(0), daysAgo(1), daysAgo(7)];
  const groups: { label: string; items: RecentNote[] }[] = [];
  for (const item of list) {
    const label = item.at >= today ? "Today" : item.at >= yesterday ? "Yesterday" : item.at >= week ? "Previous 7 days" : "Earlier";
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

// ---- Shared store, so both split panes see the same list --------------------------------------------
let current: OpenedNotes | undefined;
const listeners = new Set<() => void>();
export const openedNotes = (): OpenedNotes => {
  if (!current) {
    try { current = cleanOpened(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { current = {}; }
  }
  return current;
};
export const subscribeOpened = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function markNoteOpened(id: string, at = Date.now()) {
  current = withOpened(openedNotes(), id, at);
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable */ }
  listeners.forEach(listener => listener());
}
