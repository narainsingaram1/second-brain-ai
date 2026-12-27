import type { BrainState } from "../types";
import type { OpenRouterTool } from "./openrouter";
import { findRecord, referenceTitle } from "../utils/chatPresentation";
import { getRecordLocation } from "../utils/recordNavigation";
import type { HealthViewId, PaneTarget, WorkspacePanelId } from "../utils/splitScreen";

/**
 * Moving the app for the user: opening a note, going to a page, putting two things side by side. The tools here
 * only change what is on screen, never the user's data, so they need no approval and carry no web address.
 *
 * A call is resolved against the workspace first (here, or on the server for turns that run there) into an
 * `AppCommand`, a small plain object. The app then carries it out. Because it is resolved before it is sent, the
 * model learns at once what was opened, or which things its words could mean.
 */
export const OPEN_TOOL_NAME = "open_in_app";
export const CONTROL_TOOL_NAME = "control_app";
export const APP_TOOL_NAMES: ReadonlySet<string> = new Set([OPEN_TOOL_NAME, CONTROL_TOOL_NAME]);

export const APP_ACTIONS = ["go_back", "dark_mode", "light_mode", "close_split", "swap_split", "hide_sidebar", "show_sidebar"] as const;
export type AppAction = typeof APP_ACTIONS[number];
export type AppPanel = "memory" | "catch_up" | "activity";

/** `done`: this was the whole request, so Iris steps aside and leaves what she opened in view. */
export type AppCommand = { done?: boolean } & (
  /** `reveal` is a passage of the note to scroll to. */
  | { do: "record"; type: string; id: string; title: string; beside?: boolean; reveal?: string }
  | { do: "page"; target: PaneTarget; title: string; beside?: boolean }
  | { do: "panel"; panel: AppPanel; title: string }
  | { do: "chat"; id: string; title: string }
  | { do: "control"; action: AppAction });

const RECORD_TYPES = ["knowledge", "folder", "task", "event", "habit", "journal", "tracker", "course", "document", "deck", "quiz", "routine", "workspace",
  "workout", "workout_plan", "health", "progress_photo", "nutrition_log", "custom_food", "file", "conversation"] as const;
type Target = { type: string; id: string; title: string };

const PAGES: Record<string, { tab: string; title: string }> = {
  chat: { tab: "home", title: "Chat" }, tasks: { tab: "tasks", title: "Tasks" }, events: { tab: "events", title: "Events" },
  notes: { tab: "knowledge", title: "Notes" }, habits: { tab: "habits", title: "Habits" }, journal: { tab: "journal", title: "Journal" },
  routines: { tab: "routines", title: "Routines" }, workspaces: { tab: "workspaces", title: "Workspaces" }, files: { tab: "files", title: "Files" }, settings: { tab: "settings", title: "Settings" },
};
const PANELS: Record<string, { panel: AppPanel; title: string }> = {
  memory: { panel: "memory", title: "Memory" }, catch_up: { panel: "catch_up", title: "Catch up" }, activity: { panel: "activity", title: "Activity" },
};
/** Pages that are a workspace of a certain kind. */
const WORKSPACE_PAGES: Record<string, string> = { career: "career", courses: "academic", health: "health" };
const HEALTH_VIEWS = ["today", "nutrition", "training", "body", "sleep", "insights", "trends", "days"];
const WORKSPACE_VIEWS: Record<string, WorkspacePanelId> = { overview: "overview", applications: "job_application", leetcode: "leetcode", notes: "notes" };
const SETTINGS_VIEWS = ["ai", "general", "permissions", "automation", "connections", "data"];
const VIEWS = [...Object.keys(WORKSPACE_VIEWS), ...HEALTH_VIEWS, ...SETTINGS_VIEWS];

export const OPEN_TOOL: OpenRouterTool = { type: "function", function: {
  name: OPEN_TOOL_NAME,
  description: "Open something in the app so the user sees it on their screen: a note, task, event, course, folder, past chat or any other record, or a whole page. Give one of query, ref or page. query is the user's own words for the thing (\"how to apply to internships\") and finds it by title, so you don't need to search first. If several things fit, nothing is opened and you get the candidates: open the clear best one by its ref, or ask.",
  parameters: { type: "object", additionalProperties: false, properties: {
    query: { type: "string", description: "What to open, in the user's words, without \"my notes on\"." },
    type: { type: "string", enum: [...RECORD_TYPES], description: "With query: the kind of thing, when the user said it (knowledge = a note, tracker = a job application or LeetCode problem)." },
    ref: { type: "string", description: "An exact record as type:ID from the snapshot or a tool result, e.g. knowledge:abc." },
    page: { type: "string", enum: [...Object.keys(PAGES), ...Object.keys(WORKSPACE_PAGES), ...Object.keys(PANELS)], description: "A page of the app. catch_up, memory and activity open as a window over it." },
    view: { type: "string", enum: VIEWS, description: "A part of the page. career: applications, leetcode, notes, overview. health: today, nutrition, training, body, sleep, insights, trends, days. settings: ai, general, permissions, automation, connections, data." },
    beside: { type: "boolean", description: "True to show it next to what is already open (split screen) instead of replacing it." },
    passage: { type: "string", description: "Notes only: a few consecutive words copied exactly from the note, to scroll to that part." },
    done: { type: "boolean", description: "True when opening this is everything the user asked for. Write one short sentence as your reply in the same response; the turn ends there." },
  } },
} };
export const CONTROL_TOOL: OpenRouterTool = { type: "function", function: {
  name: CONTROL_TOOL_NAME,
  description: "Operate the app itself, only when the user asks: go_back (return to where they were before you last opened something), dark_mode, light_mode, close_split, swap_split, hide_sidebar, show_sidebar.",
  parameters: { type: "object", additionalProperties: false, required: ["action"], properties: {
    action: { type: "string", enum: [...APP_ACTIONS] },
    done: { type: "boolean", description: "True when this is everything the user asked for. Write one short sentence as your reply in the same response." },
  } },
} };
export const APP_TOOLS = [OPEN_TOOL, CONTROL_TOOL];

/** Added to the instructions of a turn whose user has the app in front of them. */
export const APP_INSTRUCTIONS = `## Operating the app
You are not only a chat: you are inside the app the user is looking at, and you can move it with open_in_app and control_app.
- "Go to", "open", "take me to", "pull up", "show me my…" about a particular thing means put it on their screen. Open it; don't summarize it, list it or describe where it is. Pass their words as query straight away instead of searching first, and set done when that is the whole request.
- In a bigger job, do the work with your other tools, then open the result once at the end when seeing it helps (a note you wrote, a plan you made). Don't flip through pages while you work, and don't open what they didn't ask to see when they only asked a question.
- "Next to", "side by side", "while I…" means beside. "The part about…" means passage: find the exact words with search_records or read_record first.
- After opening something, "this" and "here" mean what you opened.`;
/** The same for small models and compact turns. */
export const APP_INSTRUCTIONS_SHORT = `## Operating the app
You can move the app on the user's screen. When they say "go to", "open", "take me to" or "show me" a particular thing, call open_in_app with their words as query (or page), with done:true if that is all they asked. Don't describe it instead.`;

const FILLER = new Set(("a an and are at can could do for from go i in into is it me my of on onto open our page please pull show some take that the their them this to up us "
  + "want was we where will with would you your about how what notes note folder task tasks event events chat").split(" "));
const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Words that carry meaning, or every word when the text is nothing but filler ("To do"). */
const words = (text: string) => { const all = plain(text).split(" ").filter(Boolean), kept = all.filter(w => !FILLER.has(w)); return [...new Set(kept.length ? kept : all)]; };
/** "internships" and "internship", "applying" and "apply". Numbers and short words must be the same ("CS 2110", "CS 2340"). */
const sameWord = (a: string, b: string) => {
  if (a === b) return true;
  if (/\d/.test(a + b)) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.length - short.length <= 4 && long.startsWith(short.length > 4 ? short.slice(0, -1) : short);
};
/** How well a title fits the words asked for, 0 to 1. Every word asked for counts; extra words in the title cost a little. */
export function titleScore(query: string, title: string): number {
  const asked = plain(query), name = plain(title);
  if (!asked || !name) return 0;
  if (asked === name) return 1;
  const q = words(query), t = words(title);
  const found = q.filter(w => t.some(x => sameWord(w, x))).length / q.length;
  const used = t.filter(w => q.some(x => sameWord(w, x))).length / t.length;
  return Math.min(0.99, found * 0.75 + used * 0.24);
}

function openable(state: BrainState): Target[] {
  const list = (type: string, records: readonly { id: string }[] | undefined, title: (record: any) => string | undefined): Target[] =>
    (records || []).map(r => ({ type, id: r.id, title: title(r)?.trim() || "Untitled" }));
  const titled = (r: { title?: string; subject?: string; name?: string }) => r.title || r.subject || r.name;
  return [
    ...list("knowledge", state.knowledgeItems, titled), ...list("folder", state.noteFolders, titled), ...list("task", state.tasks, titled),
    ...list("event", state.events, titled), ...list("habit", state.habits, titled), ...list("journal", state.journalEntries, r => r.title || r.date),
    ...list("tracker", state.trackerItems, r => [r.title, r.subject].filter(Boolean).join(" at ")),
    ...list("course", state.study?.courses, r => [r.code, r.name].filter((v, i, all) => v && all.indexOf(v) === i).join(" ")),
    ...list("document", state.study?.documents, titled), ...list("deck", state.study?.decks, titled), ...list("quiz", state.study?.quizzes, titled),
    ...list("routine", state.routines, titled), ...list("workspace", state.workspaces, titled), ...list("workout_plan", state.workoutPlans, titled),
    ...list("workout", state.workouts, titled), ...list("custom_food", state.customFoods, titled), ...list("file", state.studioFiles, titled), ...list("conversation", state.conversations, r => r.aiTitle || r.title),
  ];
}

export interface Candidate { ref: string; type: string; title: string }
export type AppResolution = { command: AppCommand; title: string; where: string } | { candidates: Candidate[] };
const candidate = (t: Target): Candidate => ({ ref: `${t.type}:${t.id}`, type: t.type, title: t.title });

/** Finds what the user named. One clear winner is returned alone; otherwise the best few, best first. */
export function matchTitle(state: BrainState, query: string, type?: string): { match?: Target; candidates: Target[] } {
  // "My notes on X" may be a note or the folder that holds them.
  const kinds = type === "knowledge" ? ["knowledge", "folder"] : type ? [type] : null;
  const done = new Set(state.tasks.filter(t => t.completed || t.status === "completed").map(t => t.id));
  const scored = openable(state).filter(t => !kinds || kinds.includes(t.type))
    // Between equals, what is still open and what the user keeps come before finished tasks and old chats.
    .map(target => ({ target, score: titleScore(query, target.title) - (target.type === "conversation" && type !== "conversation" ? 0.12 : 0) - (target.type === "task" && done.has(target.id) ? 0.12 : 0) }))
    .filter(s => s.score >= 0.35).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (best && best.score >= 0.7 && (!next || best.score - next.score >= 0.08)) return { match: best.target, candidates: [] };
  return { candidates: scored.slice(0, 6).map(s => s.target) };
}

/** The command for one exact record. */
function openRecord(state: BrainState, type: string, id: string, extra: { beside?: boolean; reveal?: string }): AppResolution {
  const beside = extra.beside ? { beside: true } : {};
  const missing = () => new Error(`There is no ${type === "knowledge" ? "note" : type} with the ID ${id}. Use an exact ref from the snapshot or a tool result, or pass the user's words as query.`);
  if (type === "folder") {
    const folder = state.noteFolders?.find(f => f.id === id);
    if (!folder) throw missing();
    return { command: { do: "page", target: { tab: "knowledge", folderId: id }, title: folder.name, ...beside }, title: folder.name, where: "Notes" };
  }
  if (type === "workspace") {
    const workspace = state.workspaces?.find(w => w.id === id);
    if (!workspace) throw missing();
    return { command: { do: "page", target: { tab: `workspace:${id}` }, title: workspace.name, ...beside }, title: workspace.name, where: "Workspaces" };
  }
  if (type === "conversation") {
    const thread = state.conversations?.find(c => c.id === id);
    if (!thread) throw missing();
    const title = thread.aiTitle || thread.title;
    return { command: { do: "chat", id, title }, title, where: "Chat" };
  }
  if (type === "routine") {
    const routine = state.routines?.find(r => r.id === id);
    if (!routine) throw missing();
    return { command: { do: "record", type, id, title: routine.name, ...beside }, title: routine.name, where: "Routines" };
  }
  if (!findRecord(state, type, id)) throw missing();
  const title = referenceTitle(type, id, undefined, state);
  const where = getRecordLocation(state, type, id).breadcrumb;
  // An uploaded document lives in its course's materials.
  const course = type === "document" ? state.study?.documents.find(d => d.id === id)?.courseId : undefined;
  return { command: { do: "record", type: course ? "course" : type, id: course || id, title, ...beside, ...(type === "knowledge" && extra.reveal ? { reveal: extra.reveal } : {}) }, title, where };
}

function openPage(state: BrainState, page: string, view: string | undefined, beside: boolean): AppResolution {
  if (PANELS[page]) return { command: { do: "panel", ...PANELS[page] }, title: PANELS[page].title, where: "" };
  const side = beside ? { beside: true } : {};
  const wrongView = () => new Error(`${page} has no "${view}" view. Leave view out, or pick one listed for that page.`);
  const template = WORKSPACE_PAGES[page];
  if (template) {
    const workspace = state.workspaces?.find(w => w.template === template);
    if (!workspace) throw new Error(`The user has no ${page} workspace. Offer to create one with create_workspace.`);
    const target: PaneTarget = { tab: `workspace:${workspace.id}` };
    if (view) {
      if (template === "health" && HEALTH_VIEWS.includes(view)) target.healthView = view as HealthViewId;
      else if (WORKSPACE_VIEWS[view] && (template === "career" || view === "overview" || view === "notes")) target.workspacePanel = WORKSPACE_VIEWS[view];
      else throw wrongView();
    }
    return { command: { do: "page", target, title: workspace.name, ...side }, title: workspace.name, where: "Workspaces" };
  }
  const { tab, title } = PAGES[page];
  if (view && !(page === "settings" && SETTINGS_VIEWS.includes(view))) throw wrongView();
  return { command: { do: "page", target: { tab, ...(view ? { settingsSection: view as PaneTarget["settingsSection"] } : {}) }, title, ...side }, title, where: "" };
}

/** Turns an app tool call into a command, or the things it could mean. Throws a message the model can act on. */
export function resolveAppCall(name: string, args: Record<string, any>, state: BrainState): AppResolution {
  const found = resolveTarget(name, args, state);
  return "command" in found && args.done === true ? { ...found, command: { ...found.command, done: true } } : found;
}
function resolveTarget(name: string, args: Record<string, any>, state: BrainState): AppResolution {
  if (name === CONTROL_TOOL_NAME) return { command: { do: "control", action: args.action as AppAction }, title: String(args.action).replace(/_/g, " "), where: "" };
  const given = [args.query, args.ref, args.page].filter(Boolean).length;
  if (given !== 1) throw new Error(given ? "Give only one of query, ref or page." : "Say what to open: query, ref or page.");
  const extra = { beside: args.beside === true, reveal: typeof args.passage === "string" ? args.passage.trim().slice(0, 200) : undefined };
  if (args.page) return openPage(state, args.page, args.view, extra.beside);
  if (args.ref) {
    const [, type, id] = /^\[?([a-z_]+):(.+?)\]?$/.exec(String(args.ref).trim()) || [];
    if (!(RECORD_TYPES as readonly string[]).includes(type)) throw new Error("ref must look like type:ID, e.g. knowledge:abc.");
    return openRecord(state, type, id, extra);
  }
  const { match, candidates } = matchTitle(state, String(args.query), args.type);
  return match ? openRecord(state, match.type, match.id, extra) : { candidates: candidates.map(candidate) };
}

const ACTION_DONE: Record<AppAction, string> = { go_back: "Went back", dark_mode: "Switched to dark mode", light_mode: "Switched to light mode",
  close_split: "Closed the split view", swap_split: "Swapped the two sides", hide_sidebar: "Hid the sidebar", show_sidebar: "Showed the sidebar" };
/** What a command did, in plain words: for the activity line, and as the reply when the model wrote none. */
export const commandDone = (command: AppCommand): string => command.do === "control" ? ACTION_DONE[command.action]
  : `Opened ${command.do === "page" || command.do === "panel" ? command.title : `“${command.title}”`}${"beside" in command && command.beside ? " alongside" : ""}`;

/** Sent from the conversation to the app shell, which carries it out. */
export const APP_COMMAND_EVENT = "synapse-app-command";
