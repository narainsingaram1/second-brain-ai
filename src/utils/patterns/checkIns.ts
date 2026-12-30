import type { BrainState, CheckIn, JournalEntry } from "../../types";
import { isValidDate } from "../events";
import { getLocalDateString } from "../habitStreaks";

/** The daily check-in: four quick ratings and what was true that day. It is what most patterns are measured against. */
export const RATINGS = [
  { key: "mood", label: "Mood", low: "Low", high: "Great" },
  { key: "energy", label: "Energy", low: "Drained", high: "Full" },
  { key: "focus", label: "Focus", low: "Scattered", high: "Sharp" },
  { key: "stress", label: "Stress", low: "Calm", high: "A lot" },
] as const;
export type RatingKey = typeof RATINGS[number]["key"];
export const MAX_FACTORS = 12;
/** Offered until the user has their own. */
export const FACTOR_IDEAS = ["Late caffeine", "Alcohol", "Screens in bed", "Saw friends", "Time outside", "Nap", "Skipped a meal", "Studied somewhere else"];

export const checkInId = (date: string) => `checkin-${date}`;
const rating = (value: unknown) => { const n = Math.round(Number(value)); return value !== null && value !== "" && Number.isFinite(n) && n >= 1 && n <= 5 ? n : undefined; };
export function cleanFactors(value: unknown): string[] {
  const seen = new Map<string, string>();
  for (const v of Array.isArray(value) ? value : []) {
    const text = typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    if (text && !seen.has(text.toLocaleLowerCase())) seen.set(text.toLocaleLowerCase(), text);
  }
  return [...seen.values()].slice(0, MAX_FACTORS);
}

export function normalizeCheckIn(raw: unknown): CheckIn | undefined {
  const r = raw as Partial<CheckIn> | null;
  if (!r || typeof r !== "object" || !isValidDate(r.date)) return undefined;
  const now = new Date().toISOString(), out: CheckIn = { id: checkInId(r.date as string), date: r.date as string, factors: cleanFactors(r.factors),
    createdAt: typeof r.createdAt === "string" ? r.createdAt : now, updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : now };
  for (const { key } of RATINGS) { const v = rating(r[key]); if (v) out[key] = v; }
  if (typeof r.note === "string" && r.note.trim()) out.note = r.note.trim().slice(0, 1000);
  return out;
}
/** One per day; the one changed last wins. */
export function normalizeCheckIns(raw: unknown): CheckIn[] {
  const byDate = new Map<string, CheckIn>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const c = normalizeCheckIn(item), old = c && byDate.get(c.date);
    if (c && (!old || old.updatedAt <= c.updatedAt)) byDate.set(c.date, c);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export const checkInFor = (state: Pick<BrainState, "checkIns">, date: string) => state.checkIns?.find(c => c.date === date);
export const isRated = (c: CheckIn | undefined) => !!c && RATINGS.some(r => c[r.key] !== undefined);

/** Saves part of a day's check-in, keeping the rest. An empty one is removed. */
export function withCheckIn(state: BrainState, date: string, change: Partial<Pick<CheckIn, RatingKey | "factors" | "note">>): BrainState {
  const now = new Date().toISOString(), old = checkInFor(state, date);
  const next = normalizeCheckIn({ ...(old || { date, createdAt: now }), ...change, date, updatedAt: now })!;
  const rest = (state.checkIns || []).filter(c => c.date !== date);
  return { ...state, checkIns: isRated(next) || next.factors.length || next.note ? [...rest, next].sort((a, b) => a.date.localeCompare(b.date)) : rest };
}

/** The user's own factors, most used first, then ideas to fill the row. */
export function factorChoices(state: Pick<BrainState, "checkIns">, today = getLocalDateString(), size = 8): string[] {
  const count = new Map<string, { text: string; n: number }>();
  for (const c of state.checkIns || []) for (const f of c.factors) { const k = f.toLocaleLowerCase(), e = count.get(k); count.set(k, { text: f, n: (e?.n || 0) + (c.date <= today ? 1 : 0) }); }
  const own = [...count.values()].sort((a, b) => b.n - a.n).map(e => e.text), known = new Set(own.map(f => f.toLocaleLowerCase()));
  return [...own, ...FACTOR_IDEAS.filter(f => !known.has(f.toLocaleLowerCase()))].slice(0, Math.max(size, own.length));
}

const JOURNAL_MOOD: Record<JournalEntry["mood"], number> = { ecstatic: 5, great: 4, neutral: 3, tired: 2, stressed: 2 };
/** Mood by day: the check-in's rating, or the journal's when there was no check-in. */
export function moodByDay(state: Pick<BrainState, "checkIns" | "journalEntries">): Map<string, number> {
  const journal = new Map<string, number[]>(), out = new Map<string, number>();
  for (const e of state.journalEntries || []) { const v = JOURNAL_MOOD[e.mood]; if (v && isValidDate(e.date)) { const l = journal.get(e.date); if (l) l.push(v); else journal.set(e.date, [v]); } }
  for (const [d, vs] of journal) out.set(d, vs.reduce((a, b) => a + b, 0) / vs.length);
  for (const c of state.checkIns || []) if (c.mood) out.set(c.date, c.mood);
  return out;
}
