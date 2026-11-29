import { useCallback, useEffect, useRef, useState } from "react";
import type { AIMessage, BrainState } from "../types";
import { getTranscriptionModel } from "../services/lectureRecorder";
import { providerFetch } from "../services/providerTransport";
import { providerErrorMessage } from "../services/openrouter";
import { cleanTranscription, encodeWav, SAMPLE_RATE, toBase64 } from "../utils/recording";
import {
  extractSpeakableSentences,
  filterQualityVoices,
  IrisVoicePrefs,
  loadIrisVoicePrefs,
  pickPreferredVoice,
  saveIrisVoicePrefs,
} from "../utils/irisVoice";

export type IrisVoiceStatus = "idle" | "listening" | "transcribing" | "speaking";

export interface UseIrisVoiceOptions {
  apiKey?: string;
  state?: BrainState | null;
  onTranscriptCommit?: (text: string, viaMic: boolean) => void;
  onSpeakComplete?: () => void;
}

const BAND_COUNT = 24;
const ZERO_BANDS = new Array<number>(BAND_COUNT).fill(0);

function resamplePcm(samples: Float32Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count++;
    }
    const avg = count ? sum / count : samples[start] || 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function getSpeechRecognitionCtor(): (new () => any) | null {
  if (typeof window === "undefined") return null;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
}

export function useIrisVoice({
  apiKey,
  state,
  onTranscriptCommit,
  onSpeakComplete,
}: UseIrisVoiceOptions) {
  const [prefs, setPrefsState] = useState<IrisVoicePrefs>(loadIrisVoicePrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const updatePrefs = useCallback((patch: Partial<IrisVoicePrefs>) => {
    setPrefsState((prev) => {
      const next = saveIrisVoicePrefs({ ...prev, ...patch });
      prefsRef.current = next;
      return next;
    });
  }, []);

  const [status, setStatus] = useState<IrisVoiceStatus>("idle");
  const statusRef = useRef<IrisVoiceStatus>("idle");
  const setStatusBoth = useCallback((next: IrisVoiceStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const [finalTranscript, setFinalTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const finalRef = useRef("");
  const interimRef = useRef("");
  const [silenceProgress, setSilenceProgress] = useState(0);
  const [level, setLevel] = useState(0);
  const [bands, setBands] = useState<number[]>(ZERO_BANDS);
  const [error, setError] = useState("");
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const apiKeyRef = useRef(apiKey);
  apiKeyRef.current = apiKey;
  const onCommitRef = useRef(onTranscriptCommit);
  onCommitRef.current = onTranscriptCommit;
  const onSpeakCompleteRef = useRef(onSpeakComplete);
  onSpeakCompleteRef.current = onSpeakComplete;

  const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window;
  const hasSpeechRec = Boolean(getSpeechRecognitionCtor());
  const hasAudioInput =
    typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  const sttSupported = hasSpeechRec || (hasAudioInput && Boolean(apiKey?.trim()));

  // Load and filter natural SpeechSynthesis voices.
  useEffect(() => {
    if (!ttsSupported) return;
    const load = () => {
      try {
        const list = window.speechSynthesis.getVoices() || [];
        setVoices(filterQualityVoices(list));
      } catch {
        setVoices([]);
      }
    };
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, [ttsSupported]);

  // --- Audio & STT runtime refs ---
  const recognitionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(48000);
  const rafRef = useRef<number>(0);
  const silenceTimerRef = useRef<number>(0);
  const heardSpeechRef = useRef(false);
  const lastSpeechAtRef = useRef(0);
  const commitOnStopRef = useRef(true);
  const useFallbackSttRef = useRef(false);
  const listenSessionRef = useRef(0);
  const transcribeAbortRef = useRef<AbortController | null>(null);

  // --- TTS runtime refs ---
  const speakGenRef = useRef(0);
  const activeUtterancesRef = useRef(0);
  const streamTtsRef = useRef<{
    messageId: string;
    spokenOffset: number;
    finalized: boolean;
  } | null>(null);
  const speakRafRef = useRef<number>(0);

  const stopMeter = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    setLevel(0);
    setBands(ZERO_BANDS);
  }, []);

  const stopSpeakMeter = useCallback(() => {
    if (speakRafRef.current) {
      cancelAnimationFrame(speakRafRef.current);
      speakRafRef.current = 0;
    }
    if (statusRef.current !== "listening") {
      setLevel(0);
      setBands(ZERO_BANDS);
    }
  }, []);

  const releaseMicResources = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = 0;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onend = null;
      rec.onerror = null;
      try {
        rec.abort();
      } catch {
        try {
          rec.stop();
        } catch {
          /* Already stopped */
        }
      }
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        /* Ignore */
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        /* Ignore */
      }
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    stopMeter();
  }, [stopMeter]);

  const stopSpeaking = useCallback(() => {
    speakGenRef.current++;
    activeUtterancesRef.current = 0;
    streamTtsRef.current = null;
    setSpeakingMessageId(null);
    stopSpeakMeter();
    if (ttsSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* Ignore */
      }
    }
    if (statusRef.current === "speaking") {
      setStatusBoth("idle");
    }
  }, [setStatusBoth, stopSpeakMeter, ttsSupported]);

  const startSpeakMeter = useCallback(() => {
    stopSpeakMeter();
    const startAt = performance.now();
    const tick = () => {
      if (activeUtterancesRef.current <= 0 && statusRef.current !== "speaking") {
        stopSpeakMeter();
        return;
      }
      const t = (performance.now() - startAt) / 1000;
      const nextBands = new Array<number>(BAND_COUNT);
      let sum = 0;
      for (let i = 0; i < BAND_COUNT; i++) {
        const wave =
          0.38 +
          0.26 * Math.sin(t * 6.5 + i * 0.52) +
          0.2 * Math.cos(t * 10.2 - i * 0.8) +
          0.12 * Math.sin(t * 3.4 + i * 0.25);
        const val = Math.max(0.1, Math.min(0.95, wave));
        nextBands[i] = val;
        sum += val;
      }
      setBands(nextBands);
      setLevel(sum / BAND_COUNT);
      speakRafRef.current = requestAnimationFrame(tick);
    };
    speakRafRef.current = requestAnimationFrame(tick);
  }, [stopSpeakMeter]);

  const enqueueSentences = useCallback(
    (sentences: string[], messageId: string | null, generation: number, isFinal: boolean) => {
      if (!ttsSupported || !sentences.length) return;
      const voice = pickPreferredVoice(voices, prefsRef.current.voiceName);
      const rate = prefsRef.current.rate;

      sentences.forEach((sentence, idx) => {
        const utterance = new SpeechSynthesisUtterance(sentence);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang || navigator.language || "en-US";
        utterance.rate = rate;
        utterance.pitch = 1.02;

        activeUtterancesRef.current++;
        setStatusBoth("speaking");
        if (messageId) setSpeakingMessageId(messageId);
        if (!speakRafRef.current) startSpeakMeter();

        const finishOne = () => {
          if (speakGenRef.current !== generation) return;
          activeUtterancesRef.current = Math.max(0, activeUtterancesRef.current - 1);
          const streamDone =
            !streamTtsRef.current ||
            streamTtsRef.current.messageId !== messageId ||
            streamTtsRef.current.finalized;
          if (
            activeUtterancesRef.current === 0 &&
            (isFinal || idx === sentences.length - 1) &&
            streamDone
          ) {
            setSpeakingMessageId(null);
            stopSpeakMeter();
            if (statusRef.current === "speaking") {
              setStatusBoth("idle");
            }
            onSpeakCompleteRef.current?.();
          }
        };

        utterance.onend = finishOne;
        utterance.onerror = finishOne;
        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          finishOne();
        }
      });
    },
    [setStatusBoth, startSpeakMeter, stopSpeakMeter, ttsSupported, voices],
  );

  const speakMessage = useCallback(
    (rawContent: string, messageId: string | null = null, sources?: AIMessage["sources"]) => {
      if (!ttsSupported) {
        setError("Voice playback is not supported in this browser.");
        return;
      }
      stopSpeaking();
      const gen = ++speakGenRef.current;
      const { sentences } = extractSpeakableSentences(
        rawContent,
        0,
        true,
        sources,
        stateRef.current,
      );
      if (!sentences.length) return;
      enqueueSentences(sentences, messageId, gen, true);
    },
    [enqueueSentences, stopSpeaking, ttsSupported],
  );

  const speakStreamChunk = useCallback(
    (
      messageId: string,
      rawContent: string,
      sources: AIMessage["sources"] | undefined,
      isFinal: boolean,
    ) => {
      if (!ttsSupported) return;
      const current = streamTtsRef.current;
      if (!current || current.messageId !== messageId) {
        if (!rawContent.trim() && !isFinal) return;
        stopSpeaking();
        streamTtsRef.current = { messageId, spokenOffset: 0, finalized: isFinal };
      }
      const tracker = streamTtsRef.current!;
      const gen = speakGenRef.current;
      const { sentences, nextOffset } = extractSpeakableSentences(
        rawContent,
        tracker.spokenOffset,
        isFinal,
        sources,
        stateRef.current,
      );
      tracker.spokenOffset = nextOffset;
      tracker.finalized = isFinal;
      if (sentences.length) {
        enqueueSentences(sentences, messageId, gen, isFinal);
      } else if (isFinal && activeUtterancesRef.current === 0 && statusRef.current === "speaking") {
        setSpeakingMessageId(null);
        stopSpeakMeter();
        setStatusBoth("idle");
        onSpeakCompleteRef.current?.();
      }
    },
    [enqueueSentences, setStatusBoth, stopSpeakMeter, stopSpeaking, ttsSupported],
  );

  const transcribeFallbackAudio = useCallback(
    async (session: number) => {
      const chunks = pcmChunksRef.current;
      pcmChunksRef.current = [];
      if (!chunks.length) {
        setStatusBoth("idle");
        return;
      }
      const key = apiKeyRef.current?.trim();
      if (!key) {
        setError(
          "Speech recognition is unavailable here and no AI key is configured for audio transcription.",
        );
        setStatusBoth("idle");
        return;
      }
      const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
      if (totalLength < sampleRateRef.current * 0.35) {
        setStatusBoth("idle");
        return;
      }
      const merged = new Float32Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      const pcm = resamplePcm(merged, sampleRateRef.current, SAMPLE_RATE);
      let peak = 0;
      for (let i = 0; i < pcm.length; i += 8) {
        const mag = Math.abs(pcm[i]) / 32768;
        if (mag > peak) peak = mag;
      }
      if (peak < 0.008) {
        setStatusBoth("idle");
        return;
      }

      setStatusBoth("transcribing");
      const abort = new AbortController();
      transcribeAbortRef.current = abort;
      try {
        const response = await providerFetch(
          "chat/completions",
          key,
          {
            model: getTranscriptionModel(),
            temperature: 0,
            max_tokens: 600,
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: "Transcribe the spoken voice command accurately as plain text with natural punctuation. If there is no speech, output [no speech].",
                  },
                  {
                    type: "input_audio",
                    input_audio: { data: toBase64(encodeWav(pcm)), format: "wav" },
                  },
                ],
              },
            ],
          },
          AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]),
        );
        if (!response.ok) {
          throw new Error(
            providerErrorMessage(await response.json().catch(() => ({})), response.status),
          );
        }
        const data = await response.json();
        if (data.error) throw new Error(providerErrorMessage(data));
        const raw = data.choices?.[0]?.message?.content;
        const text = cleanTranscription(
          Array.isArray(raw)
            ? raw.map((c: { text?: string }) => c.text || "").join("")
            : String(raw ?? ""),
        );
        if (listenSessionRef.current !== session) return;
        setStatusBoth("idle");
        if (text) {
          finalRef.current = text;
          setFinalTranscript(text);
          onCommitRef.current?.(text, true);
        }
      } catch (err) {
        if (abort.signal.aborted || listenSessionRef.current !== session) return;
        setStatusBoth("idle");
        setError(err instanceof Error ? err.message : "Could not transcribe voice audio.");
      } finally {
        if (transcribeAbortRef.current === abort) transcribeAbortRef.current = null;
      }
    },
    [setStatusBoth],
  );

  const stopListening = useCallback(
    (commit = true) => {
      if (statusRef.current !== "listening") return;
      commitOnStopRef.current = commit;
      const session = ++listenSessionRef.current;
      const combined = `${finalRef.current} ${interimRef.current}`.trim();
      const usingFallback = useFallbackSttRef.current;

      releaseMicResources();
      setSilenceProgress(0);

      if (usingFallback) {
        if (commit) {
          void transcribeFallbackAudio(session);
        } else {
          pcmChunksRef.current = [];
          setStatusBoth("idle");
        }
        return;
      }

      setStatusBoth("idle");
      setInterimTranscript("");
      interimRef.current = "";
      if (commit && combined) {
        onCommitRef.current?.(combined, true);
      }
    },
    [releaseMicResources, setStatusBoth, transcribeFallbackAudio],
  );

  const startListening = useCallback(async () => {
    setError("");
    stopSpeaking();
    transcribeAbortRef.current?.abort();

    if (statusRef.current === "listening") {
      stopListening(true);
      return;
    }

    const session = ++listenSessionRef.current;
    finalRef.current = "";
    interimRef.current = "";
    setFinalTranscript("");
    setInterimTranscript("");
    setSilenceProgress(0);
    heardSpeechRef.current = false;
    lastSpeechAtRef.current = Date.now();
    commitOnStopRef.current = true;
    pcmChunksRef.current = [];

    const SpeechRec = getSpeechRecognitionCtor();
    const canFallback = hasAudioInput && Boolean(apiKeyRef.current?.trim());
    if (!SpeechRec && !canFallback) {
      setError("Voice input isn’t available in this browser.");
      return;
    }

    useFallbackSttRef.current = !SpeechRec;
    setStatusBoth("listening");

    if (hasAudioInput) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (listenSessionRef.current !== session) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          sampleRateRef.current = ctx.sampleRate;
          if (ctx.state === "suspended") void ctx.resume().catch(() => {});
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);
          analyserRef.current = analyser;

          if (useFallbackSttRef.current) {
            const processor = ctx.createScriptProcessor(4096, 1, 1);
            processor.onaudioprocess = (event) => {
              const inputData = event.inputBuffer.getChannelData(0);
              pcmChunksRef.current.push(new Float32Array(inputData));
            };
            source.connect(processor);
            processor.connect(ctx.destination);
            processorRef.current = processor;
          }

          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (listenSessionRef.current !== session) return;
            analyser.getByteFrequencyData(freqData);
            const nextBands = new Array<number>(BAND_COUNT);
            let sum = 0;
            const binSpan = Math.max(1, Math.floor((freqData.length * 0.75) / BAND_COUNT));
            for (let i = 0; i < BAND_COUNT; i++) {
              let binSum = 0;
              for (let j = 0; j < binSpan; j++) {
                binSum += freqData[Math.min(freqData.length - 1, i * binSpan + j)] || 0;
              }
              const norm = Math.min(1, (binSum / binSpan / 255) * 1.45);
              nextBands[i] = norm;
              sum += norm;
            }
            const avgLevel = sum / BAND_COUNT;
            setBands(nextBands);
            setLevel(avgLevel);

            if (avgLevel > 0.08) {
              if (useFallbackSttRef.current) heardSpeechRef.current = true;
              lastSpeechAtRef.current = Date.now();
            }
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch (err) {
        const denied =
          err instanceof DOMException &&
          (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
        if (denied || useFallbackSttRef.current) {
          releaseMicResources();
          setStatusBoth("idle");
          setError(
            denied
              ? "Microphone access was blocked. Allow microphone permission to speak to Iris."
              : "Could not access your microphone.",
          );
          return;
        }
      }
    }

    if (SpeechRec && !useFallbackSttRef.current) {
      try {
        const rec = new SpeechRec();
        rec.lang = navigator.language || "en-US";
        rec.continuous = true;
        rec.interimResults = true;

        rec.onresult = (event: any) => {
          if (listenSessionRef.current !== session) return;
          let finals = "";
          let interims = "";
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = res[0]?.transcript || "";
            if (res.isFinal) finals += `${finals ? " " : ""}${piece.trim()}`;
            else interims += `${interims ? " " : ""}${piece.trim()}`;
          }
          if (finals || interims) {
            heardSpeechRef.current = true;
            lastSpeechAtRef.current = Date.now();
          }
          finalRef.current = finals;
          interimRef.current = interims;
          setFinalTranscript(finals);
          setInterimTranscript(interims);
        };

        rec.onerror = (event: any) => {
          if (listenSessionRef.current !== session) return;
          const code = event?.error;
          if (code === "aborted" || code === "no-speech") return;
          if (code === "not-allowed" || code === "service-not-allowed") {
            if (canFallback && streamRef.current) {
              useFallbackSttRef.current = true;
              recognitionRef.current = null;
              if (audioCtxRef.current && !processorRef.current) {
                try {
                  const ctx = audioCtxRef.current;
                  const src = ctx.createMediaStreamSource(streamRef.current);
                  const proc = ctx.createScriptProcessor(4096, 1, 1);
                  proc.onaudioprocess = (ev) => {
                    pcmChunksRef.current.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
                  };
                  src.connect(proc);
                  proc.connect(ctx.destination);
                  processorRef.current = proc;
                } catch {
                  /* Ignore */
                }
              }
              return;
            }
            releaseMicResources();
            setStatusBoth("idle");
            setError("Microphone access was blocked. Allow microphone permission to speak.");
            return;
          }
          releaseMicResources();
          setStatusBoth("idle");
          setError("Voice recognition paused. Tap the orb to speak again.");
        };

        rec.onend = () => {
          if (listenSessionRef.current !== session || statusRef.current !== "listening") return;
          const text = `${finalRef.current} ${interimRef.current}`.trim();
          releaseMicResources();
          setSilenceProgress(0);
          setStatusBoth("idle");
          setInterimTranscript("");
          interimRef.current = "";
          if (commitOnStopRef.current && text) {
            onCommitRef.current?.(text, true);
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        releaseMicResources();
        setStatusBoth("idle");
        setError("Could not start voice recognition.");
        return;
      }
    }

    silenceTimerRef.current = window.setInterval(() => {
      if (listenSessionRef.current !== session || statusRef.current !== "listening") return;
      if (!prefsRef.current.autoSendSilence || !heardSpeechRef.current) {
        setSilenceProgress(0);
        return;
      }
      const quietFor = Date.now() - lastSpeechAtRef.current;
      const targetMs = prefsRef.current.silenceMs;
      if (quietFor < 300) {
        setSilenceProgress(0);
        return;
      }
      const pct = Math.min(1, (quietFor - 300) / Math.max(400, targetMs - 300));
      setSilenceProgress(pct);
      if (quietFor >= targetMs) {
        stopListening(true);
      }
    }, 60);
  }, [hasAudioInput, releaseMicResources, setStatusBoth, stopListening, stopSpeaking]);

  const cancelListening = useCallback(() => {
    listenSessionRef.current++;
    transcribeAbortRef.current?.abort();
    pcmChunksRef.current = [];
    finalRef.current = "";
    interimRef.current = "";
    setFinalTranscript("");
    setInterimTranscript("");
    setSilenceProgress(0);
    if (statusRef.current === "listening") {
      releaseMicResources();
      setStatusBoth("idle");
    } else if (statusRef.current === "transcribing") {
      setStatusBoth("idle");
    }
  }, [releaseMicResources, setStatusBoth]);

  useEffect(() => {
    return () => {
      listenSessionRef.current++;
      transcribeAbortRef.current?.abort();
      releaseMicResources();
      stopSpeaking();
    };
  }, [releaseMicResources, stopSpeaking]);

  const liveTranscript =
    `${finalTranscript}${finalTranscript && interimTranscript ? " " : ""}${interimTranscript}`.trim();

  return {
    prefs,
    updatePrefs,
    status,
    isListening: status === "listening",
    isTranscribing: status === "transcribing",
    isSpeaking: status === "speaking",
    speakingMessageId,
    voices,
    ttsSupported,
    sttSupported,
    level,
    bands,
    finalTranscript,
    interimTranscript,
    liveTranscript,
    silenceProgress,
    error,
    clearError: () => setError(""),
    startListening,
    stopListening,
    cancelListening,
    speakMessage,
    speakStreamChunk,
    stopSpeaking,
  };
}
