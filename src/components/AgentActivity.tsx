import React, { useEffect, useRef, useState } from "react";
import { SquareTerminal, AlertCircle, ArrowUpRight, Ban, BookMarked, Brain, CalendarDays, Check, ChevronDown, Circle, CircleDashed, Database, Globe, ImageIcon, ListChecks, Mail, MessageCircleQuestion, MousePointerClick, PanelsTopLeft, PenLine, Search, ShieldCheck, SquarePen, Monitor } from "lucide-react";
import type { AgentPlanItem, AgentStep, AgentStepKind } from "../types";
import { splitStepItem } from "../services/agentActivity";
import { describeTimings } from "../services/agentTrace";
import { AiOrb, orbStateFor } from "./AiOrb";

const ICONS: Record<AgentStepKind, typeof Brain> = {
  think: Brain, prepare: Database, records: Search, web: Globe, email: Mail, calendar: CalendarDays, change: SquarePen,
  memory: BookMarked, image: ImageIcon, approval: ShieldCheck, write: PenLine, plan: ListChecks, browser: MousePointerClick, desktop: Monitor, ask: MessageCircleQuestion, app: PanelsTopLeft, code: SquareTerminal, page: MousePointerClick,
};

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "";
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Done-state headline: "Thought for 4s" when it only reasoned, otherwise "Worked for 9s". */
function summary(steps: AgentStep[], now?: number): string {
  const start = Math.min(...steps.map(s => s.startedAt)), end = Math.max(...steps.map(s => s.endedAt ?? now ?? s.startedAt));
  const took = duration(end - start);
  const onlyThinking = steps.every(s => s.kind === "think");
  return `${onlyThinking ? "Thought" : "Worked"}${took ? ` for ${took}` : ""}`;
}

/** While no reasoning streams, the status moves through phrases that fit the phase instead of a static "Thinking". */
const IDLE_PHRASES = ["Thinking", "Reading your request", "Working out an approach", "Pulling it together"];
const FOLLOW_UP_PHRASES = ["Reviewing what I found", "Connecting the pieces", "Shaping the answer"];
const PHRASE_MS = 4500;

const FILLER = /^(?:(?:okay|ok|alright|all right|so|now|hmm+|well|right|great|good|wait|actually|then|next|first|also|finally|after that)\b[,.!]?\s*)+/i;
const INTENT = /^(?:i(?:'ll| will| should| need to| want to| must| can| have to|'m going to| am going to)|let me|let's|we(?:'ll| should| need to))\s+(?:(?:also|just|first|then|quickly|now|carefully|probably)\s+)*/i;
const CLAUSE_END = /\s*(?:[,;:]\s*(?:then|and then|and|before|so|but|which|because)\b|;|:|\s[—–]\s|\s-\s)/i;

function gerund(word: string): string {
  const lower = word.toLowerCase();
  if (lower.endsWith("ing") || lower.length < 2) return word;
  if (lower === "be") return "Being";
  if (lower.endsWith("ie")) return `${word.slice(0, -2)}ying`;
  if (/[^aeiou]e$/.test(lower)) return `${word.slice(0, -1)}ing`;
  if (/^[^aeiou]*[aeiou][bdgmnpt]$/.test(lower)) return `${word}${word.slice(-1)}ing`;
  return `${word}ing`;
}

/**
 * A short, live headline for what the model is thinking about right now: its latest finished sentence, trimmed to
 * the first clause, with "I'll check…" turned into "Checking…". Empty until the first sentence is complete.
 */
export function thoughtHeadline(reasoning: string): string {
  const sentences = reasoning.replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").match(/[^.!?]+[.!?]+(?=\s|$)/g);
  if (!sentences) return "";
  let text = sentences[sentences.length - 1].trim().replace(/[.!?]+$/, "").replace(FILLER, "");
  if (/^the user(?:'s)?\b/i.test(text)) return "Understanding the request";
  const intent = INTENT.exec(text);
  if (intent) text = text.slice(intent[0].length).replace(/^[A-Za-z]+/, gerund);
  const clause = CLAUSE_END.exec(text);
  if (clause && clause.index >= 12) text = text.slice(0, clause.index);
  text = text.replace(/^[a-z]/, c => c.toUpperCase());
  if (text.length > 64) text = `${text.slice(0, 64).replace(/[\s,;:]+\S*$/, "")}…`;
  return text.length >= 6 ? text : "";
}

/** Holds each value on screen for at least `holdMs`, so a fast-changing status reads as steps rather than flicker. */
function useSteady(value: string, holdMs: number): string {
  const [shown, setShown] = useState(value);
  const since = useRef(Date.now());
  useEffect(() => {
    if (value === shown) return;
    const timer = setTimeout(() => { since.current = Date.now(); setShown(value); }, Math.max(0, holdMs - (Date.now() - since.current)));
    return () => clearTimeout(timer);
  }, [value, shown, holdMs]);
  return shown;
}

function useElapsed(live: boolean, since: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return now - since;
}

/**
 * What the assistant is doing, as it happens: a live status line that names the current step, and a
 * timeline of every step (with its reasoning and what it found) behind a disclosure arrow.
 */
export const AgentActivity = React.memo(function AgentActivity({ steps, live = false, writing = false }: { steps: AgentStep[]; live?: boolean; writing?: boolean }) {
  const all = steps.filter(s => !s.hidden);
  // The plan is shown on its own, always open; the timeline holds the work itself.
  const plan = [...all].reverse().find(s => s.kind === "plan" && s.plan?.length)?.plan;
  const visible = all.filter(s => s.kind !== "plan");
  const [timeline, setTimeline] = useState<"unopened" | "open" | "closed">("unopened");
  const open = timeline === "open";
  const mounted = useRef(Date.now());
  const since = visible.length ? Math.min(...visible.map(s => s.startedAt)) : mounted.current;
  const current = [...visible].reverse().find(s => s.status === "running");
  const thinking = !current || current.kind === "think" || current.kind === "write";
  // Once the answer is streaming and nothing else is running, the text itself shows progress: settle the line.
  const settled = !live || (writing && thinking);
  const elapsed = useElapsed(!settled, since);
  const phraseSince = current?.startedAt ?? since;
  const phrases = visible.some(s => s.kind !== "think" && s.kind !== "plan") ? FOLLOW_UP_PHRASES : IDLE_PHRASES;
  const idle = phrases[Math.min(phrases.length - 1, Math.floor(Math.max(0, Date.now() - phraseSince) / PHRASE_MS))];
  const headline = !settled && current?.kind === "think" ? thoughtHeadline(current.detail || "") : "";
  const liveStatus = useSteady(!thinking ? current!.label : current?.kind === "write" ? current.label : headline || idle, 450);
  // The orb shows what kind of work is running; held like the status so quick steps don't flicker it.
  const orb = orbStateFor(useSteady(current?.kind ?? "think", 450) as AgentStepKind);
  if (!live && !visible.length && !plan) return null;

  const status = settled ? (visible.length ? summary(visible, live ? Date.now() : undefined) : "Writing") : liveStatus;
  const others = visible.filter(s => s.kind !== "think").length;

  return <div className={`agent-activity ${live ? "is-live" : ""} ${settled ? "is-settled" : ""} ${open ? "is-open" : ""}`}>
    <button type="button" className="agent-activity-toggle" onClick={() => setTimeline(open ? "closed" : "open")} aria-expanded={open} disabled={!visible.length}
      aria-label={`${status}. ${open ? "Hide" : "Show"} steps`}>
      {settled ? <Brain size={17} className="agent-done-icon" aria-hidden="true" /> : <AiOrb state={orb} size={22} className="agent-orb" />}
      <span key={status} className="agent-status">{status}</span>
      {!settled && duration(elapsed) && <span className="agent-elapsed">{duration(elapsed)}</span>}
      {settled && others > 0 && <span className="agent-count">{others} step{others === 1 ? "" : "s"}</span>}
      {visible.length > 0 && <ChevronDown size={17} className="agent-chevron" aria-hidden="true" />}
    </button>
    {plan && <AgentPlan items={plan} live={live} />}
    {timeline !== "unopened" && <div className="agent-steps-wrap" aria-hidden={!open} inert={!open}>
      <ol className="agent-steps" aria-live={live && open ? "polite" : undefined}>
        {visible.map(step => <ActivityStep key={step.id} step={step} />)}
      </ol>
    </div>}
    <span className="sr-only" role="status">{live ? status : ""}</span>
  </div>;
});

const PLAN_ICONS = { pending: Circle, in_progress: CircleDashed, done: Check, skipped: Ban, blocked: AlertCircle } as const;
const PLAN_STATUS = { pending: "Not started", in_progress: "In progress", done: "Done", skipped: "Skipped", blocked: "Blocked" } as const;

/** The assistant's plan for a multi-step request, as a checklist that fills in while it works. */
function AgentPlan({ items, live }: { items: AgentPlanItem[]; live: boolean }) {
  const done = items.filter(i => i.status === "done").length;
  return <div className="agent-plan" aria-label={`Plan, ${done} of ${items.length} done`}>
    <ol>
      {items.map((item, i) => {
        const Icon = PLAN_ICONS[item.status] || Circle;
        const running = live && item.status === "in_progress";
        return <li key={i} className={`agent-plan-item is-${item.status}`}>
          <span className="agent-plan-mark">{running ? <span className="agent-spinner" aria-hidden="true" /> : <Icon size={12} aria-hidden="true" />}</span>
          <span className="agent-plan-text"><span>{item.title}</span>{item.note && <small>{item.note}</small>}</span>
          <span className="sr-only">{PLAN_STATUS[item.status]}</span>
        </li>;
      })}
    </ol>
  </div>;
}

/** A labelled duration ("Thought for 3s") already says how long it took; others get it on the right. */
const SAYS_DURATION = /\bfor \d+(?:m|s)\b/;
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

function ActivityStep({ step }: { step: AgentStep }) {
  const Icon = step.status === "error" ? AlertCircle : ICONS[step.kind] || Search;
  const took = step.endedAt ? duration(step.endedAt - step.startedAt) : "";
  const links = (step.items || []).map(splitStepItem);
  const running = step.status === "running";
  return <li className={`agent-step is-${step.status} kind-${step.kind}`}>
    <span className="agent-step-icon">{running ? <span className="agent-pulse" aria-label="In progress" /> : <Icon size={14} aria-hidden="true" />}</span>
    <div className="agent-step-body">
      <div className="agent-step-head"><span>{step.label}</span>{took && !SAYS_DURATION.test(step.label) && <time>{took}</time>}</div>
      {step.detail && (step.kind === "think" ? <Reasoning text={step.detail} live={running} /> : <p className="agent-step-detail">{step.detail}</p>)}
      {links.length > 0 && <ul className="agent-step-items">{links.map(({ title, url }, i) => <li key={i}>
        {url ? <a href={url} target="_blank" rel="noreferrer" title={title || url}>{hostOf(url)}<ArrowUpRight size={12} aria-hidden="true" /></a>
          : <span title={title}>{title}</span>}
      </li>)}</ul>}
      {step.timing && <StepTiming timing={step.timing} />}
    </div>
  </li>;
}

/** Reasoning this long or more is cut to a few lines, with a way to read the rest. */
const REASONING_FOLD = 320;
/** While reasoning streams, only its newest part shows, so the line moves with the thought. */
const LIVE_TAIL = 420;

/** The model's reasoning: quiet text, folded after a few lines; while it streams, its newest lines. */
function Reasoning({ text, live }: { text: string; live: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > REASONING_FOLD;
  if (live) {
    const tail = text.length > LIVE_TAIL ? `…${text.slice(-LIVE_TAIL).replace(/^\S*\s/, "")}` : text;
    return <p className="agent-reasoning is-live">{tail}</p>;
  }
  return <div className={`agent-reasoning-wrap ${long && !expanded ? "is-folded" : ""}`}>
    <p className="agent-reasoning">{text}</p>
    {long && <button type="button" className="agent-reasoning-more" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
      {expanded ? "Show less" : "Show more"}
    </button>}
  </div>;
}

/** Where a website or app step's time went, behind a small disclosure: for checking the agent's speed. */
function StepTiming({ timing }: { timing: NonNullable<AgentStep["timing"]> }) {
  const phases = describeTimings(timing.phases);
  const sent = timing.chars ? `${timing.chars.toLocaleString()} characters sent to the model` : "";
  return <details className="agent-step-timing">
    <summary>Timing · {timing.ms < 1000 ? `${timing.ms}ms` : `${(timing.ms / 1000).toFixed(1)}s`}</summary>
    <p>{[phases, sent].filter(Boolean).join(" · ") || "No breakdown reported"}</p>
  </details>;
}

/**
 * Text cut off mid-stream can end inside markdown ("**Short ans", "[task:ab"). Close what is open and drop
 * a half-written link or citation, so the reader sees formatted words instead of raw symbols.
 */
export function closeMarkdown(text: string, keepOpenFence = false): string {
  if ((text.match(/^\s*```/gm) || []).length % 2) return keepOpenFence ? text : `${text}\n\`\`\``;
  const openDoubleDollar = (text.match(/(?<!\\)\$\$/g) || []).length % 2 === 1;
  if (openDoubleDollar) return `${text}\n$$`;
  const lastBracketOpen = text.lastIndexOf("\\[");
  const lastBracketClose = text.lastIndexOf("\\]");
  if (lastBracketOpen > lastBracketClose) return `${text}\n\\]`;

  let out = text
    .replace(/(^|[^\\])\[([^\]\n]*)\]\([^)\n]*$/, "$1$2")
    .replace(/(^|[^\\])\[[^\]\n]*$/, "$1")
    .replace(/\*+$/, "");
  const line = out.slice(out.lastIndexOf("\n") + 1);
  const lastParenOpen = line.lastIndexOf("\\(");
  const lastParenClose = line.lastIndexOf("\\)");
  if (lastParenOpen > lastParenClose) return `${out}\\)`;
  if ((line.match(/`/g) || []).length % 2) out += "`";
  if ((line.match(/\*\*/g) || []).length % 2) out += "**";
  else if ((line.replace(/\*\*/g, "").match(/(^|[^*])\*(?!\s)/g) || []).length % 2 && !/^\s*\* /.test(line)) out += "*";
  return out;
}
