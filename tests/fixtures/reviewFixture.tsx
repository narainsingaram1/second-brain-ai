// Manual QA surface for "Learn this" on notes and the daily review on Home: synthetic data, no provider requests.
// Add ?fail to make drafting fail, ?note to start on the note, ?dark for dark mode.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatWorkspace } from "../../src/components/ChatWorkspace";
import { NoteEditor } from "../../src/components/NoteEditor";
import type { BrainConversation } from "../../src/hooks/useBrainConversation";
import type { BrainState } from "../../src/types";
import { getLocalDateString } from "../../src/utils/habitStreaks";
import { newCard } from "../../src/utils/study";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/chat.css";
import "../../src/iris-shell.css";
import "../../src/academic.css";
import "../../src/workspaces.css";
import "../../src/forms.css";
import "../../src/mobile.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.has("dark"));
window.fetch = async () => {
  await new Promise((r) => setTimeout(r, 900));
  if (params.has("fail")) return Response.json({ error: { message: "The provider is rate limiting requests. Try again in a minute." } }, { status: 429 });
  return Response.json({ choices: [{ message: { content: JSON.stringify({ cards: [
    { front: "Why does self-attention divide its scores by $\\sqrt{d_k}$?", back: "Large dot products push softmax into regions with tiny gradients. Scaling keeps the variance near 1." },
    { front: "What does a transformer need positional encodings for?", back: "Attention treats its input as a set, so order has to be added to the embeddings." },
    { front: "When does an RNN still beat a transformer?", back: "Streaming over very long inputs with little memory, because its state has a fixed size." }] }) }, finish_reason: "stop" }] });
};
const now = new Date().toISOString(), today = getLocalDateString();
const content = "## Transformers\n\nSelf-attention lets every token look at every other token. Scores are dot products divided by the square root of the key size, then softmax. Because attention ignores order, positional encodings are added to the embeddings. Cost grows with the square of the sequence length.";
const initial = {
  userId: "fx-review", tasks: [], habits: [], journalEntries: [], events: [], chatHistory: [], sections: ["Academic"], subsections: { Academic: ["General"] },
  openRouterKey: "fixture-only", selectedModel: "fixture/model", theme: "light", noteFolders: [],
  knowledgeItems: [
    { id: "n1", title: "Transformers", subject: "Transformers", content, summary: "", status: "Draft", startDate: today, endDate: today, createdAt: now, updatedAt: now },
    { id: "n2", title: "Atomic Habits", subject: "Atomic Habits", content: "x", summary: "", status: "Draft", startDate: today, endDate: today, createdAt: now, updatedAt: now,
      cards: [newCard("Why do identity-based habits last longer than goal-based ones?", "Each repetition is evidence of who you are, so it continues after the goal is met.")] },
  ],
  workspaces: [{ id: "workspace-career", name: "Career", description: "", template: "career", color: "blue", notes: "", createdAt: now }],
  trackerItems: [{ id: "p1", workspaceId: "workspace-career", kind: "leetcode", title: "Longest Substring Without Repeating Characters", subject: "x", subjectUrl: "https://leetcode.com/problems/longest-substring-without-repeating-characters/",
    status: "done", fields: { difficulty: "Medium", nextReview: today, lastPractice: "2026-01-02" }, history: {}, streak: 0, bestStreak: 0, createdAt: now, updatedAt: now }],
  study: { courses: [{ id: "c1", workspaceId: "w", code: "CS 2110", name: "Computer Organization", createdAt: now, updatedAt: now }], folders: [], documents: [], quizzes: [],
    decks: [{ id: "d1", courseId: "c1", title: "Lab 19", sourceDocIds: [], createdAt: now, updatedAt: now, cards: [newCard("What does this print?\n\n```c\nchar c = 65;\nprintf(\"%d\", c);\n```", "`65`. A char is promoted to int.")] }] },
} as unknown as BrainState;
const conversation = { busy: false, run: async () => {}, stop() {}, addCardTasks() {}, setCardState() {}, changeFromCard() {}, decideApproval() {} } as unknown as BrainConversation;

function Fixture() {
  const [state, setState] = useState(initial);
  const [view, setView] = useState(params.has("note") ? "note" : "home");
  (window as unknown as { fx: BrainState }).fx = state;
  return <div style={{ height: "100dvh", overflow: "auto", background: "var(--workspace-canvas)" }}>
    <button type="button" style={{ position: "fixed", left: 4, bottom: 4, zIndex: 50, fontSize: 11 }} onClick={() => setView(view === "home" ? "note" : "home")}>Switch view</button>
    {view === "home"
      ? <ChatWorkspace conversation={conversation} state={state} messages={[]} voiceOpen={false} onOpenVoice={() => {}} onChange={setState} />
      : <NoteEditor note={state.knowledgeItems[0]} folders={[]} brainState={state} openRouterKey={state.openRouterKey} selectedModel={state.selectedModel} onBack={() => setView("home")} onDelete={() => {}}
          onSave={(note) => setState((prev) => ({ ...prev, knowledgeItems: prev.knowledgeItems.map((n) => (n.id === note.id ? note : n)) }))} />}
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
