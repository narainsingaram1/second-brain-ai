/**
 * Iris's neural voice: Kokoro running in a Web Worker. One shared worker per tab; the model loads once and stays
 * warm, so later replies start speaking almost immediately.
 */

export type NeuralVoiceStatus = "idle" | "loading" | "ready" | "error";

export interface NeuralVoiceState {
  status: NeuralVoiceStatus;
  /** Download progress 0..1 while loading. */
  progress: number;
  device?: "webgpu" | "wasm";
  error?: string;
}

export interface SynthesizedAudio {
  samples: Float32Array;
  sampleRate: number;
}

/** Kokoro's English voices that sound best, warmest first. */
export const NEURAL_VOICES = [
  { id: "af_heart", name: "Heart", desc: "Warm, natural (US)" },
  { id: "af_bella", name: "Bella", desc: "Bright, expressive (US)" },
  { id: "af_nicole", name: "Nicole", desc: "Soft, calm (US)" },
  { id: "af_sarah", name: "Sarah", desc: "Clear (US)" },
  { id: "am_michael", name: "Michael", desc: "Relaxed (US)" },
  { id: "am_fenrir", name: "Fenrir", desc: "Deep (US)" },
  { id: "am_puck", name: "Puck", desc: "Upbeat (US)" },
  { id: "bf_emma", name: "Emma", desc: "Polished (UK)" },
  { id: "bf_isabella", name: "Isabella", desc: "Gentle (UK)" },
  { id: "bm_george", name: "George", desc: "Steady (UK)" },
  { id: "bm_fable", name: "Fable", desc: "Storyteller (UK)" },
] as const;

export const DEFAULT_NEURAL_VOICE = "af_heart";

export function validNeuralVoice(id: unknown): string {
  return NEURAL_VOICES.some((v) => v.id === id) ? (id as string) : DEFAULT_NEURAL_VOICE;
}

let worker: Worker | null = null;
let state: NeuralVoiceState = { status: "idle", progress: 0 };
const listeners = new Set<(s: NeuralVoiceState) => void>();
const pending = new Map<number, { resolve: (a: SynthesizedAudio) => void; reject: (e: Error) => void }>();
let nextId = 1;

function setState(patch: Partial<NeuralVoiceState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function neuralVoiceSupported(): boolean {
  return typeof window !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined"
    && typeof AudioContext !== "undefined";
}

export function getNeuralVoiceState(): NeuralVoiceState {
  return state;
}

export function subscribeNeuralVoice(fn: (s: NeuralVoiceState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function failAll(message: string) {
  for (const p of pending.values()) p.reject(new Error(message));
  pending.clear();
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (!neuralVoiceSupported()) return null;
  try {
    worker = new Worker(new URL("../workers/kokoro.worker.ts", import.meta.url), { type: "module" });
  } catch (err) {
    setState({ status: "error", error: err instanceof Error ? err.message : "Could not start the voice engine." });
    return null;
  }
  worker.onmessage = (event) => {
    const msg = event.data;
    if (msg.type === "progress") {
      if (state.status !== "ready") setState({ status: "loading", progress: msg.progress });
    } else if (msg.type === "ready") {
      setState({ status: "ready", progress: 1, device: msg.device, error: undefined });
    } else if (msg.type === "error") {
      setState({ status: "error", error: msg.message });
      failAll(msg.message);
    } else if (msg.type === "audio") {
      pending.get(msg.id)?.resolve({ samples: msg.samples, sampleRate: msg.sampleRate });
      pending.delete(msg.id);
    } else if (msg.type === "audio-error") {
      pending.get(msg.id)?.reject(new Error(msg.message));
      pending.delete(msg.id);
    }
  };
  worker.onerror = (event) => {
    const message = event.message || "The voice engine stopped.";
    setState({ status: "error", error: message });
    failAll(message);
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Starts downloading/warming the model in the background. Safe to call repeatedly. */
export function preloadNeuralVoice(): void {
  if (state.status === "ready" || state.status === "loading") return;
  const w = ensureWorker();
  if (!w) return;
  setState({ status: "loading", progress: state.progress || 0, error: undefined });
  w.postMessage({ type: "load" });
}

/** Synthesizes one sentence. Requests are processed in order, one at a time. */
export function synthesizeNeural(text: string, voice: string, speed: number): Promise<SynthesizedAudio> {
  const w = ensureWorker();
  if (!w) return Promise.reject(new Error("Neural voice is not supported in this browser."));
  if (state.status === "idle" || state.status === "error") setState({ status: "loading", error: undefined });
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ type: "speak", id, text, voice: validNeuralVoice(voice), speed });
  });
}
