/// <reference lib="webworker" />
/**
 * Runs the Kokoro neural text-to-speech model (open-weight, Apache-2.0) off the main thread, so Iris can speak
 * with a natural voice for free, privately on this device. The model (~80–300 MB depending on the device) is
 * downloaded from Hugging Face once and then served from the browser cache.
 */
import { KokoroTTS } from "kokoro-js";

type Request =
  | { type: "load" }
  | { type: "speak"; id: number; text: string; voice: string; speed: number };

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const scope = self as unknown as DedicatedWorkerGlobalScope;

let model: Promise<KokoroTTS> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function hasWebGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!gpu && !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

function load(): Promise<KokoroTTS> {
  if (model) return model;
  model = (async () => {
    const webgpu = await hasWebGpu();
    const files = new Map<string, { loaded: number; total: number }>();
    const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
      // fp32 is the quality/speed sweet spot on WebGPU; q8 keeps the CPU download small and fast.
      dtype: webgpu ? "fp32" : "q8",
      device: webgpu ? "webgpu" : "wasm",
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== "progress" || !p.file || !p.total) return;
        files.set(p.file, { loaded: p.loaded || 0, total: p.total });
        let loaded = 0, total = 0;
        for (const f of files.values()) { loaded += f.loaded; total += f.total; }
        scope.postMessage({ type: "progress", progress: total ? loaded / total : 0 });
      },
    });
    // The first generation compiles GPU shaders (~2 s); do it now so the first reply starts quickly.
    await tts.generate("Hi.", { voice: "af_heart" }).catch(() => {});
    scope.postMessage({ type: "ready", device: webgpu ? "webgpu" : "wasm" });
    return tts;
  })();
  model.catch((err) => {
    model = null;
    scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  });
  return model;
}

scope.onmessage = (event: MessageEvent<Request>) => {
  const msg = event.data;
  if (msg.type === "load") {
    void load().catch(() => {});
    return;
  }
  if (msg.type === "speak") {
    // One generation at a time: the next sentence is synthesized while the current one plays.
    queue = queue.then(async () => {
      try {
        const tts = await load();
        const audio = await tts.generate(msg.text, { voice: msg.voice as never, speed: msg.speed });
        const samples = audio.audio as Float32Array;
        scope.postMessage({ type: "audio", id: msg.id, samples, sampleRate: audio.sampling_rate }, [samples.buffer]);
      } catch (err) {
        scope.postMessage({ type: "audio-error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
      }
    });
  }
};
