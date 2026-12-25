import { useEffect, useRef, useState } from "react";
import { GraduationCap, Loader2, PenLine, Plus, Trash2, X } from "lucide-react";
import type { Flashcard, NoteExplanation } from "../../types";
import { draftNoteCards } from "../../services/studyAI";
import { getLocalDateString } from "../../utils/habitStreaks";
import { newCard } from "../../utils/study";
import { ExplainPanel } from "./ExplainPanel";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../review.css";

const dueLabel = (due: string) => due <= getLocalDateString() ? "Due now"
  : `Next ${new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;

/** "Learn this": drafts questions from a note, which the user edits before they join the daily review. */
export function LearnDialog({ title, material, cards, struggles, lastExplanation, apiKey, model, onSave, onExplained, onClose }: {
  title: string;
  /** The note's text, read when drafting starts so the newest words are included. */
  material: () => string;
  cards: Flashcard[];
  /** What they keep missing in this note, so new questions come at it from another angle. */
  struggles?: string[];
  lastExplanation?: NoteExplanation;
  apiKey?: string;
  model?: string;
  /** Receives the questions as they were when this opened and as they are now. */
  onSave: (opened: Flashcard[], edited: Flashcard[]) => void;
  /** Saves an explanation as soon as it has been checked. */
  onExplained: (explanation: NoteExplanation) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"questions" | "explain">("questions");
  const [opened] = useState(cards);
  const saved = new Set(opened.map((c) => c.id));
  const [rows, setRows] = useState(cards);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const changed = JSON.stringify(rows) !== JSON.stringify(opened);
  const ready = rows.filter((c) => c.front.trim() && c.back.trim());
  const incomplete = rows.some((c) => !!c.front.trim() !== !!c.back.trim());

  const draft = async () => {
    if (!apiKey) return setError("Connect an AI provider in Settings to draft questions, or write your own below.");
    request.current?.abort();
    const controller = request.current = new AbortController();
    setError(""); setDrafting(true);
    try {
      const drafted = await draftNoteCards({ title, material: material(), existing: rows.map((c) => c.front).filter(Boolean), struggles }, apiKey, model || "", controller.signal);
      if (!controller.signal.aborted) setRows((prev) => [...prev, ...drafted]);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Couldn't draft questions. Try again.");
    } finally {
      if (request.current === controller) setDrafting(false);
    }
  };
  useEffect(() => {
    if (!opened.length) void draft();
    return () => request.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (id: string, change: Partial<Flashcard>) => setRows((prev) => prev.map((c) => (c.id === id ? { ...c, ...change } : c)));
  const addOwn = () => {
    setRows((prev) => [...prev, newCard("", "")]);
    requestAnimationFrame(() => [...(list.current?.querySelectorAll<HTMLTextAreaElement>("textarea[data-front]") || [])].at(-1)?.focus());
  };
  /** Gaps from an explanation, as questions to look over and save. */
  const addGaps = (gaps: NoteExplanation["gaps"]) => {
    setRows((prev) => {
      const known = new Set(prev.map((c) => c.front.trim().toLocaleLowerCase()));
      return [...prev, ...gaps.filter((g) => g.question && !known.has(g.question.toLocaleLowerCase())).map((g) => newCard(g.question, g.correct))];
    });
    setTab("questions");
  };
  const close = () => { if (!changed || confirm("Close without saving these questions?")) onClose(); };

  return (
    <DialogBackdrop label="Learn this note" onClose={close} className="ws-overlay learn-overlay">
      <form className="ws-dialog learn-dialog" onSubmit={(e) => { e.preventDefault(); if (!incomplete) { onSave(opened, ready); onClose(); } }}>
        <div className="ws-dialog-heading">
          <div>
            <h2>Learn this note</h2>
            <p>{tab === "questions" ? "Keep the questions worth remembering. They come back in your daily review, further apart each time you get them right."
              : "Explain it from memory, as if to a friend who hasn't read it. You'll see what you have and what's missing."}</p>
          </div>
          <button className="ws-icon-button" type="button" aria-label="Close" onClick={close}><X size={19} /></button>
        </div>
        <div className="learn-tabs" role="tablist" aria-label="Ways to learn this note">
          <button type="button" role="tab" aria-selected={tab === "questions"} onClick={() => setTab("questions")}>Questions</button>
          <button type="button" role="tab" aria-selected={tab === "explain"} onClick={() => setTab("explain")}>Explain it back</button>
        </div>
        <div hidden={tab !== "explain"}>
          <ExplainPanel title={title} material={material} last={lastExplanation} apiKey={apiKey} model={model} onChecked={onExplained} onAddGaps={addGaps} />
        </div>
        <div className="ws-form-body" ref={list} hidden={tab !== "questions"}>
          {rows.map((card, i) => (
            <div key={card.id} className="learn-row">
              <div className="learn-row-head">
                <span>Question {i + 1}</span>
                <small>{saved.has(card.id) ? dueLabel(card.due) : "New"}</small>
                <button type="button" className="ws-icon-button" aria-label={`Remove question ${i + 1}`} onClick={() => setRows((prev) => prev.filter((c) => c.id !== card.id))}><Trash2 size={14} /></button>
              </div>
              <textarea data-front rows={2} maxLength={2000} value={card.front} placeholder="Question" aria-label={`Question ${i + 1}`} onChange={(e) => edit(card.id, { front: e.target.value })} />
              <textarea rows={2} maxLength={2000} value={card.back} placeholder="Answer" aria-label={`Answer ${i + 1}`} onChange={(e) => edit(card.id, { back: e.target.value })} />
            </div>
          ))}
          {drafting && <p className="learn-status" role="status"><Loader2 size={15} className="animate-spin" />Reading your note and drafting questions…</p>}
          {error && <p className="learn-error" role="alert">{error}</p>}
          {!rows.length && !drafting && !error && <p className="learn-status">No questions yet.</p>}
          <div className="learn-add">
            <button type="button" className="ws-button ws-secondary" onClick={() => void draft()} disabled={drafting}><PenLine size={14} />{rows.length ? "Draft more" : "Draft questions"}</button>
            <button type="button" className="ws-button ws-secondary" onClick={addOwn}><Plus size={14} />Write my own</button>
          </div>
        </div>
        <div className="ws-dialog-actions" hidden={tab !== "questions"}>
          {incomplete && <span className="learn-hint">Each question needs an answer.</span>}
          <button type="button" className="ws-button ws-secondary" onClick={close}>Cancel</button>
          <button type="submit" className="ws-button ws-primary" disabled={!changed || incomplete || drafting}><GraduationCap size={15} />
            {ready.length || !opened.length ? `Save ${ready.length} question${ready.length === 1 ? "" : "s"}` : "Remove all"}</button>
        </div>
      </form>
    </DialogBackdrop>
  );
}
