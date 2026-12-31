// Voice mode with a pretend microphone, speech recognizer and voice. Synthetic data only; nothing is recorded or sent.
// ?hold keeps listening instead of sending after the sentence. ?light uses the light theme. ?mute answers in text.
const params = new URLSearchParams(location.search);
if (params.has("light")) document.documentElement.classList.remove("dark");
if (params.has("phone")) document.documentElement.classList.add("is-phone");
localStorage.setItem("synapse.iris.voicePrefs", JSON.stringify({ engine: "browser", voiceModel: "", bargeIn: false, handsFreeLoop: false, voiceMode: params.has("mute") ? "off" : "always" }));

const SENTENCE = "What do I have due this week and what should I start with tonight".split(" ");
/** A tone that swells and fades like syllables, in place of a microphone. */
const pretendMic = async () => {
  const ctx = new AudioContext(), tone = ctx.createOscillator(), loud = ctx.createGain(), out = ctx.createMediaStreamDestination();
  tone.type = "sawtooth"; tone.frequency.value = 170; loud.gain.value = 0;
  tone.connect(loud).connect(out); tone.start();
  void ctx.resume();
  for (let i = 0; i < 400; i++) loud.gain.linearRampToValueAtTime(i % 9 > 6 ? 0.01 : i % 2 ? 0.5 + 0.4 * Math.sin(i) ** 2 : 0.06, ctx.currentTime + 0.13 * (i + 1));
  return out.stream;
};
Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: pretendMic, enumerateDevices: async () => [] } });

class PretendRecognition {
  onstart?: () => void; onresult?: (e: unknown) => void; onend?: () => void; onerror?: (e: unknown) => void;
  private timer = 0; private said = 0;
  start() {
    this.onstart?.();
    this.timer = window.setInterval(() => {
      this.said = Math.min(this.said + 1, SENTENCE.length);
      const done = this.said === SENTENCE.length && !params.has("hold");
      const result = Object.assign([{ transcript: SENTENCE.slice(0, this.said).join(" "), confidence: 1 }], { isFinal: done });
      this.onresult?.({ resultIndex: 0, results: [result] });
      if (done) this.stop();
    }, 260);
  }
  stop() { window.clearInterval(this.timer); window.setTimeout(() => this.onend?.(), 30); }
  abort() { this.stop(); }
}
Object.assign(window, { SpeechRecognition: PretendRecognition, webkitSpeechRecognition: PretendRecognition });

const REPLY = "You have three things due this week. The presentation is due Thursday and nothing is started, so begin there tonight. The problem set can wait until Friday morning.";
window.fetch = async () => {
  await new Promise((r) => setTimeout(r, 2500));
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({ async start(controller) {
    for (const word of REPLY.split(/(?<= )/)) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: word } }] })}\n\n`));
      await new Promise((r) => setTimeout(r, 30));
    }
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
    controller.close();
  } }), { headers: { "content-type": "text/event-stream" } });
};

const [{ default: React, useState }, { createRoot }, { IrisVoiceOverlay }, { useBrainConversation }] = await Promise.all([
  import("react"), import("react-dom/client"), import("../../src/components/IrisVoiceOverlay"), import("../../src/hooks/useBrainConversation"),
]);
await import("../../src/index.css"); await import("../../src/redesign.css"); await import("../../src/iris-shell.css"); await import("../../src/mobile.css");

function Fixture() {
  const [state, setState] = useState<any>({ userId: "voice-fixture", tasks: [], events: [], habits: [], journalEntries: [], knowledgeItems: [], sections: [], subsections: {}, chatHistory: [], conversations: [], selectedModel: "fixture/model", openRouterKey: "fixture-only", theme: "dark" });
  const [open, setOpen] = useState(true);
  const conversation = useBrainConversation(state, setState, () => {});
  return <div className="synapse-app" style={{ height: "100dvh" }}>
    <button type="button" onClick={() => setOpen(true)}>Open voice</button>
    <IrisVoiceOverlay isOpen={open} onClose={() => setOpen(false)} onOpenFullChat={() => {}} conversation={conversation} state={state} messages={conversation.messages || state.chatHistory} />
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
