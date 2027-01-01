import type { AgentStep, AgentStepKind } from "../types";
import { describeBrowserCall } from "./browserAgent";
import { commandDone, type AppAction } from "./appControl";
import { describeDesktopCall } from "./desktopAgent";

/**
 * Turns what the assistant is doing into steps a person can follow: "Searching your notes for “heaps”",
 * "Reading “Lecture 4”", "Searching the web…". Each step is reported as it starts and again when it ends.
 */
export class ActivityTracker {
  private steps: AgentStep[] = [];
  private pending = new Map<string, ReturnType<typeof setTimeout>>();
  constructor(private emit?: (step: AgentStep) => void) {}

  start(kind: AgentStepKind, label: string, extra: Partial<AgentStep> = {}): string {
    const step: AgentStep = { id: crypto.randomUUID(), kind, label, status: "running", startedAt: Date.now(), ...extra };
    this.steps.push(step);
    this.send(step);
    return step.id;
  }
  /** Changes a step. Frequent updates (streamed reasoning) are coalesced so they don't flood the connection. */
  update(id: string, patch: Partial<AgentStep>, coalesce = false) {
    const step = this.get(id);
    if (!step) return;
    Object.assign(step, patch);
    if (!coalesce) { this.flush(id); this.send(step); return; }
    if (!this.pending.has(id)) this.pending.set(id, setTimeout(() => { this.pending.delete(id); this.send(step); }, 120));
  }
  finish(id: string, patch: Partial<AgentStep> = {}) {
    this.flush(id);
    this.update(id, { status: "done", endedAt: Date.now(), ...patch });
  }
  fail(id: string, message: string) {
    this.flush(id);
    this.update(id, { status: "error", endedAt: Date.now(), detail: message });
  }
  hide(id: string) { this.finish(id, { hidden: true }); }
  get(id: string) { return this.steps.find(s => s.id === id); }
  /** The visible steps, bounded, to keep with the finished reply. */
  list(): AgentStep[] {
    for (const id of [...this.pending.keys()]) this.flush(id);
    return this.steps.filter(s => !s.hidden).map(s => ({
      ...s, status: s.status === "running" ? "done" : s.status, endedAt: s.endedAt ?? Date.now(),
      ...(s.detail ? { detail: s.detail.length > 8000 ? `${s.detail.slice(0, 7999)}…` : s.detail } : {}),
      ...(s.items ? { items: s.items.slice(0, 12) } : {}),
    }));
  }
  private flush(id: string) {
    const timer = this.pending.get(id);
    if (timer) { clearTimeout(timer); this.pending.delete(id); }
  }
  private send(step: AgentStep) { this.emit?.({ ...step, ...(step.items ? { items: [...step.items] } : {}) }); }
}

const NOUN: Record<string, [string, string]> = {
  task: ["task", "tasks"], habit: ["habit", "habits"], journal: ["journal entry", "journal entries"], knowledge: ["note", "notes"],
  tracker: ["tracker entry", "tracker entries"], event: ["event", "events"], course: ["course", "courses"], document: ["course document", "course documents"],
  deck: ["flashcard deck", "flashcard decks"], quiz: ["quiz", "quizzes"],
  health: ["health day", "health days"], workout: ["workout", "workouts"], workout_plan: ["training plan", "training plans"], progress_photo: ["progress photo", "progress photos"], nutrition_log: ["food log", "food logs"], custom_food: ["custom food", "custom foods"], file: ["file", "files"],
};
const noun = (type: unknown, many = false) => NOUN[String(type)]?.[many ? 1 : 0] || (many ? "records" : "record");
const quote = (text: unknown) => `“${String(text).trim().slice(0, 80)}”`;
const host = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return "a web page"; } };
const VERBS: Record<string, string> = { create: "Adding", update: "Updating", delete: "Deleting", log: "Logging", complete: "Checking off", rename: "Renaming",
  set: "Setting", record: "Recording", remember: "Remembering", forget: "Forgetting" };
const PAST: Record<string, string> = { Adding: "Added", Updating: "Updated", Deleting: "Deleted", Logging: "Logged", "Checking off": "Checked off", Renaming: "Renamed",
  Setting: "Set", Recording: "Recorded", Remembering: "Remembered", Forgetting: "Forgot", Searching: "Searched", Reading: "Read", "Looking through": "Looked through",
  Checking: "Checked", Drafting: "Drafted", Writing: "Wrote", Editing: "Edited", Running: "Ran", Rereading: "Reread", Making: "Made",
  Opening: "Opened", Clicking: "Clicked", "Filling in": "Filled in", Scrolling: "Scrolled", Choosing: "Chose", "Working on": "Worked on", "Working in": "Worked in", Looking: "Looked", Closing: "Closed" };
/** "Searching the web for …" → "Searched the web for …", for a finished step. */
export const pastTense = (label: string) => {
  const word = Object.keys(PAST).find(w => label.startsWith(`${w} `));
  return word ? PAST[word] + label.slice(word.length) : label;
};

/** What a tool call is about to do, in plain words. */
export function describeCall(name: string, args: Record<string, any>): { kind: AgentStepKind; label: string } {
  if (name.startsWith("browser_")) return { kind: "browser", label: describeBrowserCall(name, args) };
  if (name.startsWith("desktop_")) return { kind: "desktop", label: describeDesktopCall(name, args) };
  switch (name) {
    case "ask_user": {
      const questions = Array.isArray(args.questions) ? args.questions : [];
      return { kind: "ask", label: questions.length > 1 ? `Asking you ${questions.length} questions` : "Asking you a question" };
    }
    case "open_in_app": return { kind: "app", label: `Opening ${args.query ? quote(args.query) : args.page ? `the ${String(args.page).replace(/_/g, " ")} page` : "it"}` };
    case "control_app": return { kind: "app", label: "Adjusting the app" };
    case "create_file": return { kind: "write", label: `Writing ${args.title ? quote(args.title) : "a file"}` };
    case "update_file": return { kind: "write", label: args.note ? `Editing the file: ${clip(args.note, 60)}` : "Editing the file" };
    case "run_code": return { kind: "code", label: args.purpose ? clip(args.purpose, 80) : "Running code" };
    case "use_page": {
      const steps = Array.isArray(args.steps) ? args.steps : [], first = steps[0] || {}, page = args.page ? ` on ${String(args.page).replace(/_/g, " ")}` : "";
      return { kind: "page", label: !steps.length ? `Looking at the ${args.page ? String(args.page).replace(/_/g, " ") : "page"}` : steps.length > 1 ? `Doing ${steps.length} things${page || " on the page"}`
        : first.action === "scroll" ? "Scrolling the page" : `Using ${quote(first.action === "key" ? first.value : first.target)}${page}` };
    }
    case "query_records": {
      const range = args.dateFrom && args.dateTo ? ` from ${args.dateFrom} to ${args.dateTo}` : args.dateFrom ? ` from ${args.dateFrom}` : args.dateTo ? ` through ${args.dateTo}` : "";
      return { kind: "records", label: `Looking through your ${noun(args.type, true)}${range}${args.text ? ` mentioning ${quote(args.text)}` : ""}` };
    }
    case "search_records": return { kind: "records", label: `Searching your ${args.type ? noun(args.type, true) : "records"} for ${quote(args.query)}` };
    case "read_record": return { kind: "records", label: `Reading a ${noun(args.type)}` };
    case "read_records": return { kind: "records", label: `Reading ${args.ids?.length || "several"} ${noun(args.type, (args.ids?.length || 2) > 1)}` };
    case "whats_slipping": return { kind: "records", label: "Checking what's slipping" };
    case "put_off_slipping": return { kind: "change", label: "Updating Catch up" };
    case "update_reminder_settings": return { kind: "change", label: "Updating your reminders" };
    case "search_memories": return { kind: "memory", label: "Checking what I remember about you" };
    case "search_conversations": return { kind: "memory", label: `Searching past chats for ${quote(args.query)}` };
    case "recall_conversation": return { kind: "memory", label: "Rereading an earlier message" };
    case "organize_memory": return { kind: "memory", label: "Organizing a memory" };
    case "web_search": {
      const queries = Array.isArray(args.queries) && args.queries.length ? args.queries : [args.query];
      return { kind: "web", label: `Searching the web for ${quote(queries[0])}${queries.length > 1 ? ` and ${queries.length - 1} more` : ""}` };
    }
    case "vault_list": return { kind: "records", label: "Checking your saved logins" };
    case "read_url": return { kind: "web", label: `Reading ${host(args.url)}` };
    case "list_calendar_events": return { kind: "calendar", label: `Checking your Google Calendar, ${args.from} to ${args.to}` };
    case "create_calendar_event": return { kind: "calendar", label: `Adding ${quote(args.title)} to Google Calendar` };
    case "search_email": return { kind: "email", label: `Searching your email for ${quote(args.query)}` };
    case "read_email": return { kind: "email", label: "Reading an email" };
    case "list_updates": return { kind: "email", label: "Checking what's new in your apps" };
    case "mark_updates_done": return { kind: "change", label: "Clearing updates" };
    case "set_app_watching": return { kind: "change", label: `${args.on ? "Watching" : "No longer watching"} ${args.app === "github" ? "GitHub" : "Google"}` };
    case "list_follow_ups": return { kind: "records", label: "Checking what you're waiting on" };
    case "create_email_draft": return { kind: "email", label: "Drafting an email" };
    case "show_card": return { kind: "records", label: "Preparing a card" };
    case "use_tools": return { kind: "prepare", label: "Getting ready" };
    case "apply_changes": { const n = Array.isArray(args.changes) ? args.changes.length : 0; return { kind: "change", label: `Making ${n > 1 ? `${n} changes` : "a change"} together` }; }
    case "send_email": case "send_draft": return { kind: "email", label: "Preparing an email to send" };
  }
  const app = name.match(/^app_(read|edit|send)_([a-z0-9]+)_(.+)$/);
  if (app) return { kind: app[1] === "read" ? "records" : "change", label: `${app[2] === "github" ? "GitHub" : app[2][0].toUpperCase() + app[2].slice(1)}: ${app[3].replace(/[_-]+/g, " ")}` };
  const [verb, ...rest] = name.split("_");
  const target = args.title || args.name || args.newTitle || args.section || args.topic;
  const thing = rest.join(" ").replace(/\bitem\b/, "entry").replace("knowledge", "note");
  return { kind: name.endsWith("_memory") ? "memory" : "change", label: `${VERBS[verb] || "Updating"} ${thing}${target ? ` ${quote(target)}` : ""}` };
}

const titles = (list: unknown, key = "title") => Array.isArray(list) ? list.map((r: any) => r?.[key]).filter((t: unknown): t is string => typeof t === "string" && !!t.trim()) : [];
const clip = (text: unknown, n = 80) => { const t = String(text || ""); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A short summary of what a finished tool call found or did. */
export function describeResult(name: string, args: Record<string, any>, output: any): Partial<AgentStep> {
  if (!output || typeof output !== "object") return {};
  if (output.status === "awaiting_approval") return { kind: "approval", label: `Asked for your approval: ${output.summary}` };
  switch (name) {
    case "open_in_app": return output.opened ? { label: `Opened ${quote(output.opened)}`, ...(output.where ? { detail: output.where } : {}) }
      : { label: `Looked for ${quote(args.query)}`, detail: "Several things fit", items: titles(output.candidates) };
    case "use_page": {
      const did = Array.isArray(output.did) ? output.did.map(String) : [];
      return { ...(did.length ? { label: did.length > 1 ? `Did ${did.length} things on the page` : did[0], ...(did.length > 1 ? { items: did } : {}) } : { label: "Looked at the page" }), ...(output.failed ? { detail: clip(output.failed, 200) } : {}) };
    }
    case "control_app": return { label: commandDone({ do: "control", action: args.action as AppAction }) };
    case "create_file": return output.record?.title ? { label: `Wrote ${quote(output.record.title)}`, detail: output.record.holds } : {};
    case "update_file": return output.record?.title ? { label: `Edited ${quote(output.record.title)}`, detail: args.note || output.record.holds } : {};
    case "run_code": return output.failed ? { status: "error", detail: clip(String(output.failed).split("\n").filter(Boolean).pop(), 300) }
      : { detail: clip([output.printed, output.result].filter(Boolean).join("\n") || "Finished", 1200), items: [...titles(output.images, "name"), ...titles(output.files, "name")] };
    case "query_records": return { detail: output.countOnly ? undefined : `Found ${count(output.total ?? 0, noun(args.type), noun(args.type, true))}`, items: titles(output.records) };
    case "search_records": return { detail: `${count(output.results?.length ?? 0, "match", "matches")}`, items: titles(output.results) };
    case "read_record": return output.title ? { label: `Read ${quote(output.title)}` } : {};
    case "read_records": return { items: titles(output.records) };
    case "search_conversations": return { detail: `${count(output.results?.length ?? 0, "message", "messages")} found` };
    case "web_search": return { detail: Array.isArray(output.sources) && output.sources.length ? `${count(output.sources.length, "source", "sources")}${output.sources.some((x: any) => x?.passages) ? `, ${output.sources.filter((x: any) => x?.passages).length} read` : ""}` : undefined,
      items: (output.sources || []).map((s: any) => `${s.title}|${s.url}`) };
    case "read_url": return { label: `Read ${output.title ? quote(output.title) : host(output.url)}`, items: [`${output.title || host(output.url)}|${output.url}`] };
    case "list_calendar_events": return { detail: count(output.events?.length ?? 0, "event", "events"), items: titles(output.events) };
    case "search_email": return { detail: count(output.results?.length ?? 0, "email", "emails"), items: titles(output.results, "subject") };
    case "list_updates": return { detail: count(output.updates?.length ?? 0, "update", "updates"), items: titles(output.updates) };
    case "read_email": return output.email?.subject ? { label: `Read ${quote(output.email.subject)}` } : {};
    case "browser_open": case "browser_look": case "browser_screenshot": return output.site ? { label: `${name === "browser_open" ? "Opened" : name === "browser_screenshot" ? "Took a screenshot of" : "Looked at"} ${output.site}`, items: [`${clip(output.title || output.site)}|${output.url}`] } : {};
    case "browser_find": return { label: `Searched ${output.query ? quote(output.query) : "the page"}` };
    case "browser_act": {
      const did: string[] = Array.isArray(output.done) ? output.done : [];
      const detail = output.declined || output.userOnly || output.stopped || (did.length ? undefined : "Nothing ran");
      // The page it ended on comes first, so the next message knows where the work stands.
      const page = output.url ? [`${clip(output.title || output.site || output.url)}|${output.url}`] : [];
      return { ...(output.site ? { label: `${did.length ? "Worked on" : "Looked at"} ${output.site}` } : {}), ...(detail ? { detail } : {}), items: [...page, ...did.slice(0, 10)] };
    }
    case "ask_user": {
      const answers: Array<{ question: string; answer: string }> = Array.isArray(output.answers) ? output.answers : [];
      if (!output.answered) return { label: "Asked you, no answer", detail: "No answer came" };
      return { label: answers.length > 1 ? `You answered ${answers.length} questions` : "You answered", items: answers.map(a => `${clip(a.question)} → ${clip(a.answer)}`) };
    }
    case "apply_changes": return Array.isArray(output.changes) ? { items: output.changes.map((c: any) => c.summary).filter(Boolean).slice(0, 50) } : {};
  }
  return {};
}

/**
 * Step items are "title|url" or just a title. Page titles often contain "|" themselves ("Interview Questions | Glassdoor"),
 * so the link is whatever follows the last "|", and only when it really is a web address.
 */
export function splitStepItem(item: string): { title: string; url?: string } {
  const at = item.lastIndexOf("|");
  const url = at >= 0 ? item.slice(at + 1).trim() : "";
  if (at < 0 || !/^https?:\/\/\S+$/i.test(url)) return { title: item };
  return { title: item.slice(0, at).trim(), url };
}
