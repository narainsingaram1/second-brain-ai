import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Loader2, X } from "lucide-react";
import type { BrainState, Flashcard } from "../../types";
import { getLocalDateString } from "../../utils/habitStreaks";
import { noteMaterial, simplifyCard } from "../../services/studyAI";
import { isStuckCard, weakSpots, type WeakSpot } from "../../utils/weakSpots";
import { applyReview, dueReviews, replaceCard, sessionOf, weakItems, type ReviewItem } from "../../utils/review";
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

/** In extra practice a right answer leaves the schedule alone, so practicing early can't push a weak question away. */
const PRACTICE: typeof GRADES = [{ grade: "again", label: "Missed it" }, { grade: "good", label: "Got it" }];

/**
 * One sitting of the daily review: note questions and course cards first, then LeetCode problems.
 * With `practice`, extra practice on one weak spot instead, due or not.
 */
export default function ReviewSession({ state, onChange, onClose, practice, onPractice }: {
  state: BrainState;
  onChange: (update: (state: BrainState) => BrainState) => void;
  onClose: () => void;
  practice?: WeakSpot;
  /** Works on one weak spot, offered once the review is done. */
  onPractice?: (spot: WeakSpot) => void;
}) {
  const source = () => (practice ? weakItems(state, undefined, practice.key) : dueReviews(state));
  // The queue is fixed when a sitting starts; missed cards return later in it.
  const [queue, setQueue] = useState(() => sessionOf(source()).map((i) => i.key));
  const [total, setTotal] = useState(queue.length);
  const [items] = useState(() => new Map<string, ReviewItem>());
  const [done, setDone] = useState(0);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(false);
  const [missed, setMissed] = useState<Set<string>>(new Set());
  /** Easier questions offered in place of one that keeps being missed. */
  const [split, setSplit] = useState<{ key: string; loading: boolean; cards?: Flashcard[]; error?: string } | null>(null);
  const splitRequest = useRef<AbortController | null>(null);
  useEffect(() => () => splitRequest.current?.abort(), []);
  const grades = practice ? PRACTICE : GRADES;
  const stage = useRef<HTMLDivElement>(null);
  for (const item of source()) if (!items.has(item.key)) items.set(item.key, item);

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
  const waiting = item || practice ? 0 : dueReviews(state).filter((i) => !skipped.has(i.key)).length;

  useEffect(() => { stage.current?.focus(); }, [item?.key, shown, remaining.length]);

  const grade = (g: Grade) => {
    if (!item) return;
    if (!practice) onChange((prev) => applyReview(prev, item, g));
    else if (g === "again" && !missed.has(item.key)) {
      setMissed((prev) => new Set(prev).add(item.key)); // Missing it twice in one sitting is still one miss.
      onChange((prev) => applyReview(prev, item, g));
    }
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
  const breakDown = async () => {
    if (!item || item.kind === "problem") return;
    const key = item.key;
    if (!state.openRouterKey) return setSplit({ key, loading: false, error: "Connect an AI provider in Settings to break this down." });
    const controller = splitRequest.current = new AbortController();
    setSplit({ key, loading: true });
    try {
      const note = item.kind === "note" ? state.knowledgeItems.find((n) => n.id === item.sourceId) : undefined;
      const cards = await simplifyCard(item.card, { title: item.sourceTitle, ...(note ? { material: noteMaterial(note.content || "", note.transcript) } : {}) }, state.openRouterKey, state.selectedModel, controller.signal);
      if (!controller.signal.aborted) setSplit({ key, loading: false, cards });
    } catch (error) {
      if (!controller.signal.aborted) setSplit({ key, loading: false, error: error instanceof Error ? error.message : "Couldn't break it down. Try again." });
    }
  };
  const useSplit = () => {
    if (!item || item.kind === "problem" || !split?.cards) return;
    const cards = split.cards, { kind, sourceId, card } = item;
    onChange((prev) => replaceCard(prev, { kind, id: sourceId }, card.id, cards));
    setSplit(null); setShown(false); setDone((n) => n + 1);
    setQueue(remaining.slice(1));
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
      if (split?.loading || split?.cards) return;
      const picked = grades[Number(e.key) - 1];
      if (picked && (shown || item.kind === "problem")) grade(picked.grade);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const spots = !item && !waiting && !practice && onPractice ? weakSpots(state).slice(0, 3) : [];
  const splitting = item && split?.key === item.key ? split : null;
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
    <DialogBackdrop label={practice ? "Practice" : "Daily review"} onClose={onClose} className="ws-overlay" initialFocusRef={stage}>
      <div className="ws-dialog review-session">
        <div className="review-top">
          <strong>{practice ? `Practice: ${practice.title}` : "Daily review"}</strong>
          <span aria-live="polite">{remaining.length ? `${remaining.length} left` : ""}</span>
          <button className="ws-icon-button" aria-label="End review" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="review-progress"><span style={{ width: `${total ? Math.min(100, ((total - remaining.length) / total) * 100) : 100}%` }} /></div>
        <div className="review-stage" ref={stage} tabIndex={-1}>
          {!item ? (
            <div className="review-done">
              <Check size={22} />
              <h2>{practice ? "Practice done" : waiting ? "Good stopping point" : done ? "That's today's review" : skipped.size ? "Done for today" : "Nothing due today"}</h2>
              <p>{done ? `You reviewed ${done}. ` : ""}{waiting ? `${waiting} more ${waiting === 1 ? "is" : "are"} due if you have time.` : practice ? "These still come back in your daily review." : done ? "Everything will come back when it's due." : ""}</p>
              {spots.length > 0 && <section className="weak-spots" aria-label="Worth another look"><h3>Worth another look</h3>
                <ul>{spots.map((s) => <li key={s.key}><button type="button" onClick={() => onPractice!(s)}><span><strong>{s.title}</strong><small>{s.reason}</small></span><span>{s.cardIds.length ? "Practice" : "Open"}</span></button></li>)}</ul></section>}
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
              {shown && isStuckCard(item.card) && <div className="review-stuck">
                {splitting?.cards ? <>
                  <p>Smaller questions that build up to it:</p>
                  <ol>{splitting.cards.map((c) => <li key={c.id}><strong><StudyRich text={c.front} /></strong><span><StudyRich text={c.back} /></span></li>)}</ol>
                  <div className="learn-add"><button type="button" className="ws-button ws-primary" onClick={useSplit}>Use these instead</button>
                    <button type="button" className="ws-button ws-secondary" onClick={() => setSplit(null)}>Keep the original</button></div>
                </> : <p>You've missed this {item.card.lapses} times.{" "}
                  {splitting?.loading ? <span role="status"><Loader2 size={13} className="animate-spin" /> Breaking it down…</span> : <button type="button" onClick={() => void breakDown()}>Break it into smaller questions</button>}
                  {splitting?.error && <span className="learn-error" role="alert"> {splitting.error}</span>}</p>}
              </div>}
            </div>
          )}
        </div>
        <div className="review-actions">
          {!item ? <>
            {waiting > 0 && <button className="ws-button ws-secondary" onClick={keepGoing}>Keep going</button>}
            <button className="ws-button ws-primary" onClick={onClose}>Done</button>
          </> : shown || item.kind === "problem" ? (splitting?.cards ? [] : grades).map((g, i) => (
            <button key={g.grade} className={`review-grade is-${g.grade}`} onClick={() => grade(g.grade)} title={`${g.label} (${i + 1})`}>
              <strong>{g.label}</strong>{!practice && <small>{days(nextIn(g.grade))}</small>}
            </button>
          )) : <button className="ws-button ws-primary" onClick={() => setShown(true)}>Show answer</button>}
        </div>
        {item && <div className="review-links">
          <button type="button" onClick={openSource}>{item.kind === "note" ? "Open note" : item.kind === "deck" ? "Open deck" : "Open in tracker"}</button>
          <button type="button" onClick={skip}>{practice ? "Skip" : "Not today"}</button>
        </div>}
      </div>
    </DialogBackdrop>
  );
}
