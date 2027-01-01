import { useMemo, useState } from "react";
import { GraduationCap, Inbox, Layers, Radar, Target } from "lucide-react";
import type { BrainState } from "../../types";
import { needsYou, useAppUpdates } from "../../services/appUpdates";
import { getLocalDateString } from "../../utils/habitStreaks";
import { reviewSummary } from "../../utils/review";
import { lastLook, openCatchUp } from "../../utils/catchUp";
import { newReports, slipping, WORTH_A_LOOK } from "../../utils/radar";
import { synthesisDue } from "../../utils/synthesis";
import { weakSpots } from "../../utils/weakSpots";
import { EmailSuggestions } from "./EmailSuggestions";
import { DayPlanCard } from "../plan/DayPlanCard";
import { ReviewDialogs, type HomeTool } from "./ReviewDialogs";
import "../../review.css";

/**
 * One quiet line under Home's heading: the day's plan, what's due for review, email and the week. Each is a few words,
 * and shows only when there is something to do, so the chat stays the page. Details belong in what they open.
 */
export function DailyReview({ state, onChange }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void }) {
  const [open, setOpen] = useState<HomeTool | null>(null);
  const today = getLocalDateString(), day = new Date().getDay();
  const { summary, weak, week } = useMemo(() => ({ summary: reviewSummary(state, today), weak: weakSpots(state, today).length > 0, week: synthesisDue(state, today) }),
    [state.knowledgeItems, state.study, state.trackerItems, state.workspaces, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const hour = new Date().getHours();
  // Things about to be forgotten come first; how many need dealing with now, or just a way in when it's quieter.
  const { pressing, quiet } = useMemo(() => {
    const slips = slipping(state);
    return { pressing: slips.filter((s) => s.urgency >= WORTH_A_LOOK).length, quiet: slips.length > 0 || newReports(state, lastLook(state.userId || "guest")).length > 0 };
  }, [state.tasks, state.events, state.knowledgeItems, state.journalEntries, state.habits, state.trackerItems, state.study, state.conversations, state.chatHistory, state.preferences?.radar, state.followUps, today, hour]); // eslint-disable-line react-hooks/exhaustive-deps
  const news = useAppUpdates(state.userId || "guest").filter(needsYou);
  const due = summary.cards + summary.problems;
  return <div className="home-tools">
    {(pressing > 0 || quiet) && <button type="button" className={pressing ? "is-current" : undefined} onClick={openCatchUp} title={pressing ? "See what's about to be forgotten" : "See where everything stands"}>
      <Radar size={15} aria-hidden="true" /><span>{pressing ? `${pressing} slipping` : "Catch up"}</span></button>}
    {news.length > 0 && <button type="button" className={news.some((u) => u.importance === "now") ? "is-current" : undefined} onClick={openCatchUp} title={news.slice(0, 5).map((u) => u.title).join("\n")}>
      <Inbox size={15} aria-hidden="true" /><span>{news.length} new</span></button>}
    <DayPlanCard state={state} onChange={onChange} />
    {(due > 0 || weak) && <button type="button" onClick={() => setOpen("review")} title={due ? `${summary.label} due` : "Go over what you've been missing"}>
      {due ? <GraduationCap size={15} aria-hidden="true" /> : <Target size={15} aria-hidden="true" />}<span>{due ? `Review ${due}` : "Practice weak spots"}</span></button>}
    <EmailSuggestions state={state} onChange={onChange} />
    {/* The week is only worth looking back on once it is nearly over. */}
    {week.due && (day === 0 || day >= 5) && <button type="button" onClick={() => setOpen("synthesis")} title={`See how your ${week.count} notes from this week fit together`}>
      <Layers size={15} aria-hidden="true" /><span>Week in review</span></button>}
    {open && <ReviewDialogs open={open} setOpen={setOpen} state={state} onChange={onChange} />}
  </div>;
}
