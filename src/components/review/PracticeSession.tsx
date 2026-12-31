import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, Loader2, Search, X } from "lucide-react";
import type { BrainState } from "../../types";
import { linksAsNames, noteMaterial } from "../../utils/noteMaterial";
import { alreadyAsked, folderName, KIND_NAMES, MOST_NOTES, notesToPractice, partToReread, PRACTICE_KINDS, savePractice, START_WITH,
  type PracticeKind, type PracticeQuestion, type PracticeScope } from "../../utils/practice";
import { navigateToRecord } from "../../utils/recordNavigation";
import { revealPassage } from "../../utils/revealText";
import { strugglesOf } from "../../utils/weakSpots";
import { generatePractice, gradePractice, matchesValue, type PracticeStage } from "../../services/practiceAI";
import { StudyRich, StudyText } from "../academic/StudyText";
import { studyFence } from "../academic/StudyDiagram";
import { MarkdownView } from "../MarkdownView";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../review.css";
import "../../practice.css";

/** unchecked: the check couldn't run, so they compare with the answer and decide. gaveUp: they asked to see it. */
interface Answer { correct: boolean; response: string; feedback?: string; unchecked?: boolean; gaveUp?: boolean }
interface Sitting {
  id: string; at: string; user: string; title: string; noteIds: string[]; questions: PracticeQuestion[];
  /** Question IDs in the order asked, and how far in they are. */
  order: string[]; index: number;
  answers: Record<string, Answer>;
  /** Going over the missed ones once more. What counts is how it went the first time. */
  again: boolean;
}
/** Closing partway keeps the questions until the app is closed, so nothing written for them is wasted. */
let unfinished: Sitting | null = null;
const unanswered = (s: Sitting) => s.order.filter((id) => !s.answers[id] || s.answers[id].unchecked);

const COUNTS = [5, 10, 15];
const KEY = "synapse.practice";
function choices(): { count: number; kinds: PracticeKind[] } {
  let raw: { count?: number; kinds?: PracticeKind[] } = {};
  try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { /* Start with the usual. */ }
  const all = PRACTICE_KINDS.map((k) => k.kind), kinds = Array.isArray(raw.kinds) ? all.filter((k) => raw.kinds!.includes(k)) : all;
  return { count: COUNTS.includes(raw.count!) ? raw.count! : 10, kinds: kinds.length ? kinds : all };
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const scopeKey = (s: PracticeScope) => (s.kind === "folder" ? `folder:${s.id}` : s.kind);

/** Practice from notes: pick what to cover, answer questions made from it, and reread the part behind each miss. */
export default function PracticeSession({ state, scope: opened, onChange, onClose }: {
  state: BrainState; scope: PracticeScope; onChange: (update: (state: BrainState) => BrainState) => void; onClose: () => void;
}) {
  const [sitting, setSitting] = useState<Sitting | null>(null);
  const update = (change: Partial<Sitting>) => setSitting((s) => (s ? { ...s, ...change } : s));
  useEffect(() => { if (sitting) unfinished = !sitting.again && unanswered(sitting).length ? sitting : null; }, [sitting]);
  return (
    <DialogBackdrop label="Practice" onClose={onClose} className="ws-overlay practice-overlay">
      {sitting ? <Questions sitting={sitting} update={update} state={state} onChange={onChange} onClose={onClose} onMore={() => setSitting(null)} />
        : <Setup state={state} opened={opened} onStart={setSitting} onClose={onClose} />}
    </DialogBackdrop>
  );
}

function Setup({ state, opened, onStart, onClose }: { state: BrainState; opened: PracticeScope; onStart: (sitting: Sitting) => void; onClose: () => void }) {
  const [scope, setScope] = useState(opened);
  const { title, notes, tooShort } = useMemo(() => notesToPractice(state, scope), [state.knowledgeItems, state.noteFolders, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const everything = useMemo(() => notesToPractice(state, { kind: "all" }).notes, [state.knowledgeItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = (list: typeof notes) => new Set(list.slice(0, START_WITH).map((n) => n.note.id));
  const [picked, setPicked] = useState(() => first(notes));
  const [query, setQuery] = useState("");
  const [{ count, kinds }, setChoices] = useState(choices);
  const [making, setMaking] = useState<{ stage: PracticeStage; written: number } | null>(null);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ count, kinds })); } catch { /* Only a convenience. */ } }, [count, kinds]);

  const folders = useMemo(() => (state.noteFolders || []).map((f) => ({ id: f.id, name: folderName(state, f.id) })).sort((a, b) => a.name.localeCompare(b.name)), [state.noteFolders]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (next: PracticeScope) => { setScope(next); setPicked(first(notesToPractice(state, next).notes)); setQuery(""); setError(""); };
  const q = query.trim().toLocaleLowerCase();
  // Searching looks through every note, so any group can be put together.
  const added = everything.filter((n) => picked.has(n.note.id) && !notes.some((m) => m.note.id === n.note.id));
  const shown = q ? everything.filter((n) => `${n.title} ${(n.note.tags || []).join(" ")}`.toLocaleLowerCase().includes(q)).slice(0, 50) : [...added, ...notes];
  const chosen = everything.filter((n) => picked.has(n.note.id));
  const single = opened.kind === "notes" && opened.ids.length === 1 && scope === opened;
  const toggle = (id: string) => setPicked((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const left = unfinished && unfinished.user === (state.userId || "guest") ? unfinished : null;

  const start = async () => {
    if (!state.openRouterKey) return setError("Connect an AI provider in Settings first. It writes the questions and checks your answers.");
    const controller = request.current = new AbortController();
    setError(""); setMaking({ stage: "writing", written: 0 });
    try {
      const questions = await generatePractice(chosen.map(({ note, title }) => ({ id: note.id, title, text: noteMaterial(note.content || "", note.transcript), asked: alreadyAsked(note), struggles: strugglesOf(note) })),
        { count, kinds }, state.openRouterKey, state.selectedModel, controller.signal,
        { onStage: (stage) => setMaking((m) => ({ stage, written: m?.written || 0 })), onProgress: (written) => setMaking((m) => (m && m.written !== written ? { ...m, written } : m)) });
      if (controller.signal.aborted) return;
      onStart({ id: crypto.randomUUID(), at: new Date().toISOString(), user: state.userId || "guest", title: chosen.length === 1 ? chosen[0].title : title, noteIds: chosen.map((c) => c.note.id), questions,
        order: questions.map((x) => x.id), index: 0, answers: {}, again: false });
    } catch (err) {
      if (controller.signal.aborted) return;
      setMaking(null);
      setError(err instanceof Error ? err.message : "Couldn't write the questions. Try again.");
    }
  };
  const cancel = () => { request.current?.abort(); setMaking(null); };

  return (
    <form className="ws-dialog practice-setup" onSubmit={(e) => { e.preventDefault(); if (!making && chosen.length && chosen.length <= MOST_NOTES && kinds.length) void start(); }}>
      <div className="ws-dialog-heading">
        <div><h2>Practice{single && notes[0] ? `: ${title}` : ""}</h2><p>New questions from your notes. What you miss comes back in your daily review.</p></div>
        <button className="ws-icon-button" type="button" aria-label="Close" onClick={onClose}><X size={19} /></button>
      </div>
      <fieldset className="ws-form-body practice-choices" disabled={!!making}>
        {left && <div className="practice-left"><span>You stopped partway through “{left.title}”, with {plural(unanswered(left).length, "question")} left.</span>
          <button type="button" className="ws-button ws-secondary" onClick={() => onStart({ ...left, index: left.order.indexOf(unanswered(left)[0]) })}>Continue it</button></div>}
        {single ? !notes.length && <p className="practice-none">This note is too short to practice from. Write a bit more in it first.</p> : <>
          <label>Practice from
            <select value={scope === opened && opened.kind === "notes" ? "opened" : scopeKey(scope)} onChange={(e) => { const v = e.target.value;
              change(v === "opened" ? opened : v.startsWith("folder:") ? { kind: "folder", id: v.slice(7) } : { kind: v as "week" | "all" }); }}>
              {opened.kind === "notes" && <option value="opened">{notesToPractice(state, opened).title}</option>}
              <option value="week">This week's notes</option>
              <option value="all">All notes</option>
              {folders.length > 0 && <optgroup label="Folders">{folders.map((f) => <option key={f.id} value={`folder:${f.id}`}>{f.name}</option>)}</optgroup>}
            </select>
          </label>
          <div className="practice-notes">
            <div className="practice-notes-top">
              <label className="practice-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label="Find a note to add" placeholder="Find a note to add" value={query} onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }} /></label>
              {!q && notes.length > 1 && <button type="button" onClick={() => setPicked(chosen.length ? new Set() : first(notes))}>{chosen.length ? "Clear" : "Choose for me"}</button>}
            </div>
            {shown.length ? <ul>{shown.map((n) => <li key={n.note.id}><label><input type="checkbox" checked={picked.has(n.note.id)} onChange={() => toggle(n.note.id)} /><span>{n.title}</span><small>{n.status}</small></label></li>)}</ul>
              : <p className="practice-none">{q ? "No note with that name has enough in it to practice from." : scope.kind === "week" ? "No notes from the last seven days have enough in them yet. Pick a folder or find a note above." : "Nothing here has enough in it to practice from yet."}</p>}
            <p className="practice-count">{chosen.length > MOST_NOTES ? `Choose up to ${MOST_NOTES} notes at a time.` : `${plural(chosen.length, "note")} chosen${!q && notes.length > START_WITH ? `. Those that need it most are first` : ""}${!q && tooShort ? `. ${plural(tooShort, "note")} too short to use` : ""}`}</p>
          </div>
        </>}
        <div className="practice-kinds" role="group" aria-label="Kinds of question">
          <span>Kinds of question</span>
          <div>{PRACTICE_KINDS.map((k) => <button key={k.kind} type="button" aria-pressed={kinds.includes(k.kind)} title={k.hint}
            onClick={() => setChoices((c) => ({ ...c, kinds: PRACTICE_KINDS.map((x) => x.kind).filter((x) => (x === k.kind ? !c.kinds.includes(x) : c.kinds.includes(x))) }))}>{k.label}</button>)}</div>
        </div>
        <div className="practice-kinds" role="group" aria-label="How many questions">
          <span>How many</span>
          <div>{COUNTS.map((n) => <button key={n} type="button" aria-pressed={count === n} onClick={() => setChoices((c) => ({ ...c, count: n }))}>{n}</button>)}</div>
        </div>
        {error && <p className="learn-error" role="alert">{error}</p>}
      </fieldset>
      <div className="ws-dialog-actions">
        {making ? <>
          <span className="practice-making" role="status"><Loader2 size={15} className="animate-spin" />{making.stage === "checking" ? "Checking the answers" : making.written ? `Writing questions, ${making.written} of ${count}` : "Reading your notes"}</span>
          <button type="button" className="ws-button ws-secondary" onClick={cancel}>Cancel</button>
        </> : <>
          <button type="button" className="ws-button ws-secondary" onClick={onClose}>Close</button>
          <button type="submit" className="ws-button ws-primary" disabled={!chosen.length || chosen.length > MOST_NOTES || !kinds.length}>Start</button>
        </>}
      </div>
    </form>
  );
}

function Questions({ sitting, update, state, onChange, onClose, onMore }: {
  sitting: Sitting; update: (change: Partial<Sitting>) => void; state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void; onClose: () => void; onMore: () => void;
}) {
  const { questions, order, index, answers, again } = sitting;
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const field = useRef<HTMLTextAreaElement>(null), next = useRef<HTMLButtonElement>(null), stage = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const question = byId.get(order[index]);
  const answer = question && answers[question.id];
  const note = question && state.knowledgeItems.find((n) => n.id === question.noteId);
  const nameOf = (id: string) => { const n = state.knowledgeItems.find((x) => x.id === id); return n ? n.title || n.subject || "Untitled" : "Deleted note"; };
  const reread = useMemo(() => (note && question && answer && !answer.unchecked && !answer.correct ? partToReread(note, question) : null), [note, question, answer]);

  useEffect(() => {
    stage.current?.scrollTo({ top: 0 });
    // On a phone the keyboard would cover the question before it is read.
    if (window.matchMedia("(pointer: fine)").matches) field.current?.focus();
  }, [question?.id, again]);
  useEffect(() => { if (answer && !answer.unchecked) next.current?.focus({ preventScroll: true }); }, [answer]);

  const record = (q: PracticeQuestion, given: Answer) => {
    const all = { ...answers, [q.id]: given };
    update({ answers: all });
    // Saved as they go, so stopping early loses nothing. An answer still being judged waits.
    if (!again && !given.unchecked) onChange((prev) => savePractice(prev, sitting, questions.filter((x) => all[x.id] && !all[x.id].unchecked).map((x) => ({ question: x, correct: all[x.id].correct }))));
  };
  const check = async () => {
    const response = draft.trim();
    if (!question || !response || checking) return;
    if (matchesValue(question, response)) return record(question, { correct: true, response });
    if (!state.openRouterKey) return record(question, { correct: false, unchecked: true, response });
    const controller = request.current = new AbortController();
    setChecking(true);
    try {
      const result = await gradePractice(question, response, state.openRouterKey, state.selectedModel, controller.signal);
      if (!controller.signal.aborted) record(question, { ...result, response });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.warn("[Practice] Checking an answer failed:", err);
      record(question, { correct: false, unchecked: true, response });
    } finally { if (!controller.signal.aborted) setChecking(false); }
  };
  const go = () => { setDraft(""); update({ index: index + 1 }); };
  const openNote = (id: string, passage?: string) => {
    onClose();
    navigateToRecord("knowledge", id, undefined, state);
    if (passage) revealPassage(linksAsNames(passage).slice(0, 200));
  };

  if (!question) {
    const asked = order.map((id) => byId.get(id)!), right = asked.filter((q) => answers[q.id]?.correct).length, missed = asked.filter((q) => !answers[q.id]?.correct);
    const noteIds = [...new Set(asked.map((q) => q.noteId))];
    return (
      <div className="ws-dialog review-session practice-session">
        <div className="review-top"><strong>{sitting.title}</strong><button className="ws-icon-button" aria-label="Close" onClick={onClose}><X size={18} /></button></div>
        <div className="review-stage"><div className="review-done practice-done">
          <h2>{right} of {asked.length} right</h2>
          <p>{again ? (missed.length ? "The ones you missed still come back in your daily review." : "You got every one this time. They still come back in your daily review, to make sure.")
            : missed.length ? `${missed.length === 1 ? "The one you missed comes" : `The ${missed.length} you missed come`} back in your daily review, starting tomorrow.` : "Nothing missed. Next time you'll get different questions."}</p>
          {noteIds.length > 1 && <ul className="practice-by-note">{noteIds.map((id) => { const mine = asked.filter((q) => q.noteId === id);
            return <li key={id}><button type="button" onClick={() => openNote(id)}>{nameOf(id)}</button><span>{mine.filter((q) => answers[q.id]?.correct).length} of {mine.length}</span></li>; })}</ul>}
          {missed.length > 0 && <div className="practice-missed"><h3>Worth another look</h3><ul>{missed.map((q) => <li key={q.id}><StudyText text={q.prompt} /></li>)}</ul></div>}
        </div></div>
        <div className="review-actions practice-actions">
          {missed.length > 0 && <button className="ws-button ws-secondary" onClick={() => { const ids = missed.map((q) => q.id); update({ again: true, order: ids, index: 0, answers: Object.fromEntries(Object.entries(answers).filter(([id]) => !ids.includes(id))) }); }}>Try the missed ones again</button>}
          <button className="ws-button ws-secondary" onClick={onMore}>New questions</button>
          <button className="ws-button ws-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    );
  }

  const short = question.kind === "blank" || question.kind === "problem";
  const verdict = !answer ? "" : answer.unchecked ? "Compare it with the answer" : answer.correct ? "Right" : answer.gaveUp ? "Here's the answer" : "Not quite";
  return (
    <div className="ws-dialog review-session practice-session">
      <div className="review-top">
        <strong>{sitting.title}</strong><span aria-live="polite">{index + 1} of {order.length}</span>
        <button className="ws-icon-button" aria-label="Close practice" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="review-progress"><span style={{ width: `${((index + (answer ? 1 : 0)) / order.length) * 100}%` }} /></div>
      <div className="review-stage" ref={stage}>
        <div className="review-question practice-question">
          <small>{KIND_NAMES[question.kind]}{sitting.noteIds.length > 1 && ` · ${nameOf(question.noteId)}`}</small>
          <strong><StudyRich text={question.prompt} /></strong>
          {question.exhibit && <div className="ac-exhibit practice-exhibit"><MarkdownView content={question.exhibit} renderFence={studyFence} /></div>}
          <textarea ref={field} aria-label="Your answer" rows={short ? 2 : 4} maxLength={4000} value={answer ? answer.response : draft} readOnly={!!answer || checking} hidden={!!answer?.gaveUp}
            placeholder={short ? "Your answer" : "Your answer, in your own words"} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (question.kind === "blank" || e.metaKey || e.ctrlKey) && !answer) { e.preventDefault(); void check(); } }} />
          {answer && <div className={`practice-result ${answer.unchecked ? "" : answer.correct ? "is-right" : "is-wrong"}`} role="status">
            <h3>{verdict}</h3>
            {answer.unchecked && <p>Your answer couldn't be checked just now, so you decide whether it matches.</p>}
            {answer.feedback && <p><StudyText text={answer.feedback} /></p>}
            <div className="practice-answer"><span>Answer</span><StudyRich text={question.answer} /></div>
            {question.explanation && question.explanation !== question.answer && <div className="practice-why"><StudyRich text={question.explanation} /></div>}
          </div>}
          {reread && <section className="practice-reread" aria-label="Reread this">
            <h3>Reread this{reread.heading && <span> · {reread.heading}</span>}</h3>
            <div><MarkdownView content={linksAsNames(reread.text)} renderFence={studyFence} /></div>
            <button type="button" onClick={() => openNote(question.noteId, reread.text)}>Open it in the note<ArrowUpRight size={13} /></button>
          </section>}
        </div>
      </div>
      <div className="review-actions practice-actions">
        {!answer ? <>
          <button type="button" className="ws-button ws-secondary" disabled={checking} onClick={() => record(question, { correct: false, gaveUp: true, response: "" })}>I don't know</button>
          <button type="button" className="ws-button ws-primary" disabled={!draft.trim() || checking} onClick={() => void check()}>{checking ? <><Loader2 size={14} className="animate-spin" />Checking</> : "Check"}</button>
        </> : answer.unchecked ? <>
          <button type="button" className="ws-button ws-secondary" onClick={() => record(question, { ...answer, unchecked: false, correct: false })}><X size={14} />I missed it</button>
          <button type="button" className="ws-button ws-secondary" onClick={() => record(question, { ...answer, unchecked: false, correct: true })}><Check size={14} />I got it</button>
        </> : <>
          {!answer.correct && !answer.gaveUp && <button type="button" className="ws-button ws-secondary" onClick={() => record(question, { ...answer, correct: true })}>I was right, count it</button>}
          <button type="button" ref={next} className="ws-button ws-primary" onClick={go}>{index + 1 >= order.length ? "See how you did" : "Next"}</button>
        </>}
      </div>
    </div>
  );
}
