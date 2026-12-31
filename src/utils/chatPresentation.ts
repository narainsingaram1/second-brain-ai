import { AIMessage, BrainState } from "../types";
import { plainIrisUi, repairLeakedToolCalls } from "./irisUi";

export type ChatSource = NonNullable<AIMessage["sources"]>[number];
export const REFERENCE_TYPES = ["task", "habit", "journal", "knowledge", "event", "tracker", "course", "document", "deck", "quiz", "health", "workout", "workout_plan", "progress_photo", "nutrition_log", "custom_food", "file", "checkin", "experiment"] as const;
export const REFERENCE_PATTERN = new RegExp(`\\[(${REFERENCE_TYPES.join("|")}):([^\\]\\n]+)\\]`, "g");
export function findRecord(state: BrainState | null | undefined, type: string, id: string) {
  if (!state) return undefined;
  switch (type) {
    case "task": return state.tasks.find(r => r.id === id);
    case "habit": return state.habits.find(r => r.id === id);
    case "journal": return state.journalEntries.find(r => r.id === id);
    case "knowledge": return state.knowledgeItems.find(r => r.id === id);
    case "event": return state.events?.find(r => r.id === id);
    case "tracker": return state.trackerItems?.find(r => r.id === id);
    case "course": return state.study?.courses.find(r => r.id === id);
    case "document": return state.study?.documents.find(r => r.id === id);
    case "deck": return state.study?.decks.find(r => r.id === id);
    case "quiz": return state.study?.quizzes.find(r => r.id === id);
    case "health": return state.healthDays?.find(r => r.id === id);
    case "workout": return state.workouts?.find(r => r.id === id);
    case "workout_plan": return state.workoutPlans?.find(r => r.id === id);
    case "progress_photo": return state.progressPhotos?.find(r => r.id === id);
    case "nutrition_log": return state.nutritionLogs?.find(r => r.id === id);
    case "custom_food": return state.customFoods?.find(r => r.id === id);
    case "file": return state.studioFiles?.find(r => r.id === id);
    case "checkin": return state.checkIns?.find(r => r.id === id);
    case "experiment": return state.experiments?.find(r => r.id === id);
    default: return undefined;
  }
}
export function referenceTitle(type: string, id: string, sources?: AIMessage["sources"], state?: BrainState | null): string {
  const record = findRecord(state, type, id);
  if (record) {
    if ("name" in record) return record.name;
    if ("title" in record && record.title) return record.title;
    if ("subject" in record && record.subject) return record.subject;
    if ("imageRef" in record && "date" in record) return `${String((record as { pose?: string }).pose || "front")} photo (${record.date})`;
    if ("date" in record) return `${type === "checkin" ? "Check-in" : "Health"} ${record.date}`;
    return "Untitled";
  }
  return sources?.find(s => s.type === type && s.id === id)?.title || `Unavailable ${type === "knowledge" ? "note" : type.replace(/_/g, " ")}`;
}
/** Citations after dates or other details can still refer to a title already written on that line. */
export function mentionsRecordTitle(text: string, title: string): boolean {
  const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase()
    .replace(/[*`]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
  const line = normalize(text.replace(REFERENCE_PATTERN, ""));
  const name = normalize(title);
  if (!name) return false;
  const word = /[\p{L}\p{N}_]/u;
  for (let index = line.indexOf(name); index >= 0; index = line.indexOf(name, index + name.length)) {
    if (!word.test(line[index - 1] || "") && !word.test(line[index + name.length] || "")) return true;
  }
  return false;
}

export function readableMessage(message: Pick<AIMessage, "content" | "sources">, state?: BrainState | null): string {
  return plainIrisUi(repairLeakedToolCalls(message.content), state).replace(REFERENCE_PATTERN, (_, type: string, id: string) => referenceTitle(type, id, message.sources, state));
}
export function conversationTitle(messages: AIMessage[]): string {
  const first = messages.find(m => m.role === "user");
  return first?.content.trim().replace(/\s+/g, " ").slice(0, 72)
    || (first?.attachments?.length ? `Image: ${first.attachments[0].name}` : "New conversation");
}
export function isNearBottom(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight < 100;
}
export function formatRecordDate(value?: string): string {
  if (!value) return "No due date";
  const date = new Date(`${value}T12:00:00`);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : value;
}
