import { useCallback, useEffect, useRef, useState } from "react";
import type { AIMessage, BrainState } from "../types";
import { getTranscriptionModel } from "../services/lectureRecorder";
import { providerFetch } from "../services/providerTransport";
import { providerErrorMessage } from "../services/openrouter";
import {
  getNeuralVoiceState,
  neuralVoiceSupported,
  preloadNeuralVoice,
  subscribeNeuralVoice,
  synthesizeNeural,
  type NeuralVoiceState,
  type SynthesizedAudio,
} from "../services/neuralVoice";
import { cleanTranscription, encodeWav, SAMPLE_RATE, toBase64 } from "../utils/recording";
import {
  captionWordTimings,
  extractSpeechChunks,
  filterQualityVoices,
  type CaptionWord,
  IrisVoicePrefs,
  loadIrisVoicePrefs,
  pickPreferredVoice,
  saveIrisVoicePrefs,
} from "../utils/irisVoice";
import { speakable } from "../utils/speakable";
import { getGroqKey, isPhantomTranscript, transcribeWithGroq, transcriptionVocabulary } from "../services/groq";

export type IrisVoiceStatus = "idle" | "listening" | "transcribing" | "speaking";

/** One spoken line, shown as a subtitle while (and after) it is said. */
export interface CaptionLine {
  id: number;
  text: string;
  words: CaptionWord[];
  /** Audio length; words reveal across it. */
  durationMs: number;
  state: "speaking" | "done";
}

/** A recording of what the user said, as a model takes it. */
export interface HeardAudio { data: string; format: "wav" }
/** The most of one utterance sent to the model: the last minute, about 2.5 MB of base64. */
const MAX_HEARD_SECONDS = 60;
function heardAudio(pcm: Int16Array): HeardAudio {
  const tail = pcm.length > SAMPLE_RATE * MAX_HEARD_SECONDS ? pcm.subarray(pcm.length - SAMPLE_RATE * MAX_HEARD_SECONDS) : pcm;
  return { data: toBase64(encodeWav(tail)), format: "wav" };
}

export interface UseIrisVoiceOptions {
  apiKey?: string;
  state?: BrainState | null;
  /** While true, the neural voice is downloaded and warmed up in the background. */
  active?: boolean;
  /** `audio` is the user's own recording of what they said, when `hearsAudio` asked for it. */
  onTranscriptCommit?: (text: string, viaMic: boolean, audio?: HeardAudio) => void;
  /** True while the assistant's model can hear audio (Gemini): each recording then goes with its transcript. */
  hearsAudio?: () => boolean;
  onSpeakComplete?: () => void;
  /** The user started talking over Iris; she has stopped and is listening. */
  onBargeIn?: () => void;
}

const BAND_COUNT = 24;
/** Words, lowercased without punctuation, for telling the user's speech apart from Iris's own echo. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
}

/** Browser voices speak about this many characters per second at rate 1. */
const BROWSER_CHARS_PER_SECOND = 14.5;

interface Segment {
  id: number;
  text: string;
  gen: number;
  messageId: string | null;
  /** Neural audio, requested as soon as the line is queued so it is ready when its turn comes. */
  audio?: Promise<SynthesizedAudio | null>;
}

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
  active = false,
  onTranscriptCommit,
  hearsAudio,
  onSpeakComplete,
  onBargeIn,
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
  const level = useRef(0);
  const [error, setError] = useState("");
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  /** Lines are queued or playing for the current reply (true from the first queued line until the last one ends). */
  const [speechActive, setSpeechActive] = useState(false);
  const [neural, setNeural] = useState<NeuralVoiceState>(getNeuralVoiceState);

  const stateRef = useRef(state);
  stateRef.current = state;
  const apiKeyRef = useRef(apiKey);
  apiKeyRef.current = apiKey;
  const onCommitRef = useRef(onTranscriptCommit);
  onCommitRef.current = onTranscriptCommit;
  const hearsAudioRef = useRef(hearsAudio);
  hearsAudioRef.current = hearsAudio;
  /** This listen records audio for the model to hear. */
  const sendAudioRef = useRef(false);
  const onSpeakCompleteRef = useRef(onSpeakComplete);
  onSpeakCompleteRef.current = onSpeakComplete;
  const onBargeInRef = useRef(onBargeIn);
  onBargeInRef.current = onBargeIn;
  const activeRef = useRef(active);
  activeRef.current = active;

  const browserTts = typeof window !== "undefined" && "speechSynthesis" in window;
  const neuralSupported = neuralVoiceSupported();
  const ttsSupported = browserTts || neuralSupported;
  const hasSpeechRec = Boolean(getSpeechRecognitionCtor());
  const hasAudioInput =
    typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  const sttSupported = hasSpeechRec || (hasAudioInput && Boolean(apiKey?.trim()));

  useEffect(() => subscribeNeuralVoice(setNeural), []);

  // Warm the neural voice while the voice stage is open so the first reply starts speaking quickly.
  useEffect(() => {
    if (active && prefs.engine === "neural" && neuralSupported) preloadNeuralVoice();
  }, [active, prefs.engine, neuralSupported]);

  // Load and filter natural SpeechSynthesis voices.
  useEffect(() => {
    if (!browserTts) return;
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
  }, [browserTts]);

  // --- Audio & STT runtime refs ---
  const recognitionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  /** The Groq key for this listen, when Whisper should transcribe it; empty to use the browser's recognizer. */
  const whisperKeyRef = useRef("");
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
  const segmentIdRef = useRef(0);
  const queueRef = useRef<Segment[]>([]);
  const playingRef = useRef(false);
  const streamTtsRef = useRef<{
    messageId: string;
    spokenOffset: number;
    finalized: boolean;
  } | null>(null);
  const speakRafRef = useRef<number>(0);
  const playCtxRef = useRef<AudioContext | null>(null);
  const playAnalyserRef = useRef<AnalyserNode | null>(null);
  const playSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const finishPlaybackRef = useRef<(() => void) | null>(null);
  // --- Barge-in: a recognizer that runs while Iris speaks ---
  const bargeRecRef = useRef<any>(null);
  /** What Iris has said recently, to ignore her own voice picked up by the mic. */
  const recentSpeechRef = useRef<string[]>([]);
  /** Words the user said over Iris; they start the next transcript. */
  const prefixRef = useRef("");
  const startListeningRef = useRef<((prefix?: string) => Promise<void>) | null>(null);

  const stopMeter = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    level.current = 0;
  }, []);

  const stopSpeakMeter = useCallback(() => {
    if (speakRafRef.current) {
      cancelAnimationFrame(speakRafRef.current);
      speakRafRef.current = 0;
    }
    if (statusRef.current !== "listening") {
      level.current = 0;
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

  /** The playback context, created (or resumed) during a user gesture so the browser lets it play. */
  const primeAudio = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null;
    try {
      if (!playCtxRef.current || playCtxRef.current.state === "closed") {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return null;
        const ctx = new Ctx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.6;
        analyser.connect(ctx.destination);
        playCtxRef.current = ctx;
        playAnalyserRef.current = analyser;
      }
      if (playCtxRef.current.state === "suspended") void playCtxRef.current.resume().catch(() => {});
      return playCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  /** Drives the orb from the real voice audio (neural) or a speech-like wave (browser voices). */
  const startSpeakMeter = useCallback(
    (fromAnalyser: boolean) => {
      stopSpeakMeter();
      const analyser = fromAnalyser ? playAnalyserRef.current : null;
      const data = analyser ? new Uint8Array(analyser.fftSize) : null;
      const startAt = performance.now();
      let smooth = 0;
      const tick = () => {
        if (!playingRef.current) {
          stopSpeakMeter();
          return;
        }
        let target: number;
        if (analyser && data) {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          target = Math.min(1, Math.sqrt(sum / data.length) * 4.2);
        } else {
          const t = (performance.now() - startAt) / 1000;
          target = Math.max(0.1, Math.min(0.9,
            0.4 + 0.24 * Math.sin(t * 6.5) + 0.18 * Math.cos(t * 10.2) + 0.1 * Math.sin(t * 3.4)));
        }
        smooth += (target - smooth) * (target > smooth ? 0.5 : 0.18);
        level.current = smooth;
        speakRafRef.current = requestAnimationFrame(tick);
      };
      speakRafRef.current = requestAnimationFrame(tick);
    },
    [stopSpeakMeter],
  );

  const stopBargeIn = useCallback(() => {
    const rec = bargeRecRef.current;
    bargeRecRef.current = null;
    if (!rec) return;
    rec.onresult = null;
    rec.onend = null;
    rec.onerror = null;
    try {
      rec.abort();
    } catch {
      /* Already stopped */
    }
  }, []);

  const startBargeIn = useCallback(() => {
    if (bargeRecRef.current || !prefsRef.current.bargeIn || !activeRef.current) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    let rec: any;
    try {
      rec = new Ctor();
    } catch {
      return;
    }
    rec.lang = navigator.language || "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event: any) => {
      if (bargeRecRef.current !== rec) return;
      let heard = "";
      for (let i = event.resultIndex; i < event.results.length; i++) heard += ` ${event.results[i][0]?.transcript || ""}`;
      const words = wordsOf(heard);
      if (words.length < 2) return;
      // The mic also hears Iris. Only words she hasn't just said count as the user talking.
      const said = new Set(recentSpeechRef.current.flatMap(wordsOf));
      const fresh = words.filter((w) => !said.has(w));
      if (fresh.length < 2 || fresh.length / words.length < 0.6) return;
      stopBargeIn();
      stopSpeakingRef.current?.();
      onBargeInRef.current?.();
      // Give the recognizer a moment to release the mic before the real listening session starts.
      window.setTimeout(() => void startListeningRef.current?.(heard.trim()), 120);
    };
    rec.onerror = () => {};
    rec.onend = () => {
      if (bargeRecRef.current !== rec) return;
      bargeRecRef.current = null;
      // Browsers end recognition after a while; keep it going for as long as Iris is talking.
      if (playingRef.current || queueRef.current.length) window.setTimeout(startBargeIn, 50);
    };
    bargeRecRef.current = rec;
    try {
      rec.start();
    } catch {
      bargeRecRef.current = null;
    }
  }, [stopBargeIn]);

  const stopSpeakingRef = useRef<(() => void) | null>(null);

  const stopSpeaking = useCallback(() => {
    stopBargeIn();
    speakGenRef.current++;
    queueRef.current = [];
    streamTtsRef.current = null;
    playingRef.current = false;
    setSpeakingMessageId(null);
    stopSpeakMeter();
    const source = playSourceRef.current;
    playSourceRef.current = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* Already stopped */
      }
    }
    finishPlaybackRef.current = null;
    setSpeechActive(false);
    if (browserTts) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* Ignore */
      }
    }
    setCaptions((prev) => (prev.some((c) => c.state === "speaking")
      ? prev.map((c) => (c.state === "speaking" ? { ...c, state: "done" } : c))
      : prev));
    if (statusRef.current === "speaking") {
      setStatusBoth("idle");
    }
  }, [browserTts, setStatusBoth, stopBargeIn, stopSpeakMeter]);
  stopSpeakingRef.current = stopSpeaking;

  /** Plays neural audio; resolves when it ends (or is interrupted). */
  const playAudio = useCallback(
    (audio: SynthesizedAudio, onStart: (durationMs: number) => void): Promise<void> =>
      new Promise((resolve) => {
        const ctx = primeAudio();
        if (!ctx || !playAnalyserRef.current) {
          resolve();
          return;
        }
        const buffer = ctx.createBuffer(1, audio.samples.length, audio.sampleRate);
        buffer.copyToChannel(audio.samples as Float32Array<ArrayBuffer>, 0);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(playAnalyserRef.current);
        playSourceRef.current = source;
        const done = () => {
          if (playSourceRef.current === source) playSourceRef.current = null;
          finishPlaybackRef.current = null;
          resolve();
        };
        finishPlaybackRef.current = done;
        source.onended = done;
        source.start();
        onStart(buffer.duration * 1000);
      }),
    [primeAudio],
  );

  /** Speaks with a browser voice; resolves when it ends. */
  const playBrowser = useCallback(
    (text: string, onStart: (durationMs: number) => void): Promise<void> =>
      new Promise((resolve) => {
        if (!browserTts) {
          resolve();
          return;
        }
        const voice = pickPreferredVoice(voices, prefsRef.current.voiceName);
        const rate = prefsRef.current.rate;
        const utterance = new SpeechSynthesisUtterance(text);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang || navigator.language || "en-US";
        utterance.rate = rate;
        utterance.pitch = 1.02;
        let started = false;
        const begin = () => {
          if (started) return;
          started = true;
          onStart((text.length / (BROWSER_CHARS_PER_SECOND * rate)) * 1000);
        };
        const done = () => {
          finishPlaybackRef.current = null;
          resolve();
        };
        finishPlaybackRef.current = done;
        utterance.onstart = begin;
        utterance.onend = done;
        utterance.onerror = done;
        try {
          window.speechSynthesis.speak(utterance);
          // Some engines never fire onstart; show the line anyway.
          window.setTimeout(begin, 400);
        } catch {
          done();
        }
      }),
    [browserTts, voices],
  );

  const finishIfDrained = useCallback(
    (gen: number) => {
      if (speakGenRef.current !== gen || playingRef.current || queueRef.current.length) return;
      const stream = streamTtsRef.current;
      stopSpeakMeter();
      if (statusRef.current === "speaking") setStatusBoth("idle");
      if (stream && !stream.finalized) return; // More of the reply is still streaming in.
      stopBargeIn();
      setSpeakingMessageId(null);
      setSpeechActive(false);
      onSpeakCompleteRef.current?.();
    },
    [setStatusBoth, stopBargeIn, stopSpeakMeter],
  );

  const pump = useCallback(async () => {
    if (playingRef.current) return;
    const segment = queueRef.current.shift();
    if (!segment) return;
    playingRef.current = true;
    const gen = segment.gen;

    let audio: SynthesizedAudio | null = null;
    if (segment.audio) {
      audio = await segment.audio;
      if (speakGenRef.current !== gen) return;
    }

    const onStart = (durationMs: number) => {
      if (speakGenRef.current !== gen) return;
      setStatusBoth("speaking");
      if (segment.messageId) setSpeakingMessageId(segment.messageId);
      startSpeakMeter(!!audio);
      recentSpeechRef.current = [...recentSpeechRef.current.slice(-3), segment.text];
      startBargeIn();
      setCaptions((prev) => [
        ...prev.map((c) => (c.state === "speaking" ? { ...c, state: "done" as const } : c)),
        {
          id: segment.id,
          text: segment.text,
          words: captionWordTimings(segment.text, durationMs),
          durationMs,
          state: "speaking",
        },
      ]);
    };

    if (audio && audio.samples.length) await playAudio(audio, onStart);
    else if (browserTts) await playBrowser(segment.text, onStart);
    if (speakGenRef.current !== gen) return;

    setCaptions((prev) => prev.map((c) => (c.id === segment.id ? { ...c, state: "done" } : c)));
    playingRef.current = false;
    if (queueRef.current.length) void pump();
    else finishIfDrained(gen);
  }, [browserTts, finishIfDrained, playAudio, playBrowser, setStatusBoth, startBargeIn, startSpeakMeter]);

  const enqueue = useCallback(
    (chunks: string[], messageId: string | null, gen: number) => {
      if (!ttsSupported || !chunks.length) return;
      const useNeural =
        prefsRef.current.engine === "neural" && neuralSupported && getNeuralVoiceState().status !== "error";
      for (const chunk of chunks) {
        // Said the way a person would say it; the subtitle shows the same words.
        const text = speakable(chunk);
        if (!text) continue;
        const segment: Segment = { id: ++segmentIdRef.current, text, gen, messageId };
        if (useNeural) {
          segment.audio = synthesizeNeural(text, prefsRef.current.neuralVoice, prefsRef.current.rate).catch(
            () => null,
          );
        }
        queueRef.current.push(segment);
      }
      setSpeechActive(true);
      void pump();
    },
    [neuralSupported, pump, ttsSupported],
  );

  const speakMessage = useCallback(
    (rawContent: string, messageId: string | null = null, sources?: AIMessage["sources"]) => {
      if (!ttsSupported) {
        setError("Voice playback is not supported in this browser.");
        return;
      }
      stopSpeaking();
      primeAudio();
      setCaptions([]);
      const gen = speakGenRef.current;
      const { chunks } = extractSpeechChunks(rawContent, 0, true, { sources, state: stateRef.current });
      enqueue(chunks, messageId, gen);
    },
    [enqueue, primeAudio, stopSpeaking, ttsSupported],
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
        setCaptions([]);
        streamTtsRef.current = { messageId, spokenOffset: 0, finalized: isFinal };
      }
      const tracker = streamTtsRef.current!;
      const gen = speakGenRef.current;
      const { chunks, nextOffset } = extractSpeechChunks(rawContent, tracker.spokenOffset, isFinal, {
        eager: tracker.spokenOffset === 0,
        sources,
        state: stateRef.current,
      });
      tracker.spokenOffset = nextOffset;
      tracker.finalized = isFinal;
      if (chunks.length) enqueue(chunks, messageId, gen);
      else if (isFinal) finishIfDrained(gen);
    },
    [enqueue, finishIfDrained, stopSpeaking, ttsSupported],
  );

  /** Clears the subtitles (for a new turn). */
  const clearCaptions = useCallback(() => setCaptions([]), []);

  /** Takes the recorded audio as 16 kHz PCM, or null when it is too short or silent to hold speech. */
  const takeRecordedPcm = useCallback((): Int16Array | null => {
    const chunks = pcmChunksRef.current;
    pcmChunksRef.current = [];
    const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
    if (totalLength < sampleRateRef.current * 0.35) return null;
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
    return peak < 0.008 ? null : pcm;
  }, []);

  const commitText = useCallback((text: string, audio?: HeardAudio) => {
    finalRef.current = text;
    interimRef.current = "";
    setFinalTranscript(text);
    setInterimTranscript("");
    onCommitRef.current?.(text, true, audio);
  }, []);

  /**
   * Sends what the user said. With a Groq key, the recording goes to Whisper, which hears names and quick speech
   * far better than the browser's recognizer; the browser's text is the fallback if Groq fails or is slow.
   */
  const commitHeard = useCallback(
    async (session: number, browserText: string) => {
      const key = whisperKeyRef.current;
      const pcm = key || sendAudioRef.current ? takeRecordedPcm() : null;
      pcmChunksRef.current = [];
      const audio = sendAudioRef.current && pcm ? heardAudio(pcm) : undefined;
      if (!key || !pcm) {
        setStatusBoth("idle");
        if (browserText) commitText(browserText, audio);
        return;
      }
      setStatusBoth("transcribing");
      finalRef.current = browserText;
      setFinalTranscript(browserText);
      setInterimTranscript("");
      const abort = new AbortController();
      transcribeAbortRef.current = abort;
      let text = browserText;
      try {
        const heard = await transcribeWithGroq(key, new Blob([encodeWav(pcm) as Uint8Array<ArrayBuffer>], { type: "audio/wav" }), {
          prompt: transcriptionVocabulary(stateRef.current),
          language: navigator.language,
          // Never keep the user waiting long: the browser's text is already in hand.
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(browserText ? 4000 : 8000)]),
        });
        if (!isPhantomTranscript(heard)) text = [prefixRef.current, heard].filter(Boolean).join(" ");
      } catch {
        if (abort.signal.aborted) return;
      } finally {
        if (transcribeAbortRef.current === abort) transcribeAbortRef.current = null;
      }
      if (listenSessionRef.current !== session) return;
      setStatusBoth("idle");
      if (text) commitText(text, audio);
    },
    [commitText, setStatusBoth, takeRecordedPcm],
  );

  const transcribeFallbackAudio = useCallback(
    async (session: number) => {
      if (whisperKeyRef.current) {
        await commitHeard(session, "");
        return;
      }
      const key = apiKeyRef.current?.trim();
      if (!key) {
        pcmChunksRef.current = [];
        setError(
          "Speech recognition is unavailable here and no AI key is configured for audio transcription.",
        );
        setStatusBoth("idle");
        return;
      }
      const pcm = takeRecordedPcm();
      if (!pcm) {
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
          onCommitRef.current?.(text, true, sendAudioRef.current ? heardAudio(pcm) : undefined);
        }
      } catch (err) {
        if (abort.signal.aborted || listenSessionRef.current !== session) return;
        setStatusBoth("idle");
        setError(err instanceof Error ? err.message : "Could not transcribe voice audio.");
      } finally {
        if (transcribeAbortRef.current === abort) transcribeAbortRef.current = null;
      }
    },
    [commitHeard, setStatusBoth, takeRecordedPcm],
  );

  const stopListening = useCallback(
    (commit = true) => {
      if (statusRef.current !== "listening") return;
      commitOnStopRef.current = commit;
      const session = ++listenSessionRef.current;
      const combined = `${finalRef.current} ${interimRef.current}`.trim();
      const usingFallback = useFallbackSttRef.current;

      releaseMicResources();

      if (usingFallback) {
        if (commit) {
          void transcribeFallbackAudio(session);
        } else {
          pcmChunksRef.current = [];
          setStatusBoth("idle");
        }
        return;
      }

      if (commit) {
        void commitHeard(session, combined);
        return;
      }
      pcmChunksRef.current = [];
      setStatusBoth("idle");
      setInterimTranscript("");
      interimRef.current = "";
    },
    [commitHeard, releaseMicResources, setStatusBoth, transcribeFallbackAudio],
  );

  const startListening = useCallback(async (prefix?: string) => {
    setError("");
    stopSpeaking();
    primeAudio();
    const seed = typeof prefix === "string" ? prefix.trim() : "";
    transcribeAbortRef.current?.abort();

    if (statusRef.current === "listening") {
      stopListening(true);
      return;
    }

    const session = ++listenSessionRef.current;
    prefixRef.current = seed;
    finalRef.current = seed;
    interimRef.current = "";
    setFinalTranscript(seed);
    setInterimTranscript("");
    heardSpeechRef.current = !!seed;
    lastSpeechAtRef.current = Date.now();
    commitOnStopRef.current = true;
    pcmChunksRef.current = [];

    const SpeechRec = getSpeechRecognitionCtor();
    const canFallback = hasAudioInput && Boolean(apiKeyRef.current?.trim() || getGroqKey());
    if (!SpeechRec && !canFallback) {
      setError("Voice input isn’t available in this browser.");
      return;
    }

    useFallbackSttRef.current = !SpeechRec;
    whisperKeyRef.current = hasAudioInput ? getGroqKey() : "";
    sendAudioRef.current = hasAudioInput && !!hearsAudioRef.current?.();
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

          // Record the audio itself when it will be transcribed by a model (Whisper, or the fallback).
          if (useFallbackSttRef.current || whisperKeyRef.current || sendAudioRef.current) {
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
            let sum = 0;
            const binSpan = Math.max(1, Math.floor((freqData.length * 0.75) / BAND_COUNT));
            for (let i = 0; i < BAND_COUNT; i++) {
              let binSum = 0;
              for (let j = 0; j < binSpan; j++) {
                binSum += freqData[Math.min(freqData.length - 1, i * binSpan + j)] || 0;
              }
              const norm = Math.min(1, (binSum / binSpan / 255) * 1.45);
              sum += norm;
            }
            const avgLevel = sum / BAND_COUNT;
            level.current = avgLevel;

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
          // Words the user said over Iris (barge-in) lead the transcript.
          const allFinals = [prefixRef.current, finals].filter(Boolean).join(" ");
          finalRef.current = allFinals;
          interimRef.current = interims;
          setFinalTranscript(allFinals);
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
          if (commitOnStopRef.current && text) {
            void commitHeard(session, text);
            return;
          }
          pcmChunksRef.current = [];
          setStatusBoth("idle");
          setInterimTranscript("");
          interimRef.current = "";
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
      if (!prefsRef.current.autoSendSilence || !heardSpeechRef.current) return;
      const quietFor = Date.now() - lastSpeechAtRef.current;
      const targetMs = prefsRef.current.silenceMs;
      if (quietFor >= targetMs) {
        stopListening(true);
      }
    }, 60);
  }, [commitHeard, hasAudioInput, primeAudio, releaseMicResources, setStatusBoth, stopListening, stopSpeaking]);
  startListeningRef.current = startListening;

  const cancelListening = useCallback(() => {
    listenSessionRef.current++;
    transcribeAbortRef.current?.abort();
    pcmChunksRef.current = [];
    finalRef.current = "";
    interimRef.current = "";
    setFinalTranscript("");
    setInterimTranscript("");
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


  // Close the playback context when the hook goes away.
  useEffect(() => () => {
    const ctx = playCtxRef.current;
    playCtxRef.current = null;
    playAnalyserRef.current = null;
    if (ctx) void ctx.close().catch(() => {});
  }, []);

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
    neuralSupported,
    neural,
    captions,
    clearCaptions,
    speechActive,
    primeAudio,
    level,
    finalTranscript,
    interimTranscript,
    liveTranscript,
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
