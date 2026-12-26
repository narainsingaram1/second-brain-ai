import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const server = await createServer({
  cacheDir: "/tmp/synapse-iris-voice-test-cache",
  configFile: false,
  plugins: [react()],
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
});
after(() => server.close());

const {
  toSpokenText,
  extractSpeakableSentences,
  extractSpeechChunks,
  captionWordTimings,
  IRIS_VOICE_CHANNEL_NOTE,
  filterQualityVoices,
  pickPreferredVoice,
  loadIrisVoicePrefs,
  saveIrisVoicePrefs,
  DEFAULT_IRIS_VOICE_PREFS,
} = await server.ssrLoadModule("/src/utils/irisVoice.ts");
const { IrisOrb } = await server.ssrLoadModule("/src/components/IrisOrb.tsx");
const { IrisDock } = await server.ssrLoadModule("/src/components/iris/IrisDock.tsx");
const { IrisVoiceOverlay } = await server.ssrLoadModule("/src/components/IrisVoiceOverlay.tsx");
const { TopHeader } = await server.ssrLoadModule("/src/components/TopHeader.tsx");
const { transcriptionVocabulary, isPhantomTranscript } = await server.ssrLoadModule("/src/services/groq.ts");

const state = {
  tasks: [
    {
      id: "t-1",
      title: "Submit physics lab",
      dueDate: "2099-01-01",
      status: "not_started",
      completed: false,
      priority: "high",
      section: "Academic",
    },
  ],
  habits: [
    {
      id: "h-1",
      name: "Morning run",
      frequency: "daily",
      streak: 4,
      history: {},
    },
  ],
  journalEntries: [],
  knowledgeItems: [],
  events: [{ id: "e-1", title: "Lab Review", kind: "meeting", date: "2099-01-01" }],
  chatHistory: [],
  conversations: [],
  sections: ["Academic"],
  subsections: {},
  trackerItems: [],
  openRouterKey: "",
  selectedModel: "anthropic/claude-sonnet-5.5",
  theme: "dark",
};

test("toSpokenText resolves record citations and strips markdown and cards", () => {
  const raw = [
    "### Today",
    "Finish **[task:t-1]** before [Canvas](https://canvas.example.edu/123).",
    "",
    "```iris-ui",
    '{"type":"records","items":[{"ref":"task:t-1"}]}',
    "```",
  ].join("\n");

  const spoken = toSpokenText(raw, [], state);
  assert.match(spoken, /Today\./);
  assert.match(spoken, /Submit physics lab/);
  assert.match(spoken, /Canvas/);
  assert.doesNotMatch(spoken, /\*\*|###|```|t-1|iris-ui/);
});

test("extractSpeakableSentences streams complete sentences cleanly", () => {
  const partial = "Dr. Patel moved the meeting to 2:30 p.m. Your grade is 94.5% so far. Checking";
  const step1 = extractSpeakableSentences(partial, 0, false);
  assert.deepEqual(step1.sentences, [
    "Dr. Patel moved the meeting to 2:30 p.m.",
    "Your grade is 94.5% so far.",
  ]);
  const step2 = extractSpeakableSentences(`${partial} the rest now.`, step1.nextOffset, true);
  assert.deepEqual(step2.sentences, ["Checking the rest now."]);
});

test("extractSpeechChunks starts speaking at the first clause and splits long sentences", () => {
  // Too short to release on a comma alone; nothing until a clause of reasonable length is done.
  assert.deepEqual(extractSpeechChunks("Okay, so", 0, false, { eager: true }).chunks, []);
  const clause = extractSpeechChunks("Your afternoon is pretty packed today, so let's start with the lab", 0, false, { eager: true });
  assert.deepEqual(clause.chunks, ["Your afternoon is pretty packed today,"]);
  // Not eager once something was spoken: only whole sentences.
  const later = extractSpeechChunks("Your afternoon is pretty packed today, so let's start with the lab", 10, false, {});
  assert.deepEqual(later.chunks, []);

  const long = `${"You have a lot going on this week, ".repeat(9)}and that is fine.`;
  const parts = extractSpeechChunks(long, 0, true).chunks;
  assert.ok(parts.length > 1, "long sentence split");
  assert.ok(parts.every((p) => p.length <= 220), "each part is short");
  assert.equal(parts.join(" ").replace(/\s+/g, " "), long.trim().replace(/\s+/g, " "));
});

test("captionWordTimings spreads words across the audio, pausing at punctuation", () => {
  const words = captionWordTimings("Done. I moved your lab to Friday.", 2400);
  assert.deepEqual(words.map((w) => w.text), ["Done.", "I", "moved", "your", "lab", "to", "Friday."]);
  assert.equal(words[0].at, 0);
  for (let i = 1; i < words.length; i++) assert.ok(words[i].at >= words[i - 1].at, "in order");
  assert.ok(words[words.length - 1].at < 2400, "last word appears before the audio ends");
  // The pause after "Done." pushes "I" later than a plain short word would be.
  assert.ok(words[1].at - words[0].at > words[3].at - words[2].at - 1);
  assert.deepEqual(captionWordTimings("   ", 1000), []);
});

test("voice guidance asks for plain spoken replies with a quick first sentence", () => {
  assert.match(IRIS_VOICE_CHANNEL_NOTE, /No markdown/);
  assert.match(IRIS_VOICE_CHANNEL_NOTE, /short first sentence/);
  assert.match(IRIS_VOICE_CHANNEL_NOTE, /two thirty PM/);
});

test("filterQualityVoices removes robotic novelty voices and prioritizes free natural voices", () => {
  const voices = [
    { name: "Zarvox", lang: "en-US", localService: true, default: false },
    { name: "Albert", lang: "en-US", localService: true, default: true },
    { name: "Fred", lang: "en-US", localService: true, default: false },
    { name: "Samantha", lang: "en-US", localService: true, default: false },
    { name: "Google US English", lang: "en-US", localService: false, default: false },
    { name: "Microsoft Ava Online (Natural)", lang: "en-US", localService: false, default: false },
  ];
  const filtered = filterQualityVoices(voices);
  assert.deepEqual(
    filtered.map((v) => v.name),
    ["Microsoft Ava Online (Natural)", "Google US English", "Samantha"],
  );
  assert.equal(pickPreferredVoice(voices)?.name, "Microsoft Ava Online (Natural)");
  assert.equal(pickPreferredVoice(voices, "Samantha")?.name, "Samantha");
});

test("Iris voice preferences default to hands-free voice-first mode and normalize bounds", () => {
  const prev = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };
  try {
    const defaults = loadIrisVoicePrefs();
    assert.deepEqual(defaults, DEFAULT_IRIS_VOICE_PREFS);
    assert.equal(defaults.voiceMode, "always");
    assert.equal(defaults.handsFreeLoop, true);

    saveIrisVoicePrefs({
      voiceMode: "mic",
      voiceName: "Google US English",
      rate: 3.5,
      autoSendSilence: true,
      silenceMs: 9999,
      handsFreeLoop: false,
    });
    const loaded = loadIrisVoicePrefs();
    assert.equal(loaded.voiceMode, "mic");
    assert.equal(loaded.voiceName, "Google US English");
    assert.equal(loaded.rate, 1.6);
    assert.equal(loaded.silenceMs, 3000);
    assert.equal(loaded.handsFreeLoop, false);
    assert.equal(loaded.engine, "neural", "missing engine falls back to the natural voice");
    assert.equal(loaded.neuralVoice, "af_heart");

    saveIrisVoicePrefs({ ...loaded, engine: "browser", neuralVoice: "not-a-voice", voiceModel: "" });
    const again = loadIrisVoicePrefs();
    assert.equal(again.engine, "browser");
    assert.equal(again.neuralVoice, "af_heart");
    assert.equal(again.voiceModel, "", "empty voice model means the chat model");
    assert.ok(DEFAULT_IRIS_VOICE_PREFS.voiceModel.endsWith(":free"), "voice defaults to a free model");
  } finally {
    globalThis.localStorage = prev;
  }
});

test("IrisOrb renders a particle canvas with an accessible listening control", () => {
  const html = renderToStaticMarkup(
    React.createElement(IrisOrb, {
      phase: "listening",
      level: 0.4,
      onClick() {},
      label: "Send recording",
    }),
  );
  assert.match(html, /aria-label="Send recording"/);
  assert.match(html, /data-phase="listening"/);
  assert.match(html, /<canvas aria-hidden="true"/);
});

test("Iris has a distinct face for each state", async () => {
  const { MOODS } = await server.ssrLoadModule("/src/components/IrisOrb.tsx");
  const keys = Object.keys(MOODS);
  assert.deepEqual(keys.sort(), ["idle", "listening", "speaking", "thinking", "transcribing", "waiting", "working"]);
  const signature = (m) => JSON.stringify(m);
  assert.equal(new Set(keys.map((k) => signature(MOODS[k]))).size, keys.length, "no two states look the same");
  assert.ok(MOODS.idle.smile > 0.4, "idle smiles");
  assert.ok(MOODS.listening.open > MOODS.idle.open, "listening is wide-eyed");
  assert.ok(MOODS.working.open < MOODS.idle.open, "working is focused");
  assert.ok(MOODS.thinking.wink < 1, "thinking squints one eye");
});

test("IrisVoiceOverlay renders pure voice-first stage without chat clutter", () => {
  const conversation = {
    busy: false,
    progress: "",
    activity: [],
    draft: null,
    run: async () => ({}),
    stop() {},
    startNew() {},
    resume() {},
    decideApproval: async () => {},
    addCardTasks: async () => {},
    setCardState() {},
    changeFromCard: async () => {},
  };

  const html = renderToStaticMarkup(
    React.createElement(IrisVoiceOverlay, {
      isOpen: true,
      onClose: () => {},
      onOpenFullChat: () => {},
      conversation,
      state,
      messages: [],
    }),
  );
  assert.match(html, /Iris/);
  assert.match(html, /class="iris-voice-orb"/);
  assert.match(html, /aria-label="Back to chat"/);
  assert.match(html, /iris-control-row/);
  assert.doesNotMatch(html, /Suggested commands|chat-transcript|chat-user-bubble/);
});

test("IrisDock rests as an orb on other pages and stays away from the chat", () => {
  const conversation = { busy: false, run: async () => ({}), stop() {}, startNew() {}, resume() {}, messages: [{ id: "m1", role: "user", content: "From another chat", timestamp: "" }], openId: "c1" };
  const dock = visible => renderToStaticMarkup(React.createElement(IrisDock, {
    conversation, state, visible, open: false, onOpenChange() {}, viewing: { page: "tasks" }, onOpenChat() {}, onSaveNote() {},
  }));
  const html = dock(true);
  assert.match(html, /aria-label="Ask Iris"[^>]*class="iris-voice-orb"/);
  assert.match(html, /<section[^>]*role="dialog"[^>]*hidden=""/);
  assert.match(html, /aria-label="Message Iris"/);
  assert.doesNotMatch(html, /From another chat/, "the panel has its own conversation");
  assert.match(dock(false), /<div class="iris-dock"[^>]*hidden=""/);
});

test("TopHeader exposes Voice and its Cmd+K shortcut", () => {
  const html = renderToStaticMarkup(
    React.createElement(TopHeader, {
      activeTab: "home",
      theme: "dark",
      onToggleTheme: () => {},
      onOpenVoice: () => {},
      onOpenAuth: () => {},
      onOpenNotifications: () => {},
    }),
  );
  assert.match(html, /aria-label="Talk to Iris"/);
  assert.match(html, />Voice<\/span>/);
  assert.match(html, /aria-keyshortcuts="Meta\+K Control\+K"/);
  assert.doesNotMatch(html, /<kbd|>Chat<\//);
});

test("speakable says dates, times and shorthand the way people talk", async () => {
  const { speakable } = await server.ssrLoadModule("/src/utils/speakable.ts");
  const now = new Date("2026-12-01T12:00:00");
  assert.equal(
    speakable("Tuesday, Dec 1: Events today (2): 2:00 PM – 2:45 PM: Esri SDE Intern Interview with Krishaan & David (Hub Discovery).", now),
    "Tuesday, December first, Events today, 2 PM to 2:45 PM, Esri SDE Intern Interview with Krishaan and David, Hub Discovery.",
  );
  assert.equal(speakable("Your exam is on 2026-12-05 at 14:30.", now), "Your exam is on December fifth at 2:30 PM.");
  assert.equal(speakable("Tue, Dec 8 from 9am-11am w/ the team, approx. 2 hrs.", now),
    "Tuesday, December eighth from 9 AM to 11 AM with the team, about 2 hours.");
  assert.equal(speakable("Lunch at 12:00 PM, then gym Mon-Fri.", now), "Lunch at noon, then gym Monday to Friday.");
  assert.equal(speakable("Office hours are 1 Dec at 4pm.", now), "Office hours are December first at 4 PM.");
  assert.equal(speakable("You're 40% done, e.g. the lab.", now), "You're 40 percent done, for example, the lab.");
  assert.equal(speakable("Plain sentences stay as they are.", now), "Plain sentences stay as they are.");
  assert.equal(speakable("It's due Dec/2.", now), "It's due December second.");
  assert.equal(speakable("The essay is due on 12/2.", now), "The essay is due on December second.");
  assert.equal(speakable("Trip from 12/2 to 12/5, back 1/3/2027.", now),
    "Trip from December second to December fifth, back January third, 2027.");
  assert.equal(speakable("Tue, 12/8 at 3pm.", now), "Tuesday, December eighth at 3 PM.");
  assert.equal(speakable("You've done 3/5 tasks.", now), "You've done 3 of 5 tasks.");
  assert.ok(!speakable("Notes/ideas and a/b test", now).includes("/"));
});

test("voice preferences move the old slow pause to the quicker default and keep barge-in on", () => {
  const prev = globalThis.localStorage;
  const store = new Map([["synapse.iris.voicePrefs", JSON.stringify({ silenceMs: 1250 })]]);
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  try {
    const prefs = loadIrisVoicePrefs();
    assert.equal(prefs.silenceMs, DEFAULT_IRIS_VOICE_PREFS.silenceMs);
    assert.ok(prefs.silenceMs < 1000);
    assert.equal(prefs.bargeIn, true);
    saveIrisVoicePrefs({ ...prefs, bargeIn: false, silenceMs: 1500 });
    assert.equal(loadIrisVoicePrefs().bargeIn, false);
    assert.equal(loadIrisVoicePrefs().silenceMs, 1500, "a pause the user chose is kept");
  } finally {
    globalThis.localStorage = prev;
  }
});

test("Groq helpers keep chat models, best first, and recognize keys", async () => {
  const groq = await server.ssrLoadModule("/src/services/groq.ts");
  const sorted = groq.sortGroqModels(["whisper-large-v3", "qwen/qwen3-32b", "llama-3.3-70b-versatile", "zeta-model",
    "meta-llama/llama-4-scout-17b-16e-instruct", "playai-tts", "meta-llama/llama-guard-4-12b", "llama-3.3-70b-versatile"]);
  assert.deepEqual(sorted, ["meta-llama/llama-4-scout-17b-16e-instruct", "llama-3.3-70b-versatile", "qwen/qwen3-32b", "zeta-model"]);
  assert.equal(groq.chooseGroqModel(sorted, "qwen/qwen3-32b"), "qwen/qwen3-32b", "a saved choice is kept");
  assert.equal(groq.chooseGroqModel(sorted, "retired-model"), sorted[0], "a retired choice moves to the best available");
  assert.equal(groq.looksLikeGroqKey("gsk_" + "a".repeat(40)), true);
  assert.equal(groq.looksLikeGroqKey("sk-or-v1-abc"), false);
  const { VOICE_MODELS } = await server.ssrLoadModule("/src/utils/irisVoice.ts");
  assert.ok(VOICE_MODELS.some((m) => m.id === "groq"));
});

test("Groq failures are explained in plain words", async () => {
  const { describeProviderFailure } = await server.ssrLoadModule("/src/utils/voiceChannel.ts");
  const err = (status, message) => Object.assign(new Error(message), { status });
  assert.match(describeProviderFailure(err(429, "Rate limit reached for model `x` on tokens per minute (TPM): Limit 12000. Please try again in 2.5s.")), /per-minute limit.*2\.5s/);
  assert.match(describeProviderFailure(err(429, "Rate limit reached on tokens per day (TPD)")), /daily limit/);
  assert.match(describeProviderFailure(err(413, "Request too large")), /too big/);
  assert.match(describeProviderFailure(err(401, "Invalid API Key")), /key was rejected/);
  assert.match(describeProviderFailure(err(400, "The model `x` has been decommissioned")), /isn't available/);
  assert.match(describeProviderFailure(new TypeError("Failed to fetch")), /couldn't be reached/);
});

test("Whisper hears the user's own names, and silence phantoms are ignored", () => {
  const vocab = transcriptionVocabulary({
    tasks: [{ title: "Apply to TASL Lab research", status: "todo" }, { title: "Done thing", status: "completed" }],
    study: { courses: [{ code: "CS 1332", name: "Data Structures" }] },
    habits: [{ name: "Run" }],
  });
  assert.match(vocab, /TASL Lab/);
  assert.match(vocab, /CS 1332/);
  assert.doesNotMatch(vocab, /Done thing/);
  assert.ok(transcriptionVocabulary({ tasks: Array.from({ length: 40 }, (_, i) => ({ title: `Task number ${i} with a longer name` })) }).length < 700);
  assert.equal(transcriptionVocabulary(null), "");
  assert.ok(isPhantomTranscript("Thank you."));
  assert.ok(isPhantomTranscript("  "));
  assert.ok(!isPhantomTranscript("Move the TASL application to today"));
});
