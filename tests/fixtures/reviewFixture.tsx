// Manual QA surface for learning (questions, explain it back, daily review, weak spots, weekly synthesis) and quick
// capture: synthetic data, no provider requests. ?fail makes AI calls and page reads fail, ?note starts on the note,
// ?capture on quick capture, ?plan fills the day for Plan my day, ?dark is dark mode.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatWorkspace } from "../../src/components/ChatWorkspace";
import { UniversalQuickCapture } from "../../src/components/UniversalQuickCapture";
import { RecentlyDeleted } from "../../src/components/RecentlyDeleted";
import { TaskModal } from "../../src/components/TaskModal";
import { CourseEditor } from "../../src/components/academic/AcademicWorkspace";
import { watchChanges } from "../../src/services/localHistory";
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
import "../../src/settings.css";
import "../../src/taskMatrix.css";
import "../../src/note-editor.css";
import "../../src/notes.css";

const params = new URLSearchParams(location.search);
// ?at=07:30 makes it that time of day.
if (params.get("at")) {
  const Real = Date, [h, m] = params.get("at")!.split(":").map(Number), start = new Real(), wanted = new Real(); wanted.setHours(h, m, 0, 0);
  const offset = wanted.getTime() - start.getTime();
  window.Date = class extends Real { constructor(...args: any[]) { if (args.length) super(...(args as [])); else super(Real.now() + offset); } static now() { return Real.now() + offset; } } as DateConstructor;
}
document.documentElement.classList.toggle("dark", params.has("dark"));
const SYNTHESIS = "## What this week was about\nHow systems decide what matters: attention scores in models, and cues in habits [N1].\n\n## Connections\n- Attention weighs inputs the way a cue filters behavior [N1, N2].\n- Sleep decides which of those get kept [N3].\n\n## Still unclear\n- Why scores are scaled before softmax [N1].";
const answer = (body: string) => body.includes("checking the explanation") ? { verdict: "partial", solid: ["Every token can look at every other token."], gaps: [{ missed: "You left out why the scores are divided by the square root of the key size.", correct: "Without scaling, large dot products push softmax into regions with tiny gradients.", question: "Why are attention scores scaled before softmax?" }] }
  : body.includes("changes for a scheduler") ? { pin: [{ title: "Coffee with Sam", start: "20:00", minutes: 45 }], reply: "Added coffee with Sam at 8 PM." }
  : body.includes("Estimate how many minutes") ? { minutes: { 1: 15, 2: 60 } }
  : body.includes("keeps missing a review question") ? { cards: [{ front: "What is a cue?", back: "The trigger that starts a habit." }, { front: "What does repeating a habit prove to you?", back: "What kind of person you are." }] } : null;
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  await new Promise((r) => setTimeout(r, 900));
  const body = String(init?.body || "");
  if (String(input).startsWith("https://example.com/")) return params.has("fail") ? new Response("Forbidden", { status: 403 })
    : new Response(`<title>Why We Sleep, in brief</title><article><h1>Why We Sleep</h1>${"<p>Sleep moves new memories into long-term storage.</p>".repeat(40)}</article>`, { headers: { "content-type": "text/html" } });
  if (String(input).startsWith("https://r.jina.ai/")) return new Response("", { status: 429 });
  if (params.has("fail")) return Response.json({ error: { message: "The provider is rate limiting requests. Try again in a minute." } }, { status: 429 });
  if (!params.has("fail") && body.includes("Write my synthesis")) return Response.json({ choices: [{ message: { content: SYNTHESIS }, finish_reason: "stop" }] });
  if (answer(body)) return Response.json({ choices: [{ message: { content: JSON.stringify(answer(body)) }, finish_reason: "stop" }] });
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
    { id: "n2", title: "Atomic Habits", subject: "Atomic Habits", content: "Habits stick when each repetition is evidence of who you are. A cue starts the routine, and the reward teaches the brain that the cue is worth noticing next time.", summary: "", status: "Draft", startDate: today, endDate: today, createdAt: now, updatedAt: now,
      cards: [newCard("Why do identity-based habits last longer than goal-based ones?", "Each repetition is evidence of who you are, so it continues after the goal is met."), { ...newCard("How do cue, routine and reward work together to make a habit stick?", "The cue triggers the routine, and the reward makes the cue more noticeable."), lapses: 4 }] },
    { id: "n3", title: "Sleep and memory", subject: "Sleep and memory", content: "Deep sleep replays the day and moves new memories from the hippocampus to the cortex, which is why cramming without sleep fades so quickly.", summary: "", status: "Draft", startDate: today, endDate: today, createdAt: now, updatedAt: now },
  ],
  workspaces: [{ id: "workspace-career", name: "Career", description: "", template: "career", color: "blue", notes: "", createdAt: now }],
  trackerItems: [{ id: "p1", workspaceId: "workspace-career", kind: "leetcode", title: "Longest Substring Without Repeating Characters", subject: "x", subjectUrl: "https://leetcode.com/problems/longest-substring-without-repeating-characters/",
    status: "done", fields: { difficulty: "Medium", nextReview: today, lastPractice: "2026-01-02" }, history: {}, streak: 0, bestStreak: 0, createdAt: now, updatedAt: now }],
  study: { courses: [{ id: "c1", workspaceId: "w", code: "CS 2110", name: "Computer Organization", createdAt: now, updatedAt: now }], folders: [], documents: [], quizzes: [],
    decks: [{ id: "d1", courseId: "c1", title: "Lab 19", sourceDocIds: [], createdAt: now, updatedAt: now, cards: [newCard("What does this print?\n\n```c\nchar c = 65;\nprintf(\"%d\", c);\n```", "`65`. A char is promoted to int.")] }] },
} as unknown as BrainState;
// ?email has things waiting from email; the first note has been filed; ?view=deleted, course or task opens those.
initial.knowledgeItems[0].filing = { at: now, status: "suggested", folderId: "f1", tags: ["machine-learning"], related: [{ id: "n2", kind: "contradicts", why: "That note says cues decide what gets attention; this one says learned scores do." }] };
initial.noteFolders = [{ id: "f0", name: "School", parentId: null, createdAt: now }, { id: "f1", name: "Machine learning", parentId: "f0", createdAt: now }];
if (params.has("email")) initial.preferences = { emailInbox: { on: true, seen: [], checkedAt: now, suggestions: [
  { id: "m1:0", emailId: "m1", threadId: "t1", from: "Prof. Lee", subject: "CS 2110 regrades", kind: "task", title: "Send Prof. Lee the regrade request", date: today, startTime: "17:00", estimate: 15, quote: "Please send your regrade request by 5 PM today." },
  { id: "m2:0", emailId: "m2", threadId: "t2", from: "Career Center", subject: "Your mock interview", kind: "event", title: "Mock interview", date: today, startTime: "14:00", endTime: "14:45", quote: "Your mock interview is confirmed for 2:00 PM." }] } };
// A full day to plan: classes, an event, habits, a training day and more work than fits.
if (params.has("plan")) {
  const d = new Date().getDay(), all = [0, 1, 2, 3, 4, 5, 6], inDays = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return getLocalDateString(x); };
  const task = (id: string, title: string, over = {}) => ({ id, title, dueDate: today, priority: "high", section: "Academic", subsection: "General", status: "not_started", completed: false, ...over });
  Object.assign(initial, {
    tasks: [task("t1", "CS 2110 homework 5", { estimate: 120 }), task("t2", "Email advisor about spring courses"), task("t3", "History essay draft", { dueDate: inDays(4), estimate: 360, priority: "medium" }), task("t4", "Read chapter 7", { dueDate: inDays(1), repeat: { every: "week", days: [d] } })],
    habits: [["h1", "Meditate", "morning", 10], ["h2", "Gym", "afternoon", 60], ["h3", "Read before bed", "evening", 20]].map(([id, name, timeOfDay, minutes]) => ({ id, name, timeOfDay, minutes, frequency: "daily", streak: 0, bestStreak: 0, history: {} })),
    workoutPlans: [{ id: "wp", name: "PPL", active: true, createdAt: now, updatedAt: now, days: [{ id: "wd", name: "Push", weekdays: all, exercises: [] }] }],
    events: [{ id: "e1", title: "Career fair", kind: "event", date: today, startTime: "15:00", endTime: "16:30", location: "Exhibition Hall", createdAt: now, updatedAt: now }],
    preferences: { planning: { start: "00:00", end: "23:55" } },
  });
  initial.study!.courses = [{ ...initial.study!.courses[0], meetings: [{ days: all, start: "09:30", end: "10:45", kind: "Lecture", location: "Howey L3" }, { days: all, start: "12:30", end: "13:45", kind: "Lab" }] }, { ...initial.study!.courses[0], id: "c2", code: "MATH 2550", name: "Multivariable Calculus" }];
}
const conversation = { busy: false, run: async () => {}, stop() {}, addCardTasks() {}, setCardState() {}, changeFromCard() {}, decideApproval() {} } as unknown as BrainConversation;

function Fixture() {
  const [state, setState] = useState(initial);
  const [view, setView] = useState(params.has("note") ? "note" : "home");
  (window as unknown as { fx: BrainState }).fx = state;
  const before = useRef(state);
  useEffect(() => { watchChanges(before.current, state); before.current = state; }, [state]);
  if (params.get("view") === "deleted") return <div style={{ maxWidth: 640, margin: "24px auto" }}><button type="button" onClick={() => setState((s) => ({ ...s, study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] }, knowledgeItems: s.knowledgeItems.slice(1) }))}>Delete some</button><RecentlyDeleted state={state} onChange={setState} /></div>;
  if (params.get("view") === "course") return <CourseEditor course={state.study!.courses[0]} workspaceId="w" onClose={() => {}} onSave={(course) => setState((s) => ({ ...s, study: { ...s.study!, courses: [course] } }))} />;
  if (params.get("view") === "task") return <TaskModal isOpen task={null} sections={state.sections} subsections={state.subsections} onClose={() => {}} onSave={(task) => setState((s) => ({ ...s, tasks: [task, ...s.tasks] }))} />;
  if (params.has("capture")) return <UniversalQuickCapture isOpen onClose={() => {}} brainState={state} onAddTask={() => {}} onAddJournal={() => {}} onAddHabit={() => {}} openRouterKey=""
    onAddKnowledge={(note) => setState((prev) => ({ ...prev, knowledgeItems: [note, ...prev.knowledgeItems] }))} />;
  return <div style={{ height: "100dvh", overflow: "auto", background: "var(--workspace-canvas)" }}>
    <button type="button" style={{ position: "fixed", left: 4, bottom: 4, zIndex: 50, fontSize: 11 }} onClick={() => setView(view === "home" ? "note" : "home")}>Switch view</button>
    {view === "home"
      ? <ChatWorkspace conversation={conversation} state={state} messages={[]} voiceOpen={false} onOpenVoice={() => {}} onChange={setState} />
      : <NoteEditor note={state.knowledgeItems[0]} folders={[]} brainState={state} openRouterKey={state.openRouterKey} selectedModel={state.selectedModel} onBack={() => setView("home")} onDelete={() => {}}
          onSave={(note) => setState((prev) => ({ ...prev, knowledgeItems: prev.knowledgeItems.map((n) => (n.id === note.id ? note : n)) }))} />}
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
