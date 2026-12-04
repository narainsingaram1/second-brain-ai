import { AIMessage, BrainState } from "../types";
import { readableMessage } from "./chatPresentation";
import { DEFAULT_NEURAL_VOICE, validNeuralVoice } from "../services/neuralVoice";
import { DEFAULT_LIVE_VOICE, LIVE_VOICES } from "../services/geminiLive";

export type IrisVoiceMode = "always" | "mic" | "off";
/** "neural": Kokoro running on this device (free, natural). "browser": the system speech voices. */
export type IrisVoiceEngine = "neural" | "browser";

export interface IrisVoicePrefs {
  voiceMode: IrisVoiceMode;
  engine: IrisVoiceEngine;
  /** Kokoro voice id, used by the neural engine. */
  neuralVoice: string;
  /** Browser speech voice name, used by the browser engine. */
  voiceName: string;
  /** Model for voice turns ("" uses the chat model). Voice needs a fast first word more than depth. */
  voiceModel: string;
  rate: number;
  autoSendSilence: boolean;
  silenceMs: number;
  handsFreeLoop: boolean;
  /** Keep listening while Iris talks, and stop her when the user starts speaking. */
  bargeIn: boolean;
  /**
   * Live voice (Google AI Studio only): a real-time Gemini Live session that hears the microphone directly and talks
   * back as it thinks. Off, voice mode records, transcribes and answers turn by turn.
   */
  live: boolean;
  /** Gemini's prebuilt voice for Live. */
  liveVoice: string;
}

const PREFS_KEY = "synapse.iris.voicePrefs";

/** Fast, free models that answer quickly enough for a spoken back-and-forth ("" = the chat model). */
export const VOICE_MODELS = [
  { id: "groq", name: "Groq", desc: "Free, near-instant (your free key)" },
  { id: "nvidia/nemotron-3.5-lightning:free", name: "Nemotron 3.5 Lightning", desc: "Free, built for speed" },
  { id: "google/gemma-4-26b-a4b-it:free", name: "Gemma 4 26B", desc: "Free, quick" },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", desc: "Very fast, low cost" },
  { id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5", desc: "Fast, low cost" },
  { id: "", name: "Same as chat", desc: "Slower, deepest answers" },
] as const;
/** Works with no setup; Groq needs the user's own key first. */
export const DEFAULT_VOICE_MODEL = "nvidia/nemotron-3.5-lightning:free";

export const DEFAULT_IRIS_VOICE_PREFS: IrisVoicePrefs = {
  voiceMode: "always",
  engine: "neural",
  neuralVoice: DEFAULT_NEURAL_VOICE,
  voiceName: "",
  voiceModel: DEFAULT_VOICE_MODEL,
  rate: 1,
  autoSendSilence: true,
  silenceMs: 800,
  handsFreeLoop: true,
  bargeIn: true,
  live: false,
  liveVoice: DEFAULT_LIVE_VOICE,
};
const validLiveVoice = (voice: unknown) =>
  typeof voice === "string" && LIVE_VOICES.some(v => v.id === voice) ? voice : DEFAULT_LIVE_VOICE;
/** The pause the first voice mode waited for; saved preferences still carrying it move to the quicker default. */
const OLD_DEFAULT_SILENCE_MS = 1250;

const VALID_MODES = new Set<IrisVoiceMode>(["always", "mic", "off"]);

function validVoiceModel(model: unknown): string {
  if (typeof model !== "string") return DEFAULT_VOICE_MODEL;
  const id = model.trim();
  return id.length <= 200 && !/\s/.test(id) ? id : DEFAULT_VOICE_MODEL;
}

export function clampSpeechRate(rate: unknown): number {
  const n = typeof rate === "number" ? rate : Number(rate);
  if (!Number.isFinite(n)) return DEFAULT_IRIS_VOICE_PREFS.rate;
  return Math.min(1.6, Math.max(0.75, Math.round(n * 20) / 20));
}

export function clampSilenceMs(ms: unknown): number {
  const n = typeof ms === "number" ? ms : Number(ms);
  if (!Number.isFinite(n)) return DEFAULT_IRIS_VOICE_PREFS.silenceMs;
  return Math.min(3000, Math.max(500, Math.round(n / 100) * 100));
}

export function loadIrisVoicePrefs(): IrisVoicePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_IRIS_VOICE_PREFS };
    const parsed = JSON.parse(raw) as Partial<IrisVoicePrefs>;
    return {
      voiceMode: VALID_MODES.has(parsed.voiceMode as IrisVoiceMode)
        ? (parsed.voiceMode as IrisVoiceMode)
        : DEFAULT_IRIS_VOICE_PREFS.voiceMode,
      engine: parsed.engine === "browser" ? "browser" : "neural",
      neuralVoice: validNeuralVoice(parsed.neuralVoice),
      voiceName: typeof parsed.voiceName === "string" ? parsed.voiceName : "",
      voiceModel: "voiceModel" in parsed ? validVoiceModel(parsed.voiceModel) : DEFAULT_VOICE_MODEL,
      rate: clampSpeechRate(parsed.rate),
      autoSendSilence:
        typeof parsed.autoSendSilence === "boolean"
          ? parsed.autoSendSilence
          : DEFAULT_IRIS_VOICE_PREFS.autoSendSilence,
      silenceMs: parsed.silenceMs === OLD_DEFAULT_SILENCE_MS
        ? DEFAULT_IRIS_VOICE_PREFS.silenceMs
        : clampSilenceMs(parsed.silenceMs),
      handsFreeLoop:
        typeof parsed.handsFreeLoop === "boolean"
          ? parsed.handsFreeLoop
          : DEFAULT_IRIS_VOICE_PREFS.handsFreeLoop,
      bargeIn: typeof parsed.bargeIn === "boolean" ? parsed.bargeIn : DEFAULT_IRIS_VOICE_PREFS.bargeIn,
      live: parsed.live === true,
      liveVoice: validLiveVoice(parsed.liveVoice),
    };
  } catch {
    return { ...DEFAULT_IRIS_VOICE_PREFS };
  }
}

export function saveIrisVoicePrefs(prefs: IrisVoicePrefs): IrisVoicePrefs {
  const normalized: IrisVoicePrefs = {
    voiceMode: VALID_MODES.has(prefs.voiceMode) ? prefs.voiceMode : "always",
    engine: prefs.engine === "browser" ? "browser" : "neural",
    neuralVoice: validNeuralVoice(prefs.neuralVoice),
    voiceName: prefs.voiceName || "",
    voiceModel: validVoiceModel(prefs.voiceModel),
    rate: clampSpeechRate(prefs.rate),
    autoSendSilence: Boolean(prefs.autoSendSilence),
    silenceMs: clampSilenceMs(prefs.silenceMs),
    handsFreeLoop: Boolean(prefs.handsFreeLoop),
    bargeIn: prefs.bargeIn !== false,
    live: prefs.live === true,
    liveVoice: validLiveVoice(prefs.liveVoice),
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(normalized));
  } catch {
    /* Preference only. */
  }
  return normalized;
}

/**
 * Converts an assistant reply (with markdown, inline `[type:id]` citations, and `iris-ui` cards) into clean,
 * natural spoken prose suitable for Text-to-Speech.
 */
export function toSpokenText(
  rawContent: string,
  sources?: AIMessage["sources"],
  state?: BrainState | null,
): string {
  if (!rawContent) return "";
  let text = readableMessage({ content: rawContent, sources }, state);

  // Strip fenced code blocks and unfinished trailing fences while streaming.
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/```[\s\S]*$/g, " ");

  // Convert markdown links `[label](url)` -> `label`.
  text = text.replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, "$1");

  // Replace bare URLs with their readable domain or omit.
  text = text.replace(/https?:\/\/[^\s)]+/gi, (url) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  });

  // Strip markdown table separator rows and pipe delimiters.
  text = text
    .split("\n")
    .filter((line) => !/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line))
    .map((line) => line.replace(/\|/g, ", "))
    .join("\n");

  // Strip headings, blockquotes, list markers, emphasis, and inline code ticks.
  text = text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/[*_~`#]/g, "");

  // Turn line breaks into natural spoken pauses.
  text = text
    .replace(/([^\s.!?:;,])\n+/g, "$1. ")
    .replace(/\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  return text;
}

const MID_ABBREVIATIONS =
  /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e|No|Fig|Ch|Dept|Inc|Ltd|U\.S|U\.K)\.$/i;
const END_AMBIGUOUS_ABBREVIATIONS = /(?:^|\s)(?:etc|a\.m|p\.m)\.$/i;

/**
 * Extracts speakable sentences incrementally while a reply streams in, avoiding splits inside abbreviations,
 * decimal numbers, or incomplete markdown fences.
 */
export function extractSpeakableSentences(
  rawContent: string,
  spokenOffset: number,
  isFinal: boolean,
  sources?: AIMessage["sources"],
  state?: BrainState | null,
): { sentences: string[]; nextOffset: number } {
  const spokenText = toSpokenText(rawContent, sources, state);
  if (!spokenText || spokenOffset >= spokenText.length) {
    return { sentences: [], nextOffset: spokenOffset };
  }

  const remaining = spokenText.slice(spokenOffset);
  const sentences: string[] = [];
  let cursor = 0;

  for (let i = 0; i < remaining.length; i++) {
    const ch = remaining[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;

    // Skip decimal numbers like 3.14.
    if (ch === "." && i > 0 && /\d/.test(remaining[i - 1]) && /\d/.test(remaining[i + 1] || "")) {
      continue;
    }

    const nextChar = remaining[i + 1];
    const atBoundary = nextChar === " " || nextChar === "\t" || nextChar === "\n";
    if (!atBoundary && !(isFinal && i === remaining.length - 1)) continue;

    const candidate = remaining.slice(cursor, i + 1).trim();
    if (!candidate) continue;
    const isAtTextEnd = isFinal && i === remaining.length - 1;
    if (ch === "." && !isAtTextEnd) {
      if (MID_ABBREVIATIONS.test(candidate)) continue;
      if (END_AMBIGUOUS_ABBREVIATIONS.test(candidate)) {
        const afterWhitespace = remaining.slice(i + 1).match(/^\s*(\S)/)?.[1] || "";
        if (!afterWhitespace || !/[A-Z]/.test(afterWhitespace)) continue;
      }
    }

    if (candidate.length < 4 && !isFinal) continue;

    sentences.push(candidate);
    cursor = i + 1;
    while (cursor < remaining.length && /\s/.test(remaining[cursor])) cursor++;
  }

  if (isFinal && cursor < remaining.length) {
    const tail = remaining.slice(cursor).trim();
    if (tail) sentences.push(tail);
    cursor = remaining.length;
  }

  return { sentences, nextOffset: spokenOffset + cursor };
}

export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

const NOVELTY_VOICE_RE =
  /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|fred|good news|grandma|grandpa|jester|junior|kathy|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i;

function scoreVoice<T extends VoiceLike>(v: T): number {
  if (NOVELTY_VOICE_RE.test(v.name)) return -1000;
  let s = 0;
  const lang = (v.lang || "").toLowerCase();
  if (lang.startsWith("en-us")) s += 38;
  else if (lang.startsWith("en-gb")) s += 35;
  else if (lang.startsWith("en")) s += 24;

  // Highest quality free neural/cloud voices built into Chrome, Edge, and macOS.
  if (/\b(online|natural|neural|premium|siri)\b/i.test(v.name)) s += 65;
  else if (/\benhanced\b/i.test(v.name)) s += 55;
  if (/google us english/i.test(v.name)) s += 58;
  else if (/google uk english female/i.test(v.name)) s += 54;
  else if (/google uk english male/i.test(v.name)) s += 46;

  // Warm natural system voices (Iris persona).
  if (/\b(ava|zoe|allison|nicky|serena|aria|jenny|emma|samantha)\b/i.test(v.name)) s += 34;
  else if (/\b(karen|moira|tessa|daniel|arthur|oliver)\b/i.test(v.name)) s += 24;

  if (v.localService) s += 4;
  if (v.default) s += 2;
  return s;
}

/** Filters out robotic novelty voices and sorts natural free voices first. */
export function filterQualityVoices<T extends VoiceLike>(voices: T[]): T[] {
  const english = voices.filter(
    (v) => (v.lang || "").toLowerCase().startsWith("en") && !NOVELTY_VOICE_RE.test(v.name),
  );
  const pool = english.length ? english : voices.filter((v) => !NOVELTY_VOICE_RE.test(v.name));
  const finalPool = pool.length ? pool : voices;
  return [...finalPool].sort((a, b) => scoreVoice(b) - scoreVoice(a));
}

/** Picks the best available free natural voice, respecting any explicit user choice. */
export function pickPreferredVoice<T extends VoiceLike>(voices: T[], preferredName?: string): T | null {
  if (!voices.length) return null;
  if (preferredName) {
    const exact = voices.find((v) => v.name === preferredName);
    if (exact) return exact;
  }
  return filterQualityVoices(voices)[0] || voices[0] || null;
}

const CLAUSE_BREAK = /[,;:\u2014\u2013]\s|\s-\s/g;
/** Longest spoken line: short lines start sooner and read better as subtitles. */
const LONG_CHUNK = 140;

/** Splits a long sentence at clause breaks so each spoken piece stays short (faster to synthesize, easier to read). */
function splitLong(sentence: string): string[] {
  if (sentence.length <= LONG_CHUNK) return [sentence];
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > LONG_CHUNK) {
    let cut = -1;
    for (const m of rest.matchAll(CLAUSE_BREAK)) {
      const end = (m.index ?? 0) + m[0].length;
      if (end > LONG_CHUNK) break;
      if (end >= 40) cut = end;
    }
    if (cut < 0) {
      const space = rest.lastIndexOf(" ", LONG_CHUNK);
      cut = space > 40 ? space + 1 : rest.length;
    }
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Like extractSpeakableSentences, tuned for speaking while the reply streams: long sentences are split at clause
 * breaks, and with `eager` (nothing spoken yet) the opening clause is released as soon as it's complete, so the
 * voice starts before the first full sentence has arrived.
 */
export function extractSpeechChunks(
  rawContent: string,
  spokenOffset: number,
  isFinal: boolean,
  options: { eager?: boolean; sources?: AIMessage["sources"]; state?: BrainState | null } = {},
): { chunks: string[]; nextOffset: number } {
  const { sentences, nextOffset } = extractSpeakableSentences(rawContent, spokenOffset, isFinal, options.sources, options.state);
  if (sentences.length || isFinal || !options.eager) {
    return { chunks: sentences.flatMap(splitLong), nextOffset };
  }
  const spoken = toSpokenText(rawContent, options.sources, options.state);
  const remaining = spoken.slice(spokenOffset);
  for (const m of remaining.matchAll(CLAUSE_BREAK)) {
    const end = (m.index ?? 0) + m[0].length;
    if (end < 28) continue;
    if (end > 160) break;
    const chunk = remaining.slice(0, end).trim();
    let cursor = end;
    while (cursor < remaining.length && /\s/.test(remaining[cursor])) cursor++;
    return { chunks: [chunk], nextOffset: spokenOffset + cursor };
  }
  return { chunks: [], nextOffset: spokenOffset };
}

export interface CaptionWord {
  text: string;
  /** When the word should appear, in ms from the start of its line's audio. */
  at: number;
}

/**
 * Spreads a line's words over its audio duration, weighting by length and by the pause after punctuation, so
 * subtitles reveal word by word roughly in step with the voice.
 */
export function captionWordTimings(text: string, durationMs: number): CaptionWord[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const weights = words.map((w) => {
    let weight = w.replace(/[^\p{L}\p{N}]/gu, "").length + 2.2;
    if (/[.!?]["')\]]*$/.test(w)) weight += 5;
    else if (/[,;:\u2014\u2013]["')\]]*$/.test(w)) weight += 3;
    return weight;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  // Audio models leave a little silence at the end; leave it out, and finish revealing a little before the voice
  // does, so the words read slightly ahead of what's heard instead of trailing it.
  const span = Math.max(0, (durationMs - 220) * 0.82);
  let acc = 0;
  return words.map((word, i) => {
    const at = Math.max(0, Math.round((acc / total) * span) - 120);
    acc += weights[i];
    return { text: word, at };
  });
}

export { IRIS_VOICE_CHANNEL_NOTE, VOICE_EXCLUDED_TOOLS } from "./voiceChannel";
