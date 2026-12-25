import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Plus } from "lucide-react";
import type { NoteExplanation } from "../../types";
import { checkExplanation } from "../../services/studyAI";
import { VERDICT_LABELS } from "../../utils/explain";
import { StudyRich } from "../academic/StudyText";

const MIN_WORDS = 12;

/** "Explain it back": the user writes what a note says from memory, and sees what they have and what is missing. */
export function ExplainPanel({ title, material, last, apiKey, model, onChecked, onAddGaps }: {
  title: string;
  material: () => string;
  last?: NoteExplanation;
  apiKey?: string;
  model?: string;
  onChecked: (explanation: NoteExplanation) => void;
  onAddGaps: (gaps: NoteExplanation["gaps"]) => void;
}) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<NoteExplanation | null>(null);
  const [previous] = useState(last);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const words = text.split(/\s+/).filter(Boolean).length;

  const check = async () => {
    if (!apiKey) return setError("Connect an AI provider in Settings to have your explanation checked.");
    const controller = request.current = new AbortController();
    setError(""); setChecking(true);
    try {
      const checked = await checkExplanation({ title, material: material(), explanation: text.trim() }, apiKey, model || "", controller.signal);
      if (controller.signal.aborted) return;
      setResult(checked);
      onChecked(checked);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Couldn't check it. Try again.");
    } finally { if (request.current === controller) setChecking(false); }
  };

  if (result) return (
    <div className="ws-form-body explain-result" role="status">
      <h3>{VERDICT_LABELS[result.verdict]}</h3>
      {result.solid.length > 0 && <ul className="explain-solid">{result.solid.map((s) => <li key={s}><Check size={15} aria-hidden="true" /><span><StudyRich text={s} /></span></li>)}</ul>}
      {result.gaps.length > 0 && <>
        <h4>To work on</h4>
        <ul className="explain-gaps">{result.gaps.map((g) => <li key={g.missed}><strong><StudyRich text={g.missed} /></strong><span><StudyRich text={g.correct} /></span></li>)}</ul>
      </>}
      <div className="learn-add">
        {result.gaps.some((g) => g.question) && <button type="button" className="ws-button ws-primary" onClick={() => onAddGaps(result.gaps)}><Plus size={14} />{result.gaps.length === 1 ? "Turn this into a question" : "Turn these into questions"}</button>}
        <button type="button" className="ws-button ws-secondary" onClick={() => { setResult(null); setText(""); }}>Explain it again</button>
      </div>
    </div>
  );
  return (
    <div className="ws-form-body">
      {previous && <p className="learn-status">Last time ({new Date(previous.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}): {previous.gaps.length ? `${previous.gaps.length} thing${previous.gaps.length === 1 ? "" : "s"} to work on` : "you had it"}</p>}
      <textarea className="explain-input" rows={8} maxLength={6000} value={text} disabled={checking} aria-label={`Explain ${title} in your own words`}
        placeholder="The main idea is…" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && words >= MIN_WORDS && !checking) { e.preventDefault(); void check(); } }} />
      {error && <p className="learn-error" role="alert">{error}</p>}
      <div className="learn-add">
        <button type="button" className="ws-button ws-primary" disabled={checking || words < MIN_WORDS} onClick={() => void check()}>
          {checking ? <><Loader2 size={14} className="animate-spin" />Comparing with your note…</> : "Check my explanation"}</button>
        {!checking && words > 0 && words < MIN_WORDS && <span className="learn-hint">A few sentences works best.</span>}
      </div>
    </div>
  );
}
