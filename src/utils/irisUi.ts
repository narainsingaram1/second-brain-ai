import { normalizeExhibit } from "./study";
import type { BrainState, Habit, IrisCardState, Task } from "../types";
import { getLocalDateString } from "./habitStreaks";
import { extractTextToolCalls } from "./toolMarkup";
import { looseJson } from "./looseJson";
import { describeView, isViewLike, parseView, type ViewSpec } from "./viewSpec";

export type { IrisCardState };

/** Language tag of the fenced block in which the model describes an interactive card. */
export const IRIS_UI_FENCE = "iris-ui";

export interface ChecklistItem { title: string; dueDate?: string; dueTime?: string; priority?: Task["priority"]; section?: string; subsection?: string }
/** exhibit: markdown (a code block, table or text diagram) the question is about, shown above the options. */
export interface QuizQuestion { question: string; options: string[]; answer: number; exhibit?: string; why?: string }
export interface RecordRef { type: string; id: string }
export interface CompareOption { title: string; summary?: string; pros: string[]; cons: string[] }
export type IrisUiSpec =
  | ViewSpec
  | { type: "records"; title?: string; items: Array<{ ref: RecordRef; note?: string }> }
  | { type: "stats"; items: Array<{ label: string; value: string; detail?: string }> }
  | { type: "schedule"; title?: string; items: Array<{ title: string; time?: string; end?: string; note?: string; ref?: RecordRef }> }
  | { type: "compare"; title?: string; recommended?: number; options: CompareOption[] }
  | { type: "steps"; title: string; items: Array<{ title: string; detail?: string }> }
  | { type: "checklist"; title: string; section?: string; subsection?: string; items: ChecklistItem[] }
  | { type: "choices"; question?: string; options: string[] }
  | { type: "quiz"; title: string; questions: QuizQuestion[] }
  | { type: "chart"; habitId: string; weeks: number };

const PRIORITIES: readonly string[] = ["urgent", "high", "medium", "low"];
const text = (value: unknown, max: number) => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};
const list = (value: unknown, max: number): unknown[] => Array.isArray(value) ? value.slice(0, max) : [];
const texts = (value: unknown, max: number, length: number) => list(value, max).map(v => text(v, length)).filter((v): v is string => !!v);
const validDate = (value: unknown) => {
  const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
  return date && !Number.isNaN(new Date(`${date}T12:00:00`).getTime()) ? date : undefined;
};
const validTime = (value: unknown) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;

const REF_TYPES = ["task", "habit", "event", "knowledge", "tracker", "course", "document", "deck", "quiz"];
/** "task:ID" → a reference the card resolves against live records. */
function recordRef(value: unknown): RecordRef | undefined {
  const match = typeof value === "string" ? /^([a-z]+):(\S{1,120})$/.exec(value.trim()) : null;
  return match && REF_TYPES.includes(match[1]) ? { type: match[1], id: match[2] } : undefined;
}
const optional = <K extends string>(key: K, value: string | undefined) => (value ? { [key]: value } : {}) as Partial<Record<K, string>>;

function checklistItem(raw: any): ChecklistItem | undefined {
  const title = text(raw?.title, 160);
  if (!title) return undefined;
  const dueDate = validDate(raw.dueDate), dueTime = dueDate ? validTime(raw.dueTime) : undefined;
  const section = text(raw.section, 60), subsection = text(raw.subsection, 60);
  return { title, ...(dueDate ? { dueDate } : {}), ...(dueTime ? { dueTime } : {}), ...(PRIORITIES.includes(raw.priority) ? { priority: raw.priority } : {}),
    ...(section ? { section } : {}), ...(subsection ? { subsection } : {}) };
}
function quizQuestion(raw: any): QuizQuestion | undefined {
  // Models often use other common quiz field names (prompt, choices, answerIndex, explanation): accept those too.
  const question = text(raw?.question ?? raw?.prompt, 400), options = texts(raw?.options ?? raw?.choices, 6, 200);
  let answer = [raw?.answer, raw?.answerIndex, raw?.correctIndex, raw?.correct].find(Number.isInteger);
  if (answer === undefined && typeof raw?.answer === "string") answer = options.indexOf(raw.answer.trim());
  if (!question || options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) return undefined;
  const why = text(raw.why ?? raw.explanation, 400), exhibit = text(normalizeExhibit(raw.exhibit), 4000);
  return { question, options, answer, ...(exhibit ? { exhibit } : {}), ...(why ? { why } : {}) };
}

/**
 * The model's output is untrusted: returns a clean spec, or null when the block can't be shown. Slips in the JSON are
 * read past, and half-written JSON gives the card so far, so a card can be drawn while it is still being written.
 */
export function parseIrisUi(code: string): IrisUiSpec | null { return readIrisUi(code).spec; }
/** The same, with what had to be left out, worded for the model to fix. */
export function readIrisUi(code: string): { spec: IrisUiSpec | null; issues: string[]; raw: unknown } {
  const raw = looseJson(code).value, issues: string[] = [];
  if (!raw || typeof raw !== "object") return { spec: null, issues, raw };
  const single = Array.isArray(raw) ? null : parseCard(raw);
  return { spec: single ?? (isViewLike(raw) ? parseView(raw, parseCard, issues) : null), issues, raw };
}
/** The ready-made cards, each with its own behavior. */
function parseCard(raw: any): IrisUiSpec | null {
  const title = text(raw?.title, 120);
  switch (raw?.type) {
    case "records": {
      const items = list(raw.items, 60).map((item: any) => {
        const ref = recordRef(item?.ref);
        return ref ? { ref, ...optional("note", text(item.note, 200)) } : undefined;
      }).filter(<T,>(i: T | undefined): i is T => !!i);
      return items.length ? { type: "records", ...optional("title", title), items } : null;
    }
    case "stats": {
      // Figures with a live source, a trend or a change are the composed card's.
      if (list(raw.items, 12).some((i: any) => i?.live || i?.trend || i?.delta !== undefined || i?.unit)) return null;
      const items = list(raw.items, 8).map((item: any) => {
        const label = text(item?.label, 40), value = text(typeof item?.value === "number" ? String(item.value) : item?.value, 24);
        return label && value ? { label, value, ...optional("detail", text(item.detail, 60)) } : undefined;
      }).filter(<T,>(i: T | undefined): i is T => !!i);
      return items.length >= 2 ? { type: "stats", items } : null;
    }
    case "schedule": {
      const items = list(raw.items, 60).map((item: any) => {
        const itemTitle = text(item?.title, 120);
        if (!itemTitle) return undefined;
        const time = validTime(item.time), end = time ? validTime(item.end) : undefined, ref = recordRef(item.ref);
        return { title: itemTitle, ...optional("time", time), ...optional("end", end), ...optional("note", text(item.note, 200)), ...(ref ? { ref } : {}) };
      }).filter(<T,>(i: T | undefined): i is T => !!i);
      return items.length ? { type: "schedule", ...optional("title", title), items } : null;
    }
    case "compare": {
      const options = list(raw.options, 6).map((option: any) => {
        const optionTitle = text(option?.title, 80);
        return optionTitle ? { title: optionTitle, ...optional("summary", text(option.summary, 200)), pros: texts(option.pros, 5, 120), cons: texts(option.cons, 5, 120) } : undefined;
      }).filter(<T,>(i: T | undefined): i is T => !!i);
      if (options.length < 2) return null;
      const recommended = Number.isInteger(raw.recommended) && raw.recommended >= 0 && raw.recommended < options.length ? raw.recommended : undefined;
      return { type: "compare", ...optional("title", title), ...(recommended !== undefined ? { recommended } : {}), options };
    }
    case "steps": {
      const items = list(raw.items, 40).map((item: any) => {
        const stepTitle = text(item?.title, 160);
        return stepTitle ? { title: stepTitle, ...optional("detail", text(item.detail, 300)) } : undefined;
      }).filter(<T,>(i: T | undefined): i is T => !!i);
      return title && items.length ? { type: "steps", title, items } : null;
    }
    case "checklist": {
      const items = list(raw.items, 40).map(checklistItem).filter((i): i is ChecklistItem => !!i);
      if (!title || !items.length) return null;
      const section = text(raw.section, 60), subsection = text(raw.subsection, 60);
      return { type: "checklist", title, ...(section ? { section } : {}), ...(subsection ? { subsection } : {}), items };
    }
    case "choices": {
      const options = [...new Set(texts(raw.options, 12, 120))], question = text(raw.question, 200);
      return options.length >= 2 ? { type: "choices", ...(question ? { question } : {}), options } : null;
    }
    case "quiz": {
      const questions = list(raw.questions, 30).map(quizQuestion).filter((q): q is QuizQuestion => !!q);
      return title && questions.length ? { type: "quiz", title, questions } : null;
    }
    case "chart": {
      const habitId = text(raw.habitId, 120);
      if (!habitId) return null;
      return { type: "chart", habitId, weeks: Number.isInteger(raw.weeks) ? Math.min(26, Math.max(4, raw.weeks)) : 8 };
    }
    default: return null;
  }
}

const cite = (ref: RecordRef) => `[${ref.type}:${ref.id}]`;
const timeRange = (time?: string, end?: string) => time ? `${time}${end ? `–${end}` : ""} ` : "";
function describe(spec: IrisUiSpec, state?: BrainState | null): string {
  if (spec.type === "view") return describeView(spec, inner => describe(inner, state), state);
  const heading = "title" in spec && spec.title ? [spec.title] : [];
  switch (spec.type) {
    case "records": return [...heading, ...spec.items.map(i => `- ${cite(i.ref)}${i.note ? ` — ${i.note}` : ""}`)].join("\n");
    case "stats": return spec.items.map(i => `- ${i.label}: ${i.value}${i.detail ? ` (${i.detail})` : ""}`).join("\n");
    case "schedule": return [...heading, ...spec.items.map(i => `- ${timeRange(i.time, i.end)}${i.title}${i.note ? ` — ${i.note}` : ""}`)].join("\n");
    case "compare": return [...heading, ...spec.options.map((o, i) => [`${o.title}${i === spec.recommended ? " (recommended)" : ""}${o.summary ? `: ${o.summary}` : ""}`,
      ...o.pros.map(p => `  + ${p}`), ...o.cons.map(c => `  - ${c}`)].join("\n"))].join("\n");
    case "steps": return [...heading, ...spec.items.map((i, n) => `${n + 1}. ${i.title}${i.detail ? ` — ${i.detail}` : ""}`)].join("\n");
    case "checklist": return [spec.title, ...spec.items.map(i => `- ${i.title}${i.dueDate ? ` (${i.dueDate})` : ""}`)].join("\n");
    case "choices": return [...(spec.question ? [spec.question] : []), ...spec.options.map(o => `- ${o}`)].join("\n");
    case "quiz": return [spec.title, ...spec.questions.map((q, i) => `${i + 1}. ${q.question}${q.exhibit ? `\n${q.exhibit}` : ""}\n${q.options.map(o => `   - ${o}`).join("\n")}\n   Answer: ${q.options[q.answer]}`)].join("\n");
    case "chart": return "";
  }
}

/**
 * Repairs a saved assistant reply in which the model wrote its tool calls as text (see utils/toolMarkup): card
 * calls become real card blocks and every other call is removed, so raw call markup is never shown.
 */
export function repairLeakedToolCalls(content: string): string {
  if (!content || !/<|\[TOOL_CALLS\]/.test(content)) return content;
  const { rest, calls } = extractTextToolCalls(content, ["show_card"]);
  if (rest === content.trim() && !calls.length) return content;
  const cards = calls.filter(c => c.name === "show_card").map(c => {
    const card = c.params?.card ?? c.args?.card;
    return typeof card === "string" ? card.trim() : card && typeof card === "object" ? JSON.stringify(card) : "";
  }).filter(card => card && parseIrisUi(card));
  return [rest, ...cards.map(card => `\`\`\`${IRIS_UI_FENCE}\n${card}\n\`\`\``)].filter(Boolean).join("\n\n");
}

/** Replaces card blocks with readable text, for anywhere that can't show a card (copy, notes, Telegram). */
export function plainIrisUi(content: string, state?: BrainState | null): string {
  if (!content.includes(`\`\`\`${IRIS_UI_FENCE}`)) return content;
  const output: string[] = [];
  let block: string[] | null = null;
  const flush = () => {
    const spec = block ? parseIrisUi(block.join("\n")) : null;
    if (spec) output.push(describe(spec, state));
    block = null;
  };
  for (const line of content.split("\n")) {
    if (block) { if (line.trim() === "```") flush(); else block.push(line); }
    else if (line.trim() === `\`\`\`${IRIS_UI_FENCE}`) block = [];
    else output.push(line);
  }
  block = null; // A block that never closed is an interrupted reply, with nothing readable in it.
  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface HabitWeek { label: string; done: number; current: boolean }
export const habitWeeklyTarget = (habit: Pick<Habit, "frequency">) => habit.frequency === "daily" ? 7 : habit.frequency === "weekdays" ? 5 : 2;

/** Days completed in each of the last few Monday-to-Sunday weeks, oldest first, always from the habit's real history. */
export function habitWeeks(habit: Pick<Habit, "history">, weeks: number, today = new Date()): HabitWeek[] {
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7, 12);
  return Array.from({ length: weeks }, (_, index) => {
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - (weeks - 1 - index) * 7, 12);
    let done = 0;
    for (let day = 0; day < 7; day++) if (habit.history?.[getLocalDateString(new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, 12))]) done++;
    return { label: start.toLocaleDateString(undefined, { month: "short", day: "numeric" }), done, current: index === weeks - 1 };
  });
}
