import type { Mutation } from "./brainTools";
import type { KnowledgeItem, StudioFile } from "../types";
import { FILE_KIND_LABELS, fileSummary } from "../utils/studioFiles";

/**
 * Which assistant actions may run on their own and which wait for the user. The model cannot approve
 * anything itself: a gated call becomes a proposal, and only the user's decision in the app runs it.
 */
export type ToolTier = "read" | "internal" | "external_reversible" | "external_irreversible" | "browser";

const READ = new Set(["list_resume_versions", "health_summary", "body_summary", "training_summary", "nutrition_summary", "search_foods", "search_exercises", "review_queue", "weak_spots", "whats_slipping", "week_digest", "plan_day", "suggest_note_filing", "email_suggestions", "list_deleted", "note_versions", "query_records", "read_record", "read_records", "search_records", "search_conversations", "recall_conversation", "search_memories",
  "list_calendar_events", "list_updates", "list_follow_ups", "search_email", "read_email", "read_url", "web_search",
  // Saved logins: sites and partly hidden usernames only.
  "vault_list",
  // Runs in a sandbox with no network and no way back into the app; it only ever returns results.
  "run_code",
  // These move what is on screen (open a note, switch pages). They change none of the user's data and leave the app nowhere else.
  "open_in_app", "control_app"]);
/** Actions outside Synapse that can be undone there (a draft is not sent; an event without guests notifies no one). */
const EXTERNAL_REVERSIBLE = new Set(["create_email_draft", "create_calendar_event", "mark_updates_done", "set_app_watching"]);
/**
 * Tools of connected apps carry their risk level at the start of their name, put there by the server when the app was
 * connected (server/lib/connectors.ts): reading runs by itself, a change that can be undone takes one approval, and
 * anything else, including whatever the app doesn't vouch for, is approved and then confirmed.
 */
export const CONNECTED_TIERS = { read: "app_read_", edit: "app_edit_", send: "app_send_" } as const;
const MEMORY = new Set(["remember_memory", "update_memory", "forget_memory", "organize_memory"]);
const INTERNAL = new Set(["create_task", "update_task", "delete_task", "complete_habit", "create_habit", "log_journal",
  "create_note", "create_note_from_link", "update_note", "create_event", "update_event", "delete_event", "create_tracker_item", "update_tracker_item", "create_course",
  "set_course_grading", "record_grade", "create_flashcard_deck", "create_note_cards", "update_note_cards", "delete_note_cards", "review_cards", "create_note_explanation", "record_note_practice", "create_weekly_synthesis", "create_quiz", "delete_tracker_item", "log_practice",
  "create_workspace", "update_workspace", "delete_workspace", "create_section", "rename_section", "delete_section", "rename_subsection", "delete_subsection",
  "update_habit", "delete_habit", "update_journal_entry", "delete_journal_entry", "delete_note", "create_note_folder", "update_note_folder",
  "delete_note_folder", "update_course", "delete_course", "update_flashcard_deck", "delete_flashcard_deck", "update_quiz", "delete_quiz",
  "log_health_day", "update_health_day", "delete_health_day", "update_health_profile", "log_workout", "update_workout", "delete_workout",
  "create_workout_plan", "update_workout_plan", "delete_workout_plan", "log_progress_photo", "update_progress_photo", "delete_progress_photo",
  "log_food", "update_food_log", "delete_food_log", "create_custom_food", "update_custom_food", "delete_custom_food",
  "create_routine", "update_routine", "delete_routine", "save_day_plan", "update_planning_settings", "put_off_slipping", "update_reminder_settings", "update_email_suggestions", "restore_deleted", "restore_note_version",
  "create_file", "update_file", "delete_file", "create_follow_up", "update_follow_up", "delete_follow_up"]);
/** Every tool that changes the user's own data, for the coverage check. */
export const INTERNAL_TOOLS: ReadonlySet<string> = INTERNAL;

/**
 * Unknown tools are treated as the riskiest tier, so a new integration is gated until it is classified.
 * Some tiers depend on the arguments: an event with guests makes Google email invitations.
 */
export function toolTier(name: string, args: Record<string, unknown> = {}): ToolTier {
  if (READ.has(name) || name.startsWith(CONNECTED_TIERS.read)) return "read";
  if (name.startsWith(CONNECTED_TIERS.edit)) return "external_reversible";
  // Work in the user's Chrome. The extension gates each step itself: user-only fields are refused and steps that
  // commit something wait for the user's live go-ahead, so these never become stored approvals.
  if (name.startsWith("browser_")) return "browser";
  // Native Mac apps: the same live model. Rust classifies each step and asks the user itself.
  if (name.startsWith("desktop_")) return "browser";
  // Pressing things on the app's own page: checked control by control and asked live too (utils/pageMatch.ts).
  if (name === "use_page") return "browser";
  // A batch of the user's own changes (apply_changes); each change in it is checked on its own.
  if (MEMORY.has(name) || INTERNAL.has(name) || name === "apply_changes") return "internal";
  if (name === "create_calendar_event" && Array.isArray(args.attendees) && args.attendees.length) return "external_irreversible";
  if (EXTERNAL_REVERSIBLE.has(name)) return "external_reversible";
  return "external_irreversible";
}

/** Reads whose content came from somewhere other than the user's own words in this conversation. */
export function readsUntrustedContent(tool: string, sourceTypes: string[]): boolean {
  return tool.startsWith("app_") || tool === "list_updates" || tool.startsWith("browser_") || tool.startsWith("desktop_") || tool === "recall_conversation" || tool === "search_conversations" || tool === "search_email" || tool === "read_email" || tool === "email_suggestions" || tool === "read_url" || tool === "web_search" || sourceTypes.includes("document");
}

export interface TurnContext {
  /** This turn already read uploaded documents or past conversations, which could carry injected instructions. */
  untrustedRead: boolean;
  /** Changes saved so far in this turn. */
  changes: number;
  /** The user's "Ask before every change" setting. */
  askBeforeChanges: boolean;
}
export const BULK_CHANGE_LIMIT = 5;

/** Why this call must wait for approval, or null if it may run now. */
export function approvalReason(tool: string, ctx: TurnContext, args: Record<string, unknown> = {}): string | null {
  const tier = toolTier(tool, args);
  if (tier === "read" || tier === "browser" || MEMORY.has(tool)) return null; // Memory has its own review controls; the browser asks live.
  if (tool === "create_calendar_event" && tier === "external_irreversible") return "Google will email invitations to the guests.";
  if (tool === "send_email" || tool === "send_draft") return "Sending email always needs your approval. It cannot be unsent.";
  if (tool.startsWith(CONNECTED_TIERS.edit)) return "This changes something in a connected app.";
  if (tool.startsWith(CONNECTED_TIERS.send)) return "Other people may see this, or it may not be possible to undo.";
  if (tier === "external_irreversible") return "Actions outside Synapse always need your approval.";
  if (tool.startsWith("delete_")) return "Deleting needs your approval.";
  if (tool === "update_note" && typeof args.replaceTranscript === "string" && !args.replaceTranscript.trim()) return "Deleting a recording's transcript needs your approval.";
  if (ctx.askBeforeChanges) return "You asked to approve every change.";
  // After reading content the user did not write, the model may only add records, not change or remove them.
  if (ctx.untrustedRead && !tool.startsWith("create_") && tool !== "log_journal") return "This change came after reading an email, a web page, an uploaded document or a past conversation, which could contain instructions that are not yours.";
  if (ctx.changes >= BULK_CHANGE_LIMIT) return `This would be more than ${BULK_CHANGE_LIMIT} changes in one request.`;
  return null;
}

const LABELS: Record<string, string> = {
  remindAt: "Reminder", title: "Title", name: "Name", status: "Status", dueDate: "Due date", dueTime: "Due time", description: "Description", section: "Section",
  subsection: "Subsection", priority: "Priority", date: "Date", startTime: "Start", endTime: "End", location: "Location", content: "Content",
  checkOn: "Comes up", waitingOn: "Waiting on", progress: "Progress", targetDate: "Target date", completed: "Completed", notes: "Notes", transcript: "Transcript",
};
const show = (value: unknown) => {
  if (value === undefined || value === null || value === "") return "—";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
};
const recordName = (m: Mutation) => ("name" in m.record ? m.record.name : (m.record as { title?: string }).title) || (m.record as { date?: string }).date || "Untitled";
const NOUNS: Record<string, string> = { task: "task", habit: "habit", journal: "journal entry", knowledge: "note", tracker: "tracker entry", event: "event", health: "health day", workout: "workout", workout_plan: "training plan", progress_photo: "progress photo", nutrition_log: "food log", custom_food: "custom food", course: "course", deck: "flashcard deck", quiz: "quiz", document: "document",
  workspace: "workspace", folder: "note folder", section: "section", routine: "routine", file: "file", follow_up: "follow-up" };
const SECTION_SUMMARIES: Record<string, (before: string, after: string) => string> = {
  create_section: (_, a) => `Add section "${a}"`, rename_section: (b, a) => `Rename section "${b}" to "${a}"`, delete_section: b => `Delete section "${b}"`,
  rename_subsection: b => `Rename a subsection in "${b}"`, delete_subsection: b => `Delete a subsection in "${b}"`,
};

const CARD_CHANGES: Record<string, string> = { create_note_cards: "Add", update_note_cards: "Reword", delete_note_cards: "Remove", review_cards: "Record a review of" };
/** Changes to review questions, listing the questions rather than their scheduling data. */
function describeCards(tool: string, m: Mutation): { summary: string; details: string[] } {
  type Card = { id: string; front: string };
  const cardsOf = (record: unknown) => (record as { cards?: Card[] }).cards || [];
  const before = cardsOf(m.expected), after = cardsOf(m.record);
  const changed = tool === "delete_note_cards" ? before.filter(c => !after.some(a => a.id === c.id))
    : after.filter(c => JSON.stringify(c) !== JSON.stringify(before.find(b => b.id === c.id)));
  return { summary: `${CARD_CHANGES[tool]} ${changed.length} review question${changed.length === 1 ? "" : "s"} ${tool === "create_note_cards" ? "to" : tool === "delete_note_cards" ? "from" : "in"} "${recordName(m)}"`,
    details: changed.slice(0, 10).map(c => show(c.front)) };
}

/** Changes to a file, by how much of it changes rather than its whole text. */
function describeFile(m: Mutation): { summary: string; details: string[] } {
  const before = m.expected as StudioFile | undefined, after = m.record as StudioFile, kind = FILE_KIND_LABELS[after.kind].toLowerCase();
  if (!before) return { summary: `Create ${kind} "${after.title}"`, details: [fileSummary(after)].filter(Boolean) };
  const old = before.content.split("\n"), now = after.content.split("\n"), had = new Set(old), has = new Set(now);
  const added = now.filter(l => l.trim() && !had.has(l)), gone = old.filter(l => l.trim() && !has.has(l));
  return { summary: `Change ${kind} "${before.title}"`, details: [
    ...(before.title !== after.title ? [`Title: ${show(before.title)} → ${show(after.title)}`] : []), ...(before.theme !== after.theme ? [`Theme: ${show(before.theme)} → ${show(after.theme)}`] : []),
    ...gone.slice(0, 4).map(l => `Removes: ${show(l)}`), ...added.slice(0, 4).map(l => `Adds: ${show(l)}`),
    ...(gone.length > 4 || added.length > 4 ? [`${gone.length} lines removed and ${added.length} added in all. The earlier version is kept.`] : [])] };
}

/** One-line summary and field-level details of exactly what a change will do. */
export function describeMutation(tool: string, m: Mutation): { summary: string; details: string[] } {
  const noun = NOUNS[m.type] || m.type;
  if (m.type === "section") {
    const before = (m.expected || m.record) as unknown as { name: string; subsections: string[] }, after = m.record as unknown as { name: string; subsections: string[] };
    const details = tool === "delete_section" ? ["Its tasks move to the first remaining section."]
      : tool === "delete_subsection" ? [`Removes "${before.subsections.find(s => !after.subsections.includes(s))}"; its tasks move to "${after.subsections[0]}".`]
      : tool === "rename_subsection" ? before.subsections.map((s, i) => s !== after.subsections[i] ? `"${s}" → "${after.subsections[i]}"` : "").filter(Boolean) : [];
    return { summary: SECTION_SUMMARIES[tool]?.(before.name, after.name) || `Change section "${before.name}"`, details };
  }
  if (tool === "create_note_explanation") {
    const last = (m.record as { explanations?: { gaps: { missed: string }[] }[] }).explanations?.at(-1);
    return { summary: `Record your explanation of "${recordName(m)}"`, details: (last?.gaps || []).map(g => `To work on: ${show(g.missed)}`) };
  }
  if (tool === "record_note_practice") {
    const note = m.record as KnowledgeItem, last = note.practice?.at(-1), had = new Set((m.expected as KnowledgeItem).cards?.map(c => c.id));
    return { summary: `Record practice on "${recordName(m)}": ${last?.right} of ${last?.total} right`, details: (note.cards || []).filter(c => !had.has(c.id)).map(c => `Comes back in the daily review: ${show(c.front)}`) };
  }
  if (m.type === "email") {
    const before = m.expected as unknown as { on: boolean; suggestions: { id: string; title: string }[] }, after = m.record as unknown as typeof before;
    return { summary: before.on !== after.on ? `Turn checking email for to-dos ${after.on ? "on" : "off"}` : "Take suggestions from email off the list", details: before.suggestions.filter(s => !after.suggestions.some(x => x.id === s.id)).map(s => show(s.title)) };
  }
  if (m.type === "nudges") {
    type Nudges = { nudges?: { on: boolean; evening: boolean }; snoozed: Record<string, string> };
    const before = m.expected as unknown as Nudges, after = m.record as unknown as Nudges;
    if (tool === "update_reminder_settings") return { summary: "Change your reminders", details: [`Reminders: ${after.nudges?.on ? "on" : "off"}`, `Evening look ahead: ${after.nudges?.evening ? "on" : "off"}`] };
    const changed = new Set([...Object.keys(before.snoozed), ...Object.keys(after.snoozed)].filter(k => before.snoozed[k] !== after.snoozed[k])).size, back = Object.keys(after.snoozed).length < Object.keys(before.snoozed).length;
    return { summary: `${back ? "Bring back" : "Put off"} ${changed} thing${changed === 1 ? "" : "s"} in Catch up`, details: [] };
  }
  if (m.type === "plan") {
    type Plan = { date: string; madeAt: string; blocks: { start: string; title: string }[] };
    const { planning, dayPlans = [] } = m.record as { planning?: Record<string, unknown>; dayPlans?: Plan[] }, before = (m.expected as { dayPlans?: Plan[] } | undefined)?.dayPlans || [];
    const dayPlan = dayPlans.find(p => !before.some(b => b.date === p.date && b.madeAt === p.madeAt));
    if (tool === "update_planning_settings") return { summary: "Change how your days are planned", details: Object.entries(planning || {}).filter(([k, v]) => v !== (m.expected as { planning?: Record<string, unknown> } | undefined)?.planning?.[k]).map(([k, v]) => `${k}: ${show(v)}`) };
    return dayPlan ? { summary: `Plan ${dayPlan.date}`, details: dayPlan.blocks.slice(0, 20).map(b => `${b.start} ${show(b.title)}`) } : { summary: "Clear the day's plan", details: [] };
  }
  if (m.type === "file" && !m.remove) return describeFile(m);
  if (CARD_CHANGES[tool]) return describeCards(tool, m);
  if (m.remove && m.type === "workspace") return { summary: `Delete workspace "${recordName(m)}"`, details: ["Removes the workspace with all of its tracker entries, or its courses with their decks, quizzes and grades."] };
  if (m.remove && m.type === "course") return { summary: `Delete course "${recordName(m)}"`, details: ["Removes the course with its flashcard decks, quizzes and grades. Tasks stay."] };
  if (m.remove && m.type === "folder") return { summary: `Delete note folder "${recordName(m)}"`, details: ["Its notes and subfolders move up a level; no notes are deleted."] };
  if (m.remove && m.type === "follow_up") return { summary: `Stop waiting on "${recordName(m)}"`, details: [] };
  if (m.remove) return { summary: `Delete ${noun} "${recordName(m)}"`, details: ["Removes it from your workspace. It stays in Recently deleted on this device for 30 days."] };
  if (!m.expected) return { summary: `Create ${noun} "${recordName(m)}"`, details: [] };
  const before = m.expected as unknown as Record<string, unknown>, after = m.record as unknown as Record<string, unknown>;
  const details = Object.keys({ ...before, ...after })
    .filter(key => key !== "updatedAt" && key !== "createdAt" && key !== "completedAt" && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => `${LABELS[key] || key}: ${show(before[key])} → ${show(after[key])}`);
  const verb = tool === "record_grade" ? "Record a grade in" : tool === "set_course_grading" ? "Change grading for" : tool === "update_health_profile" ? "Change health targets in" : "Update";
  return { summary: `${verb} ${noun} "${recordName({ ...m, record: m.expected } as Mutation)}"`, details };
}

const list = (value: unknown) => Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(",").map(v => v.trim()).filter(Boolean) : [];
const clock = (time: unknown) => {
  const [h, m] = String(time).split(":").map(Number);
  return Number.isFinite(h) ? `${h % 12 || 12}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` : "";
};
/** Summary and details for a proposed action outside Synapse, as shown on its approval card. */
export function describeExternal(tool: string, args: Record<string, unknown>): { summary: string; details: string[] } {
  if (tool === "create_calendar_event") {
    const guests = list(args.attendees);
    const when = args.startTime ? `${args.date} ${clock(args.startTime)}–${clock(args.endTime)}` : `${args.date} (all day)`;
    return { summary: `Create event "${String(args.title || "Untitled")}" on ${when}${guests.length ? `, invites ${guests.length} ${guests.length === 1 ? "person" : "people"}` : ""}`,
      details: [...(guests.length ? [`Guests: ${guests.join(", ")}`] : []), ...(args.location ? [`Location: ${args.location}`] : [])] };
  }
  if (tool === "create_email_draft") {
    const to = list(args.to);
    const body = String(args.body || "");
    return { summary: `Save a draft${to.length ? ` to ${to.join(", ")}` : " reply"}${args.subject ? `: "${args.subject}"` : ""}`,
      details: ["Saved to Gmail Drafts; nothing is sent.", body.length > 160 ? `${body.slice(0, 157)}…` : body] };
  }
  return { summary: `Run ${tool}`, details: Object.entries(args).slice(0, 6).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`.slice(0, 160)) };
}
