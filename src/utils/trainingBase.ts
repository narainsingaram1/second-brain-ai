import type { PlanDay, PlanExercise, WorkoutExercise, WorkoutPlan, WorkoutSession, WorkoutSet } from "../types";

/**
 * Pure weight-unit, date-math, slope, and workout/plan normalization helpers shared across storage,
 * nutrition, body progress, and training analytics without pulling the 128 KB exercise catalog.
 */

export type WeightUnit = "kg" | "lb";
export const KG_PER_LB = 0.45359237;
export const toUnit = (kg: number, unit: WeightUnit) => unit === "lb" ? kg / KG_PER_LB : kg;
export const fromUnit = (value: number, unit: WeightUnit) => unit === "lb" ? value * KG_PER_LB : value;
/** A weight in the user's unit, to at most one decimal (whole numbers stay whole). */
export function fmtWeight(kg: number | undefined, unit: WeightUnit, withUnit = true): string {
  if (kg === undefined) return "—";
  const v = Math.round(toUnit(kg, unit) * 10) / 10;
  return `${Number.isInteger(v) ? v : v.toFixed(1)}${withUnit ? ` ${unit}` : ""}`;
}
/** The smallest jump in load most gyms allow. */
export const increment = (unit: WeightUnit) => unit === "lb" ? 5 * KG_PER_LB : 2.5;

export const MAX_SETS = 50, MAX_EXERCISES = 60, MAX_PLAN_DAYS = 14;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown, lo: number, hi: number, digits = 3) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 10 ** digits) / 10 ** digits : undefined;
const text = (v: unknown, max: number) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
const SET_KINDS = ["warmup", "working", "drop", "failure"] as const;

export function normalizeSet(value: unknown): WorkoutSet | undefined {
  if (!value || typeof value !== "object") return undefined;
  const s = value as Record<string, unknown>;
  const set: WorkoutSet = {};
  const reps = num(s.reps, 0, 1000, 0), weight = num(s.weightKg, 0, 1000), seconds = num(s.seconds, 0, 86400, 0), dist = num(s.distanceKm, 0, 1000, 3), rpe = num(s.rpe, 1, 10, 1);
  if (reps !== undefined) set.reps = reps;
  if (weight !== undefined) set.weightKg = weight;
  if (seconds !== undefined) set.seconds = seconds;
  if (dist !== undefined) set.distanceKm = dist;
  if (rpe !== undefined) set.rpe = rpe;
  if (typeof s.kind === "string" && (SET_KINDS as readonly string[]).includes(s.kind) && s.kind !== "working") set.kind = s.kind as WorkoutSet["kind"];
  if (s.done === true) set.done = true;
  return set;
}

export function normalizeWorkoutExercise(value: unknown): WorkoutExercise | undefined {
  if (!value || typeof value !== "object") return undefined;
  const e = value as Record<string, unknown>;
  const name = text(e.name, 80), exerciseId = text(e.exerciseId, 120);
  if (!name || !exerciseId) return undefined;
  const out: WorkoutExercise = { id: text(e.id, 80) || crypto.randomUUID(), exerciseId, name,
    sets: (Array.isArray(e.sets) ? e.sets : []).slice(0, MAX_SETS).map(normalizeSet).filter((s): s is WorkoutSet => !!s) };
  const note = text(e.note, 1000);
  if (note) out.note = note;
  return out;
}

export function normalizeWorkout(value: unknown): WorkoutSession | undefined {
  if (!value || typeof value !== "object") return undefined;
  const w = value as Record<string, unknown>;
  const id = text(w.id, 200), date = typeof w.date === "string" && DATE.test(w.date) ? w.date : undefined;
  if (!id || !date) return undefined;
  const now = new Date().toISOString();
  const out: WorkoutSession = {
    id, date, name: text(w.name, 120) || "Workout",
    exercises: (Array.isArray(w.exercises) ? w.exercises : []).slice(0, MAX_EXERCISES).map(normalizeWorkoutExercise).filter((e): e is WorkoutExercise => !!e),
    createdAt: text(w.createdAt, 40) || now, updatedAt: text(w.updatedAt, 40) || now,
  };
  for (const key of ["planId", "planDayId", "startedAt", "finishedAt"] as const) { const v = text(w[key], 200); if (v) out[key] = v; }
  const duration = num(w.durationMin, 0, 1440, 0), note = text(w.note, 4000);
  if (duration !== undefined) out.durationMin = duration;
  if (note) out.note = note;
  return out;
}
export const byWorkoutDate = (a: WorkoutSession, b: WorkoutSession) => a.date.localeCompare(b.date) || (a.startedAt || a.createdAt).localeCompare(b.startedAt || b.createdAt);
export function normalizeWorkouts(value: unknown): WorkoutSession[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.map(normalizeWorkout).filter((w): w is WorkoutSession => !!w && !seen.has(w.id) && !!seen.add(w.id)).sort(byWorkoutDate);
}

function normalizePlanExercise(value: unknown): PlanExercise | undefined {
  if (!value || typeof value !== "object") return undefined;
  const e = value as Record<string, unknown>;
  const name = text(e.name, 80), exerciseId = text(e.exerciseId, 120);
  if (!name || !exerciseId) return undefined;
  const out: PlanExercise = { id: text(e.id, 80) || crypto.randomUUID(), exerciseId, name, sets: num(e.sets, 1, 20, 0) ?? 3, reps: text(e.reps, 20) || "8-12" };
  const rest = num(e.restSec, 0, 1800, 0), note = text(e.note, 500);
  if (rest !== undefined) out.restSec = rest;
  if (note) out.note = note;
  return out;
}
function normalizePlanDay(value: unknown): PlanDay | undefined {
  if (!value || typeof value !== "object") return undefined;
  const d = value as Record<string, unknown>;
  const name = text(d.name, 60);
  if (!name) return undefined;
  const out: PlanDay = { id: text(d.id, 80) || crypto.randomUUID(), name,
    exercises: (Array.isArray(d.exercises) ? d.exercises : []).slice(0, 30).map(normalizePlanExercise).filter((e): e is PlanExercise => !!e) };
  if (Array.isArray(d.weekdays)) {
    const days = [...new Set(d.weekdays.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))].sort();
    if (days.length) out.weekdays = days;
  }
  return out;
}
export function normalizeWorkoutPlan(value: unknown): WorkoutPlan | undefined {
  if (!value || typeof value !== "object") return undefined;
  const p = value as Record<string, unknown>;
  const id = text(p.id, 200), name = text(p.name, 80);
  if (!id || !name) return undefined;
  const now = new Date().toISOString();
  const out: WorkoutPlan = { id, name, active: p.active === true,
    days: (Array.isArray(p.days) ? p.days : []).slice(0, MAX_PLAN_DAYS).map(normalizePlanDay).filter((d): d is PlanDay => !!d),
    createdAt: text(p.createdAt, 40) || now, updatedAt: text(p.updatedAt, 40) || now };
  const description = text(p.description, 1000);
  if (description) out.description = description;
  return out;
}
export function normalizeWorkoutPlans(value: unknown): WorkoutPlan[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.map(normalizeWorkoutPlan).filter((p): p is WorkoutPlan => !!p && !seen.has(p.id) && !!seen.add(p.id));
}

const dayMs = 86400000;
export const utcDayMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
export const addDays = (d: string, n: number) => new Date(utcDayMs(d) + n * dayMs).toISOString().slice(0, 10);
export const weekday = (d: string) => new Date(utcDayMs(d)).getUTCDay();
/** Monday of the week the date is in. */
export const weekStart = (d: string) => addDays(d, -((weekday(d) + 6) % 7));
export const daysBetween = (a: string, b: string) => Math.round((utcDayMs(b) - utcDayMs(a)) / dayMs);

/** Least-squares slope of value per day. */
export function slope(points: Array<{ x: number; y: number }>): number | undefined {
  if (points.length < 2) return undefined;
  const mx = points.reduce((n, p) => n + p.x, 0) / points.length, my = points.reduce((n, p) => n + p.y, 0) / points.length;
  const den = points.reduce((n, p) => n + (p.x - mx) ** 2, 0);
  return den ? points.reduce((n, p) => n + (p.x - mx) * (p.y - my), 0) / den : undefined;
}
