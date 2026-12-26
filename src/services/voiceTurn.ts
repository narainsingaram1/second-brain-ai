import type { AgentOptions } from "./agentDispatcher";
import type { HeardAudio } from "../hooks/useIrisVoice";
import type { IrisVoicePrefs } from "../utils/irisVoice";
import { DEFAULT_PROVIDER_BASE, isGeminiProvider, providerBase } from "./providerTransport";
import { getGroqKey, getGroqModel, GROQ_BASE, GROQ_VOICE_MODEL, recordGroqResult } from "./groq";

/**
 * Whether the model answering a voice turn hears audio (Gemini, directly through Google AI Studio or through
 * OpenRouter), so the user's recording goes with the transcript. A Groq voice brain only reads text.
 */
export function answerHearsAudio(prefs: IrisVoicePrefs | undefined, selectedModel = ""): boolean {
  if (!prefs) return false;
  if (prefs.voiceModel === GROQ_VOICE_MODEL && getGroqKey()) return false;
  const base = providerBase();
  if (isGeminiProvider(base)) return true;
  const model = prefs.voiceModel && prefs.voiceModel !== GROQ_VOICE_MODEL && base === DEFAULT_PROVIDER_BASE ? prefs.voiceModel : selectedModel;
  return base === DEFAULT_PROVIDER_BASE && /^google\/gemini/.test(model);
}

/**
 * How to run a turn the user spoke, or one answered out loud. Spoken replies use a fast model: Groq on the user's own
 * key (falling back to the chat model), or an OpenRouter model only with OpenRouter, since another provider's model
 * names may differ.
 */
export function voiceTurnOptions(prefs: IrisVoicePrefs, willSpeak: boolean, audio?: HeardAudio): AgentOptions {
  const groqKey = willSpeak && prefs.voiceModel === GROQ_VOICE_MODEL ? getGroqKey() : "";
  const model = willSpeak && !groqKey && prefs.voiceModel !== GROQ_VOICE_MODEL && providerBase() === DEFAULT_PROVIDER_BASE ? prefs.voiceModel : "";
  return {
    ...(willSpeak ? { voice: true } : {}),
    ...(audio && !groqKey ? { audio } : {}),
    ...(model ? { model } : {}),
    ...(groqKey ? { chatProvider: { base: GROQ_BASE, key: groqKey, model: getGroqModel(), lean: true, label: "Groq", onResult: recordGroqResult } } : {}),
  };
}
