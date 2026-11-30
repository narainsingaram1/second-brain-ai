import "../memory.css";
import React, { FormEvent, KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Briefcase, CalendarDays, CheckSquare, ChevronDown, Flame, GraduationCap, Lightbulb, Mail, Mic, MicOff, Paperclip, Quote, RefreshCw, Square, type LucideIcon } from "lucide-react";
import { googleStatus, serverFeatures } from "../services/serverApi";
import { OPENROUTER_MODELS, resolveModel } from "../services/openrouter";
import { AIMessage, BrainState, KnowledgeItem } from "../types";
import type { BrainConversation } from "../hooks/useBrainConversation";
import { useLiveReply } from "../hooks/useLiveReply";
import { BrowserConfirmCard } from "./BrowserConfirmCard";
import { AskUserCard } from "./AskUserCard";
import { AgentToasts } from "./AgentToasts";
import { isNearBottom } from "../utils/chatPresentation";
import { ConversationMessage } from "./ConversationMessage";
import { useConversationStarters } from "../hooks/useConversationStarters";
import type { StarterKind } from "../services/chatSuggestions";
import { AttachmentTray, useImageAttachments } from "./ImageAttachments";
import { withQuote } from "../utils/chatFiles";
import { clipboardMathText, replaceTextareaSelection } from "../utils/math";
import { IrisOrb } from "./IrisOrb";

interface ChatWorkspaceProps {
  conversation: BrainConversation;
  state?: BrainState | null;
  messages: AIMessage[];
  onSaveNote?: (note: KnowledgeItem) => void;
  onOpenSettings?: () => void;
  voiceOpen: boolean;
  onOpenVoice: () => void;
  externalError?: string;
}
const MESSAGE_PAGE_SIZE = 40;
const STARTER_ICONS: Record<StarterKind, LucideIcon> = { task: CheckSquare, class: GraduationCap, career: Briefcase, habit: Flame, calendar: CalendarDays, email: Mail, idea: Lightbulb };
const SUPPORTS_FIELD_SIZING = typeof window !== "undefined" && Boolean(window.CSS?.supports?.("field-sizing", "content"));
export const ChatWorkspace = React.memo(function ChatWorkspace({ conversation, state, messages, onSaveNote, onOpenSettings, voiceOpen, onOpenVoice, externalError }: ChatWorkspaceProps) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setError(externalError || ""); }, [externalError]);
  const [showJump, setShowJump] = useState(false);
  const showJumpRef = useRef(false);
  showJumpRef.current = showJump;
  const [recording, setRecording] = useState(false);
  const attachments = useImageAttachments(setError, { documents: true });
  const [selectionQuote, setSelectionQuote] = useState<{ text: string; top: number; left: number } | null>(null);
  const region = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const scrollingToBottom = useRef(false);
  const scrollAnchor = useRef<{ message: HTMLElement; top: number } | null>(null);
  const [historyStart, setHistoryStart] = useState<{ conversationId: string; messageId: string }>();
  const previousMessage = useRef<string | undefined>(undefined);
  const speech = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const active = messages.some(m => m.role === "user");
  const visible = useMemo(() => (active ? messages.filter(m => m.role !== "system") : []), [active, messages]);
  const conversationId = conversation.openId || state?.conversationId || "";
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
  const activeModelId = resolveModel(state?.selectedModel);
  const activeModelLabel = OPENROUTER_MODELS.find(m => m.id === activeModelId)?.name || activeModelId.split("/").pop() || activeModelId;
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
  useLayoutEffect(() => {
    pinned.current = true;
    previousMessage.current = undefined;
    setShowJump(false);
    setInput("");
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
    } else if (pinned.current) bottom();
    else setShowJump(!isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight));
  }, [last?.id, last?.content, conversation.busy]);
  useEffect(() => {
    if (!active || !viewport.current || !content.current) return;
    const observer = new ResizeObserver(() => { if (pinned.current) bottom(); });
    observer.observe(viewport.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [active]);
  useLayoutEffect(() => {
    const element = textarea.current;
    if (element && !SUPPORTS_FIELD_SIZING) { element.style.height = "0px"; element.style.height = `${Math.min(element.scrollHeight, 160)}px`; }
  }, [input]);
  useEffect(() => () => speech.current?.abort(), []);
  useEffect(() => {
    if (voiceOpen && speech.current) {
      const recognition = speech.current;
      speech.current = null;
      recognition.abort();
      setRecording(false);
    }
  }, [voiceOpen]);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = input.trim();
    const { images, files } = attachments;
    if ((!prompt && !images.length && !files.length) || conversation.busy || attachments.processing) return;
    setError("");
    setInput("");
    attachments.clear();
    pinned.current = true;
    try { await conversation.run(prompt, images.length || files.length ? { ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) } : undefined); }
    catch (err) { setError(err instanceof Error ? err.message : "The request failed. Try again."); setInput(prompt); attachments.restore(images, files); }
  };
  /** Adds a Markdown quote to the composer and puts the cursor under it. */
  const quoteIntoComposer = useCallback((text: string) => {
    if (!text.trim()) return;
    setInput(previous => withQuote(previous, text));
    setSelectionQuote(null);
    window.getSelection()?.removeAllRanges();
    requestAnimationFrame(() => { const element = textarea.current; if (element) { element.focus(); element.setSelectionRange(element.value.length, element.value.length); } });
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
    void current.run(text).catch(err => {
      setError(err instanceof Error ? err.message : "The request failed. Try again.");
      setInput(text);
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
  /** Sends a tapped starter or suggested reply as if it had been typed. */
  const send = async (text: string) => {
    if (conversation.busy) return;
    setError("");
    pinned.current = true;
    textarea.current?.focus({ preventScroll: true });
    try { await conversation.run(text); }
    catch (err) { setError(err instanceof Error ? err.message : "The request failed. Try again."); setInput(text); }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
  };
  const dictate = () => {
    if (recording) { speech.current?.stop(); setRecording(false); return; }
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Recognition) { setError("Voice input isn’t available in this browser. You can type your message below."); return; }
    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.onresult = (event: any) => {
      if (speech.current === recognition) setInput(previous => `${previous}${previous ? " " : ""}${event.results[0][0].transcript}`);
    };
    recognition.onend = () => {
      if (speech.current !== recognition) return;
      speech.current = null;
      setRecording(false);
    };
    recognition.onerror = () => {
      if (speech.current !== recognition) return;
      setRecording(false);
      setError("Voice input stopped. Check microphone access or type your message.");
    };
    speech.current = recognition;
    try { recognition.start(); setRecording(true); } catch { speech.current = null; setError("Could not start voice input."); }
  };
  const continuedMessageId = streamedId.current;
  const { busy, temporary, followUps } = conversation;
  const canResubmit = Boolean(conversation.resubmit);
  const canFeedback = Boolean(conversation.setMessageFeedback);
  const transcript = useMemo(() => (
    visible.slice(visibleStart).map((message, index) => (
      <ConversationMessage key={message.id} message={message} continued={message.id === continuedMessageId}
        state={state} onSaveNote={onSaveNote} actions={{
          busy,
          canBranch: !temporary,
          hasLater: index + visibleStart < visible.length - 1,
          onQuote: quoteIntoComposer,
          ...(canResubmit ? message.role === "user"
            ? { onEdit: (text: string, branch: boolean) => resubmit(message.id, text, branch) }
            : firstUserIndex >= 0 && index + visibleStart > firstUserIndex ? { onRegenerate: () => void resubmit(message.id) } : {} : {}),
        }}
        onDecide={message.approvals?.length ? (approvalId, decision) => handleDecideApproval(message.id, approvalId, decision) : undefined}
        onFeedback={canFeedback ? handleFeedback : undefined}
        followUps={message.id === last?.id && !busy && followUps?.messageId === message.id ? followUps : undefined}
        onFollowUp={handleSendFollowUp} cards={cardsHandlers} />
    ))
  ), [visible, visibleStart, state, onSaveNote, busy, temporary, canResubmit, canFeedback, followUps, last?.id,
    continuedMessageId, quoteIntoComposer, firstUserIndex, resubmit, handleDecideApproval, handleFeedback, handleSendFollowUp, cardsHandlers]);

  const handleComposerPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    attachments.onPaste(event);
    if (event.defaultPrevented) return;
    const extracted = clipboardMathText(event.clipboardData);
    if (!extracted) return;
    event.preventDefault();
    const field = event.currentTarget;
    const { value, cursor } = replaceTextareaSelection(field.value, field.selectionStart, field.selectionEnd, extracted);
    setInput(value);
    requestAnimationFrame(() => { field.setSelectionRange(cursor, cursor); });
  };

  const composer = (
    <div className="chat-composer-dock">
      <div className="chat-composer-width">
        {conversation.temporary && <p className="chat-composer-hint" title="Saved memory is off and this transcript is not saved">Temporary chat</p>}
        {error && <p role="alert" className="chat-error">{error}</p>}
        <form onSubmit={submit} className={`chat-composer ${attachments.dragging ? "is-dragging" : ""}`} {...attachments.dropProps}>
          {attachments.picker}
          <AttachmentTray images={attachments.images} files={attachments.files} processing={attachments.processing} onRemove={attachments.remove} />
          <div className="chat-compose-row">
            <textarea ref={textarea} rows={1} value={input} onChange={event => setInput(event.target.value)} onKeyDown={keyDown} onPaste={handleComposerPaste} aria-label="Message Iris" placeholder={attachments.files.length ? "Ask about the file, or send to get a summary…" : attachments.images.length ? "Ask about the image, or send to analyze / add as tasks…" : active ? "Ask a follow-up…" : "Ask about your tasks, notes or courses"} />
            <div className="chat-composer-toolbar">
              <div className="chat-composer-left flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                <button
                  type="button"
                  className="chat-icon-button"
                  onClick={attachments.openPicker}
                  disabled={conversation.busy}
                  aria-label="Attach file"
                  title="Attach a PDF, Word, Excel, PowerPoint, CSV, text file or image"
                >
                  <Paperclip size={17} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  className="chat-model-pill"
                  onClick={onOpenSettings}
                  title={activeModelId}
                >
                  <span className="chat-model-name truncate">
                    {activeModelLabel}
                  </span>
                  <ChevronDown size={12} className="shrink-0" />
                </button>
              </div>
              <div className="chat-composer-actions">
                {active && showJump && (
                  <button type="button" className="chat-icon-button chat-jump-button" title="Jump to latest message"
                    aria-label="Jump to latest message" onClick={() => bottom(true)}>
                    <ArrowDown size={16} strokeWidth={1.8} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={dictate}
                  className={`chat-icon-button ${recording ? "text-red-500" : ""}`}
                  aria-label={recording ? "Stop dictation" : "Dictate message"}
                  title={recording ? "Stop dictation" : "Dictate message"}
                  aria-pressed={recording}
                >
                  {recording ? <MicOff size={17} strokeWidth={1.8} /> : <Mic size={17} strokeWidth={1.8} />}
                </button>
                {conversation.busy ? (
                  <button type="button" onClick={conversation.stop} className="chat-send is-stop" aria-label="Stop response">
                    <Square size={13} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="chat-send"
                    disabled={(!input.trim() && !attachments.images.length && !attachments.files.length) || attachments.processing}
                    aria-label="Send message"
                  >
                    <ArrowUp size={18} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
  return <section className={`chat-workspace ${active ? "is-conversation" : "is-welcome"}`} aria-label="AI conversation">
    <div className="chat-main">
    <div ref={region} className="chat-message-region">
      <div ref={viewport} className="chat-scroll" data-testid="chat-scroll" tabIndex={0} aria-label={active ? "Conversation messages" : "Welcome"}
        onWheel={() => { scrollingToBottom.current = false; }} onTouchStart={() => { scrollingToBottom.current = false; }} onPointerDown={() => { scrollingToBottom.current = false; }} onKeyDown={() => { scrollingToBottom.current = false; }}
        onScroll={event => { setSelectionQuote(null); const element = event.currentTarget; const near = isNearBottom(element.scrollHeight, element.scrollTop, element.clientHeight); if (scrollingToBottom.current && !near) return; scrollingToBottom.current = false; pinned.current = near; setShowJump(!near); }}>
        <div ref={content} className={active ? "chat-transcript" : "chat-welcome-content"}>
          {active ? <>
            {visibleStart > 0 && (
              <button type="button" className="chat-load-older" onClick={loadOlderMessages}>
                Load older messages
              </button>
            )}
            {transcript}
            {/* The reply in progress: live steps first, then its text as it streams in. One stable element for the whole turn. */}
            {conversation.busy && last?.role === "user" &&
              <LiveConversationReply key={conversation.openId} conversation={conversation} state={state} onDraft={markStreamed} />}
            {conversation.busy && conversation.browserConfirm && conversation.answerBrowserConfirm &&
              <BrowserConfirmCard request={conversation.browserConfirm} onAnswer={conversation.answerBrowserConfirm} />}
            {conversation.busy && conversation.userQuestion && conversation.answerUserQuestion &&
              <AskUserCard request={conversation.userQuestion} onAnswer={conversation.answerUserQuestion} />}
            {conversation.busy && !!conversation.agentToasts?.length &&
              <AgentToasts toasts={conversation.agentToasts} onDismiss={id => conversation.dismissAgentToast?.(id)} onStop={conversation.stop} />}
          </> : <div className="chat-welcome-inner">
            <div className="chat-welcome-orb">
              <IrisOrb phase="idle" level={0} paused={voiceOpen} onClick={onOpenVoice} label="Open Iris voice mode" />
            </div>
            <h1>How can I help?</h1>
            <section className="chat-starters" aria-label="Conversation starters">
              <div className="chat-suggestions" key={starters.map(s => s.title).join("|")}>{starters.map((starter, index) => {
                const Icon = STARTER_ICONS[starter.kind];
                return <button type="button" key={starter.title} title={starter.detail} disabled={conversation.busy} style={{ animationDelay: `${index * 40}ms` }} onClick={() => void send(starter.prompt)} className="chat-suggestion">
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
    {composer}
    </div>
  </section>;
});

function LiveConversationReply({ conversation, state, onDraft }: {
  conversation: BrainConversation;
  state?: BrainState | null;
  onDraft: (id: string) => void;
}) {
  const { draft, activity } = useLiveReply(conversation.liveReplies, conversation.openId);
  useLayoutEffect(() => {
    if (draft?.id) onDraft(draft.id);
  }, [draft?.id, onDraft]);
  const message = useMemo<AIMessage>(() => ({
    id: draft?.id || "live-turn", role: "assistant", content: draft?.content || "", timestamp: "", activity,
  }), [draft, activity]);
  return <ConversationMessage state={state} streaming message={message} />;
}
