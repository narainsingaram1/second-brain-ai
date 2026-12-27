import { lazy, Suspense } from "react";
import type { BrainState } from "../../types";
import { navigateToRecord } from "../../utils/recordNavigation";
import type { WeakSpot } from "../../utils/weakSpots";
import "../../review.css";

const ReviewSession = lazy(() => import("./ReviewSession"));
const WeeklySynthesis = lazy(() => import("./WeeklySynthesis"));
const DayPlanDialog = lazy(() => import("../plan/DayPlanDialog"));
const RECORD_TYPES = { note: "knowledge", deck: "deck", quiz: "quiz", topic: "tracker" } as const;

export type HomeTool = "review" | "synthesis" | "plan" | WeakSpot;
/** What Home's quiet line opens. Iris opens the same ones from anywhere (App.tsx). */
export function ReviewDialogs({ open, setOpen, state, onChange }: { open: HomeTool; setOpen: (open: HomeTool | null) => void; state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const close = () => setOpen(null);
  const practice = (spot: WeakSpot) => {
    if (spot.cardIds.length) return setOpen(spot);
    close();
    navigateToRecord(RECORD_TYPES[spot.kind], spot.sourceId, undefined, state);
  };
  return <Suspense fallback={null}>
    {open === "synthesis" ? <WeeklySynthesis state={state} onChange={onChange} onClose={close} />
      : open === "plan" ? <DayPlanDialog state={state} onChange={onChange} onClose={close} />
      : <ReviewSession key={open === "review" ? "review" : open.key} state={state} onChange={onChange} onClose={close} onPractice={practice} practice={open === "review" ? undefined : open} />}
  </Suspense>;
}
