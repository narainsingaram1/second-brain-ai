import type { BrainState, CheckIn, Habit, HealthDay, Task } from "../../types";
import { habitDueOn } from "../dayPlan";
import { shiftDate, weekdayOf } from "../repeat";
import { newExperiment } from "./experiments";
import { clamp, dayNumber, seeded } from "./stats";

/**
 * A made-up person's last four months, to show the page before there is enough of the user's own, and to test it on. Never
 * saved. What is true of them: late caffeine costs sleep; sleep lifts energy and focus; working out lifts mood; full days
 * bring stress; focus gets tasks done. Walking, reading and what they drink have no effect at all, and a busy spell in
 * the middle lowers everything at once, which should fool nobody.
 */
export function sampleLife(today: string, count = 120, seed = 14): Pick<BrainState, "tasks" | "habits" | "checkIns" | "healthDays" | "events" | "journalEntries" | "knowledgeItems" | "experiments" | "auditLog" | "study" | "trackerItems" | "workouts" | "nutritionLogs" | "preferences" | "workspaces"> {
  const random = seeded(seed), noise = (size: number) => (random() + random() + random() + random() - 2) * size;
  const healthDays: HealthDay[] = [], checkIns: CheckIn[] = [], tasks: Task[] = [], events: NonNullable<BrainState["events"]> = [];
  const habits: Habit[] = [["meditate", "Meditate"], ["read", "Read 20 minutes"], ["gym", "Work out"]].map(([id, name]) => ({ id: `sample-${id}`, name, frequency: "daily" as const, streak: 0, bestStreak: 0, history: {} }));
  const at = new Date().toISOString(), stamp = (d: string, m: number) => { const day = m >= 1440 ? d : shiftDate(d, -1), t = m % 1440; return `${day} ${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.round(t % 60)).padStart(2, "0")}`; };
  const rate = (v: number) => clamp(Math.round(v), 1, 5);
  let late = false;
  for (let i = count - 1; i >= 0; i--) {
    const date = shiftDate(today, -i), wd = weekdayOf(date), weekend = wd === 0 || wd === 6, spell = Math.exp(-(((count - i) - count * 0.55) ** 2) / 220);
    const bed = 23.6 * 60 + (wd === 6 || wd === 0 ? 45 : 0) + (late ? 50 : 0) + spell * 30 + noise(38);
    const sleep = clamp(450 - (bed - 1416) * 0.62 + (weekend ? 40 : 0) + noise(42), 270, 590);
    const workout = random() < (weekend ? 0.3 : 0.5), meditate = random() < 0.55, read = random() < 0.5, busy = weekend ? 0 : clamp(3 + noise(2.6) + spell * 2, 0, 9);
    const rest = (sleep - 430) / 60, energy = 3.1 + rest * 0.75 - spell * 0.6 + noise(0.75), focus = 3 + rest * 0.55 + (meditate ? 0.35 : 0) - spell * 0.4 + noise(0.8);
    const mood = 3.1 + (workout ? 0.8 : 0) + (weekend ? 0.4 : 0) - spell * 0.5 + noise(0.8), stress = 2.3 + busy * 0.24 + spell - (meditate ? 0.3 : 0) + noise(0.75);
    healthDays.push({ id: `health-${date}`, date, metrics: { sleepMin: Math.round(sleep), steps: Math.max(900, Math.round(7600 + noise(3800))), daylightMin: Math.max(4, Math.round(62 + noise(48))), hrv: Math.round(52 + rest * 3 + noise(12)) },
      sleepStart: stamp(date, bed), sleepEnd: `${date} ${String(Math.floor(((bed + sleep + 18) % 1440) / 60)).padStart(2, "0")}:${String(Math.floor((bed + sleep + 18) % 60)).padStart(2, "0")}`, updatedAt: at, ...(workout ? { workouts: [{ id: `w-${date}`, type: "Strength", start: `${date} 17:30`, minutes: 45 }] } : {}) });
    late = random() < 0.32;
    if (random() < 0.9) checkIns.push({ id: `checkin-${date}`, date, mood: rate(mood), energy: rate(energy), focus: rate(focus), stress: rate(stress), factors: [...(late ? ["Late caffeine"] : []), ...(random() < 0.25 ? ["Saw friends"] : [])], createdAt: at, updatedAt: at });
    if (meditate) habits[0].history[date] = true;
    if (read) habits[1].history[date] = true;
    if (workout) habits[2].history[date] = true;
    for (let k = 0, n = i ? Math.max(0, Math.round((weekend ? 1.1 : 2.6) + (focus - 3) * 1.1 + noise(1.1))) : 0; k < n; k++) tasks.push({ id: `task-${date}-${k}`, title: `Task ${k + 1}`, dueDate: "", priority: "medium", section: "Academic", status: "completed", completed: true, completedAt: `${date}T1${k % 9}:00` });
    if (busy >= 0.5) events.push({ id: `event-${date}`, title: "Classes and meetings", kind: "class", date, startTime: "09:00", endTime: `${String(9 + Math.floor(busy)).padStart(2, "0")}:${busy % 1 > 0.5 ? "30" : "00"}`, createdAt: at, updatedAt: at });
  }
  for (const h of habits) h.streak = habitDueOn(h, today) && h.history[today] ? 1 : 0;
  // One finished experiment that found something, and one under way.
  const done = { ...newExperiment({ title: "Does a midday walk change focus?", change: "Take a 20 minute walk before 3 PM", otherwise: "Your usual day", outcome: "focus", outcomeLabel: "Focus", lag: 0, weeks: 4 }, shiftDate(today, -40), seeded(5)), id: "sample-walk" };
  const now = { ...newExperiment({ title: "Does an earlier night change energy?", change: "Be asleep by 11:15 PM", otherwise: "Your usual bedtime", outcome: "energy", outcomeLabel: "Energy", lag: 1, weeks: 2, track: { signal: "bedtime", op: "<=", value: 1395 } }, shiftDate(today, -8), seeded(11)), id: "sample-night" };
  const from = dayNumber(done.startsOn);
  [...done.plan].forEach((c, i) => { const d = shiftDate(today, from + i - dayNumber(today)), ci = checkIns.find(x => x.date === d); done.done[d] = c === "1" ? random() < 0.9 : false; if (ci && c === "1") ci.focus = rate((ci.focus || 3) + 0.95); });
  return { tasks, habits, checkIns, healthDays, events, experiments: [done, now], journalEntries: [], knowledgeItems: [], auditLog: [], trackerItems: [], workouts: [], nutritionLogs: [], workspaces: [], preferences: {},
    study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] } };
}
