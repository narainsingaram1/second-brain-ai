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
const { IrisVoiceOverlay } = await server.ssrLoadModule("/src/components/IrisVoiceOverlay.tsx");
const { TopHeader } = await server.ssrLoadModule("/src/components/TopHeader.tsx");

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
