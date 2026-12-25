import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { CalendarClock } from "lucide-react";
import type { BrainState } from "../../types";
import { liveBlocks, planDrift, savedPlan, toMinutes } from "../../utils/dayPlan";
import { formatTime } from "../../utils/events";
import { getLocalDateString } from "../../utils/habitStreaks";
import "../../plan.css";

const DayPlanDialog = lazy(() => import("./DayPlanDialog"));

/** Home's way into the day: plan it, or see what's on now and next. */
export function DayPlanCard({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  const today = getLocalDateString(now), plan = savedPlan(state, today);
  const blocks = useMemo(() => (plan ? liveBlocks(state, plan, undefined, now) : []), [state, plan, now]);
  const left = blocks.filter((b) => !b.past && !b.done), minute = now.getHours() * 60 + now.getMinutes();
  const current = left.find((b) => toMinutes(b.start) <= minute), next = left.find((b) => toMinutes(b.start) > minute), drift = planDrift(blocks);
  const slipped = drift.slipped.length + drift.clashes.length;
  const label = !plan ? "Plan my day" : slipped ? "Update today's plan" : current ? `${current.title}, until ${formatTime(current.end)}` : next ? `${formatTime(next.start)}, ${next.title}` : "Today's plan";
  return <>
    <button type="button" className={plan && !slipped ? "is-current" : undefined} onClick={() => setOpen(true)} title={slipped ? `${slipped} ${slipped === 1 ? "thing needs" : "things need"} a new time` : plan ? "Open today's plan" : "Fit your classes, habits, reviews and tasks into today"}>
      <CalendarClock size={15} aria-hidden="true" /><span>{label}</span>
    </button>
    {open && <Suspense fallback={null}><DayPlanDialog state={state} onChange={onChange} onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
