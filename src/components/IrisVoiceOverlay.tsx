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
  MicOff,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { AIMessage, BrainState } from "../types";
import type { BrainConversation } from "../hooks/useBrainConversation";
import { useIrisVoice } from "../hooks/useIrisVoice";
import { IRIS_VOICE_CHANNEL_NOTE, type IrisVoiceMode } from "../utils/irisVoice";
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

  const runPromptRef = useRef<(prompt: string, viaMic: boolean) => Promise<void>>(
    async () => {},
  );
  const voiceRef = useRef<ReturnType<typeof useIrisVoice> | null>(null);

  const voice = useIrisVoice({
    apiKey: state.openRouterKey,
    state,
    onTranscriptCommit: (text) => {
      if (!isOpenRef.current || !text.trim()) return;
      void runPromptRef.current(text.trim(), true);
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
        }, 280);
      }
    },
  });
  voiceRef.current = voice;

  const runPrompt = useCallback(
    async (rawPrompt: string, viaMic: boolean) => {
      const prompt = rawPrompt.trim();
      if (!isOpenRef.current || !prompt || conversation.busy) return;
      setError("");
      window.clearTimeout(handsFreeTimer.current);
      voice.cancelListening();
      voice.stopSpeaking();

      const mode = voice.prefs.voiceMode;
      const willSpeak = mode === "always" || (mode === "mic" && viaMic);
      shouldSpeakTurnRef.current = willSpeak;
      activeSpeakDraftIdRef.current = null;
      spokenFinalIdRef.current = null;

      try {
        await conversation.run(prompt, {
          ...(willSpeak ? { channelNote: IRIS_VOICE_CHANNEL_NOTE } : {}),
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
      window.clearTimeout(handsFreeTimer.current);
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
      return;
    }

    setPresent(true);
    setTurnBaselineCount(visibleMessages.length);
    if (!conversationRef.current.busy && voiceRef.current?.sttSupported) {
      const timer = window.setTimeout(() => {
        if (isOpenRef.current && !conversationRef.current.busy && !inputRef.current) {
          void voiceRef.current?.startListening();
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

  const phase: IrisOrbPhase = voice.isListening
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

  const statusLabel =
    phase === "listening"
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

  const handleMicToggle = () => {
    window.clearTimeout(handsFreeTimer.current);
    if (voice.isListening) {
      voice.stopListening(true);
    } else if (!conversation.busy && !voice.isTranscribing) {
      void voice.startListening();
    }
  };

  const handleOrbClick = () => {
    if (voice.isSpeaking) {
      shouldSpeakTurnRef.current = false;
      voice.stopSpeaking();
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
    if (!text || conversation.busy) return;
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
      shouldSpeakTurnRef.current = false;
      voice.stopSpeaking();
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
                            if (mode === "off") {
                              shouldSpeakTurnRef.current = false;
                              voice.stopSpeaking();
                            }
                            voice.updatePrefs({ voiceMode: mode });
                          }}
                        >
                          {mode === "always" ? "Always" : mode === "mic" ? "On mic" : "Off"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {voice.ttsSupported && voice.voices.length > 0 && (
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
                      checked={voice.prefs.autoSendSilence}
                      onChange={(e) => voice.updatePrefs({ autoSendSilence: e.target.checked })}
                    />
                    <span>Auto-send when I finish speaking</span>
                  </label>

                  {voice.ttsSupported && (
                    <button
                      type="button"
                      className="iris-test-btn"
                      onClick={() =>
                        voice.speakMessage(
                          "Hi, I'm Iris. Ask me anything about your tasks, schedule, or notes.",
                        )
                      }
                    >
                      <Volume2 size={14} />
                      <span>Preview voice</span>
                    </button>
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
              disabled={voice.isTranscribing || phase === "waiting"}
              label={voice.isListening ? "Send recording" : voice.isSpeaking ? "Interrupt spoken reply" : conversation.busy ? "Stop response" : "Speak to Iris"}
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

            {voice.isListening ? (
              <div className="iris-live-speech">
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
                ) : null}
              </div>
            ) : conversation.busy && !displayAnswer ? (
              <div className="iris-working-status">
                {latestUser?.content && (
                  <p className="iris-heard-line">“{latestUser.content}”</p>
                )}
                <p className="iris-caption-hint">{statusLabel}</p>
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

                {!!displayActions?.length && (
                  <div className="iris-action-pills">
                    {displayActions.map((action, idx) => (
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

                {latestAssistant &&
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
              </div>
            ) : (
              <p className="iris-caption-hint">
                {voice.isTranscribing ? "Transcribing…" : voice.sttSupported ? "Tap to speak" : "Use the keyboard to send a message"}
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
                disabled={!typedInput.trim() || conversation.busy}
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
              className={`iris-ctrl-primary ${voice.isListening ? "is-listening" : ""}`}
              onClick={handleMicToggle}
              disabled={conversation.busy || voice.isTranscribing}
              aria-label={voice.isListening ? "Send recording" : "Start microphone"}
              title={voice.isListening ? "Send recording" : "Start microphone"}
            >
              {voice.isListening ? <Mic size={22} /> : <MicOff size={22} />}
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
