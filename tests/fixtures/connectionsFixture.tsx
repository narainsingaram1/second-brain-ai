// Manual browser fixture for Google connections, the calendar overlay and an external approval card.
// Synthetic data only: a fake session in local storage and intercepted /api responses; nothing leaves the page.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/chat.css";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/pages.css";
import "../../src/workspaces.css";
import { ConnectionsPanel } from "../../src/components/ConnectionsPanel";
import { ConnectedApps } from "../../src/components/connections/ConnectedApps";
import CatchUp from "../../src/components/catchup/CatchUp";
import { Nudges } from "../../src/components/catchup/Nudges";
import { DailyReview } from "../../src/components/review/DailyReview";
import { TelegramPanel } from "../../src/components/TelegramPanel";
import { TaskCalendarView } from "../../src/components/TaskCalendarView";
import { ApprovalCard } from "../../src/components/ApprovalCard";
import { describeExternal } from "../../src/services/actionPolicy";
import { getLocalDateString } from "../../src/utils/habitStreaks";
import type { ApprovalRequest, AppUpdate, BrainState, Task } from "../../src/types";

// Supabase reads its session from here (project ref "fixture" from the fixture's Supabase URL).
localStorage.setItem("sb-fixture-auth-token", JSON.stringify({ access_token: "fixture-access-token", refresh_token: "fixture-refresh", token_type: "bearer",
  expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: "fixture-user", aud: "authenticated", email: "student@gatech.edu", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } }));

const today = new Date();
const day = (offset: number) => getLocalDateString(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset));
let connected = true;
let telegram = { configured: true, linked: true, username: "narain", briefEnabled: true, briefHour: 8, alertsEnabled: true };
let apps: { provider: string; label: string; account: string; status: string; watch: boolean; lastError: string | null; signIn?: boolean; tools: { name: string; tier: string }[] }[] = [{ provider: "mcp:notion", label: "Notion", account: "mcp.notion.example", status: "needs_reconnect", watch: false, lastError: "Your Notion sign-in has ended. Sign in again in Settings.", signIn: true, tools: [] }, { provider: "google", label: "Google", account: "student@gatech.edu", status: "active", watch: true, lastError: null as string | null, tools: [] as { name: string; tier: string }[] }];
const update = (id: string, u: Partial<AppUpdate>): AppUpdate => ({ id, source: "google", kind: "email", title: "", detail: "", link: "https://mail.google.com/", ref: id, importance: "today", why: "", next: "read", status: "new", happenedAt: new Date().toISOString(), createdAt: new Date().toISOString(), ...u });
let updates = [update("m1", { title: "Prof Lee: Regrade request, need your answer by 5", importance: "now", why: "Wants to know today which question to regrade", next: "reply" }),
  update("m2", { title: "Career Services: Your interview slot", why: "Pick a time by Friday", next: "task" }), update("e1", { kind: "event", title: "Changed: Project sync", detail: "Mon, Jan 4, 3:00 PM, Klaus 1447", next: "none" }),
  update("o/r#7", { source: "github", kind: "github", title: "o/r#7: Fix login redirect", why: "Your review was requested" }), update("m3", { title: "Shop: Sale ends soon", detail: "Everything must go", importance: "fyi" })];
const requests: string[] = [];
(window as unknown as { __requests: string[] }).__requests = requests;
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin);
  requests.push(`${init?.method || "GET"} ${url.pathname}${url.search} auth=${new Headers(init?.headers).get("Authorization") ? "yes" : "no"}`);
  if (url.pathname === "/api/health") return Response.json({ ok: true, secrets: true, agent: true, approvals: true, connectors: true, google: true, telegram: true });
  if (url.pathname === "/api/telegram" && init?.method === "DELETE") { telegram = { configured: true, linked: false } as typeof telegram; return Response.json(telegram); }
  if (url.pathname === "/api/telegram" && init?.method === "PATCH") { telegram = { ...telegram, ...JSON.parse(String(init.body)) }; return Response.json(telegram); }
  if (url.pathname === "/api/telegram") return Response.json(telegram);
  const action = url.searchParams.get("action"), body = init?.body ? JSON.parse(String(init.body)) : {};
  if (url.pathname === "/api/google" && action === "connect") {
    const signIn = { url: `${location.origin}${location.pathname}?signed-in`, host: "auth.notion.example", app: body.name || "Notion", attempt: "sealed" };
    if (body.provider === "mcp:notion" || /notion/i.test(body.name || "")) return Response.json({ signIn });
    if (/slack/i.test(body.name || "")) return Response.json(body.clientId ? { signIn } : { needsClient: { redirectUri: "https://synapse.example/connect/app" } });
    if (body.provider === "mcp") apps = [...apps, { provider: "mcp:linear", label: body.name, account: "mcp.example.com", status: "active", watch: false, lastError: null, tools: [{ name: "search issues", tier: "read" }, { name: "add label", tier: "external_reversible" }, { name: "post message", tier: "external_irreversible" }] }];
    else return Response.json({ error: "GitHub refused the token. It may have expired; connect GitHub again in Settings." }, { status: 409 });
  }
  if (url.pathname === "/api/google" && action === "watch") apps = apps.map(a => a.provider === body.provider ? { ...a, watch: body.on } : a);
  if (url.pathname === "/api/google" && init?.method === "DELETE" && url.searchParams.get("provider")) apps = apps.filter(a => a.provider !== url.searchParams.get("provider"));
  if (url.pathname === "/api/google" && (["connections", "connect", "watch"].includes(action!) || url.searchParams.get("provider"))) return Response.json({ connections: apps });
  if (url.pathname === "/api/google" && action === "updates") updates = updates.flatMap(u => !body.ids.includes(u.id) ? [u] : body.status === "done" ? [] : [{ ...u, status: body.status }]);
  if (url.pathname === "/api/google" && (action === "check" || action === "updates")) return Response.json({ updates });
  if (url.pathname === "/api/google" && init?.method === "DELETE") { connected = false; return Response.json({ connected: false }); }
  if (url.pathname === "/api/google" && url.searchParams.get("action") === "events") return Response.json({ connected, events: connected ? [
    { id: "g1", title: "CS 1332 lecture", date: day(0), startTime: "09:30", endTime: "10:45", allDay: false, attendees: 0, link: "https://calendar.google.com/event?eid=g1" },
    { id: "g2", title: "Career fair", date: day(2), endDate: day(3), allDay: true, attendees: 0, link: "https://calendar.google.com/event?eid=g2" },
  ] : [] });
  if (url.pathname === "/api/google") return Response.json(connected
    ? { configured: true, connected: true, email: "student@gatech.edu", calendar: true, gmail: true, send: false, status: "active", connectedAt: "2026-11-07T15:00:00Z", lastError: null }
    : { configured: true, connected: false });
  return new Response("Not found", { status: 404 });
};

const tasks: Task[] = [{ id: "t1", title: "Submit project report", dueDate: day(0), priority: "high", section: "Academic", subsection: "General", status: "not_started", completed: false } as Task];
const args = { title: "Project sync", date: day(1), startTime: "09:00", endTime: "09:30", attendees: ["amy@gatech.edu", "raj@gatech.edu"] };
const { summary, details } = describeExternal("create_calendar_event", args);

const decisions: string[] = [];
(window as unknown as { __decisions: string[] }).__decisions = decisions;
const sendApproval: ApprovalRequest = { id: "s1", tool: "send_email", summary: 'Send email to smith@gatech.edu, stranger@evil.example: "Re: Meeting"',
  details: ["Sent as a reply in the same thread."], reason: "Sending email always needs your approval. It cannot be unsent.", status: "pending", remote: true, payloadHash: "1".repeat(64),
  preview: "Hi Professor Smith,\n\nThanks for the reminder. I will see you Thursday at 2 PM in Klaus 1447.\n\nBest,\nNarain",
  warnings: ["You have never emailed stranger@evil.example or received email from them. Check the address."] };

const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
const wait = { kind: "email" as const, days: 3, status: "waiting" as const, sentAt: at, createdAt: at, updatedAt: at };
const appState = { userId: "fixture-user", tasks, habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], events: [], sections: ["Academic"], subsections: { Academic: ["General"] }, chatHistory: [], openRouterKey: "", selectedModel: "", theme: "light",
  followUps: [{ ...wait, id: "f1", title: "Recommendation letter", waitingOn: "smith@gatech.edu", threadId: "t1", checkOn: day(0), checkedAt: new Date().toISOString() }, { ...wait, id: "f2", title: "Internship start date", waitingOn: "raj@example.com", threadId: "t2", checkOn: day(2) }] } as unknown as BrainState;
const connected_: ApprovalRequest = { id: "c1", tool: "app_send_github_comment", summary: "Comment on o/r#7", details: ["Posted as you. People following it are notified."], preview: "Looks good to me. One question about the redirect.", reason: "Other people may see this, or it may not be possible to undo.", status: "pending", remote: true, payloadHash: "2".repeat(64) };

function Fixture() {
  const [state, setState] = useState(appState);
  const [catchUp, setCatchUp] = useState(false);
  const [comment, setComment] = useState(connected_);
  React.useEffect(() => { const open = () => setCatchUp(true); window.addEventListener("synapse-catch-up", open); return () => window.removeEventListener("synapse-catch-up", open); }, []);
  const ask = (prompt: string) => { decisions.push(prompt); };
  const [send, setSend] = useState<ApprovalRequest>(sendApproval);
  const [approval, setApproval] = useState<ApprovalRequest>({ id: "a1", tool: "create_calendar_event", summary, details, reason: "Google will email invitations to the guests.", status: "pending", remote: true, payloadHash: "0".repeat(64) });
  return <main style={{ maxWidth: 1100, margin: "24px auto", padding: "0 16px", display: "grid", gap: 24 }}>
    <DailyReview state={state} onChange={setState} /><Nudges state={state} onChange={setState} onAsk={ask} />
    {catchUp && <CatchUp state={state} onChange={setState} onClose={() => setCatchUp(false)} onAsk={ask} onOpenChat={() => {}} onOpenTasks={() => {}} />}
    <div style={{ maxWidth: 640 }}><ApprovalCard approval={comment} onDecide={async decision => { decisions.push(decision); setComment(a => ({ ...a, status: decision === "approve" ? "executed" : "rejected" })); }} /></div>
    <div style={{ maxWidth: 560 }}><ConnectionsPanel /></div>
    <div style={{ maxWidth: 560 }}><ConnectedApps /></div>
    <div style={{ maxWidth: 560 }}><TelegramPanel /></div>
    <div style={{ maxWidth: 640 }}><ApprovalCard approval={send} onDecide={async decision => { decisions.push(`${decision}@${Date.now()}`); setSend(a => ({ ...a, status: decision === "approve" ? "executed" : "rejected" })); }} /></div>
    <div style={{ maxWidth: 640 }}><ApprovalCard approval={approval} onDecide={async decision => setApproval(a => ({ ...a, status: decision === "approve" ? "executed" : "rejected" }))} /></div>
    <TaskCalendarView tasks={tasks} sections={["Academic"]} subsections={{ Academic: ["General"] }} onToggleTask={() => {}} onAddTask={() => {}} onEditTask={() => {}} onDeleteTask={() => {}} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
