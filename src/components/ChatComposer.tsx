import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from "react";
import { ArrowUp, AudioLines, ChevronDown, Mic, MicOff, Paperclip, Square } from "lucide-react";
import type { BrainConversation } from "../hooks/useBrainConversation";
import type { FileAttachment } from "../types";
import { OPENROUTER_MODELS, resolveModel } from "../services/openrouter";
import { GEMINI_MODELS } from "../services/providerTransport";
import { withQuote } from "../utils/chatFiles";
import { clipboardMathText, replaceTextareaSelection } from "../utils/math";
import { AttachmentTray, useImageAttachments } from "./ImageAttachments";

export interface ChatComposerHandle {
  focus: () => void;
  quote: (text: string) => void;
  restoreText: (text: string) => void;
}

/** What is written and attached but not sent yet. */
export interface ComposerDraft { text: string; files: FileAttachment[]; clear: () => void }

interface ChatComposerProps {
  active: boolean;
  busy: boolean;
  temporary: boolean;
  error: string;
  selectedModel?: string;
  voiceOpen: boolean;
  /** Opens hands-free voice mode (a conversation), unlike the mic button, which only dictates text. */
  onOpenVoice?: () => void;
  run: BrainConversation["run"];
  stop: BrainConversation["stop"];
  onSubmit: () => void;
  onError: (message: string) => void;
  onOpenSettings?: () => void;
  /** One row, for the floating panel: no model menu, and its voice button talks right there instead of dictating. */
  compact?: boolean;
  placeholder?: string;
  /** Shown under the text, for things to do with the draft other than send it. */
  renderDraft?: (draft: ComposerDraft) => ReactNode;
}

const supportsFieldSizing = typeof window !== "undefined" && window.CSS?.supports?.("field-sizing", "content");

export const ChatComposer = memo(forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer({
  active, busy, temporary, error, selectedModel, voiceOpen, onOpenVoice, run, stop, onSubmit, onError, onOpenSettings, compact = false, placeholder: ownPlaceholder, renderDraft,
}, ref) {
  const [input, setInput] = useState("");
  const [recording, setRecording] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const speech = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const mounted = useRef(false);
  const submitting = useRef(false);
  const reportAttachmentError = useCallback((message: string) => {
    if (mounted.current) onError(message);
  }, [onError]);
  const attachments = useImageAttachments(reportAttachmentError, { documents: true });
  const [modelId, modelLabel] = useMemo(() => {
    const id = resolveModel(selectedModel);
    return [id, [...OPENROUTER_MODELS, ...GEMINI_MODELS].find(model => model.id === id)?.name || id.split("/").pop() || id];
  }, [selectedModel]);

  useImperativeHandle(ref, () => ({
    focus: () => textarea.current?.focus({ preventScroll: true }),
    quote(text) {
      setInput(previous => withQuote(previous, text));
      requestAnimationFrame(() => {
        const field = textarea.current;
        field?.focus({ preventScroll: true });
        field?.setSelectionRange(field.value.length, field.value.length);
      });
    },
    restoreText: text => setInput(previous => previous || text),
  }), []);

  useLayoutEffect(() => {
    const field = textarea.current;
    if (field && !supportsFieldSizing) {
      field.style.height = "auto";
      field.style.height = `${Math.min(field.scrollHeight, 200)}px`;
    }
  }, [input]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const recognition = speech.current;
      speech.current = null;
      recognition?.abort();
    };
  }, []);

  useEffect(() => {
    if (!voiceOpen || !speech.current) return;
    const recognition = speech.current;
    speech.current = null;
    recognition.abort();
    setRecording(false);
  }, [voiceOpen]);

  const { images, files, processing } = attachments;
  const canSend = Boolean((input.trim() || images.length || files.length) && !processing);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSend || busy || submitting.current) return;
    const prompt = input.trim();
    submitting.current = true;
    onError("");
    setInput("");
    attachments.clear();
    onSubmit();
    try {
      await run(prompt, images.length || files.length ? { images, files } : undefined);
    } catch (err) {
      if (!mounted.current) return;
      onError(err instanceof Error ? err.message : "The request failed. Try again.");
      setInput(previous => previous || prompt);
      attachments.restore(images, files);
    } finally {
      submitting.current = false;
    }
  };

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    attachments.onPaste(event);
    if (event.defaultPrevented) return;
    const extracted = clipboardMathText(event.clipboardData);
    if (!extracted) return;
    event.preventDefault();
    const field = event.currentTarget;
    const { value, cursor } = replaceTextareaSelection(field.value, field.selectionStart, field.selectionEnd, extracted);
    setInput(value);
    requestAnimationFrame(() => field.setSelectionRange(cursor, cursor));
  };

  const dictate = () => {
    if (recording) { speech.current?.stop(); setRecording(false); return; }
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Recognition) { onError("Voice input isn’t available in this browser."); return; }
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
      onError("Voice input stopped. Check microphone access or type your message.");
    };
    speech.current = recognition;
    onError("");
    try { recognition.start(); setRecording(true); }
    catch { speech.current = null; onError("Could not start voice input."); }
  };

  const clearDraft = () => { setInput(""); attachments.clear(); };
  const placeholder = files.length ? "Ask about your attachments…" : images.length ? "Ask about the image…" : active ? "Ask a follow-up…" : ownPlaceholder || "Message Iris…";
  return <>
    {temporary && <p className="chat-composer-hint" title="Saved memory is off and this transcript is not saved">Temporary chat</p>}
    {error && <p role="alert" className="chat-error">{error}</p>}
    <form onSubmit={submit} className={`chat-composer${compact ? " is-compact" : ""}${attachments.dragging ? " is-dragging" : ""}`} {...attachments.dropProps}>
      {attachments.picker}
      <AttachmentTray images={images} files={files} processing={processing} onRemove={attachments.remove} />
      <textarea ref={textarea} rows={1} enterKeyHint="send" value={input} onChange={event => setInput(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            if (canSend && !busy) event.currentTarget.form?.requestSubmit();
          }
        }}
        onPaste={paste} aria-label="Message Iris" placeholder={placeholder} />
      <div className="chat-composer-toolbar">
        <div className="chat-composer-tools">
          <button type="button" className="chat-icon-button" onClick={attachments.openPicker}
            disabled={busy} aria-label="Attach file" title="Attach a file or image">
            <Paperclip size={17} strokeWidth={1.8} />
          </button>
          {!compact && <button type="button" className="chat-model-pill" onClick={onOpenSettings} disabled={!onOpenSettings}
            aria-label={`Change model, current model ${modelLabel}`} title={`Change model · ${modelId}`}>
            <span className="chat-model-name">{modelLabel}</span>
            <ChevronDown size={13} className="shrink-0" aria-hidden="true" />
          </button>}
        </div>
        <div className="chat-composer-actions">
          {!compact && <button type="button" onClick={dictate} className={`chat-icon-button ${recording ? "is-recording" : ""}`}
            aria-label={recording ? "Stop dictation" : "Dictate message"} title={recording ? "Stop dictation" : "Dictate (speech to text)"} aria-pressed={recording}>
            {recording ? <MicOff size={17} strokeWidth={1.8} /> : <Mic size={17} strokeWidth={1.8} />}
          </button>}
          {busy ? (
            <button type="button" onClick={stop} className="chat-send is-stop" aria-label="Stop response" title="Stop response">
              <Square size={12} fill="currentColor" />
            </button>
          ) : canSend || !onOpenVoice ? (
            <button type="submit" className="chat-send" disabled={!canSend} aria-label="Send message" title="Send message (Enter)">
              <ArrowUp size={18} strokeWidth={2.2} />
            </button>
          ) : (
            <button type="button" className="chat-send is-voice" onClick={onOpenVoice} disabled={voiceOpen}
              aria-label={compact ? "Talk to Iris" : "Start voice mode"} title={compact ? "Talk to Iris" : "Voice mode: talk with Iris"}>
              <AudioLines size={18} strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
      {renderDraft?.({ text: input, files, clear: clearDraft })}
    </form>
  </>;
}));
