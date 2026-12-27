// Manual browser fixture for files: a synthetic model streams create_file calls. No storage reads, no provider requests.
// Say "document", "sheet", "slides", "page", "code" or "chart" in the chat. ?files shows the Files page, ?dark and ?phone the other looks.
// Serve it with: VITE_AUTH_PROVIDER=local npx vite --port 1451
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/chat.css";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/iris-shell.css";
import "../../src/iris-pages.css";
import "../../src/mobile.css";
import { ChatWorkspace } from "../../src/components/ChatWorkspace";
import { FilesView } from "../../src/components/studio/FilesView";
import { useBrainConversation } from "../../src/hooks/useBrainConversation";
import { buildExport } from "../../src/services/fileExport";
import { runPython } from "../../src/services/codeSandbox";
import { currentStudioFile, openStudioFile } from "../../src/utils/studioPanel";
import type { BrainState, StudioFile } from "../../src/types";
import { SAMPLES } from "./studioSamples";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const stream = (parts: unknown[], delay: number) => {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({ async start(controller) {
    for (const part of parts) { controller.enqueue(encoder.encode(`data: ${JSON.stringify(part)}\n\n`)); await wait(delay); }
    controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close();
  } }), { headers: { "content-type": "text/event-stream" } });
};
const requests: unknown[] = [];
const realFetch = window.fetch;
window.fetch = async (url, init) => {
  if (!/openrouter|\/api\//.test(String(url))) return realFetch(url, init);
  await wait(150);
  const request = JSON.parse(String((init as RequestInit | undefined)?.body || "{}"));
  requests.push(request);
  if (request.tool_choice?.function?.name) return Response.json({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }] });
  const users = (request.messages || []).filter((m: { role: string }) => m.role === "user"), last = users[users.length - 1]?.content;
  const text = (typeof last === "string" ? last : (last || []).map((p: { text?: string }) => p.text || "").join("\n")).toLowerCase();
  const answered = request.messages?.[request.messages.length - 1]?.role === "tool", said = text.split("\n").pop()!;
  const picture = answered ? /!\[[^\]]*\]\(synapse-img:[^)]+\)/.exec(String(request.messages[request.messages.length - 1].content))?.[0] : "";
  if (picture) return stream([{ choices: [{ delta: { content: `Here is the wave.\n\n${picture}\n\nIts mean is close to zero.` } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }], 30);
  if (answered) return stream("Done. Check the figures in the second section before you send it.".split(/(?<= )/).map(w => ({ choices: [{ delta: { content: w } }] })).concat([{ choices: [{ delta: {}, finish_reason: "stop" }] } as never]), 20);
  const kind = Object.keys(SAMPLES).find(k => new RegExp(`\\b${k}\\b`).test(said)) as keyof typeof SAMPLES | undefined;
  if (said.includes("run python")) return stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "run", function: { name: "run_code", arguments: JSON.stringify({ purpose: "Plot a sine wave", code: "import numpy as np, matplotlib.pyplot as plt\nx=np.linspace(0,6,100)\nplt.plot(x,np.sin(x))\nplt.savefig('sine.png')\nopen('table.csv','w').write('x,y\\n1,2\\n')\nprint('mean', np.sin(x).mean())" }) } }] }, finish_reason: "tool_calls" }] }], 10);
  if (!kind) return stream([{ choices: [{ delta: { content: "Here is the trend.\n\n```chart\ntype: line\ntitle: Hours studied\nunit: h\nWeek,CS 2110,Math\nSep 1,6,4\nSep 8,8,5\nSep 15,5,7\n```\n" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }], 30);
  const args = JSON.stringify(SAMPLES[kind]), parts: unknown[] = [{ choices: [{ delta: { tool_calls: [{ index: 0, id: `make-${kind}`, function: { name: "create_file", arguments: "" } }] } }] }];
  for (let i = 0; i < args.length; i += 60) parts.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + 60) } }] } }] });
  return stream([...parts, { choices: [{ delta: {}, finish_reason: "tool_calls" }] }], Number(params.get("pace") || 25));
};
const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("is-phone", params.has("phone"));
document.documentElement.classList.toggle("dark", params.has("dark"));
const now = new Date().toISOString();
const samples: StudioFile[] = Object.entries(SAMPLES).map(([k, s]) => ({ id: `sample-${k}`, createdAt: now, updatedAt: now, updatedBy: "iris", ...s } as StudioFile));
function Fixture() {
  const [state, setState] = useState<BrainState | null>({ userId: "files-fixture", tasks: [], events: [], habits: [], journalEntries: [], knowledgeItems: [], sections: ["Academic"], subsections: { Academic: ["General"] }, chatHistory: [], conversations: [], selectedModel: "openai/gpt-4o", openRouterKey: "fixture-key", theme: params.has("dark") ? "dark" : "light", studioFiles: params.has("files") || params.has("open") ? samples : [] } as unknown as BrainState);
  const [fileId, setFileId] = useState<string | null>(params.get("files") || null);
  const conversation = useBrainConversation(state, setState, () => {}, () => { const file = currentStudioFile(); return file ? { page: "files", fileId: file } : undefined; });
  Object.assign(window, { __studio: { state, requests, buildExport, runPython, openStudioFile, conversation } });
  const change = (update: (s: BrainState) => BrainState) => setState(s => s && update(s));
  if (!state) return null;
  return <div className="synapse-app h-[var(--app-viewport-height,100dvh)] overflow-hidden flex">
    <main className={`workspace-main flex-1 min-h-0 w-full ${params.has("files") ? "overflow-y-auto" : "flex flex-col overflow-hidden"}`}>
      {params.has("files") ? <div className="workspace-page page-files w-full mx-auto space-y-6"><FilesView state={state} fileId={fileId} onOpen={setFileId} onChange={change} onSend={() => {}} /></div>
        : <ChatWorkspace conversation={conversation} state={state} messages={conversation.messages || state.chatHistory} voiceOpen={false} onOpenVoice={() => {}} onSaveNote={() => {}} onOpenSettings={() => {}} onChange={change} />}
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
window.addEventListener("synapse-navigate-to-record", event => { const d = (event as CustomEvent).detail; if (d?.type === "file") openStudioFile(d.id); });
if (params.get("open")) openStudioFile(`sample-${params.get("open")}`);
// ?print=document or ?print=slides lays the file out for the print window and stops there, for a headless browser's --print-to-pdf.
if (params.get("print")) { window.print = () => {}; void import("../../src/components/studio/printFile").then(m => m.printFile(samples.find(s => s.kind === params.get("print"))!)); }
