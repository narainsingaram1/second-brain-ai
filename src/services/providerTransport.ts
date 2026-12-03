import { orderSystemMessages } from "../utils/messageOrder";
/**
 * Every request to the AI provider goes through here. The default provider is OpenRouter; the user can
 * point any call at another OpenAI-compatible address with the "API address" setting (this device's
 * preference). With a key held in the browser (desktop or local mode) the provider is called directly.
 * When the key is stored encrypted on the server, the browser only knows SERVER_HELD_KEY and requests
 * go through the authenticated /api/ai proxy, which adds the key server-side, so the key never reaches
 * the browser.
 */
export const DEFAULT_PROVIDER_BASE = "https://openrouter.ai/api/v1";
export const HAI_PROVIDER_BASE = "https://hai.mehapps.com/v1";
/** Suggested alias; the authenticated model catalog is authoritative. */
export const HAI_DEFAULT_MODEL = "qwen3.8-27b";
export function isHaiProvider(base = providerBase()): boolean {
  try { return new URL(base).origin === "https://hai.mehapps.com"; } catch { return false; }
}
/** Google AI Studio (the Gemini API), through its OpenAI-compatible endpoint. Keys come from aistudio.google.com. */
export const GEMINI_PROVIDER_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
export const GEMINI_DEFAULT_MODEL = "gemini-4-hydrogen";
/** For quick background jobs (titles, suggestions, listing search results). */
export const GEMINI_FAST_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
export const GEMINI_MODELS = [
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", desc: "Fast and capable: everyday chat, tools and agentic work" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", desc: "Strongest reasoning, for hard problems and planning" },
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", desc: "Stable, quick and inexpensive" },
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", desc: "The fastest and cheapest" },
];
const GEMINI_MODEL_KEY = "synapse.geminiModel";
export function isGeminiProvider(base = providerBase()): boolean {
  try { return new URL(base).host === "generativelanguage.googleapis.com"; } catch { return false; }
}
export function setGeminiModel(model: string): void {
  try { window.localStorage.setItem(GEMINI_MODEL_KEY, model); } catch { /* Preference only. */ }
}
/** OpenRouter fields Google's endpoint doesn't know; it refuses a request that has them. */
const OPENROUTER_ONLY = ["usage", "plugins", "reasoning", "provider", "transforms", "models", "route"];
const FAST_HINT = /haiku|flash-lite|-mini\b|-nano\b|instant|8b\b|nemotron|deepseek-v[\d.]+-flash/i;
/**
 * Background jobs name OpenRouter models ("anthropic/claude-haiku-5.5"); on Google they become Gemini models: a
 * Gemini model keeps its own name, a small fast model becomes Flash-Lite, anything else the chosen Gemini model.
 */
export function geminiModelFor(model: unknown): string {
  const id = typeof model === "string" ? model.trim() : "";
  if (id && !id.includes("/")) return id;
  if (/^google\/gemini/.test(id)) return id.slice("google/".length).replace(/:.*$/, "");
  if (FAST_HINT.test(id)) return GEMINI_FAST_MODEL;
  try { return window.localStorage.getItem(GEMINI_MODEL_KEY) || GEMINI_DEFAULT_MODEL; } catch { return GEMINI_DEFAULT_MODEL; }
}
/** A request body as Google's OpenAI-compatible endpoint accepts it. */
export function geminiBody(endpoint: ProviderEndpoint, body: unknown): unknown {
  if (!body || typeof body !== "object" || endpoint === "models") return body;
  const payload = { ...(body as Record<string, unknown>) };
  if (endpoint === "embeddings") return { ...payload, model: GEMINI_EMBEDDING_MODEL };
  for (const field of OPENROUTER_ONLY) delete payload[field];
  return { ...payload, model: geminiModelFor(payload.model) };
}

export function validProviderModel(model: string, base: string): boolean {
  return base === DEFAULT_PROVIDER_BASE ? /^[^\s/]+\/[^\s]+$/.test(model) : /^[^\s]+$/.test(model);
}
export const SERVER_HELD_KEY = "server-held-key";
export type ProviderEndpoint = "chat/completions" | "embeddings" | "models";

const BASE_STORAGE_KEY = "synapse.providerBase";

/** Normalizes an AI provider address; anything unusable falls back to OpenRouter's default. */
export function normalizeProviderBase(value?: string): string {
  const raw = (value || "").trim();
  if (!raw || raw === DEFAULT_PROVIDER_BASE) return DEFAULT_PROVIDER_BASE;
  let url: URL;
  try { url = new URL(raw); } catch { return DEFAULT_PROVIDER_BASE; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_PROVIDER_BASE;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** The AI provider address this device is pointed at (a per-device preference, like the model choices). */
export function providerBase(): string {
  try { return normalizeProviderBase(window.localStorage.getItem(BASE_STORAGE_KEY) || ""); } catch { return DEFAULT_PROVIDER_BASE; }
}

/** Sets the AI provider address ("" restores OpenRouter); returns the address that will be used. */
export function setProviderBase(value?: string): string {
  const next = normalizeProviderBase(value);
  try {
    if (next === DEFAULT_PROVIDER_BASE) window.localStorage.removeItem(BASE_STORAGE_KEY);
    else window.localStorage.setItem(BASE_STORAGE_KEY, next);
  } catch { /* Preference only. */ }
  return next;
}

/** The full URL of a provider endpoint under the given address (defaulting to this device's). */
export function providerUrl(base: string | undefined, endpoint: string): string {
  return `${(base || providerBase()).replace(/\/+$/, "")}/${endpoint}`;
}

let accessToken: (() => Promise<string>) | null = null;
/** Registers how to obtain the signed-in user's access token for proxied requests. */
export function setProviderProxyAuth(getToken: (() => Promise<string>) | null) { accessToken = getToken; }

export const isServerHeldKey = (key: string | undefined) => key === SERVER_HELD_KEY;

/**
 * `base` is the provider address for this call (the server passes the user's per-request setting);
 * without it the device's preference is used.
 */
export async function providerFetch(endpoint: ProviderEndpoint, apiKey: string, body: unknown, signal?: AbortSignal, base?: string): Promise<Response> {
  const target = base || providerBase();
  // Background jobs still pass OpenRouter defaults; HAI needs its own model alias.
  if (isHaiProvider(target) && endpoint === "chat/completions" && body && typeof body === "object") {
    const payload = body as Record<string, unknown>;
    if (typeof payload.model === "string" && new Set(["anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5", "anthropic/claude-haiku-5.5", "google/gemini-3.8-flash", "deepseek/deepseek-v4.1-flash", "nvidia/nemotron-3.5-super-vl", "nvidia/nemotron-3.5-super-vl:free"]).has(payload.model)) {
      let model = HAI_DEFAULT_MODEL;
      try { model = window.localStorage.getItem("synapse.haiModel") || model; } catch { /* Server uses the default alias. */ }
      body = { ...payload, model };
    }
  }
  if (isGeminiProvider(target)) body = geminiBody(endpoint, body);
  // Strict chat templates reject a system message anywhere but first; every chat request is put in order here.
  if (endpoint === "chat/completions" && body && typeof body === "object" && Array.isArray((body as { messages?: unknown }).messages))
    body = { ...(body as object), messages: orderSystemMessages((body as { messages: Array<{ role: string; content: unknown }> }).messages) };
  if (isServerHeldKey(apiKey)) {
    if (!accessToken) throw new Error("Sign in again to use the AI provider key stored on the server.");
    const baseParam = target === DEFAULT_PROVIDER_BASE ? "" : `&base=${encodeURIComponent(target)}`;
    return fetch(`/api/ai?endpoint=${encodeURIComponent(endpoint)}${baseParam}`, {
      method: "POST", signal,
      headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  return fetch(`${target.replace(/\/+$/, "")}/${endpoint}`, {
    method: endpoint === "models" ? "GET" : "POST", signal,
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      "Content-Type": "application/json",
      // OpenRouter's app attribution. Other providers may refuse unknown headers (Google's endpoint does, in browsers).
      ...(target === DEFAULT_PROVIDER_BASE ? { "HTTP-Referer": "https://synapse-second-brain.local", "X-Title": "Synapse Second Brain" } : {}),
    },
    ...(endpoint === "models" ? {} : { body: JSON.stringify(body) }),
  });
}
