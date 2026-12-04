import "../iris-voice.css";
import { useLiveReply } from "../hooks/useLiveReply";
import React, {
  FormEvent,
  KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUp,
  Check,
  Keyboard,
  MessageCircle,
  Mic,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { AIMessage, BrainState } from "../types";
import type { BrainConversation } from "../hooks/useBrainConversation";
import { useIrisVoice, type HeardAudio } from "../hooks/useIrisVoice";
import { type IrisVoiceMode, VOICE_MODELS } from "../utils/irisVoice";
import { NEURAL_VOICES } from "../services/neuralVoice";
import { DEFAULT_PROVIDER_BASE, isGeminiProvider, isServerHeldKey, providerBase } from "../services/providerTransport";
import { DEFAULT_LIVE_MODEL, LIVE_EXCLUDED_TOOLS, LIVE_VOICES, liveInstructions, liveSetupMessage, liveSocketUrl, type LiveFunctionCall } from "../services/geminiLive";
import { apiJson } from "../services/serverApi";
import { IrisSubtitles } from "./IrisSubtitles";
import { GroqVoiceSettings } from "./GroqVoiceSettings";
import { ensureGroqModel, GROQ_BASE, GROQ_VOICE_MODEL, getGroqKey, getGroqModel, recordGroqResult } from "../services/groq";
import type { ChatSource } from "../utils/chatPresentation";
import { repairLeakedToolCalls } from "../utils/irisUi";
import { DialogBackdrop } from "./workspace/DialogBackdrop";
import { IrisOrb, type IrisOrbPhase } from "./IrisOrb";
import { MarkdownView } from "./MarkdownView";
import { InlineRecordReference, RecordPreview } from "./SourceReferences";
import { ApprovalCard } from "./ApprovalCard";
import { AskUserCard } from "./AskUserCard";
import { BrowserConfirmCard } from "./BrowserConfirmCard";
import { navigateToRecord } from "../utils/recordNavigation";

/** Tools that read or write what Iris remembers; a Live session only gets them while memory is on. */
const MEMORY_TOOL_NAMES = new Set(["remember_memory", "update_memory", "forget_memory", "organize_memory", "search_memories", "search_conversations"]);
/** Live voice is offered when the AI provider is Google AI Studio, whose Gemini Live API it uses. */
const liveOffered = (key: string | undefined) =>
  isGeminiProvider(providerBase()) && !!key?.trim() && typeof WebSocket !== "undefined"
  && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

interface IrisVoiceOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFullChat: () => void;
  conversation: BrainConversation;
  state: BrainState;
  messages: AIMessage[];
  externalError?: string;
}

export const IrisVoiceOverlay: React.FC<IrisVoiceOverlayProps> = ({
  isOpen,
  onClose,
  onOpenFullChat,
  conversation,
  state,
  messages,
  externalError,
}) => {
  const [present, setPresent] = useState(false);
  const [typedInput, setTypedInput] = useState("");
  const [showTextInput, setShowTextInput] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [error, setError] = useState("");
  const [selectedSource, setSelectedSource] = useState<ChatSource | null>(null);
  const [turnBaselineCount, setTurnBaselineCount] = useState(0);
  /** This turn's reply is being spoken, so it shows as live subtitles instead of typed-out text. */
  const [voiceTurn, setVoiceTurn] = useState(false);

  useEffect(() => {
    if (externalError) setError(externalError);
  }, [externalError]);

  const inputRef = useRef<HTMLInputElement>(null);
  const audioMenuRef = useRef<HTMLDivElement>(null);
  const handsFreeTimer = useRef<number | undefined>(undefined);
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;

  const shouldSpeakTurnRef = useRef(false);
  const activeSpeakDraftIdRef = useRef<string | null>(null);
  const spokenFinalIdRef = useRef<string | null>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const visibleMessages = useMemo(
    () => messages.filter((m) => m.role !== "system"),
    [messages],
  );
  const last = visibleMessages[visibleMessages.length - 1];
  const liveReply = useLiveReply(conversation.liveReplies, conversation.openId, isOpen);
  const draft = liveReply.draft && liveReply.draft.id !== last?.id ? liveReply.draft : null;

  const runPromptRef = useRef<(prompt: string, viaMic: boolean, audio?: HeardAudio) => Promise<void>>(
    async () => {},
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  /**
   * Whether the model answering a voice turn hears audio (Gemini, directly through Google AI Studio or through
   * OpenRouter), so the user's recording goes with the transcript. A Groq voice brain only reads text.
   */
  const answerHearsAudio = () => {
    const prefs = voiceRef.current?.prefs;
    if (!prefs) return false;
    if (prefs.voiceModel === GROQ_VOICE_MODEL && getGroqKey()) return false;
    const base = providerBase();
    if (isGeminiProvider(base)) return true;
    const model = prefs.voiceModel && prefs.voiceModel !== GROQ_VOICE_MODEL && base === DEFAULT_PROVIDER_BASE
      ? prefs.voiceModel : stateRef.current.selectedModel || "";
    return base === DEFAULT_PROVIDER_BASE && /^google\/gemini/.test(model);
  };
  const voiceRef = useRef<ReturnType<typeof useIrisVoice> | null>(null);

  const voice = useIrisVoice({
    apiKey: state.openRouterKey,
    state,
    active: isOpen,
    hearsAudio: answerHearsAudio,
    onTranscriptCommit: (text, _viaMic, audio) => {
      if (!isOpenRef.current || !text.trim()) return;
      void runPromptRef.current(text.trim(), true, audio);
    },
    onBargeIn: () => {
      // The user talked over Iris: drop the rest of this reply and let them speak.
      shouldSpeakTurnRef.current = false;
      setVoiceTurn(false);
      window.clearTimeout(handsFreeTimer.current);
      if (conversationRef.current.busy) conversationRef.current.stop();
    },
    onSpeakComplete: () => {
      const v = voiceRef.current;
      const c = conversationRef.current;
      if (
        isOpenRef.current &&
        v?.prefs.handsFreeLoop &&
        !c.busy &&
        !c.browserConfirm &&
        !c.userQuestion
      ) {
        window.clearTimeout(handsFreeTimer.current);
        handsFreeTimer.current = window.setTimeout(() => {
          const current = voiceRef.current;
          if (isOpenRef.current && current?.prefs.handsFreeLoop && current.status === "idle" && !conversationRef.current.busy && !inputRef.current) {
            void voiceRef.current?.startListening();
          }
        }, 100);
      }
    },
  });
  voiceRef.current = voice;
  const liveOn = () => !!voiceRef.current?.prefs.live && liveOffered(stateRef.current.openRouterKey);
  const liveMode = voice.prefs.live && liveOffered(state.openRouterKey);

  /** Changes made and untrusted content read since the user last spoke: one live "request" for the approval rules. */
  const liveTurnRef = useRef({ changes: 0, untrustedRead: false });
  /**
   * Runs a tool the Live model called through the assistant itself, as a one-call turn: the same validation, saving,
   * undo and approval rules as a chat reply. A deletion or risky change comes back "awaiting_approval" and its card
   * shows here for the user to decide.
   */
  const runLiveTool = useCallback(async (call: LiveFunctionCall): Promise<unknown> => {
    const turn = liveTurnRef.current;
    const result = await conversationRef.current.run(`(Live voice) ${call.name.replace(/_/g, " ")}`, {
      liveCall: { name: call.name, args: call.args, priorChanges: turn.changes, untrustedRead: turn.untrustedRead },
    });
    turn.changes += result.actions.length + (result.approvals?.length || 0) + (result.external?.length || 0);
    if (result.live?.untrustedRead) turn.untrustedRead = true;
    return result.live ? result.live.output : { error: result.queryAnswer || "The tool didn't run.", saved: false };
  }, []);

  /** Opens a Gemini Live session with the user's day, their tools and the chosen voice. */
  const startLiveSession = useCallback(async () => {
    const v = voiceRef.current;
    if (!v || !isOpenRef.current) return;
    v.primeAudio();
    setError("");
    liveTurnRef.current = { changes: 0, untrustedRead: false };
    const [{ lifeSnapshot }, { BRAIN_TOOLS }, { normalizeAgentMemory }] = await Promise.all([
      import("../services/agentDispatcher"), import("../services/brainTools"), import("../services/agentMemory"),
    ]);
    if (!isOpenRef.current) return;
    const s = stateRef.current;
    const key = s.openRouterKey || "";
    const memoryOn = normalizeAgentMemory(s.agentMemory).enabled;
    const tools = BRAIN_TOOLS.filter((t) => !LIVE_EXCLUDED_TOOLS.has(t.function.name) && (memoryOn || !MEMORY_TOOL_NAMES.has(t.function.name)));
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const instructions = liveInstructions(lifeSnapshot(s), `It is now ${new Date().toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" })} in the user's time zone (${zone}).`);
    await v.live.start({
      // A key stored on the server never comes to the browser: the server mints a short-lived token from it instead.
      url: async () => isServerHeldKey(key)
        ? liveSocketUrl({ token: (await apiJson<{ token: string }>("/api/live", { method: "POST" })).token })
        : liveSocketUrl({ apiKey: key.trim() }),
      setup: (resumeHandle) => liveSetupMessage({ model: DEFAULT_LIVE_MODEL, voice: voiceRef.current?.prefs.liveVoice || LIVE_VOICES[0].id,
        instructions, tools, googleSearch: true, resumeHandle }),
      onToolCall: runLiveTool,
      onUserTurn: () => { liveTurnRef.current = { changes: 0, untrustedRead: false }; },
    });
  }, [runLiveTool]);

  const runPrompt = useCallback(
    async (rawPrompt: string, viaMic: boolean, audio?: HeardAudio) => {
      const prompt = rawPrompt.trim();
      if (!isOpenRef.current || !prompt) return;
      // In a Live session, typed words go to the same conversation and Iris answers out loud.
      if (voice.live.state === "on") { setError(""); voice.live.sendText(prompt); return; }
      if (conversation.busy) return;
      setError("");
      window.clearTimeout(handsFreeTimer.current);
      voice.cancelListening();
      voice.stopSpeaking();

      const mode = voice.prefs.voiceMode;
      const willSpeak = voice.ttsSupported && (mode === "always" || (mode === "mic" && viaMic));
      shouldSpeakTurnRef.current = willSpeak;
      activeSpeakDraftIdRef.current = null;
      spokenFinalIdRef.current = null;
      setVoiceTurn(willSpeak);
      voice.clearCaptions();
      if (willSpeak) voice.primeAudio();
      // Voice turns use a fast model. Groq runs on the user's own key (falling back to the chat model); an OpenRouter
      // model is only used with OpenRouter, since another provider's model names may differ.
      const groqKey = willSpeak && voice.prefs.voiceModel === GROQ_VOICE_MODEL ? getGroqKey() : "";
      const voiceModel = willSpeak && !groqKey && voice.prefs.voiceModel !== GROQ_VOICE_MODEL
        && providerBase() === DEFAULT_PROVIDER_BASE ? voice.prefs.voiceModel : "";

      try {
        await conversation.run(prompt, {
          ...(willSpeak ? { voice: true } : {}),
          ...(audio && !groqKey ? { audio } : {}),
          ...(voiceModel ? { model: voiceModel } : {}),
          ...(groqKey ? { chatProvider: { base: GROQ_BASE, key: groqKey, model: getGroqModel(), lean: true, label: "Groq",
            onResult: recordGroqResult } } : {}),
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not complete request.");
      }
    },
    [conversation, voice],
  );
  runPromptRef.current = runPrompt;

  // Stream spoken sentences as Iris drafts her response.
  useEffect(() => {
    if (!isOpen || !shouldSpeakTurnRef.current) return;
    if (draft?.id && draft.content) {
      activeSpeakDraftIdRef.current = draft.id;
      voice.speakStreamChunk(draft.id, draft.content, undefined, false);
    }
  }, [isOpen, draft?.id, draft?.content, voice]);

  // Flush final trailing text once the assistant message completes.
  useEffect(() => {
    if (!isOpen || !shouldSpeakTurnRef.current || conversation.busy) return;
    if (last?.role !== "assistant") return;
    if (spokenFinalIdRef.current === last.id) return;
    const streamId = activeSpeakDraftIdRef.current || last.id;
    spokenFinalIdRef.current = last.id;
    shouldSpeakTurnRef.current = false;
    activeSpeakDraftIdRef.current = null;
    if (last.content.trim()) {
      voice.speakStreamChunk(streamId, last.content, last.sources, true);
    }
  }, [isOpen, conversation.busy, last?.id, last?.role, last?.content, last?.sources, voice]);

  // Auto-arm microphone when Cmd+K opens Iris Voice Mode.
  useEffect(() => {
    if (!isOpen) {
      // Voice conversations aren't saved: closing drops this session and brings the chat back.
      conversationRef.current.endVoiceSession?.();
      window.clearTimeout(handsFreeTimer.current);
      voice.live.stop();
      voice.cancelListening();
      voice.stopSpeaking();
      setAudioMenuOpen(false);
      setShowTextInput(false);
      setTypedInput("");
      setError("");
      voice.clearError();
      setSelectedSource(null);
      shouldSpeakTurnRef.current = false;
      activeSpeakDraftIdRef.current = null;
      setVoiceTurn(false);
      voice.clearCaptions();
      return;
    }

    setPresent(true);
    const own = conversationRef.current.beginVoiceSession;
    own?.();
    setTurnBaselineCount(own ? 0 : visibleMessages.length);
    if (!conversationRef.current.busy && voiceRef.current?.sttSupported) {
      const timer = window.setTimeout(() => {
        if (isOpenRef.current && !conversationRef.current.busy && !inputRef.current) {
          if (liveOn()) void startLiveSession();
          else void voiceRef.current?.startListening();
        }
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen || !present) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setPresent(false), reduced ? 0 : 190);
    return () => window.clearTimeout(timer);
  }, [isOpen, present]);

  useEffect(() => () => window.clearTimeout(handsFreeTimer.current), []);

  // Groq retires models now and then; check the saved one still exists when voice mode opens.
  useEffect(() => {
    if (!isOpen || voice.prefs.voiceModel !== GROQ_VOICE_MODEL) return;
    const key = getGroqKey();
    if (!key) return;
    const controller = new AbortController();
    ensureGroqModel(key, controller.signal).catch(() => {});
    return () => controller.abort();
  }, [isOpen, voice.prefs.voiceModel]);

  // Close audio settings popover when clicking outside.
  useEffect(() => {
    if (!audioMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (audioMenuRef.current && !audioMenuRef.current.contains(event.target as Node)) {
        setAudioMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [audioMenuOpen]);

  useEffect(() => {
    if (!showTextInput) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [showTextInput]);

  if (!isOpen && !present) return null;

  const sessionMessages = visibleMessages.slice(turnBaselineCount);
  const latestUser = [...sessionMessages].reverse().find((m) => m.role === "user");
  const latestAssistant =
    sessionMessages.length > 0 && sessionMessages[sessionMessages.length - 1]?.role === "assistant"
      ? sessionMessages[sessionMessages.length - 1]
      : null;

  const runningTool = [...liveReply.activity]
    .reverse()
    .find((s) => s.status === "running");

  const liveState = liveMode ? voice.live.state : "off";
  /** Changes waiting on the user from this Live conversation, newest last. */
  const liveApprovals = liveMode
    ? sessionMessages.flatMap((m) => (m.role === "assistant" ? (m.approvals || []).map((approval) => ({ messageId: m.id, approval })) : [])).slice(-3)
    : [];
  const liveActions = liveMode ? [...sessionMessages].reverse().find((m) => m.role === "assistant" && m.actions?.length)?.actions : undefined;

  const phase: IrisOrbPhase = liveMode
    ? liveState === "connecting" ? "thinking"
      : liveState === "off" ? "idle"
      : voice.live.working ? "working"
      : voice.isSpeaking ? "speaking"
      : "listening"
    : voice.isListening
    ? "listening"
    : voice.isTranscribing
      ? "transcribing"
      : conversation.browserConfirm || conversation.userQuestion
        ? "waiting"
        : voice.isSpeaking
          ? "speaking"
          : conversation.busy
            ? runningTool && runningTool.kind !== "think" && runningTool.kind !== "write"
              ? "working"
              : "thinking"
            : "idle";

  const statusLabel = liveMode
    ? liveState === "connecting" ? "Connecting…"
      : liveState === "off" ? "Live · Paused"
      : voice.live.working ? `Working: ${voice.live.working.replace(/_/g, " ")}`
      : voice.isSpeaking ? "Live · Speaking"
      : "Live · Listening"
    : phase === "listening"
      ? "Listening"
      : phase === "transcribing"
        ? "Transcribing…"
        : phase === "waiting"
          ? "Waiting for confirmation"
          : phase === "working"
            ? runningTool?.label || "Working…"
            : phase === "thinking"
              ? liveReply.progress || "Thinking…"
              : phase === "speaking"
                ? "Speaking"
                : "Ready";

  const displayAnswer = draft?.content
    ? repairLeakedToolCalls(draft.content)
    : latestAssistant?.content
      ? repairLeakedToolCalls(latestAssistant.content)
      : "";

  const displaySources = latestAssistant?.sources;
  const displayActions = !conversation.busy ? latestAssistant?.actions : undefined;
  const displayApprovals = !conversation.busy ? latestAssistant?.approvals : undefined;

  const hasCaptions = voice.captions.length > 0;
  const showSubtitles = hasCaptions && (voiceTurn || voice.speechActive);
  /** The reply is in, but its first line hasn't started playing yet: keep it off screen until it's spoken. */
  const waitingForVoice = voiceTurn && !hasCaptions && (conversation.busy || voice.speechActive);

  const pillActions = liveMode ? liveActions : displayActions;
  const replyExtras = (
    <>
      {!!pillActions?.length && (
        <div className="iris-action-pills">
          {pillActions.map((action, idx) => (
            <button
              key={`${action.type}:${action.id}:${idx}`}
              type="button"
              className="iris-action-pill"
              onClick={() => {
                if (!action.remove) {
                  onClose();
                  navigateToRecord(action.type, action.id, action.title, state);
                }
              }}
            >
              <Check size={12} />
              <span>{action.summary || action.title}</span>
            </button>
          ))}
        </div>
      )}
      {liveMode && liveApprovals.map(({ messageId, approval }) => (
        <div key={approval.id} className="mt-3 text-left">
          <ApprovalCard
            approval={approval}
            onDecide={async (decision) => {
              await conversation.decideApproval(messageId, approval.id, decision);
              // Iris is still on the call: let her know, without making her answer.
              voice.live.note(`[Synapse, not the user speaking: the user ${decision === "approve" ? "approved" : "declined"} "${approval.summary}" on screen.]`);
            }}
          />
        </div>
      ))}
      {!liveMode && latestAssistant &&
        displayApprovals?.map((approval) => (
          <div key={approval.id} className="mt-3 text-left">
            <ApprovalCard
              approval={approval}
              onDecide={(decision) =>
                conversation.decideApproval(latestAssistant.id, approval.id, decision)
              }
            />
          </div>
        ))}
    </>
  );

  /** Live: the orb and mic button start the call, or pause it (hang up; the conversation so far stays on screen). */
  const toggleLive = () => {
    if (voice.live.state === "off") void startLiveSession();
    else voice.live.stop();
  };

  /** Switches between Live voice and the turn-by-turn flow, carrying on in the new one if voice mode is open. */
  const setLive = (on: boolean) => {
    if (on === voice.prefs.live) return;
    voice.updatePrefs({ live: on });
    if (!isOpen) return;
    window.clearTimeout(handsFreeTimer.current);
    if (on) {
      voice.cancelListening();
      voice.stopSpeaking();
      if (!conversation.busy) void startLiveSession();
    } else {
      voice.live.stop();
    }
  };

  const handleMicToggle = () => {
    window.clearTimeout(handsFreeTimer.current);
    if (liveMode) { toggleLive(); return; }
    if (voice.isListening) {
      voice.stopListening(true);
    } else if (!conversation.busy && !voice.isTranscribing) {
      void voice.startListening();
    }
  };

  /** Stops the voice mid-reply; the rest of the reply then shows as text. */
  const interruptSpeech = () => {
    shouldSpeakTurnRef.current = false;
    setVoiceTurn(false);
    voice.stopSpeaking();
  };

  const handleOrbClick = () => {
    if (liveMode) { toggleLive(); return; }
    if (voice.isSpeaking) {
      interruptSpeech();
      if (!conversation.busy) handleMicToggle();
    } else if (conversation.busy) {
      conversation.stop();
    } else {
      handleMicToggle();
    }
  };

  const handleTextSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = typedInput.trim();
    if (!text || (conversation.busy && voice.live.state !== "on")) return;
    setTypedInput("");
    void runPrompt(text, false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Escape") {
      if (audioMenuOpen) {
        e.preventDefault();
        e.stopPropagation();
        setAudioMenuOpen(false);
        return;
      }
      if (showTextInput) {
        e.preventDefault();
        e.stopPropagation();
        setShowTextInput(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const toggleSpeakerMute = () => {
    if (voice.prefs.voiceMode === "off") {
      voice.updatePrefs({ voiceMode: "always" });
    } else {
      interruptSpeech();
      voice.updatePrefs({ voiceMode: "off" });
    }
  };

  const combinedError = error || voice.error;

  return (
    <DialogBackdrop
      onClose={onClose}
      label="Iris Voice Assistant"
      onKeyDown={handleKeyDown}
      active={isOpen}
      className={`iris-voice-backdrop fixed inset-0 flex flex-col ${isOpen ? "" : "is-leaving"}`}
    >
      <div className="iris-voice-stage">
        {/* Minimal Corner Top Bar */}
        <header className="iris-voice-topbar">
          <div className="iris-voice-brand">
            <span className="iris-voice-title">Iris</span>
            <span className={`iris-voice-state is-${phase}`}>{statusLabel}</span>
            {voice.prefs.engine === "neural" && voice.neural.status === "loading" && (
              <span className="iris-voice-download" title="The natural voice downloads once, then runs on this device">
                <span style={{ width: `${Math.max(4, Math.round(voice.neural.progress * 100))}%` }} />
                Voice {Math.round(voice.neural.progress * 100)}%
              </span>
            )}
          </div>

          <div className="iris-voice-top-actions">
            <div className="relative" ref={audioMenuRef}>
              <button
                type="button"
                className={`iris-ghost-btn ${audioMenuOpen ? "is-active" : ""}`}
                onClick={() => setAudioMenuOpen((prev) => !prev)}
                aria-expanded={audioMenuOpen}
                aria-label="Voice settings"
                title="Voice settings"
              >
                <SlidersHorizontal size={16} />
              </button>

              {audioMenuOpen && (
                <div className="iris-voice-popover" role="dialog" aria-label="Iris voice settings">
                  <div className="iris-popover-row">
                    <span>Voice reply</span>
                    <div className="iris-segmented">
                      {(["always", "mic", "off"] as IrisVoiceMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={voice.prefs.voiceMode === mode ? "is-selected" : ""}
                          onClick={() => {
                            if (mode === "off") interruptSpeech();
                            voice.updatePrefs({ voiceMode: mode });
                          }}
                        >
                          {mode === "always" ? "Always" : mode === "mic" ? "On mic" : "Off"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {liveOffered(state.openRouterKey) && (
                    <div className="iris-popover-row">
                      <span>Conversation</span>
                      <div className="iris-segmented">
                        <button type="button" className={!voice.prefs.live ? "is-selected" : ""} onClick={() => setLive(false)}>
                          Standard
                        </button>
                        <button type="button" className={voice.prefs.live ? "is-selected" : ""} onClick={() => setLive(true)}>
                          Live
                        </button>
                      </div>
                    </div>
                  )}

                  {liveMode && (
                    <label className="iris-popover-field">
                      <span>Live voice</span>
                      <select
                        value={voice.prefs.liveVoice}
                        onChange={(e) => voice.updatePrefs({ liveVoice: e.target.value })}
                      >
                        {LIVE_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.id} · {v.desc}
                          </option>
                        ))}
                      </select>
                      <span className="iris-popover-note">
                        Gemini Live hears you directly and answers as it thinks. Talk over Iris to interrupt her. A new
                        voice applies the next time Live starts.
                      </span>
                    </label>
                  )}

                  {!liveMode && (
                    <>
                    {voice.neuralSupported && (
                      <div className="iris-popover-row">
                        <span>Voice engine</span>
                        <div className="iris-segmented">
                          {(["neural", "browser"] as const).map((engine) => (
                            <button
                              key={engine}
                              type="button"
                              className={voice.prefs.engine === engine ? "is-selected" : ""}
                              onClick={() => voice.updatePrefs({ engine })}
                            >
                              {engine === "neural" ? "Natural" : "System"}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {voice.neuralSupported && voice.prefs.engine === "neural" && (
                      <label className="iris-popover-field">
                        <span>Voice</span>
                        <select
                          value={voice.prefs.neuralVoice}
                          onChange={(e) => voice.updatePrefs({ neuralVoice: e.target.value })}
                        >
                          {NEURAL_VOICES.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} · {v.desc}
                            </option>
                          ))}
                        </select>
                        <span className="iris-popover-note">
                          {voice.neural.status === "ready"
                            ? `Runs free on this device${voice.neural.device === "webgpu" ? " (GPU)" : ""}.`
                            : voice.neural.status === "loading"
                              ? `Downloading voice… ${Math.round(voice.neural.progress * 100)}% (one time)`
                              : voice.neural.status === "error"
                                ? "Natural voice couldn't load here; using the system voice."
                                : "Free, private, runs on this device. Downloads once."}
                        </span>
                      </label>
                    )}

                    {voice.ttsSupported && voice.voices.length > 0 && (!voice.neuralSupported || voice.prefs.engine === "browser") && (
                      <label className="iris-popover-field">
                        <span>Voice</span>
                        <select
                          value={voice.prefs.voiceName}
                          onChange={(e) => voice.updatePrefs({ voiceName: e.target.value })}
                        >
                          <option value="">Auto (Best natural voice)</option>
                          {voice.voices.slice(0, 35).map((v) => (
                            <option key={`${v.name}:${v.lang}`} value={v.name}>
                              {v.name} ({v.lang})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <label className="iris-popover-field">
                      <span>Voice brain</span>
                      <select
                        value={voice.prefs.voiceModel}
                        onChange={(e) => voice.updatePrefs({ voiceModel: e.target.value })}
                      >
                        {!VOICE_MODELS.some((m) => m.id === voice.prefs.voiceModel) && (
                          <option value={voice.prefs.voiceModel}>{voice.prefs.voiceModel}</option>
                        )}
                        {VOICE_MODELS.map((m) => (
                          <option key={m.id || "chat"} value={m.id}>
                            {m.name} · {m.desc}
                          </option>
                        ))}
                      </select>
                    </label>

                    {voice.prefs.voiceModel === GROQ_VOICE_MODEL && <GroqVoiceSettings />}

                    <label className="iris-popover-field">
                      <div className="flex items-center justify-between">
                        <span>Speed</span>
                        <span className="font-mono text-[11px] opacity-70">
                          {voice.prefs.rate.toFixed(2)}×
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.75}
                        max={1.5}
                        step={0.05}
                        value={voice.prefs.rate}
                        onChange={(e) => voice.updatePrefs({ rate: Number(e.target.value) })}
                      />
                    </label>

                    <label className="iris-popover-check">
                      <input
                        type="checkbox"
                        checked={voice.prefs.handsFreeLoop}
                        onChange={(e) => voice.updatePrefs({ handsFreeLoop: e.target.checked })}
                      />
                      <span>Continuous hands-free conversation</span>
                    </label>

                    <label className="iris-popover-check">
                      <input
                        type="checkbox"
                        checked={voice.prefs.bargeIn}
                        onChange={(e) => voice.updatePrefs({ bargeIn: e.target.checked })}
                      />
                      <span>Interrupt Iris by talking</span>
                    </label>

                    <label className="iris-popover-check">
                      <input
                        type="checkbox"
                        checked={voice.prefs.autoSendSilence}
                        onChange={(e) => voice.updatePrefs({ autoSendSilence: e.target.checked })}
                      />
                      <span>Auto-send when I finish speaking</span>
                    </label>

                    {voice.ttsSupported && (
                      <button
                        type="button"
                        className="iris-test-btn"
                        onClick={() => {
                          setVoiceTurn(true);
                          voice.speakMessage(
                            "Hi, I'm Iris. Ask me anything about your tasks, your schedule, or your notes.",
                          );
                        }}
                      >
                        <Volume2 size={14} />
                        <span>Preview voice</span>
                      </button>
                    )}
                    </>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className="iris-ghost-btn"
              onClick={() => {
                voice.cancelListening();
                voice.stopSpeaking();
                setTurnBaselineCount(0);
                conversation.startNew();
                // A Live call starts over too, so Iris forgets the old conversation along with the screen.
                if (voice.live.state !== "off") {
                  voice.live.stop();
                  window.setTimeout(() => void startLiveSession(), 0);
                }
              }}
              disabled={conversation.temporary && conversation.busy}
              aria-label="Start fresh session"
              title="New voice session"
            >
              <RotateCcw size={15} />
            </button>

            <button
              type="button"
              className="iris-ghost-btn"
              onClick={() => {
                onClose();
                onOpenFullChat();
              }}
              aria-label="Back to chat"
              title="Back to chat"
            >
              <MessageCircle size={16} />
            </button>
          </div>
        </header>

        {/* Centered Pure Voice Stage */}
        <main className="iris-voice-center">
          <div className="iris-orb-stage">
            <IrisOrb
              phase={phase}
              audioLevel={voice.level}
              paused={!isOpen}
              disabled={liveMode ? liveState === "connecting" : voice.isTranscribing || phase === "waiting"}
              label={liveMode ? (liveState === "off" ? "Start live conversation" : "Pause live conversation") : voice.isListening ? "Send recording" : voice.isSpeaking ? "Interrupt spoken reply" : conversation.busy ? "Stop response" : "Speak to Iris"}
              onClick={handleOrbClick}
            />
          </div>

          {/* Live Readout: Spoken Transcript, Active Status, or Immediate Iris Response */}
          <div className="iris-voice-readout" aria-live="polite">
            {combinedError && (
              <div role="alert" className="iris-voice-error">
                <span>{combinedError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    voice.clearError();
                  }}
                  aria-label="Dismiss error"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {liveMode ? (
              <div className="iris-subtitle-wrap">
                {liveState === "connecting" ? (
                  <IrisThinking label="Connecting to Gemini Live…" musing={false} />
                ) : (
                  <>
                    {voice.liveTranscript && <p className="iris-heard-line">“{voice.liveTranscript}”</p>}
                    {hasCaptions && <IrisSubtitles lines={voice.captions} quiet={!voice.isSpeaking} />}
                    {voice.live.working && <IrisThinking label={statusLabel} musing={false} />}
                    {!voice.liveTranscript && !hasCaptions && !voice.live.working && (
                      <p className="iris-caption-hint">
                        {liveState === "on" ? "Go ahead, I'm listening" : "Tap the orb to start a live conversation"}
                      </p>
                    )}
                  </>
                )}
                {replyExtras}
              </div>
            ) : voice.isListening || (voice.isTranscribing && voice.liveTranscript) ? (
              <div className={`iris-live-speech ${voice.isTranscribing ? "is-refining" : ""}`}>
                {voice.liveTranscript ? (
                  <p className="iris-caption-text">
                    <span>{voice.finalTranscript}</span>
                    {voice.interimTranscript && (
                      <span className="iris-caption-interim">
                        {voice.finalTranscript ? " " : ""}
                        {voice.interimTranscript}
                      </span>
                    )}
                  </p>
                ) : hasCaptions ? (
                  <IrisSubtitles lines={voice.captions} quiet />
                ) : (
                  <p className="iris-caption-hint">Listening…</p>
                )}
              </div>
            ) : showSubtitles ? (
              <div className="iris-subtitle-wrap">
                <IrisSubtitles lines={voice.captions} />
                {!conversation.busy && !voice.speechActive && replyExtras}
              </div>
            ) : (conversation.busy && !displayAnswer) || waitingForVoice ? (
              <div className="iris-working-status">
                {latestUser?.content && (
                  <p className="iris-heard-line">“{latestUser.content}”</p>
                )}
                <IrisThinking label={statusLabel} musing={phase === "thinking" && !liveReply.progress} />
              </div>
            ) : displayAnswer ? (
              <div className="iris-response-scroll">
                <MarkdownView
                  className="iris-response-prose"
                  content={displayAnswer}
                  incremental={!!draft?.content && conversation.busy}
                  renderReference={(type, id, before) => <InlineRecordReference type={type} id={id}
                    before={before} sources={displaySources} state={state} onSelect={setSelectedSource} />}
                />
                {replyExtras}
              </div>
            ) : (
              <p className="iris-caption-hint">
                {voice.isTranscribing ? "Transcribing…" : voice.sttSupported ? "Tap the orb and start talking" : "Use the keyboard to send a message"}
              </p>
            )}

            {conversation.busy &&
              conversation.browserConfirm &&
              conversation.answerBrowserConfirm && (
                <div className="w-full max-w-md mt-3 text-left">
                  <BrowserConfirmCard
                    request={conversation.browserConfirm}
                    onAnswer={conversation.answerBrowserConfirm}
                  />
                </div>
              )}

            {conversation.busy &&
              conversation.userQuestion &&
              conversation.answerUserQuestion && (
                <div className="w-full max-w-md mt-3 text-left">
                  <AskUserCard
                    request={conversation.userQuestion}
                    onAnswer={conversation.answerUserQuestion}
                  />
                </div>
              )}
          </div>
        </main>

        {/* Bottom ChatGPT-Voice-Mode Control Bar */}
        <footer className="iris-voice-controls">
          {showTextInput && (
            <form onSubmit={handleTextSubmit} className="iris-quiet-input-bar">
              <input
                ref={inputRef}
                type="text"
                value={typedInput}
                onChange={(e) => setTypedInput(e.target.value)}
                placeholder="Type to Iris…"
                aria-label="Type a message to Iris"
              />
              <button
                type="submit"
                disabled={!typedInput.trim() || (conversation.busy && liveState !== "on")}
                aria-label="Send"
              >
                <ArrowUp size={15} />
              </button>
            </form>
          )}

          <div className="iris-control-row">
            <button
              type="button"
              className={`iris-ctrl-btn ${voice.prefs.voiceMode === "off" ? "is-muted" : ""}`}
              onClick={toggleSpeakerMute}
              aria-label={voice.prefs.voiceMode === "off" ? "Unmute Iris voice" : "Mute Iris voice"}
              title={voice.prefs.voiceMode === "off" ? "Unmute Iris voice" : "Mute Iris voice"}
            >
              {voice.prefs.voiceMode === "off" ? <VolumeX size={19} /> : <Volume2 size={19} />}
            </button>

            <button
              type="button"
              className={`iris-ctrl-primary ${voice.isListening || (liveMode && liveState === "on") ? "is-listening" : ""}`}
              onClick={handleMicToggle}
              disabled={liveMode ? liveState === "connecting" : conversation.busy || voice.isTranscribing}
              aria-label={liveMode ? (liveState === "off" ? "Start live conversation" : "Pause live conversation") : voice.isListening ? "Send now" : "Talk"}
              title={liveMode ? (liveState === "off" ? "Start live conversation" : "Pause (hang up)") : voice.isListening ? "Send now (or just pause)" : "Talk"}
            >
              <Mic size={22} />
            </button>

            <button
              type="button"
              className={`iris-ctrl-btn ${showTextInput ? "is-active" : ""}`}
              onClick={() => {
                if (!showTextInput) {
                  window.clearTimeout(handsFreeTimer.current);
                  voice.cancelListening();
                }
                setShowTextInput(!showTextInput);
              }}
              aria-label="Toggle keyboard input"
              title="Type instead"
            >
              <Keyboard size={19} />
            </button>

            <button
              type="button"
              className="iris-ctrl-close"
              onClick={onClose}
              aria-label="Close Iris voice mode"
              title="Close (Esc)"
            >
              <X size={21} />
            </button>
          </div>
        </footer>
      </div>

      {isOpen && selectedSource && (
        <RecordPreview
          key={`${selectedSource.type}:${selectedSource.id}`}
          source={selectedSource}
          state={state}
          onClose={() => setSelectedSource(null)}
        />
      )}
    </DialogBackdrop>
  );
};

const MUSINGS = ["Thinking…", "Mulling it over…", "Pulling it together…", "Almost there…"];

/** Iris thinking: a slow wave of dots, and a label that drifts on while she takes her time. */
function IrisThinking({ label, musing }: { label: string; musing: boolean }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    setStep(0);
    if (!musing) return;
    const timer = window.setInterval(() => setStep((n) => Math.min(n + 1, MUSINGS.length - 1)), 2600);
    return () => window.clearInterval(timer);
  }, [musing]);
  const text = musing ? MUSINGS[step] : label;
  return (
    <div className="iris-thinking" role="status">
      <span className="iris-thinking-dots" aria-hidden="true"><i /><i /><i /></span>
      <span key={text} className="iris-caption-hint iris-thinking-shimmer iris-thinking-label">{text}</span>
    </div>
  );
}
