import { AIMessage, BrainState } from "../types";
import { readableMessage } from "./chatPresentation";

export type IrisVoiceMode = "always" | "mic" | "off";

export interface IrisVoicePrefs {
  voiceMode: IrisVoiceMode;
  voiceName: string;
  rate: number;
  autoSendSilence: boolean;
  silenceMs: number;
  handsFreeLoop: boolean;
}

const PREFS_KEY = "synapse.iris.voicePrefs";

export const DEFAULT_IRIS_VOICE_PREFS: IrisVoicePrefs = {
  voiceMode: "always",
  voiceName: "",
  rate: 1.02,
  autoSendSilence: true,
  silenceMs: 1250,
  handsFreeLoop: true,
};

const VALID_MODES = new Set<IrisVoiceMode>(["always", "mic", "off"]);

export function clampSpeechRate(rate: unknown): number {
  const n = typeof rate === "number" ? rate : Number(rate);
  if (!Number.isFinite(n)) return DEFAULT_IRIS_VOICE_PREFS.rate;
  return Math.min(1.6, Math.max(0.75, Math.round(n * 20) / 20));
}

export function clampSilenceMs(ms: unknown): number {
  const n = typeof ms === "number" ? ms : Number(ms);
  if (!Number.isFinite(n)) return DEFAULT_IRIS_VOICE_PREFS.silenceMs;
  return Math.min(3000, Math.max(800, Math.round(n / 100) * 100));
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
      voiceName: typeof parsed.voiceName === "string" ? parsed.voiceName : "",
      rate: clampSpeechRate(parsed.rate),
      autoSendSilence:
        typeof parsed.autoSendSilence === "boolean"
          ? parsed.autoSendSilence
          : DEFAULT_IRIS_VOICE_PREFS.autoSendSilence,
      silenceMs: clampSilenceMs(parsed.silenceMs),
      handsFreeLoop:
        typeof parsed.handsFreeLoop === "boolean"
          ? parsed.handsFreeLoop
          : DEFAULT_IRIS_VOICE_PREFS.handsFreeLoop,
    };
  } catch {
    return { ...DEFAULT_IRIS_VOICE_PREFS };
  }
}

export function saveIrisVoicePrefs(prefs: IrisVoicePrefs): IrisVoicePrefs {
  const normalized: IrisVoicePrefs = {
    voiceMode: VALID_MODES.has(prefs.voiceMode) ? prefs.voiceMode : "always",
    voiceName: prefs.voiceName || "",
    rate: clampSpeechRate(prefs.rate),
    autoSendSilence: Boolean(prefs.autoSendSilence),
    silenceMs: clampSilenceMs(prefs.silenceMs),
    handsFreeLoop: Boolean(prefs.handsFreeLoop),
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

/**
 * Channel guidance for Iris Voice Mode: keeps replies crisp, warm, and immediately speakable
 * without losing any agentic capability over the user's second brain.
 */
export const IRIS_VOICE_CHANNEL_NOTE = `## Live Voice Mode (Iris)
The user is talking to you directly in Iris Voice Mode.
- Reply like a real, warm, sharp voice assistant: keep answers concise and natural (usually 1 to 3 crisp sentences), lead with the answer or what you changed, and skip long bullet lists, headers, or markdown tables unless the user explicitly asks for detail.
- You still have full access to the user's tasks, notes, journal, calendar, courses, and tools—execute what they ask and confirm concisely.`;
