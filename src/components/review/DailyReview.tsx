import { lazy, Suspense, useMemo, useState } from "react";
import { ArrowRight, GraduationCap, Layers, Target } from "lucide-react";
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
const MAX_SPOTS = 3;
const RECORD_TYPES = { note: "knowledge", deck: "deck", quiz: "quiz", topic: "tracker" } as const;

/** Home's one place to learn: today's review, what keeps going wrong, and the week's synthesis. Shows only what applies. */
export function DailyReview({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [open, setOpen] = useState<null | "review" | "synthesis" | WeakSpot>(null);
  const today = getLocalDateString();
  const { summary, spots, week } = useMemo(() => ({ summary: reviewSummary(state, today), spots: weakSpots(state, today).slice(0, MAX_SPOTS), week: synthesisDue(state, today) }),
    [state.knowledgeItems, state.study, state.trackerItems, state.workspaces, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const due = summary.cards + summary.problems > 0;
  const work = (spot: WeakSpot) => spot.cardIds.length ? setOpen(spot) : navigateToRecord(RECORD_TYPES[spot.kind], spot.sourceId, undefined, state);
  return <div className="learn-home">
    <DayPlanCard state={state} onChange={onChange} />
    <EmailSuggestions state={state} onChange={onChange} />
    {due ? (
      <button type="button" className="daily-review" onClick={() => setOpen("review")}>
        <GraduationCap size={18} aria-hidden="true" />
        <span><strong>Daily review</strong><small>{summary.label} due{summary.cards && !summary.problems ? ` · about ${summary.minutes} min` : ""}</small></span>
        <span className="daily-review-go">Start<ArrowRight size={14} aria-hidden="true" /></span>
      </button>
    ) : summary.hasAny && (
      <p className="daily-review is-clear"><GraduationCap size={18} aria-hidden="true" />
        <span><strong>Nothing to review today</strong>{summary.next && <small>Next review {new Date(`${summary.next}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</small>}</span></p>
    )}
    {week.due && (
      <button type="button" className="daily-review" onClick={() => setOpen("synthesis")}>
        <Layers size={18} aria-hidden="true" />
        <span><strong>Weekly synthesis</strong><small>See how your {week.count} notes from this week fit together</small></span>
        <span className="daily-review-go">Write<ArrowRight size={14} aria-hidden="true" /></span>
      </button>
    )}
    {spots.length > 0 && <section className="weak-spots" aria-label="Worth another look">
      <h2><Target size={14} aria-hidden="true" />Worth another look</h2>
      <ul>{spots.map((spot) => <li key={spot.key}><button type="button" onClick={() => work(spot)}>
        <span><strong>{spot.title}</strong><small>{spot.reason}</small></span><span className="daily-review-go">{spot.cardIds.length ? "Practice" : "Open"}</span></button></li>)}</ul>
    </section>}
    {open && <Suspense fallback={null}>
      {open === "synthesis" ? <WeeklySynthesis state={state} onChange={onChange} onClose={() => setOpen(null)} />
        : <ReviewSession state={state} onChange={onChange} onClose={() => setOpen(null)} practice={open === "review" ? undefined : open} />}
    </Suspense>}
  </div>;
}
