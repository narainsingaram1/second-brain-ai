import React, { FormEvent, KeyboardEvent, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApprovalCard } from "./ApprovalCard";
import { ActionPreviewCard } from "./ActionPreviewCard";
import {
  ArrowUpRight,
  ArrowRight,
  Bookmark,
  Check,
  Copy,
  GitBranch,
  Pencil,
  Quote,
  RotateCcw,
  ThumbsUp,
  ThumbsDown,
  Volume2,
  Square,
} from "lucide-react";
import { AgentStep, AIMessage, BrainState, KnowledgeItem } from "../types";

const EMPTY_STEPS: AgentStep[] = [];
import { ChatSource, conversationTitle, readableMessage, REFERENCE_TYPES } from "../utils/chatPresentation";
import { getLocalDateString } from "../utils/habitStreaks";
import {
  clipboardMathText,
  containsMath,
  convertMathFormat,
  extractSelectionTextWithMath,
  normalizeMathMarkdown,
  replaceTextareaSelection,
  splitInlineMathAndCode,
} from "../utils/math";
import { MarkdownView } from "./MarkdownView";
import { ViewCard } from "./view/ViewCard";
import { fromDocumentChart } from "../utils/viewChart";
import { MermaidDiagram } from "./academic/StudyDiagram";
import { parseChart } from "../utils/chartSpec";
import "../studio.css";
import { MathFormula } from "./MathFormula";
import { InlineRecordReference, RecordPreview, SourceReferences } from "./SourceReferences";
import { UsageMeta } from "./UsageMeta";
import { MessageFiles, MessageImages } from "./ImageAttachments";
import { AgentActivity, closeMarkdown } from "./AgentActivity";
import { IrisCard } from "./IrisCard";
import { IRIS_UI_FENCE, repairLeakedToolCalls, type IrisCardState, type IrisUiSpec } from "../utils/irisUi";
import type { CardChange } from "../services/irisCards";

/** How interactive cards in a reply reach the conversation. */
export interface CardHandlers {
  busy: boolean;
  addTasks: (messageId: string, block: number, spec: Extract<IrisUiSpec, { type: "checklist" }>, indexes: number[], path?: string) => Promise<void>;
  setState: (messageId: string, block: number, next: IrisCardState) => void;
  change: (changes: CardChange[]) => Promise<void>;
}

/** What the reader can do with a message: copy, quote into the composer, edit and resend, regenerate. */
export interface MessageActions {
  /** Puts a Markdown quote of this text into the composer. */
  onQuote?: (text: string) => void;
  /** User messages: resend with new text. `branch` keeps the original conversation. */
  onEdit?: (text: string, branch: boolean) => Promise<void> | void;
  /** Assistant messages: answer the question again. */
  onRegenerate?: () => void;
  /** Branching keeps a copy in Recent conversations, which temporary chats do not have. */
  canBranch?: boolean;
  /** A reply is in progress, so edits and regeneration wait. */
  busy?: boolean;
  /** Later messages exist and would be replaced. */
  hasLater?: boolean;
}

/** Copies text, falling back to a hidden text field where the Clipboard API is blocked (some webviews). */
export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); return; } catch { /* Try the older way below. */ }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(field);
  const selection = document.getSelection(), previous = selection?.rangeCount ? selection.getRangeAt(0) : null;
  field.select();
  const ok = document.execCommand("copy");
  field.remove();
  if (previous) { selection?.removeAllRanges(); selection?.addRange(previous); }
  if (!ok) throw new Error("Copy failed");
}

/** The selected text when the selection lies inside `root` (with rendered LaTeX preserved), else "". */
export function selectionWithin(root: HTMLElement | null): string {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  if (!root || !selection || selection.isCollapsed || !selection.rangeCount) return "";
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return "";
  return extractSelectionTextWithMath(root, selection) || selection.toString().trim();
}

function renderUserMathText(text: string): React.ReactNode {
  if (!containsMath(text)) return text;
  return splitInlineMathAndCode(text).map((seg, i) => {
    if (seg.type === "math") return <MathFormula key={i} latex={seg.latex} display={seg.display} />;
    if (seg.type === "code") return seg.raw;
    return seg.value;
  });
}

/** A user's message as typed, with Markdown quote lines ("> …") shown as quotes and math formulas rendered cleanly. */
export function UserText({ text }: { text: string }) {
  const groups: { quote: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const quote = /^>\s?/.test(line);
    const last = groups[groups.length - 1];
    const value = quote ? line.replace(/^>\s?/, "") : line;
    if (last && last.quote === quote) last.lines.push(value); else groups.push({ quote, lines: [value] });
  }
  return <>{groups.map((group, index) => group.quote
    ? <blockquote key={index} className="chat-user-quote">{renderUserMathText(group.lines.join("\n"))}</blockquote>
    : <span key={index}>{renderUserMathText(group.lines.join("\n").replace(/^\n+|\n+$/g, ""))}</span>)}</>;
}

function MessageEditor({ initial, canBranch, onCancel, onSubmit }: { initial: string; canBranch?: boolean; onCancel: () => void; onSubmit: (text: string, branch: boolean) => void }) {
  const [text, setText] = useState(initial);
  const [branch, setBranch] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 320)}px`;
  }, [text]);
  useLayoutEffect(() => { const element = area.current; element?.focus(); element?.setSelectionRange(element.value.length, element.value.length); }, []);
  const submit = (event?: FormEvent) => { event?.preventDefault(); if (text.trim()) onSubmit(text.trim(), branch); };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onCancel(); }
    else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
  };
  return <form className="chat-message-editor" onSubmit={submit}>
    <textarea
      ref={area}
      value={text}
      onChange={event => setText(event.target.value)}
      onPaste={event => {
        const extracted = clipboardMathText(event.clipboardData);
        if (!extracted) return;
        event.preventDefault();
        const field = event.currentTarget;
        const { value, cursor } = replaceTextareaSelection(field.value, field.selectionStart, field.selectionEnd, extracted);
        setText(value);
        requestAnimationFrame(() => { field.setSelectionRange(cursor, cursor); });
      }}
      onKeyDown={keyDown}
      aria-label="Edit message"
      rows={1}
    />
    <div className="chat-message-editor-bar">
      {canBranch ? <label className="chat-branch-toggle" title="Keep the original conversation in Recent conversations and continue from here in a new one">
        <input type="checkbox" checked={branch} onChange={event => setBranch(event.target.checked)} />
        <GitBranch size={13} aria-hidden="true" />
        <span>Branch chat</span>
      </label> : <span />}
      <div className="flex items-center gap-2">
        <button type="button" className="chat-editor-cancel" onClick={onCancel}>Cancel</button>
        <button type="submit" className="chat-editor-send" disabled={!text.trim()}>{branch ? "Send in new chat" : "Send"}</button>
      </div>
    </div>
    <p className="chat-message-editor-hint">{branch ? "The original conversation stays in Recent conversations." : "Messages after this one are replaced by the new answer."}</p>
  </form>;
}

const NO_CARD_STATE = {}, NO_ACTIONS = { interactive: false };
/** A ```chart block in a reply, drawn like the charts in cards. */
const ChartFence = React.memo(function ChartFence({ code }: { code: string }) {
  const view = useMemo(() => ({ type: "view" as const, vars: [], blocks: [{ t: "chart" as const, chart: fromDocumentChart(parseChart(code)!) }] }), [code]);
  return <ViewCard view={view} saved={NO_CARD_STATE} actions={NO_ACTIONS} card={() => null} />;
});

export interface ConversationMessageProps {
  cards?: CardHandlers;
  actions?: MessageActions;
  followUps?: { items: string[]; loading: boolean };
  onFollowUp?: (text: string) => void;
  onFeedback?: (messageId: string, feedback: "like" | "dislike" | null) => void;
  message: AIMessage;
  state?: BrainState | null;
  onSaveNote?: (note: KnowledgeItem) => void;
  streaming?: boolean;
  continued?: boolean;
  onDecide?: (approvalId: string, decision: "approve" | "reject") => Promise<void>;
  onSpeak?: () => void;
  isSpeaking?: boolean;
}

const STATE_REFERENCE_PATTERN = new RegExp(`\\[(${REFERENCE_TYPES.join("|")}):[^\\]\\n]+\\]`);
function messageRendersWithState(message: AIMessage): boolean {
  if (message.role !== "assistant") return false;
  if (message.sources?.length || message.actions?.length) return true;
  if (!message.content) return false;
  return message.content.includes(IRIS_UI_FENCE)
    || message.content.includes("show_card")
    || STATE_REFERENCE_PATTERN.test(message.content);
}

function areMessagePropsEqual(prev: ConversationMessageProps, next: ConversationMessageProps): boolean {
  return prev.message === next.message
    && ((!next.streaming && !messageRendersWithState(next.message)) || prev.state === next.state)
    && prev.streaming === next.streaming
    && prev.continued === next.continued
    && prev.isSpeaking === next.isSpeaking
    && Boolean(prev.onSpeak) === Boolean(next.onSpeak)
    && prev.followUps === next.followUps
    && prev.onSaveNote === next.onSaveNote
    && Boolean(prev.onDecide) === Boolean(next.onDecide)
    && Boolean(prev.onFeedback) === Boolean(next.onFeedback)
    && prev.onFollowUp === next.onFollowUp
    && prev.cards?.busy === next.cards?.busy
    && prev.cards?.addTasks === next.cards?.addTasks
    && prev.cards?.setState === next.cards?.setState
    && prev.cards?.change === next.cards?.change
    && prev.actions?.busy === next.actions?.busy
    && prev.actions?.canBranch === next.actions?.canBranch
    && prev.actions?.hasLater === next.actions?.hasLater
    && prev.actions?.onQuote === next.actions?.onQuote
    && Boolean(prev.actions?.onEdit) === Boolean(next.actions?.onEdit)
    && Boolean(prev.actions?.onRegenerate) === Boolean(next.actions?.onRegenerate);
}

export const ConversationMessage = React.memo(function ConversationMessage({ message, state, onSaveNote, streaming, continued, onDecide, followUps, onFollowUp, onFeedback, cards, actions, onSpeak, isSpeaking }: ConversationMessageProps) {
  const root = useRef<HTMLElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<ChatSource | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedLatex, setCopiedLatex] = useState(false);
  const [saved, setSaved] = useState(false);
  const [localFeedback, setLocalFeedback] = useState<"like" | "dislike" | null>(null);
  const feedback = message.feedback ?? localFeedback;
  const toggleFeedback = (kind: "like" | "dislike") => {
    const next = feedback === kind ? null : kind;
    if (onFeedback) onFeedback(message.id, next);
    else setLocalFeedback(next);
  };
  const [error, setError] = useState("");
  const humanContent = () => readableMessage(message, stateRef.current);
  // Older replies may hold tool calls the model wrote as text; show them as cards, never as raw markup.
  const content = useMemo(() => message.role === "assistant" ? repairLeakedToolCalls(message.content) : message.content, [message.role, message.content]);
  const shown = useMemo(() => streaming ? closeMarkdown(content, true) : content, [content, streaming]);
  const cardsBusy = !!cards?.busy;
  const cardsAddTasks = cards?.addTasks;
  const cardsSetState = cards?.setState;
  const cardsChange = cards?.change;
  const renderFence = useCallback((language: string, code: string, complete: boolean, block: number) => {
    if (language === "chart") { const chart = complete ? parseChart(code) : null; return chart ? <ChartFence code={code} /> : complete ? undefined : null; }
    if (language === "mermaid" && complete) return <MermaidDiagram code={code} />;
    if (language !== IRIS_UI_FENCE) return undefined;
    return (
      <IrisCard
        code={code}
        complete={complete}
        state={stateRef.current}
        saved={message.cardState?.[block]}
        actions={{
          interactive: !streaming && !cardsBusy,
          onReply: onFollowUp,
          onAddTasks: cardsAddTasks ? (spec, indexes, path) => cardsAddTasks(message.id, block, spec, indexes, path) : undefined,
          onChange: cardsSetState ? next => cardsSetState(message.id, block, next) : undefined,
          onChangeRecords: cardsChange,
          onOpenRecord: (type, id, title) => setSelected({ type, id, title }),
        }}
      />
    );
  }, [message.id, message.cardState, state, streaming, cardsBusy, onFollowUp, cardsAddTasks, cardsSetState, cardsChange]);
  const renderReference = useCallback((type: string, id: string, before: string) => (
    <InlineRecordReference
      type={type}
      id={id}
      before={before}
      sources={message.sources}
      state={stateRef.current}
      onSelect={setSelected}
    />
  ), [message.sources, state]);
  const copy = async () => {
    try {
      const raw = message.role === "user" ? message.content : humanContent();
      await copyText(containsMath(raw) ? normalizeMathMarkdown(raw) : raw);
      setCopied(true);
      setError("");
      setTimeout(() => setCopied(false), 1600);
    } catch { setError("Copy failed. Select the text to copy it."); }
  };
  const copyStandardLatex = async () => {
    try {
      const raw = message.role === "user" ? message.content : humanContent();
      await copyText(convertMathFormat(raw, "latex"));
      setCopiedLatex(true);
      setError("");
      setTimeout(() => setCopiedLatex(false), 1600);
    } catch { setError("Copy failed. Select the text to copy it."); }
  };
  /** Quotes the selected part of this message, or all of it. */
  const quote = () => actions?.onQuote?.(selectionWithin(root.current) || (message.role === "user" ? message.content : humanContent()));
  // Keeps the text selection when the quote button is pressed.
  const keepSelection = (event: { preventDefault: () => void }) => event.preventDefault();
  const save = () => {
    if (!onSaveNote || saved) return;
    const current = stateRef.current;
    const rawContent = humanContent();
    const content = containsMath(rawContent) ? normalizeMathMarkdown(rawContent) : rawContent;
    const title = conversationTitle(current?.chatHistory || []) === "New conversation" ? "Conversation note" : conversationTitle(current?.chatHistory || []);
    const today = getLocalDateString();
    onSaveNote({ id: crypto.randomUUID(), subject: title, title, content, summary: content.slice(0, 180), status: "Synthesized", startDate: today, endDate: today, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    setSaved(true);
  };
  if (message.role === "user") return <article ref={root} data-message-id={message.id} className={`chat-user-message ${editing ? "is-editing" : ""}`}>
    {message.attachments?.length ? <MessageImages attachments={message.attachments} /> : null}
    {message.files?.length ? <MessageFiles files={message.files} /> : null}
    {editing && actions?.onEdit ? <MessageEditor initial={message.content} canBranch={actions.canBranch} onCancel={() => setEditing(false)}
      onSubmit={(text, branch) => { setEditing(false); void actions.onEdit!(text, branch); }} />
      : message.content && <div className="chat-user-bubble"><UserText text={message.content} /></div>}
    {!editing && <div className="chat-user-actions">
      {message.content && <button type="button" onClick={copy} className="chat-icon-button" aria-label={copied ? "Copied prompt" : "Copy prompt"} title={copied ? "Copied" : "Copy prompt"}>
        {copied ? <Check size={14} /> : <Copy size={14} strokeWidth={1.6} />}
      </button>}
      {actions?.onQuote && message.content && <button type="button" onMouseDown={keepSelection} onClick={quote} className="chat-icon-button" aria-label="Quote in reply" title="Quote in reply (or select part of the message first)">
        <Quote size={14} strokeWidth={1.6} />
      </button>}
      {actions?.onEdit && <button type="button" onClick={() => setEditing(true)} disabled={actions.busy} className="chat-icon-button" aria-label="Edit message" title={actions.busy ? "Wait for the reply to finish" : "Edit and resend"}>
        <Pencil size={14} strokeWidth={1.6} />
      </button>}
      {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
    </div>}
  </article>;
  return <article ref={root} data-message-id={message.id} className={`chat-assistant-message ${streaming ? "is-streaming" : ""} ${continued ? "is-continued" : ""}`} aria-busy={streaming || undefined}>
    <header className="chat-assistant-header">
      <div className="chat-assistant-meta">
        <span className="chat-assistant-name">Iris</span>
      </div>
    </header>
    <div className="chat-answer min-w-0">
      {(streaming || message.activity?.length) && <AgentActivity steps={message.activity ?? EMPTY_STEPS} live={streaming} writing={!!message.content} />}
      {shown && <MarkdownView className={`chat-prose ${streaming ? "is-revealing" : ""}`} content={shown} incremental={streaming || continued} renderFence={renderFence} renderReference={renderReference} />}
      {!streaming && message.external?.length ? <ul className="chat-external">{message.external.map((item, i) => <li key={i}>
        <Check size={13} aria-hidden="true" />{item.link ? <a href={item.link} target="_blank" rel="noreferrer">{item.summary}<ArrowUpRight size={12} aria-hidden="true" /></a> : item.summary}
      </li>)}</ul> : null}
      {!streaming && message.approvals?.map(approval => <ApprovalCard key={approval.id} approval={approval} onDecide={onDecide ? decision => onDecide(approval.id, decision) : undefined} />)}
      {!streaming && message.actions?.length ? (
        <ActionPreviewCard actions={message.actions} state={state} />
      ) : null}
      {!streaming && <SourceReferences sources={message.sources} state={state} onSelect={setSelected} />}
      {message.memoryNotice && <p className="memory-chat-notice" role="status">Memory: {message.memoryNotice}</p>}
      {!streaming && (
        <div className="chat-message-actions">
          <button type="button" onClick={copy} className="chat-icon-button" aria-label={copied ? "Copied response" : "Copy response"} title={copied ? "Copied" : "Copy response (Markdown / $...$)"}>
            {copied ? <Check size={15} /> : <Copy size={15} strokeWidth={1.6} />}
          </button>
          {containsMath(shown) && (
            <button
              type="button"
              onClick={copyStandardLatex}
              className="chat-icon-button chat-latex-copy"
              aria-label={copiedLatex ? "Copied LaTeX" : "Copy as standard LaTeX"}
              title={copiedLatex ? "Copied LaTeX" : "Copy with standard LaTeX (\\(...\\) / \\[...\\])"}
            >
              {copiedLatex ? <Check size={14} /> : <span className="text-[11px] font-mono font-semibold leading-none">TeX</span>}
            </button>
          )}
          {actions?.onQuote && message.content && (
            <button type="button" onMouseDown={keepSelection} onClick={quote} className="chat-icon-button" aria-label="Quote in reply" title="Quote in reply (or select part of the answer first)">
              <Quote size={15} strokeWidth={1.6} />
            </button>
          )}
          {onSaveNote && (
            <button type="button" onClick={save} disabled={saved} className="chat-icon-button" aria-label={saved ? "Saved to notes" : "Save response as note"} title={saved ? "Saved to notes" : "Save as note"}>
              {saved ? <Check size={15} /> : <Bookmark size={15} strokeWidth={1.6} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => toggleFeedback("like")}
            className={`chat-icon-button ${feedback === "like" ? "is-active text-zinc-900 dark:text-zinc-100" : ""}`}
            aria-label="Good response"
            aria-pressed={feedback === "like"}
            title="Good response"
          >
            <ThumbsUp size={15} strokeWidth={1.6} fill={feedback === "like" ? "currentColor" : "none"} />
          </button>
          <button
            type="button"
            onClick={() => toggleFeedback("dislike")}
            className={`chat-icon-button ${feedback === "dislike" ? "is-active text-zinc-900 dark:text-zinc-100" : ""}`}
            aria-label="Poor response"
            aria-pressed={feedback === "dislike"}
            title="Poor response"
          >
            <ThumbsDown size={15} strokeWidth={1.6} fill={feedback === "dislike" ? "currentColor" : "none"} />
          </button>
          {actions?.onRegenerate && (
            <button type="button" onClick={actions.onRegenerate} disabled={actions.busy} className="chat-icon-button" aria-label="Regenerate response"
              title={actions.busy ? "Wait for the reply to finish" : actions.hasLater ? "Regenerate (replaces the messages after it)" : "Regenerate response"}>
              <RotateCcw size={15} strokeWidth={1.6} />
            </button>
          )}
          {onSpeak && (
            <button
              type="button"
              onClick={onSpeak}
              className={`chat-icon-button ${isSpeaking ? "is-active" : ""}`}
              aria-label={isSpeaking ? "Stop reading aloud" : "Read response aloud"}
              aria-pressed={isSpeaking}
              title={isSpeaking ? "Stop speaking" : "Read aloud"}
            >
              {isSpeaking ? <Square size={13} fill="currentColor" /> : <Volume2 size={15} strokeWidth={1.6} />}
            </button>
          )}
          {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
          {message.rememberedIds?.length ? (
            <button
              type="button"
              className="memory-remembered"
              onClick={() => window.dispatchEvent(new CustomEvent("synapse-open-memory", { detail: { id: message.rememberedIds![0] } }))}
            >
              <Bookmark size={13} strokeWidth={1.8} />
              <span>Remembered{message.rememberedIds.length > 1 ? ` ${message.rememberedIds.length} facts` : ""}</span>
              <ArrowRight size={12} strokeWidth={1.8} />
            </button>
          ) : null}
          {message.usage && <UsageMeta usage={message.usage} />}
        </div>
      )}
    </div>
    {!streaming && (followUps?.items.length || followUps?.loading) ? (
      <section className="chat-follow-ups-section" aria-label="Suggested replies" aria-busy={followUps?.loading || undefined}>
        <h2>Suggested replies</h2>
        <div className="chat-follow-ups-list">
          {followUps?.loading ? (
            <>
              <span className="chat-follow-up-skeleton" style={{ width: "168px" }} aria-hidden="true" />
              <span className="chat-follow-up-skeleton" style={{ width: "212px", animationDelay: "110ms" }} aria-hidden="true" />
              <span className="chat-follow-up-skeleton" style={{ width: "184px", animationDelay: "220ms" }} aria-hidden="true" />
            </>
          ) : (
            followUps?.items.map((text, index) => (
              <button type="button" key={text} className="chat-follow-up" style={{ animationDelay: `${index * 45}ms` }}
                disabled={!onFollowUp} onClick={() => onFollowUp?.(text)}>
                <ArrowUpRight size={14} strokeWidth={1.7} aria-hidden="true" />
                <span>{text}</span>
              </button>
            ))
          )}
        </div>
      </section>
    ) : null}
    {selected && <RecordPreview key={`${selected.type}:${selected.id}`} source={selected} state={state} onClose={() => setSelected(null)} />}
  </article>;
}, areMessagePropsEqual);
