import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, X } from "lucide-react";
import type { BrainState } from "../../types";
import { getLocalDateString } from "../../utils/habitStreaks";
import { applyReview, dueReviews, sessionOf, type ReviewItem } from "../../utils/review";
import { reviewCard, type Grade } from "../../utils/study";
import { CAREER_WORKSPACE_ID, field, reviewDaysForConfidence, safeTrackerUrl } from "../../utils/workspaces";
import { navigateToRecord } from "../../utils/recordNavigation";
import { StudyRich } from "../academic/StudyText";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../review.css";

const GRADES: { grade: Grade; label: string }[] = [
  { grade: "again", label: "Again" }, { grade: "hard", label: "Hard" }, { grade: "good", label: "Good" }, { grade: "easy", label: "Easy" },
];
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/** One sitting of the daily review: note questions and course cards first, then LeetCode problems. */
export default function ReviewSession({ state, onChange, onClose }: {
  state: BrainState;
  onChange: (update: (state: BrainState) => BrainState) => void;
  onClose: () => void;
}) {
  // The queue is fixed when a sitting starts; missed cards return later in it.
  const [queue, setQueue] = useState(() => sessionOf(dueReviews(state)).map((i) => i.key));
  const [total, setTotal] = useState(queue.length);
  const [items] = useState(() => new Map<string, ReviewItem>());
  const [done, setDone] = useState(0);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  for (const item of dueReviews(state)) if (!items.has(item.key)) items.set(item.key, item);

  /** The item as it is now, or undefined if it was deleted while reviewing. */
  const live = (key: string): ReviewItem | undefined => {
    const item = items.get(key);
    if (!item) return undefined;
    if (item.kind === "problem") {
      const problem = state.trackerItems?.find((t) => t.id === item.sourceId);
      return problem && { ...item, problem };
    }
    const cards = item.kind === "note" ? state.knowledgeItems.find((n) => n.id === item.sourceId)?.cards : state.study?.decks.find((d) => d.id === item.sourceId)?.cards;
    const card = cards?.find((c) => c.id === item.card.id);
    return card && { ...item, card };
  };
  const remaining = queue.filter((key) => live(key));
  const item = remaining[0] ? live(remaining[0]) : undefined;
  const waiting = item ? 0 : dueReviews(state).filter((i) => !skipped.has(i.key)).length;

  useEffect(() => { stage.current?.focus(); }, [item?.key, shown, remaining.length]);

  const grade = (g: Grade) => {
    if (!item) return;
    onChange((prev) => applyReview(prev, item, g));
    const repeat = g === "again" && item.kind !== "problem";
    // A missed card comes back once more after the other cards, before any problems.
    const rest = remaining.slice(1), firstProblem = rest.findIndex((key) => items.get(key)?.kind === "problem");
    const at = firstProblem < 0 ? rest.length : firstProblem;
    setQueue(repeat ? [...rest.slice(0, at), item.key, ...rest.slice(at)] : rest);
    if (!repeat) setDone((n) => n + 1);
    setShown(false);
  };
  const skip = () => {
    if (!item) return;
    setSkipped((prev) => new Set(prev).add(item.key));
    setQueue(remaining.slice(1));
    setShown(false);
  };
  const keepGoing = () => {
    const next = sessionOf(dueReviews(state).filter((i) => !skipped.has(i.key))).map((i) => i.key);
    setQueue(next); setTotal(next.length); setDone(0); setShown(false);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!item || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const onControl = e.target instanceof Element && !!e.target.closest("button, a");
      if ((e.key === " " || e.key === "Enter") && !onControl && item.kind !== "problem") { e.preventDefault(); setShown(true); }
      const picked = GRADES[Number(e.key) - 1];
      if (picked && (shown || item.kind === "problem")) grade(picked.grade);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const today = getLocalDateString();
  const settings = item?.kind === "problem" ? state.workspaces?.find((w) => w.id === (item.problem.workspaceId || CAREER_WORKSPACE_ID))?.reviewSettings : undefined;
  const nextIn = (g: Grade) => item?.kind === "problem" ? reviewDaysForConfidence(g, settings) : item ? reviewCard(item.card, g).interval : 0;
  const openSource = () => {
    if (!item) return;
    onClose();
    navigateToRecord(item.kind === "note" ? "knowledge" : item.kind === "deck" ? "deck" : "tracker", item.sourceId, undefined, state);
  };
  const url = item?.kind === "problem" ? safeTrackerUrl(item.problem.subjectUrl) : undefined;

  return (
    <DialogBackdrop label="Daily review" onClose={onClose} className="ws-overlay" initialFocusRef={stage}>
      <div className="ws-dialog review-session">
        <div className="review-top">
          <strong>Daily review</strong>
          <span aria-live="polite">{remaining.length ? `${remaining.length} left` : ""}</span>
          <button className="ws-icon-button" aria-label="End review" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="review-progress"><span style={{ width: `${total ? Math.min(100, ((total - remaining.length) / total) * 100) : 100}%` }} /></div>
        <div className="review-stage" ref={stage} tabIndex={-1}>
          {!item ? (
            <div className="review-done">
              <Check size={22} />
              <h2>{waiting ? "Good stopping point" : "That's today's review"}</h2>
              <p>{done ? `You reviewed ${done}. ` : ""}{waiting ? `${waiting} more ${waiting === 1 ? "is" : "are"} due if you have time.` : "Everything will come back when it's due."}</p>
            </div>
          ) : item.kind === "problem" ? (
            <div className="review-question">
              <small>LeetCode{field(item.problem, "difficulty") && ` · ${field(item.problem, "difficulty")}`}{field(item.problem, "lastPractice") && field(item.problem, "lastPractice") <= today && ` · last solved ${new Date(`${field(item.problem, "lastPractice")}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}</small>
              <strong>{item.problem.title}</strong>
              <p>Solve it again without looking at your last solution, then say how it went.</p>
              {url && <a className="ws-button ws-secondary" href={url} target="_blank" rel="noopener noreferrer">Open problem<ArrowUpRight size={14} /></a>}
            </div>
          ) : (
            <div className="review-question">
              <small>{item.sourceTitle}</small>
              <strong><StudyRich text={item.card.front} /></strong>
              {shown ? <div className="review-answer"><StudyRich text={item.card.back} /></div> : <p>Answer in your head or out loud before you look.</p>}
            </div>
          )}
        </div>
        <div className="review-actions">
          {!item ? <>
            {waiting > 0 && <button className="ws-button ws-secondary" onClick={keepGoing}>Keep going</button>}
            <button className="ws-button ws-primary" onClick={onClose}>Done</button>
          </> : shown || item.kind === "problem" ? GRADES.map((g, i) => (
            <button key={g.grade} className={`review-grade is-${g.grade}`} onClick={() => grade(g.grade)} title={`${g.label} (${i + 1})`}>
              <strong>{g.label}</strong><small>{days(nextIn(g.grade))}</small>
            </button>
          )) : <button className="ws-button ws-primary" onClick={() => setShown(true)}>Show answer</button>}
        </div>
        {item && <div className="review-links">
          <button type="button" onClick={openSource}>{item.kind === "note" ? "Open note" : item.kind === "deck" ? "Open deck" : "Open in tracker"}</button>
          <button type="button" onClick={skip}>Not today</button>
        </div>}
      </div>
    </DialogBackdrop>
  );
}
