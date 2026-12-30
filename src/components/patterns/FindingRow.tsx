import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cautions, gapText, LEVEL_LABELS, rangeText, type Finding } from "../../utils/patterns/engine";
import { ideaFrom, type ExperimentIdea } from "../../utils/patterns/experiments";
import type { Signal } from "../../utils/patterns/signals";
import { DayDots, outcomeDomain, Sides } from "./DayDots";

/** One pattern: what goes with what, the two averages, and on opening, every day behind it and how far to trust it. */
export function FindingRow({ finding: f, signals, onTest, onAsk, onHide }: { finding: Finding; signals: Signal[]; onTest?: (idea: ExperimentIdea) => void; onAsk?: (text: string) => void; onHide?: () => void }) {
  const [open, setOpen] = useState(false), idea = onTest && !f.explainedBy ? ideaFrom(f, signals) : undefined, notes = cautions(f), range = rangeText(f);
  const yes = f.lever.kind === "yesno", name = (label: string) => yes ? `${f.lever.label}: ${label.toLocaleLowerCase()}` : label;
  return <li className={`pt-finding is-${f.level}${open ? " is-open" : ""}`} data-pattern-id={f.id}>
    <button type="button" className="pt-head" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="pt-title">{f.title}</span><span className={`pt-level is-${f.level}`}>{LEVEL_LABELS[f.level]}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    <Sides signal={f.outcome} domain={outcomeDomain(f.outcome, f.points.map(p => p.y), [f.high.value, f.low.value])}
      rows={[{ label: name(f.high.label), value: f.high.value, days: f.high.days, main: true }, { label: name(f.low.label), value: f.low.value, days: f.low.days, main: false }]} />
    {open && <div className="pt-more">
      <DayDots finding={f} />
      <dl>
        <div><dt>Between similar days</dt><dd>{gapText(f)}{range ? <small> ({range})</small> : null}<span>Compared within the same weekday and the same few weeks, so routines and seasons don't count.</span></dd></div>
        <div><dt>Could it be luck?</dt><dd>{f.level === "hint" ? "Quite possibly" : f.luck < 0.001 ? "Very unlikely" : f.luck < 0.02 ? "Unlikely" : "Possible, but not likely"}<span>{f.steady ? `It held in both halves of your ${f.days} days.` : f.steady === false ? `It held in only one half of your ${f.days} days.` : `Based on ${f.days} days.`}</span></dd></div>
        {f.also.length > 0 && <div><dt>Same story in</dt><dd>{f.also.join(", ")}</dd></div>}
      </dl>
      {notes.length > 0 && <ul className="pt-cautions">{notes.map(n => <li key={n}>{n}</li>)}</ul>}
      <div className="pt-actions">
        {idea && <button type="button" className="ws-button ws-primary" onClick={() => onTest!(idea)}>Test it</button>}
        {onAsk && <button type="button" className="ws-button ws-secondary" onClick={() => onAsk(`About this pattern in my days: “${f.title}”. Use life_patterns, tell me plainly how much to trust it, what else could explain it, and one thing I could try.`)}>Ask Iris</button>}
        {onHide && <button type="button" className="pt-quiet" onClick={onHide}>Don't show this</button>}
      </div>
    </div>}
  </li>;
}
