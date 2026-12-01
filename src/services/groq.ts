/**
 * Groq as Iris's voice brain: an OpenAI-compatible API on very fast hardware, with a free tier (rate-limited per
 * minute and per day). The key is the user's own, stored on this device only, and used only for voice replies.
 */

export const GROQ_BASE = "https://api.groq.com/openai/v1";
/** The "Voice brain" choice that routes voice replies through Groq. */
export const GROQ_VOICE_MODEL = "groq";

const KEY_STORAGE = "synapse.groq.key";
const MODEL_STORAGE = "synapse.groq.model";

/**
 * Chat models that handle tools well and have roomy free-tier limits, best first. The live model list decides
 * what's offered; this only orders it.
 */
const PREFERRED = [
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "llama-3.3-70b-versatile",
  "moonshotai/kimi-k2-instruct-0905",
  "moonshotai/kimi-k2-instruct",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3-32b",
  "llama-3.1-8b-instant",
];
export const DEFAULT_GROQ_MODEL = PREFERRED[0];

/** Groq also serves speech, transcription and safety models; only chat models can be the voice brain. */
const NOT_CHAT = /whisper|tts|playai|orpheus|guard|prompt-guard|safeguard|distil|compound|allam/i;

export function getGroqKey(): string {
  try { return localStorage.getItem(KEY_STORAGE)?.trim() || ""; } catch { return ""; }
}

export function setGroqKey(key: string): void {
  try {
    const value = key.trim();
    if (value) localStorage.setItem(KEY_STORAGE, value);
    else localStorage.removeItem(KEY_STORAGE);
  } catch { /* Preference only. */ }
}

export function getGroqModel(): string {
  try { return localStorage.getItem(MODEL_STORAGE)?.trim() || DEFAULT_GROQ_MODEL; } catch { return DEFAULT_GROQ_MODEL; }
}

export function setGroqModel(model: string): void {
  try { localStorage.setItem(MODEL_STORAGE, model.trim() || DEFAULT_GROQ_MODEL); } catch { /* Preference only. */ }
}

export function looksLikeGroqKey(key: string): boolean {
  return /^gsk_[A-Za-z0-9]{20,}$/.test(key.trim());
}

/** Orders chat model ids: preferred ones first (in order), then the rest alphabetically. */
export function sortGroqModels(ids: string[]): string[] {
  const chat = [...new Set(ids)].filter((id) => !NOT_CHAT.test(id));
  const rank = (id: string) => { const i = PREFERRED.indexOf(id); return i < 0 ? PREFERRED.length : i; };
  return chat.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Checks a key and lists the chat models it can use. Throws a readable error when Groq refuses. */
export async function listGroqModels(key: string, signal?: AbortSignal): Promise<string[]> {
  const res = await fetch(`${GROQ_BASE}/models`, { headers: { Authorization: `Bearer ${key.trim()}` }, signal });
  if (res.status === 401 || res.status === 403) throw new Error("Groq didn't accept this key. Copy it again from console.groq.com/keys.");
  if (!res.ok) throw new Error(`Groq didn't respond (${res.status}). Try again in a moment.`);
  const data = await res.json().catch(() => ({}));
  const ids = Array.isArray(data?.data) ? data.data.filter((m: any) => m?.active !== false).map((m: any) => String(m.id)) : [];
  const models = sortGroqModels(ids);
  if (!models.length) throw new Error("This Groq key has no chat models available.");
  return models;
}

/** A model to use with this key: the saved one if Groq still offers it, else the best available. */
export function chooseGroqModel(available: string[], saved = getGroqModel()): string {
  return available.includes(saved) ? saved : available[0] || DEFAULT_GROQ_MODEL;
}

const ISSUE_STORAGE = "synapse.groq.lastIssue";

/** The last time Groq couldn't answer a voice reply, and why, for the settings panel. */
export function getGroqIssue(): { reason: string; at: number } | null {
  try {
    const raw = localStorage.getItem(ISSUE_STORAGE);
    const issue = raw ? JSON.parse(raw) : null;
    return issue && typeof issue.reason === "string" && typeof issue.at === "number" ? issue : null;
  } catch { return null; }
}

/** Records whether Groq answered: a failure keeps its reason, a success clears it. */
export function recordGroqResult(ok: boolean, reason?: string): void {
  try {
    if (ok) localStorage.removeItem(ISSUE_STORAGE);
    else localStorage.setItem(ISSUE_STORAGE, JSON.stringify({ reason: reason || "Groq couldn't answer", at: Date.now() }));
  } catch { /* Diagnostics only. */ }
}

/** Makes sure the saved model still exists for this key, switching to the best available one if not. */
export async function ensureGroqModel(key: string, signal?: AbortSignal): Promise<string> {
  const models = await listGroqModels(key, signal);
  const chosen = chooseGroqModel(models);
  if (chosen !== getGroqModel()) setGroqModel(chosen);
  return chosen;
}
