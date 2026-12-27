import "../../iris-dock.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Maximize2, SquarePen, X } from "lucide-react";
import type { AIMessage, BrainState, KnowledgeItem } from "../../types";
import type { RunConversation } from "../../services/agentDispatcher";
import type { BrainConversation } from "../../hooks/useBrainConversation";
import { useIrisVoice, type HeardAudio } from "../../hooks/useIrisVoice";
import { useIsPhone } from "../../hooks/useIsPhone";
import { useLiveReply } from "../../hooks/useLiveReply";
import { answerHearsAudio, voiceTurnOptions } from "../../services/voiceTurn";
import { isNearBottom } from "../../utils/chatPresentation";
import { loadIrisVoicePrefs } from "../../utils/irisVoice";
import type { Viewing } from "../../utils/viewing";
import { AgentToasts } from "../AgentToasts";
import { AskUserCard } from "../AskUserCard";
import { BrowserConfirmCard } from "../BrowserConfirmCard";
import { ChatComposer, type ChatComposerHandle, type ComposerDraft } from "../ChatComposer";
import { ChatReply } from "../ChatWorkspace";
import { ConversationMessage, type ConversationMessageProps } from "../ConversationMessage";
import { IrisOrb, type IrisOrbPhase } from "../IrisOrb";
import { SaveAsNote } from "./SaveAsNote";

/** Reopened within this long, the panel carries on with the same conversation; later it starts a new one. */
const CONTINUE_MS = 30 * 60_000;
/** The orb in the corner rests to save power: it wakes for this long when you arrive on a page, and under the cursor. */
const WAKE_MS = 2600;
const EMPTY: AIMessage[] = [];

const ANYWHERE = ["What should I focus on right now?", "What’s coming up this week?"];
const SUGGESTIONS: Record<string, string[]> = {
  tasks: ["Which task should I start with?", "What’s overdue, and what can wait?"],
  events: ["What does tomorrow look like?", "Where do I have free time this week?"],
  habits: ["Which habits am I slipping on?", "How did my habits go this week?"],
  journal: ["What have I been writing about lately?", "Ask me a question to journal on"],
  knowledge: ["Take me to my most recent note", "Which of my notes connect to each other?"],
};
const NOTE_SUGGESTIONS = ["Summarize this note", "Turn this note into tasks"];

interface IrisDockProps {
  conversation: BrainConversation;
  state: BrainState;
  /** Off where the chat itself is on screen, and while full-screen voice mode is open. */
  visible: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  viewing?: Viewing;
  onOpenChat: () => void;
  /** A conversation to carry on with here: Iris just moved the app away from the chat it was in. */
  follow?: { id: string; at: number } | null;
  onSaveNote: (note: KnowledgeItem) => void;
}

/** Iris on every page: her orb rests in the corner, and opens into a small panel to type or talk to her. */
export function IrisDock({ conversation, state, visible, open: wantOpen, onOpenChange, viewing, onOpenChat, follow, onSaveNote }: IrisDockProps) {
  const phone = useIsPhone();
  const wanted = wantOpen && visible;
  /** What is drawn. It follows `wanted` one step later, so the orb can be measured before it moves. */
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [unread, setUnread] = useState(false);
  const [awake, setAwake] = useState(false);
  const [hovered, setHovered] = useState(false);
  /** The microphone was used, so the natural voice may load. Opening the panel to type never downloads it. */
  const [talked, setTalked] = useState(false);
  /** The reply under way answers something said out loud, so it is spoken. */
  const [speaking, setSpeaking] = useState(false);

  const panel = useRef<HTMLElement>(null);
  const orb = useRef<HTMLDivElement>(null);
  const composer = useRef<ChatComposerHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const orbFrom = useRef<DOMRect | null>(null);
  const focusBefore = useRef<HTMLElement | null>(null);
  const lastUsed = useRef(0);
  const relisten = useRef<number | undefined>(undefined);
  const spokenId = useRef<string | null>(null);

  // A temporary chat is the user's choice to leave no trace, so the panel stays inside it.
  const own = !!conversation.temporary || (!!thread && conversation.openId === thread);
  const busy = own && conversation.busy;
  const messages = useMemo(() => own ? (conversation.messages || EMPTY).filter(m => m.role !== "system") : EMPTY, [own, conversation.messages]);
  const last = messages[messages.length - 1];
  const live = useLiveReply(conversation.liveReplies, conversation.openId, busy);

  const latest = useRef({ conversation, thread, viewing, open, busy, state });
  latest.current = { conversation, thread, viewing, open, busy, state };

  /** Sends to the panel's own conversation, starting it when what is open in Chat is a different one. */
  const send = useCallback<RunConversation>(async (prompt, options) => {
    const { conversation: chat, thread: current, viewing: page } = latest.current;
    if (!chat.temporary && (!current || chat.openId !== current)) {
      const id = chat.startNew();
      if (id) setThread(id);
    }
    lastUsed.current = Date.now();
    pinned.current = true;
    setError("");
    try { return await chat.run(prompt, { ...options, ...(page ? { viewing: page } : {}) }); }
    finally { lastUsed.current = Date.now(); }
  }, []);

  const voiceRef = useRef<ReturnType<typeof useIrisVoice> | null>(null);
  const say = async (text: string, audio?: HeardAudio) => {
    const v = voiceRef.current;
    if (!v || !latest.current.open || latest.current.busy || !text.trim()) return;
    const aloud = v.ttsSupported && v.prefs.voiceMode !== "off";
    spokenId.current = null;
    v.cancelListening();
    v.stopSpeaking();
    if (aloud) v.primeAudio();
    setSpeaking(aloud);
    try { await send(text.trim(), voiceTurnOptions(v.prefs, aloud, audio)); }
    catch (err) { setSpeaking(false); setError(err instanceof Error ? err.message : "The request failed. Try again."); }
  };
  const sayRef = useRef(say);
  sayRef.current = say;
  const voice = useIrisVoice({
    apiKey: state.openRouterKey, state, active: open && talked,
    hearsAudio: () => answerHearsAudio(voiceRef.current?.prefs, latest.current.state.selectedModel),
    onTranscriptCommit: (text, _viaMic, audio) => void sayRef.current(text, audio),
    onBargeIn: () => { setSpeaking(false); if (latest.current.busy) latest.current.conversation.stop(); },
    onSpeakComplete: () => {
      // A spoken conversation goes on by itself, as in voice mode, when the user has that on.
      window.clearTimeout(relisten.current);
      relisten.current = window.setTimeout(() => {
        const v = voiceRef.current, now = latest.current;
        if (now.open && v?.prefs.handsFreeLoop && v.status === "idle" && !now.busy) void v.startListening();
      }, 100);
    },
  });
  voiceRef.current = voice;

  // Speak the reply sentence by sentence as it is written, then whatever is left when it is saved.
  useEffect(() => {
    if (!open || !speaking || !live.draft?.content) return;
    spokenId.current = live.draft.id;
    voice.speakStreamChunk(live.draft.id, live.draft.content, undefined, false);
  }, [open, speaking, live.draft?.id, live.draft?.content]);
  useEffect(() => {
    if (!open || !speaking || busy || last?.role !== "assistant") return;
    setSpeaking(false);
    if (last.content.trim()) voice.speakStreamChunk(spokenId.current || last.id, last.content, last.sources, true);
  }, [open, speaking, busy, last?.id]);

  const quiet = useCallback(() => {
    const v = voiceRef.current;
    window.clearTimeout(relisten.current);
    setSpeaking(false);
    v?.cancelListening();
    v?.stopSpeaking();
  }, []);

  // Before the panel opens, so it opens on this conversation.
  useLayoutEffect(() => {
    if (!follow) return;
    setThread(follow.id);
    lastUsed.current = follow.at;
  }, [follow]);

  // Opening and closing. The orb is measured where it is, and then moves from there to its new place.
  useLayoutEffect(() => {
    if (wanted === open) return;
    orbFrom.current = orb.current?.getBoundingClientRect() || null;
    if (wanted) {
      focusBefore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (Date.now() - lastUsed.current > CONTINUE_MS && !busy) setThread(null);
      setUnread(false);
      pinned.current = true;
      voice.updatePrefs(loadIrisVoicePrefs()); // Changed in voice mode since.
    } else {
      quiet();
      const back = focusBefore.current;
      if (panel.current?.contains(document.activeElement) && back?.isConnected && !phone) back.focus({ preventScroll: true });
    }
    setOpen(wanted);
  }, [wanted]);
  useLayoutEffect(() => {
    const element = orb.current, from = orbFrom.current;
    orbFrom.current = null;
    if (open && !phone) composer.current?.focus();
    if (!element || !from?.width || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = element.getBoundingClientRect();
    if (!to.width) return;
    const x = from.left + from.width / 2 - to.left - to.width / 2, y = from.top + from.height / 2 - to.top - to.height / 2;
    element.animate([{ transform: `translate(${x}px, ${y}px) scale(${from.width / to.width})` }, { transform: "none" }],
      { duration: open ? 460 : 340, easing: open ? "cubic-bezier(.3, 1.3, .5, 1)" : "cubic-bezier(.22, 1, .36, 1)" });
  }, [open]);
  // Gone from view (the chat is on screen now): the panel doesn't spring back open on the next page.
  useEffect(() => { if (!visible && wantOpen) onOpenChange(false); }, [visible, wantOpen]);
  useEffect(() => () => window.clearTimeout(relisten.current), []);
  // On a phone the panel covers half the page, so going somewhere else puts it away. The conversation stays.
  const place = [viewing?.page, viewing?.workspaceId, viewing?.noteId].join();
  const lastPlace = useRef(place);
  useEffect(() => {
    if (lastPlace.current !== place && phone && latest.current.open) onOpenChange(false);
    lastPlace.current = place;
  }, [place]);

  // An answer that lands while the panel is closed leaves a dot on the orb.
  const wasBusy = useRef(false);
  useEffect(() => {
    // "Opened your note" needs no reading: the note is on screen.
    if (wasBusy.current && !busy && !open && visible && !/^(app|page)$/.test(last?.activity?.at(-1)?.kind || "")) setUnread(true);
    wasBusy.current = busy;
  }, [busy]);
  useEffect(() => { if (!visible) setUnread(false); }, [visible]);

  useEffect(() => {
    if (!visible) return;
    setAwake(true);
    const timer = window.setTimeout(() => setAwake(false), WAKE_MS);
    return () => window.clearTimeout(timer);
  }, [visible, viewing?.page, unread]);

  // Keep the newest text in view while it is written, unless the reader has scrolled up.
  useEffect(() => {
    const box = scroller.current, inner = content.current;
    if (!open || !box || !inner) return;
    const follow = () => { if (pinned.current) box.scrollTop = box.scrollHeight; };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(inner);
    observer.observe(box);
    return () => observer.disconnect();
  }, [open, messages.length > 0 || busy]);

  const question = busy ? conversation.userQuestion : null, confirm = busy ? conversation.browserConfirm : null;
  const running = [...live.activity].reverse().find(step => step.status === "running");
  const phase: IrisOrbPhase = voice.isListening ? "listening" : voice.isTranscribing ? "transcribing" : question || confirm ? "waiting"
    : voice.isSpeaking ? "speaking" : busy ? (running && running.kind !== "think" && running.kind !== "write" ? "working" : "thinking") : "idle";

  const talk = () => {
    window.clearTimeout(relisten.current);
    if (voice.isListening) { voice.stopListening(true); return; }
    if (voice.isTranscribing || question || confirm) return;
    if (busy) { quiet(); conversation.stop(); return; }
    if (voice.isSpeaking) quiet();
    if (!voice.sttSupported) { composer.current?.focus(); return; }
    setError("");
    voice.clearError();
    setTalked(true);
    void voice.startListening();
  };
  const ask = useCallback((text: string) => {
    if (latest.current.busy) return;
    void send(text).catch(err => {
      setError(err instanceof Error ? err.message : "The request failed. Try again.");
      composer.current?.restoreText(text);
    });
  }, [send]);
  const startOver = () => { quiet(); setThread(null); setError(""); if (conversation.temporary) conversation.startNew(); composer.current?.focus(); };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    if (voice.isListening) voice.cancelListening(); else onOpenChange(false);
  };

  const followUps = conversation.followUps;
  const cards = useMemo<ConversationMessageProps["cards"]>(() => ({
    busy,
    addTasks: (...args) => latest.current.conversation.addCardTasks(...args),
    setState: (...args) => latest.current.conversation.setCardState(...args),
    change: changes => latest.current.conversation.changeFromCard(changes),
  }), [busy]);
  const quote = useCallback((text: string) => composer.current?.quote(text), []);
  const transcript = open && (messages.length > 0 || busy) ? <>
    {messages.map((message, index) => {
      const previous = messages[index - 1];
      const props: ConversationMessageProps = {
        message, state, onSaveNote, cards, onFollowUp: ask,
        actions: { busy, onQuote: quote },
        onDecide: message.approvals?.length ? (id, decision) => latest.current.conversation.decideApproval(message.id, id, decision) : undefined,
        followUps: message === last && !busy && followUps?.messageId === message.id ? followUps : undefined,
      };
      return message.role === "assistant" && previous?.role === "user"
        ? <ChatReply key={`reply-${previous.id}`} state={state} finished={props} />
        : <ConversationMessage key={message.id} {...props} />;
    })}
    {busy && last?.role === "user" && <ChatReply key={`reply-${last.id}`} state={state} liveReplies={conversation.liveReplies} openId={conversation.openId} />}
    {confirm && conversation.answerBrowserConfirm && <BrowserConfirmCard request={confirm} onAnswer={conversation.answerBrowserConfirm} />}
    {question && conversation.answerUserQuestion && <AskUserCard request={question} onAnswer={conversation.answerUserQuestion} />}
    {busy && !!conversation.agentToasts?.length && <AgentToasts toasts={conversation.agentToasts} onDismiss={id => conversation.dismissAgentToast?.(id)} onStop={conversation.stop} />}
  </> : null;

  const suggestions = viewing?.noteId ? NOTE_SUGGESTIONS : SUGGESTIONS[viewing?.page || ""] || ANYWHERE;
  const renderDraft = (draft: ComposerDraft) => <SaveAsNote draft={draft} state={state} onSave={onSaveNote} />;
  const label = !open ? (busy ? "Iris is working. Open" : unread ? "Iris has answered. Open" : "Ask Iris")
    : voice.isListening ? "Send what you said" : voice.isSpeaking ? "Interrupt Iris and talk" : busy ? "Stop Iris" : "Talk to Iris";
  const problem = error || voice.error;

  return <div className="iris-dock" data-open={open || undefined} data-phase={phase} hidden={!visible} onKeyDown={open ? onKeyDown : undefined}>
    <div ref={orb} className="iris-dock-orb" title={open ? undefined : "Ask Iris (⌘J)"} onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <IrisOrb lively phase={phase} audioLevel={voice.level} paused={!visible || !(open || busy || awake || hovered)} label={label}
        disabled={open && (voice.isTranscribing || phase === "waiting")} onClick={open ? talk : () => onOpenChange(true)} />
      {unread && !open && <span className="iris-dock-dot" aria-hidden="true" />}
    </div>
    <section ref={panel} className="iris-dock-panel" role="dialog" aria-label="Ask Iris" hidden={!open}>
      <header className="iris-dock-bar">
        {messages.length > 0 && <button type="button" className="chat-icon-button" onClick={startOver} disabled={busy} aria-label="New conversation" title="New conversation"><SquarePen size={16} strokeWidth={1.7} /></button>}
        <span className="iris-dock-gap" />
        {messages.length > 0 && <button type="button" className="chat-icon-button" onClick={onOpenChat} aria-label="Continue in Chat" title="Continue in Chat"><Maximize2 size={15} strokeWidth={1.7} /></button>}
        <button type="button" className="chat-icon-button" onClick={() => onOpenChange(false)} aria-label="Close" title="Close (Esc)"><X size={17} strokeWidth={1.7} /></button>
      </header>
      {transcript
        ? <div ref={scroller} className="iris-dock-scroll" tabIndex={0} aria-label="Conversation with Iris"
          onScroll={event => { const box = event.currentTarget; pinned.current = isNearBottom(box.scrollHeight, box.scrollTop, box.clientHeight); }}>
          <div ref={content} className="chat-transcript">{transcript}</div>
        </div>
        : !voice.isListening && !voice.isTranscribing && <div className="iris-dock-welcome">
          <p>How can I help?</p>
          <div>{suggestions.map(text => <button key={text} type="button" className="chat-suggestion" onClick={() => ask(text)}><strong>{text}</strong></button>)}</div>
        </div>}
      {(voice.isListening || voice.isTranscribing) && <p className="iris-dock-heard" aria-live="polite">
        {voice.liveTranscript ? <>{voice.finalTranscript} <span>{voice.interimTranscript}</span></> : <span>{voice.isTranscribing ? "Writing that down…" : "I’m listening…"}</span>}
      </p>}
      {problem && <p role="alert" className="iris-dock-error"><span>{problem}</span>
        <button type="button" className="chat-icon-button" aria-label="Dismiss" onClick={() => { setError(""); voice.clearError(); }}><X size={14} /></button></p>}
      <ChatComposer ref={composer} compact active={messages.length > 0} busy={busy} temporary={!!conversation.temporary} error="" onError={setError}
        placeholder="Ask or tell me anything" voiceOpen={false} onOpenVoice={voice.sttSupported ? talk : undefined}
        run={send} stop={() => { quiet(); conversation.stop(); }} onSubmit={quiet} renderDraft={renderDraft} />
    </section>
  </div>;
}
