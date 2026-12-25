import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ArrowRight, CalendarClock } from "lucide-react";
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
  const title = !plan ? "Plan my day" : current ? current.title : next ? `Next: ${next.title}` : "Today's plan is done";
  const detail = !plan ? "Fits your classes, habits, reviews and tasks into today"
    : [current ? `Until ${formatTime(current.end)}${next ? `, then ${next.title}` : ""}` : next ? `At ${formatTime(next.start)}` : "", slipped ? `${slipped} ${slipped === 1 ? "thing needs" : "things need"} a new time` : ""].filter(Boolean).join(" · ");
  return <>
    <button type="button" className="daily-review" onClick={() => setOpen(true)}>
      <CalendarClock size={18} aria-hidden="true" />
      <span><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
      <span className="daily-review-go">{plan ? "Open" : "Plan"}<ArrowRight size={14} aria-hidden="true" /></span>
    </button>
    {open && <Suspense fallback={null}><DayPlanDialog state={state} onChange={onChange} onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
