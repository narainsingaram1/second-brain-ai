/**
 * Local Ollama status, launch, and model pull helpers.
 * In the Tauri desktop app, uses native Rust commands so it can detect/start Ollama and pull models directly.
 * In a regular browser, falls back to checking the local OpenAI-compatible HTTP endpoint.
 */
import { OLLAMA_PROVIDER_BASE } from "./providerTransport";

export interface OllamaModelInfo {
  name: string;
  size: string;
}

export interface OllamaStatus {
  installed: boolean;
  running: boolean;
  binaryPath: string | null;
  models: OllamaModelInfo[];
  version: string | null;
  desktopSupported: boolean;
  error?: string;
}

export interface OllamaPullProgress {
  model: string;
  line: string;
  done: boolean;
  error?: string;
}

function isTauri(): boolean {
  return typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__);
}

export async function getOllamaStatus(base = OLLAMA_PROVIDER_BASE): Promise<OllamaStatus> {
  if (isTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const status = await invoke<{
        installed: boolean;
        running: boolean;
        binary_path: string | null;
        models: OllamaModelInfo[];
        version: string | null;
        error?: string | null;
      }>("ollama_status");
      return {
        installed: status.installed,
        running: status.running,
        binaryPath: status.binary_path,
        models: status.models || [],
        version: status.version,
        desktopSupported: true,
        error: status.error || undefined,
      };
    } catch (e) {
      return {
        installed: false,
        running: false,
        binaryPath: null,
        models: [],
        version: null,
        desktopSupported: true,
        error: e instanceof Error ? e.message : "Could not check Ollama status.",
      };
    }
  }

  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/models`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json().catch(() => ({}));
    const models: OllamaModelInfo[] = (data?.data || [])
      .filter((m: any) => typeof m?.id === "string")
      .map((m: any) => ({ name: m.id, size: "" }));
    return { installed: true, running: true, binaryPath: null, models, version: null, desktopSupported: false };
  } catch {
    return { installed: false, running: false, binaryPath: null, models: [], version: null, desktopSupported: false };
  }
}

export async function startOllama(): Promise<OllamaStatus> {
  if (!isTauri()) {
    throw new Error("Starting Ollama automatically is only supported in the desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const status = await invoke<{
    installed: boolean;
    running: boolean;
    binary_path: string | null;
    models: OllamaModelInfo[];
    version: string | null;
    error?: string | null;
  }>("ollama_start");
  return {
    installed: status.installed,
    running: status.running,
    binaryPath: status.binary_path,
    models: status.models || [],
    version: status.version,
    desktopSupported: true,
    error: status.error || undefined,
  };
}

export async function pullOllamaModel(
  model: string,
  onProgress?: (event: OllamaPullProgress) => void
): Promise<void> {
  if (!isTauri()) {
    throw new Error(`Run \`ollama pull ${model}\` in your terminal to download this model.`);
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<OllamaPullProgress>("ollama-pull-progress", (ev) => {
    if (ev.payload?.model === model) onProgress?.(ev.payload);
  });
  try {
    await invoke("ollama_pull_model", { model });
  } finally {
    unlisten();
  }
}

let preloaded = "";
/**
 * Loads the chosen local model into memory ahead of the first message, so that reply doesn't also wait for
 * gigabytes of weights to come off disk. A request with no prompt only loads; it runs no inference.
 */
export function preloadOllamaModel(model: string, base = OLLAMA_PROVIDER_BASE): void {
  if (!model || preloaded === model) return;
  preloaded = model;
  const origin = base.replace(/\/+$/, "").replace(/\/v1$/, "");
  fetch(`${origin}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, keep_alive: "10m" }),
    signal: AbortSignal.timeout(120_000),
  }).catch(() => { preloaded = ""; });
}
