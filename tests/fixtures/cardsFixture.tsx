// Cards the assistant composes, with made-up records: http://127.0.0.1:1423/tests/fixtures/cards.html
// ?dark, ?only=dashboard shows one, ?write types the card out as if it were streaming.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ConversationMessage } from "../../src/components/ConversationMessage";
import type { IrisCardState } from "../../src/types";
import { cardState, SAMPLES } from "./cardSamples";
import "../../src/chat.css";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/academic.css";
import "../../src/iris-shell.css";
import "../../src/iris-pages.css";
import "../../src/mobile.css";

const params = new URLSearchParams(location.search), only = params.get("only");
document.documentElement.classList.toggle("dark", params.has("dark"));
// ?still shows cards without their entrance animations, for screenshots.
if (params.has("still")) document.head.append(Object.assign(document.createElement("style"), { textContent: "*,*::before,*::after{animation:none!important;transition:none!important}" }));
const sent: string[] = [];
(window as unknown as { __sent: string[] }).__sent = sent;
function Card({ name, spec }: { name: string; spec: unknown }) {
  const whole = `Here is ${name}.\n\n\`\`\`iris-ui\n${JSON.stringify(spec)}`, writing = params.has("write");
  const [length, setLength] = useState(writing ? 20 : whole.length), [saved, setSaved] = useState<Record<number, IrisCardState>>({});
  useEffect(() => { if (length >= whole.length) return; const t = setTimeout(() => setLength(length + 24), 40); return () => clearTimeout(t); }, [length, whole.length]);
  const done = length >= whole.length;
  return <ConversationMessage message={{ id: name, role: "assistant", timestamp: "", content: done ? `${whole}\n\`\`\`` : whole.slice(0, length), cardState: saved }} state={cardState} streaming={!done} onFollowUp={text => sent.push(text)}
    cards={{ busy: false, addTasks: async () => {}, change: async () => {}, setState: (_, block, next) => setSaved(had => ({ ...had, [block]: next })) }} />;
}
createRoot(document.getElementById("root")!).render(<div className="synapse-app" style={{ minHeight: "100vh", background: "var(--workspace-canvas)" }}><main className="chat-workspace" style={{ display: "block", height: "auto", overflow: "visible", maxWidth: 780, margin: "0 auto", padding: "20px 16px" }}>
  {Object.entries(SAMPLES).filter(([name]) => !only || name === only).map(([name, spec]) => <Card key={name} name={name} spec={spec} />)}
</main></div>);
