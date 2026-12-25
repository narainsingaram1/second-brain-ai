import { lazy, Suspense, useMemo, useState } from "react";
import { GraduationCap, Layers, Target } from "lucide-react";
import type { BrainState } from "../../types";
import { getLocalDateString } from "../../utils/habitStreaks";
import { navigateToRecord } from "../../utils/recordNavigation";
import { reviewSummary } from "../../utils/review";
import { synthesisDue } from "../../utils/synthesis";
import { weakSpots, type WeakSpot } from "../../utils/weakSpots";
import { EmailSuggestions } from "./EmailSuggestions";
import { DayPlanCard } from "../plan/DayPlanCard";
import "../../review.css";

const ReviewSession = lazy(() => import("./ReviewSession"));
const WeeklySynthesis = lazy(() => import("./WeeklySynthesis"));
const RECORD_TYPES = { note: "knowledge", deck: "deck", quiz: "quiz", topic: "tracker" } as const;

/**
 * One quiet line under Home's heading: the day's plan, what's due for review, email and the week. Each is a few words,
 * and shows only when there is something to do, so the chat stays the page. Details belong in what they open.
 */
export function DailyReview({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [open, setOpen] = useState<null | "review" | "synthesis" | WeakSpot>(null);
  const today = getLocalDateString(), day = new Date().getDay();
  const { summary, weak, week } = useMemo(() => ({ summary: reviewSummary(state, today), weak: weakSpots(state, today).length > 0, week: synthesisDue(state, today) }),
    [state.knowledgeItems, state.study, state.trackerItems, state.workspaces, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const due = summary.cards + summary.problems;
  const practice = (spot: WeakSpot) => {
    if (spot.cardIds.length) return setOpen(spot);
    setOpen(null);
    navigateToRecord(RECORD_TYPES[spot.kind], spot.sourceId, undefined, state);
  };
  return <div className="home-tools">
    <DayPlanCard state={state} onChange={onChange} />
    {(due > 0 || weak) && <button type="button" onClick={() => setOpen("review")} title={due ? `${summary.label} due` : "Go over what you've been missing"}>
      {due ? <GraduationCap size={15} aria-hidden="true" /> : <Target size={15} aria-hidden="true" />}<span>{due ? `Review ${due}` : "Practice weak spots"}</span></button>}
    <EmailSuggestions state={state} onChange={onChange} />
    {/* The week is only worth looking back on once it is nearly over. */}
    {week.due && (day === 0 || day >= 5) && <button type="button" onClick={() => setOpen("synthesis")} title={`See how your ${week.count} notes from this week fit together`}>
      <Layers size={15} aria-hidden="true" /><span>Week in review</span></button>}
    {open && <Suspense fallback={null}>
      {open === "synthesis" ? <WeeklySynthesis state={state} onChange={onChange} onClose={() => setOpen(null)} />
        : <ReviewSession key={open === "review" ? "review" : open.key} state={state} onChange={onChange} onClose={() => setOpen(null)} onPractice={practice} practice={open === "review" ? undefined : open} />}
    </Suspense>}
  </div>;
}
