import "../memory.css";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUpRight, Briefcase, CalendarDays, CheckSquare, Flame, GraduationCap, Lightbulb, Mail, Quote, RefreshCw, type LucideIcon } from "lucide-react";
import { googleStatus, serverFeatures } from "../services/serverApi";
import { AIMessage, BrainState, KnowledgeItem } from "../types";
import type { BrainConversation } from "../hooks/useBrainConversation";
import { useLiveReply } from "../hooks/useLiveReply";
import { BrowserConfirmCard } from "./BrowserConfirmCard";
import { AskUserCard } from "./AskUserCard";
import { AgentToasts } from "./AgentToasts";
import { isNearBottom } from "../utils/chatPresentation";
import { ConversationMessage, type ConversationMessageProps } from "./ConversationMessage";
import { useConversationStarters } from "../hooks/useConversationStarters";
import type { StarterKind } from "../services/chatSuggestions";
import { ChatComposer, type ChatComposerHandle } from "./ChatComposer";
import { IrisOrb } from "./IrisOrb";
import { HomeStars } from "./HomeStars";
import { DailyReview } from "./review/DailyReview";
import { StudioDock } from "./studio/StudioDock";

interface ChatWorkspaceProps {
  conversation: BrainConversation;
  state?: BrainState | null;
  messages: AIMessage[];
  onSaveNote?: (note: KnowledgeItem) => void;
  /** Saves reviews done from the welcome screen. Without it, the daily review is not shown. */
  onChange?: (update: (state: BrainState) => BrainState) => void;
  onOpenSettings?: () => void;
  voiceOpen: boolean;
  onOpenVoice: () => void;
  externalError?: string;
}
const MESSAGE_PAGE_SIZE = 40;
const STARTER_ICONS: Record<StarterKind, LucideIcon> = { task: CheckSquare, class: GraduationCap, career: Briefcase, habit: Flame, calendar: CalendarDays, email: Mail, idea: Lightbulb };
export const ChatWorkspace = React.memo(function ChatWorkspace({ conversation, state, messages, onSaveNote, onChange, onOpenSettings, voiceOpen, onOpenVoice, externalError }: ChatWorkspaceProps) {
  const [error, setError] = useState("");
  useEffect(() => { setError(externalError || ""); }, [externalError]);
  const [showJump, setShowJump] = useState(false);
  const showJumpRef = useRef(false);
  showJumpRef.current = showJump;
  const [selectionQuote, setSelectionQuote] = useState<{ text: string; top: number; left: number } | null>(null);
  const selectionQuoteRef = useRef(selectionQuote);
  selectionQuoteRef.current = selectionQuote;
  const region = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const composer = useRef<ChatComposerHandle>(null);
  const pinned = useRef(true);
  const scrollingToBottom = useRef(false);
  const bottomFrame = useRef(0);
  const scrollFrame = useRef(0);
  const scrollAnchor = useRef<{ message: HTMLElement; top: number } | null>(null);
  const [historyStart, setHistoryStart] = useState<{ conversationId: string; messageId: string }>();
  const previousMessage = useRef<string | undefined>(undefined);
  const active = messages.some(m => m.role === "user");
  const visible = useMemo(() => (active ? messages.filter(m => m.role !== "system") : []), [active, messages]);
  const conversationId = conversation.openId || state?.conversationId || "";
  const [composerThread, setComposerThread] = useState({ id: conversationId, key: conversationId });
  if (composerThread.id !== conversationId) {
    // The first send can assign an ID to a previously unsaved chat. Keep the focused composer.
    setComposerThread({ id: conversationId, key: !composerThread.id && active ? composerThread.key : conversationId });
  }
  const savedStart = useMemo(() => historyStart?.conversationId === conversationId
    ? visible.findIndex(message => message.id === historyStart.messageId) : -1,
  [historyStart, conversationId, visible]);
  const visibleStart = savedStart < 0 ? Math.max(0, visible.length - MESSAGE_PAGE_SIZE) : savedStart;
  const firstVisibleId = visible[visibleStart]?.id;
  useLayoutEffect(() => {
    if (savedStart < 0 && firstVisibleId) setHistoryStart({ conversationId, messageId: firstVisibleId });
  }, [conversationId, firstVisibleId, savedStart]);

  const loadOlderMessages = () => {
    const previousFirst = content.current?.querySelector<HTMLElement>("[data-message-id]");
    if (previousFirst) {
      scrollAnchor.current = { message: previousFirst, top: previousFirst.getBoundingClientRect().top };
    }
    const nextStart = Math.max(0, visibleStart - MESSAGE_PAGE_SIZE);
    pinned.current = false;
    if (nextStart === 0) viewport.current?.focus({ preventScroll: true });
    setHistoryStart({ conversationId, messageId: visible[nextStart].id });
  };
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current;
    scrollAnchor.current = null;
    const element = viewport.current;
    if (anchor?.message.isConnected && element) {
      element.scrollTop += anchor.message.getBoundingClientRect().top - anchor.top;
    }
  }, [visibleStart]);

  const firstUserIndex = useMemo(() => visible.findIndex(m => m.role === "user"), [visible]);
  const last = visible[visible.length - 1];
  // A reply the reader watched stream in should not jump back to its beginning when it completes.
  const streamedId = useRef<string | undefined>(undefined);
  const markStreamed = useCallback((id: string) => { streamedId.current = id; }, []);
  const [google, setGoogle] = useState<{ calendar: boolean; gmail: boolean }>({ calendar: false, gmail: false });
  useEffect(() => {
    let live = true;
    serverFeatures().then(f => f.google ? googleStatus() : null)
      .then(s => { if (live && s?.connected && s.status === "active") setGoogle({ calendar: !!s.calendar, gmail: !!s.gmail }); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const { starters, refreshing, canRefresh, refresh } = useConversationStarters(state, !active, !conversation.temporary, google);
  const bottom = useCallback((smooth = false) => {
    if (!active) return;
    pinned.current = true;
    if (showJumpRef.current) setShowJump(false);
    const element = viewport.current;
    if (!element) return;
    if (smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      scrollingToBottom.current = true;
      element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    } else {
      scrollingToBottom.current = false;
      element.scrollTop = element.scrollHeight;
    }
  }, [active]);
  // Follows the newest text by easing toward the bottom each frame, so a wrapped line or a card that
  // mounts glides into view instead of shoving the transcript up by its full height at once.
  const followFrame = useRef(0);
  const follow = useCallback(() => {
    if (!active || followFrame.current) return;
    const step = () => {
      followFrame.current = 0;
      const element = viewport.current;
      if (!element || !pinned.current) return;
      const gap = element.scrollHeight - element.clientHeight - element.scrollTop;
      if (gap <= 0.5) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { element.scrollTop += gap; return; }
      scrollingToBottom.current = true;
      element.scrollTop += gap < 3 ? gap : Math.max(1.5, gap * 0.2);
      followFrame.current = requestAnimationFrame(step);
    };
    followFrame.current = requestAnimationFrame(step);
  }, [active]);
  const stopFollowing = useCallback(() => {
    cancelAnimationFrame(followFrame.current);
    followFrame.current = 0;
    scrollingToBottom.current = false;
  }, []);
  useEffect(() => () => {
    cancelAnimationFrame(bottomFrame.current);
    cancelAnimationFrame(scrollFrame.current);
    cancelAnimationFrame(followFrame.current);
  }, []);
  useLayoutEffect(() => {
    pinned.current = true;
    previousMessage.current = undefined;
    setShowJump(false);
    setError("");
    if (active) bottom();
    else viewport.current?.scrollTo({ top: 0 });
  }, [conversationId]);
  useLayoutEffect(() => {
    const element = viewport.current;
    const changed = previousMessage.current !== last?.id;
    previousMessage.current = last?.id;
    if (!element) return;
    if (pinned.current && changed && last?.role === "assistant" && last.id !== streamedId.current) {
      const answer = Array.from(element.querySelectorAll<HTMLElement>("[data-message-id]")).find(node => node.dataset.messageId === last.id);
      if (answer) {
        // Non-streamed long answers open at their beginning, rather than hiding it above the fold.
        element.scrollTop += answer.getBoundingClientRect().top - element.getBoundingClientRect().top - 20;
        const near = isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight);
        pinned.current = near;
        setShowJump(!near);
      }
    } else if (pinned.current) {
      if (changed && last?.role === "user") bottom();
      else follow();
    } else setShowJump(!isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight));
  }, [last?.id, last?.content, conversation.busy]);
  useEffect(() => {
    if (!active || !viewport.current || !content.current) return;
    // Any growth (streamed lines, a reply's actions, suggested replies) eases into view.
    const observer = new ResizeObserver(() => {
      if (pinned.current) follow();
    });
    observer.observe(viewport.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [active, follow]);
  const pinToLatest = useCallback(() => {
    pinned.current = true;
  }, []);
  const quoteIntoComposer = useCallback((text: string) => {
    if (!text.trim()) return;
    composer.current?.quote(text);
    setSelectionQuote(null);
    window.getSelection()?.removeAllRanges();
  }, []);
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  /** Edit & resend, or regenerate: both trim the conversation back to that turn and answer again. */
  const resubmit = useCallback(async (messageId: string, text?: string, branch = false) => {
    const current = conversationRef.current;
    if (current.busy || !current.resubmit) return;
    setError("");
    pinned.current = true;
    try { await current.resubmit(messageId, text, { branch }); }
    catch (err) { setError(err instanceof Error ? err.message : "The request failed. Try again."); }
  }, []);
  const handleSendFollowUp = useCallback((text: string) => {
    const current = conversationRef.current;
    if (current.busy) return;
    setError("");
    pinned.current = true;
    const currentComposer = composer.current;
    currentComposer?.focus();
    void current.run(text).catch(err => {
      if (currentComposer !== composer.current) return;
      setError(err instanceof Error ? err.message : "The request failed. Try again.");
      currentComposer?.restoreText(text);
    });
  }, []);
  const handleCardAddTasks = useCallback((messageId: string, block: number, spec: any, indexes: number[]) =>
    conversationRef.current.addCardTasks(messageId, block, spec, indexes), []);
  const handleCardSetState = useCallback((messageId: string, block: number, next: any) =>
    conversationRef.current.setCardState(messageId, block, next), []);
  const handleCardChange = useCallback((changes: any) =>
    conversationRef.current.changeFromCard(changes), []);
  const cardsHandlers = useMemo(() => ({
    busy: conversation.busy,
    addTasks: handleCardAddTasks,
    setState: handleCardSetState,
    change: handleCardChange,
  }), [conversation.busy, handleCardAddTasks, handleCardSetState, handleCardChange]);
  const handleDecideApproval = useCallback((messageId: string, approvalId: string, decision: "approve" | "reject") =>
    conversationRef.current.decideApproval(messageId, approvalId, decision), []);
  const handleFeedback = useCallback((messageId: string, feedback: "like" | "dislike" | null) =>
    conversationRef.current.setMessageFeedback?.(messageId, feedback ?? undefined), []);
  // A small "Quote" button over text selected in a message.
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.rangeCount) { setSelectionQuote(null); return; }
        const range = selection.getRangeAt(0);
        const node = range.commonAncestorContainer;
        const message = (node instanceof Element ? node : node.parentElement)?.closest("[data-message-id]");
        const text = selection.toString().trim();
        if (!message || !content.current?.contains(message) || message.querySelector(".chat-message-editor") || !text) { setSelectionQuote(null); return; }
        const box = region.current?.getBoundingClientRect();
        if (!box) return;
        const rect = range.getBoundingClientRect();
        setSelectionQuote({ text, top: Math.max(4, rect.top - box.top - 38), left: Math.min(Math.max(48, rect.left + rect.width / 2 - box.left), box.width - 48) });
      });
    };
    document.addEventListener("selectionchange", update);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("selectionchange", update); };
  }, [active]);
  const continuedMessageId = streamedId.current;
  const { busy, followUps, liveReplies, openId } = conversation;
  const temporary = Boolean(conversation.temporary);
  const canResubmit = Boolean(conversation.resubmit);
  const canFeedback = Boolean(conversation.setMessageFeedback);
  const transcript = useMemo(() => {
    const rows = visible.slice(visibleStart).map((message, localIndex) => {
      const index = localIndex + visibleStart;
      const previous = visible[index - 1];
      const props: ConversationMessageProps = {
        message,
        continued: message.id === continuedMessageId,
        state,
        onSaveNote,
        actions: {
          busy, canBranch: !temporary, hasLater: index < visible.length - 1, onQuote: quoteIntoComposer,
          ...(canResubmit ? message.role === "user"
            ? { onEdit: (text: string, branch: boolean) => resubmit(message.id, text, branch) }
            : firstUserIndex >= 0 && index > firstUserIndex ? { onRegenerate: () => void resubmit(message.id) } : {} : {}),
        },
        onDecide: message.approvals?.length ? (approvalId, decision) => handleDecideApproval(message.id, approvalId, decision) : undefined,
        onFeedback: canFeedback ? handleFeedback : undefined,
        followUps: message.id === last?.id && !busy && followUps?.messageId === message.id ? followUps : undefined,
        onFollowUp: handleSendFollowUp,
        cards: cardsHandlers,
      };
      return message.role === "assistant" && previous?.role === "user"
        ? <ChatReply key={`reply-${previous.id}`} state={state} finished={props} />
        : <ConversationMessage key={message.id} {...props} />;
    });
    // Keep the reply's DOM and disclosures mounted when the saved answer replaces the stream.
    if (busy && last?.role === "user") {
      rows.push(<ChatReply key={`reply-${last.id}`} state={state} liveReplies={liveReplies} openId={openId} onDraft={markStreamed} />);
    }
    return rows;
  }, [visible, visibleStart, state, onSaveNote, busy, temporary, canResubmit, canFeedback, followUps, last,
    continuedMessageId, quoteIntoComposer, firstUserIndex, resubmit, handleDecideApproval, handleFeedback, handleSendFollowUp,
    cardsHandlers, liveReplies, openId, markStreamed]);

  return <section className={`chat-workspace ${active ? "is-conversation" : "is-welcome"}`} aria-label="AI conversation">
    {!active && <HomeStars paused={voiceOpen} />}
    <div className="chat-main">
    <div ref={region} className="chat-message-region">
      <div ref={viewport} className="chat-scroll" data-testid="chat-scroll" tabIndex={0} aria-label={active ? "Conversation messages" : "Welcome"}
        onWheel={event => { stopFollowing(); if (event.deltaY < 0) pinned.current = false; }} onTouchStart={stopFollowing} onPointerDown={stopFollowing} onKeyDown={stopFollowing}
        onScroll={event => {
          if (selectionQuoteRef.current) setSelectionQuote(null);
          const element = event.currentTarget;
          if (scrollFrame.current) return;
          scrollFrame.current = requestAnimationFrame(() => {
            scrollFrame.current = 0;
            const near = isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight);
            if (scrollingToBottom.current && !near) return;
            scrollingToBottom.current = false;
            pinned.current = near;
            if (showJumpRef.current !== !near) setShowJump(!near);
          });
        }}>
        <div ref={content} className={active ? "chat-transcript" : "chat-welcome-content"}>
          {active ? <>
            {visibleStart > 0 && (
              <button type="button" className="chat-load-older" onClick={loadOlderMessages}>
                Load older messages
              </button>
            )}
            {transcript}
            {conversation.busy && conversation.browserConfirm && conversation.answerBrowserConfirm &&
              <BrowserConfirmCard request={conversation.browserConfirm} onAnswer={conversation.answerBrowserConfirm} />}
            {conversation.busy && conversation.userQuestion && conversation.answerUserQuestion &&
              <AskUserCard request={conversation.userQuestion} onAnswer={conversation.answerUserQuestion} />}
            {conversation.busy && !!conversation.agentToasts?.length &&
              <AgentToasts toasts={conversation.agentToasts} onDismiss={id => conversation.dismissAgentToast?.(id)} onStop={conversation.stop} />}
          </> : <div className="chat-welcome-inner">
            <div className="chat-welcome-orb">
              <IrisOrb lively phase="idle" level={0} paused={voiceOpen} onClick={onOpenVoice} label="Open Iris voice mode" />
            </div>
            <h1>How can I help?</h1>
            {state && onChange && <DailyReview state={state} onChange={onChange} />}
            <section className="chat-starters" aria-label="Conversation starters">
              <div className="chat-suggestions" key={starters.map(s => s.title).join("|")}>{starters.map((starter, index) => {
                const Icon = STARTER_ICONS[starter.kind];
                return <button type="button" key={starter.title} title={starter.detail} disabled={conversation.busy} style={{ animationDelay: `${index * 40}ms` }} onClick={() => handleSendFollowUp(starter.prompt)} className="chat-suggestion">
                  <span className="chat-suggestion-icon"><Icon size={15} aria-hidden="true" /></span>
                  <strong>{starter.title}</strong>
                  <ArrowUpRight size={14} className="chat-suggestion-arrow" aria-hidden="true" />
                </button>;
              })}</div>
              {canRefresh && <div className="chat-starters-head">
                <button type="button" onClick={refresh} disabled={refreshing} aria-label="Refresh suggestions" title="Refresh suggestions">
                  <RefreshCw size={14} className={refreshing ? "is-spinning" : ""} />
                </button>
              </div>}
            </section>
          </div>}
        </div>
      </div>
      {active && selectionQuote && (
        <button type="button" className="chat-selection-quote" style={{ top: selectionQuote.top, left: selectionQuote.left }}
          onMouseDown={event => event.preventDefault()} onClick={() => quoteIntoComposer(selectionQuote.text)} aria-label="Quote selection in reply">
          <Quote size={13} strokeWidth={2} />
          <span>Quote</span>
        </button>
      )}

    </div>
    <div className="chat-composer-dock">
      <div className="chat-composer-width">
        {active && showJump && (
          <button type="button" className="chat-jump-button" title="Jump to latest message"
            aria-label="Jump to latest message" onClick={() => bottom(true)}>
            <ArrowDown size={16} strokeWidth={1.8} />
          </button>
        )}
        <ChatComposer key={composerThread.key} ref={composer} active={active} temporary={temporary} busy={busy}
          run={conversation.run} stop={conversation.stop} selectedModel={state?.selectedModel} onOpenSettings={onOpenSettings}
          error={error} onError={setError} voiceOpen={voiceOpen} onOpenVoice={onOpenVoice} onSubmit={pinToLatest} />
      </div>
    </div>
    </div>
    <StudioDock state={state} liveReplies={conversation.liveReplies} openId={openId} onChange={onChange} onAsk={quoteIntoComposer} onSend={handleSendFollowUp} />
  </section>;
});

export function ChatReply({ state, finished, liveReplies, openId, onDraft }: {
  state?: BrainState | null;
  finished?: ConversationMessageProps;
  liveReplies?: BrainConversation["liveReplies"];
  openId?: string;
  onDraft?: (id: string) => void;
}) {
  const { draft, activity } = useLiveReply(liveReplies, openId);
  const liveId = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (draft?.id) {
      liveId.current = draft.id;
      onDraft?.(draft.id);
    }
  }, [draft?.id, onDraft]);
  const message = useMemo<AIMessage>(() => ({
    id: draft?.id || "live-turn", role: "assistant", content: draft?.content || "", timestamp: "", activity,
  }), [draft, activity]);
  return finished
    ? <ConversationMessage {...finished} continued={finished.continued || finished.message.id === liveId.current} />
    : <ConversationMessage state={state} streaming message={message} />;
}
