import { lazy, Suspense, useMemo, useState } from "react";
import { ArrowRight, GraduationCap } from "lucide-react";
import type { BrainState } from "../../types";
import { getLocalDateString } from "../../utils/habitStreaks";
import { reviewSummary } from "../../utils/review";
import "../../review.css";

const ReviewSession = lazy(() => import("./ReviewSession"));

/** Home's one place to review everything due today. Hidden until there is something scheduled to review. */
export function DailyReview({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [open, setOpen] = useState(false);
  const today = getLocalDateString();
  const summary = useMemo(() => reviewSummary(state, today),
    [state.knowledgeItems, state.study, state.trackerItems, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const due = summary.cards + summary.problems > 0;
  if (!summary.hasAny && !open) return null;
  return <>
    {due ? (
      <button type="button" className="daily-review" onClick={() => setOpen(true)}>
        <GraduationCap size={18} aria-hidden="true" />
        <span><strong>Daily review</strong><small>{summary.label} due{summary.cards && !summary.problems ? ` · about ${summary.minutes} min` : ""}</small></span>
        <span className="daily-review-go">Start<ArrowRight size={14} aria-hidden="true" /></span>
      </button>
    ) : (
      <p className="daily-review is-clear"><GraduationCap size={18} aria-hidden="true" />
        <span><strong>Nothing to review today</strong>{summary.next && <small>Next review {new Date(`${summary.next}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</small>}</span></p>
    )}
    {open && <Suspense fallback={null}><ReviewSession state={state} onChange={onChange} onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
