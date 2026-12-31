import { stripNoteFormatting } from "../utils/noteFormat";
import { BrainState, TrackerItem } from "../types";
import { healthMetric } from "../utils/health";
import { MEASUREMENT_DEFS, poseLabel } from "../utils/bodyProgress";
import { eventTimeLabel, formatTime } from "../utils/events";
import { getLocalDateString } from "../utils/habitStreaks";
import { noteCards } from "../utils/review";
import { bestScore, courseLabel, courseTasks, dueCards, studyOf } from "../utils/study";
import { gradingForAssistant } from "../utils/grades";
import { cachedDocumentText } from "./studyDocuments";
import { providerFetch } from "./providerTransport";
import { fileForAssistant } from "./fileTools";
import { hasInlineImages, hideNoteImages } from "../utils/noteImages";

export type RecordType = "task" | "habit" | "journal" | "knowledge" | "tracker" | "event" | "course" | "document" | "deck" | "quiz" | "health" | "workout" | "workout_plan" | "progress_photo" | "nutrition_log" | "custom_food" | "file" | "checkin" | "experiment";

function trackerDate(item: TrackerItem): string | undefined {
  if (item.kind === "job_application" && typeof item.fields.appliedDate === "string") return item.fields.appliedDate;
  if (typeof item.fields.lastPractice === "string") return item.fields.lastPractice;
  return undefined;
}
/**
 * Per-request lookups for code that runs outside the browser (the server agent). Passed explicitly rather
 * than set globally, so concurrent requests from different accounts never share them.
 */
export interface RetrievalContext {
  /** Extracted text of an uploaded course document. Defaults to this browser's document cache. */
  documentText?: (id: string) => string | undefined;
  /** Awaited before each read tool runs; loads what `documentText` serves on first use instead of on every turn. */
  prepare?: () => Promise<void>;
  /** Where passage embeddings are cached. Defaults to this browser's IndexedDB. */
  embeddingCache?: EmbeddingCache;
  /** The user's AI provider address, when running outside the browser. */
  providerBase?: string;
}
/**
 * Where passage embeddings are cached. `getMany`/`putMany` let a search look up every passage in one round
 * trip (one database query, one IndexedDB transaction) instead of one per passage.
 */
export interface EmbeddingCache {
  get(key: string): Promise<number[] | undefined>;
  put(key: string, vector: number[]): Promise<void>;
  getMany?(keys: string[]): Promise<Map<string, number[]>>;
  putMany?(entries: Array<[string, number[]]>): Promise<void>;
}
export interface BrainRecord { id: string; type: RecordType; title: string; date?: string; text: string; index: string; data: Record<string, unknown> }
export interface Source { id: string; type: string; title: string; snippet: string; offset?: number; /** Web pages only. */ url?: string }

const list = (items: unknown) => Array.isArray(items) ? items.filter(x => typeof x === "string" && x.trim()).join(", ") : "";
const checklist = (items: unknown) => Array.isArray(items)
  ? items.map((x: any) => x && typeof x.title === "string" ? `[${x.completed ? "x" : " "}] ${x.title}` : "").filter(Boolean).join("; ") : "";
/** Notes may be stored as HTML or carry [[Wiki-Links]] / @[Label](synapse://type/id); index readable prose only. */
function plain(text: unknown): string {
  if (typeof text !== "string") return "";
  const cleanedLinks = stripNoteFormatting(text)
    .replace(/@\[([^\]\n]+)\]\(synapse:\/\/[a-z]+\/[^\s)]+\)/g, "$1")
    .replace(/\[\[(?:[a-z]+:[^|\]]+\|)?([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => (b || a));
  if (!/<[a-z][\s\S]*>/i.test(cleanedLinks)) return cleanedLinks;
  return cleanedLinks.replace(/<(?:br|\/p|\/h[1-6]|\/li|\/div)\s*\/?>/gi, "\n").replace(/<h([1-6])[^>]*>/gi, (_, n) => "\n" + "#".repeat(Number(n)) + " ")
    .replace(/<li[^>]*>/gi, "- ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
const lines = (...parts: Array<string | false | undefined>) => parts.filter(Boolean).join("\n");

/**
 * Readable text for search and embeddings. Raw JSON (IDs, booleans, field names) dilutes
 * embeddings and matches every query on keys like "status"; this keeps only meaning.
 */
export function recordProse(type: RecordType, d: any): string {
  switch (type) {
    case "task": return lines(`Task: ${d.title}`, `${d.status === "completed" || d.completed ? "Completed" : d.status === "in_progress" ? "In progress" : "Not started"}, ${d.priority} priority, ${d.section}${d.subsection ? ` / ${d.subsection}` : ""}${d.dueDate ? `, due ${d.dueDate}${d.dueTime ? ` at ${formatTime(d.dueTime)}` : ""}` : ", no due date"}${d.remindAt ? `, reminder ${d.remindAt.replace("T", " ")}` : ""}`,
      list(d.tags) && `Tags: ${list(d.tags)}`, d.description && `Details: ${d.description}`, checklist(d.subtasks) && `Subtasks: ${checklist(d.subtasks)}`);
    case "habit": return lines(`Habit: ${d.name}`, `${d.frequency}${d.timeOfDay ? `, ${d.timeOfDay}` : ""}, ${d.streak}-day streak (best ${d.bestStreak})`, d.description && `Details: ${d.description}`);
    case "journal": return lines(`Journal: ${d.title} (${d.date}), mood ${d.mood}`, list(d.wins) && `Wins: ${list(d.wins)}`, list(d.challenges) && `Challenges: ${list(d.challenges)}`,
      plain(d.content), list(d.tags) && `Tags: ${list(d.tags)}`, d.aiReflection && `Reflection: ${d.aiReflection}`);
    case "knowledge": return lines(`Note: ${d.title || d.subject}`, list(d.tags) && `Tags: ${list(d.tags)}`, d.summary && !String(d.content || "").startsWith(d.summary) && `Summary: ${d.summary}`, plain(d.content),
      d.transcript && `Transcript of the recording:\n${d.transcript}`);
    case "event": return lines(`${String(d.kind || "event").replace(/^./, (c: string) => c.toUpperCase())}: ${d.title}`, `${d.date}, ${eventTimeLabel(d)}`,
      d.location && `Location: ${d.location}`, list(d.attendees) && `With: ${list(d.attendees)}`, d.link && "Has a meeting link", d.notes && `Notes: ${d.notes}`);
    case "course": return lines(`Course: ${d.label}`, d.term && `Term: ${d.term}`, d.instructor && `Instructor: ${d.instructor}`,
      `${d.documentCount} documents, ${d.deckCount} flashcard decks (${d.cardsDue} cards due), ${d.quizCount} practice quizzes, ${d.openTasks} open tasks`,
      list(d.documentNames) && `Materials: ${list(d.documentNames)}`, list(d.folderNames) && `Folders: ${list(d.folderNames)}`,
      d.grading && `Grade: ${d.grading.currentGrade ?? "no scores yet"}${d.grading.currentGrade !== null ? `% (${d.grading.letter})` : ""}, ${d.grading.completedPercentOfCourse}% of the course graded`,
      d.grading && `Grade categories: ${d.grading.categories.map((c: any) => `${c.name} ${c.weight}%${c.average !== null ? ` avg ${c.average}%` : ""}`).join(", ")}`);
    case "document": return lines(`Course document: ${d.name} (${d.course}${d.folder ? ` / ${d.folder}` : ""})`, d.summary && `Summary: ${d.summary}`,
      d.content || "[The extracted text of this document is not loaded on this device.]");
    case "deck": return lines(`Flashcard deck: ${d.title} (${d.course})`, `${d.cardCount} cards, ${d.cardsDue} due for review today`,
      ...(Array.isArray(d.cards) ? d.cards.map((c: any, i: number) => `${i + 1}. Q: ${c.front}\nA: ${c.back}`) : []));
    case "quiz": return lines(`Practice quiz: ${d.title} (${d.course})`,
      `${d.questionCount} questions; ${d.attemptCount ? `taken ${d.attemptCount} times, best ${d.bestScore}%, last ${d.lastScore}` : "not taken yet"}`,
      ...(Array.isArray(d.questions) ? d.questions.map((q: any, i: number) => `${i + 1}. ${q.prompt}${q.choices ? ` [${q.choices.join(" | ")}]` : ""} Answer: ${q.answer}`) : []));
    case "health": {
      const metrics = Object.entries(d.metrics || {}).map(([k, v]) => { const m = healthMetric(k); return m ? `${m.label}: ${v} ${m.unit}` : ""; }).filter(Boolean);
      return lines(`Health on ${d.date}`, ...metrics, d.sleepStart && d.sleepEnd && `Slept ${d.sleepStart.slice(11)} to ${d.sleepEnd.slice(11)}`,
        Array.isArray(d.workouts) && d.workouts.length > 0 && `Workouts: ${d.workouts.map((w: any) => `${w.type} ${w.minutes} min${w.avgHr ? ` avg ${w.avgHr} bpm` : ""}`).join("; ")}`,
        list(d.tags) && `Tags: ${list(d.tags)}`, d.note && `Note: ${d.note}`);
    }
    case "workout": {
      const set = (s: any) => [s.kind && s.kind !== "working" ? `${s.kind} ` : "", s.weightKg ? `${s.weightKg} kg × ` : "", s.reps ? `${s.reps}` : "",
        s.seconds ? ` ${s.seconds}s` : "", s.distanceKm ? ` ${s.distanceKm} km` : "", s.rpe ? ` @RPE ${s.rpe}` : ""].join("").trim();
      return lines(`Workout: ${d.name} on ${d.date}${d.durationMin ? `, ${d.durationMin} min` : ""}${d.startedAt && !d.finishedAt ? " (in progress)" : ""}`,
        ...(Array.isArray(d.exercises) ? d.exercises.map((e: any) => `${e.name}: ${(e.sets || []).map(set).filter(Boolean).join(", ") || "no sets"}${e.note ? ` (${e.note})` : ""}`) : []),
        d.note && `Note: ${d.note}`);
    }
    case "workout_plan":
      return lines(`Training plan: ${d.name}${d.active ? " (active)" : ""}`, d.description,
        ...(Array.isArray(d.days) ? d.days.map((day: any) => `${day.name} [day:${day.id}]${day.weekdays?.length ? ` on ${day.weekdays.map((n: number) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][n]).join("/")}` : ""}: ${(day.exercises || []).map((e: any) => `${e.name} ${e.sets}×${e.reps}`).join(", ")}`) : []));
    case "progress_photo": {
      const meas = d.measurements && typeof d.measurements === "object"
        ? MEASUREMENT_DEFS.filter(m => typeof d.measurements[m.key] === "number").map(m => `${m.label}: ${d.measurements[m.key]} cm`).join(", ")
        : "";
      return lines(
        `Progress photo: ${poseLabel(d.pose)} on ${d.date}${d.time ? ` at ${d.time}` : ""}${d.milestone ? " (milestone)" : ""}`,
        d.weightKg !== undefined && `Weight: ${d.weightKg} kg`,
        d.bodyFatPct !== undefined && `Body fat: ${d.bodyFatPct}%`,
        meas && `Measurements: ${meas}`,
        d.phase && `Phase: ${d.phase}`,
        list(d.tags) && `Tags: ${list(d.tags)}`,
        d.note && `Note: ${d.note}`
      );
    }
    case "nutrition_log": {
      const n = d.nutrients || {};
      return lines(
        `Food log (${d.meal || "meal"}) on ${d.date}: ${d.name}${d.brand ? ` (${d.brand})` : ""}`,
        `${d.amount} ${d.unit} (${d.grams} g)`,
        `${Math.round(n.calories || 0)} kcal · P ${n.proteinG || 0}g · C ${n.carbsG || 0}g · F ${n.fatG || 0}g${n.fiberG ? ` · Fiber ${n.fiberG}g` : ""}${n.sugarG ? ` · Sugar ${n.sugarG}g` : ""}${n.sodiumMg ? ` · Sodium ${Math.round(n.sodiumMg)}mg` : ""}`,
        d.note && `Note: ${d.note}`
      );
    }
    case "checkin": return lines(`Check-in on ${d.date}`, ["mood", "energy", "focus", "stress"].filter(k => d[k]).map(k => `${k} ${d[k]} of 5`).join(", "), list(d.factors) && `That day: ${list(d.factors)}`, d.note && `Note: ${d.note}`);
    case "experiment": return lines(`Experiment: ${d.title}`, `The change: ${d.change}`, d.otherwise && `Other days: ${d.otherwise}`, `Judged by ${d.outcomeLabel}, ${d.weeks} weeks from ${d.startsOn}${d.stoppedOn ? `, ended early on ${d.stoppedOn}` : ""}`, d.note && `Note: ${d.note}`);
    case "custom_food": {
      const n = d.nutrientsPer100g || {};
      return lines(
        `Custom food: ${d.name}${d.brand ? ` (${d.brand})` : ""}`,
        `Serving: ${d.servingLabel} (${d.servingGrams} g)`,
        `Per 100g: ${Math.round(n.calories || 0)} kcal · P ${n.proteinG || 0}g · C ${n.carbsG || 0}g · F ${n.fatG || 0}g${n.sodiumMg ? ` · Sodium ${Math.round(n.sodiumMg)}mg` : ""}`
      );
    }
    case "file": return lines(`File (${d.kind}): ${d.title}`, d.kind === "page" ? plain(String(d.content).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")) : d.content);
    case "tracker": {
      const fields = Object.entries(d.fields || {}).filter(([, v]) => (typeof v === "string" && v.trim() && !/^https?:/i.test(v)) || typeof v === "number")
        .map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ")}: ${v}`);
      return lines(`${String(d.kind || "tracker").replace(/_/g, " ")}: ${d.title}`, d.subject && d.subject !== d.title && `Subject: ${d.subject}`, `Status: ${String(d.status).replace(/_/g, " ")}`,
        ...fields, list(d.tags) && `Tags: ${list(d.tags)}`, d.notes && `Notes: ${d.notes}`);
    }
  }
}
/** Course material flattened into readable records. Document text comes from the loaded text cache. */
function groupByKey<T>(items: T[], getKey: (item: T) => string | null | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}
function studyRecords(state: BrainState, ctx?: RetrievalContext) {
  const documentText = ctx?.documentText ?? cachedDocumentText;
  const study = studyOf(state);
  const today = getLocalDateString();
  const courses = new Map(study.courses.map(c => [c.id, c]));
  const foldersById = new Map(study.folders.map(f => [f.id, f.name]));
  const foldersByCourse = groupByKey(study.folders, f => f.courseId);
  const docsByCourse = groupByKey(study.documents, d => d.courseId);
  const decksByCourse = groupByKey(study.decks, d => d.courseId);
  const quizzesByCourse = groupByKey(study.quizzes, q => q.courseId);
  // Pre-filter incomplete academic tasks once so computing openTasks across many courses stays linear in open items.
  const openTasksState: BrainState = {
    ...state,
    tasks: state.tasks.filter(t => t.status !== "completed" && !!t.subsection),
  };
  const folderName = (id: string | null) => (id ? foldersById.get(id) : undefined);
  const label = (courseId: string) => { const c = courses.get(courseId); return c ? courseLabel(c) : "Unknown course"; };
  const section = (courseId: string) => { const c = courses.get(courseId); return c ? c.code || c.name : undefined; };
  return [
    ...study.courses.map(c => {
      const decks = decksByCourse.get(c.id) || [];
      const docs = docsByCourse.get(c.id) || [];
      const folders = foldersByCourse.get(c.id) || [];
      const quizzes = quizzesByCourse.get(c.id) || [];
      const data = { ...c, label: courseLabel(c), section: c.code || c.name, documentCount: docs.length, documentNames: docs.map(d => d.name),
        folderNames: folders.map(f => f.name), deckCount: decks.length,
        cardsDue: decks.reduce((n, d) => n + dueCards(d, today).length, 0), quizCount: quizzes.length,
        openTasks: courseTasks(openTasksState, c).length, grading: gradingForAssistant(c.grading) };
      return { type: "course" as const, title: courseLabel(c), date: undefined, data, source: data as unknown };
    }),
    ...study.documents.map(d => {
      const data = { ...d, course: label(d.courseId), section: section(d.courseId), folder: folderName(d.folderId), content: documentText(d.id) };
      return { type: "document" as const, title: d.name, date: d.createdAt.slice(0, 10), data, source: data as unknown };
    }),
    ...study.decks.map(d => {
      const due = dueCards(d, today);
      const next = d.cards.reduce<string | undefined>((min, c) => (!min || c.due < min ? c.due : min), undefined);
      const data = { ...d, course: label(d.courseId), section: section(d.courseId), cardCount: d.cards.length, cardsDue: due.length, nextReview: next };
      return { type: "deck" as const, title: d.title, date: next, data, source: data as unknown };
    }),
    ...study.quizzes.map(q => {
      const last = q.attempts[q.attempts.length - 1];
      const data = { ...q, course: label(q.courseId), section: section(q.courseId), questionCount: q.questions.length, attemptCount: q.attempts.length,
        bestScore: bestScore(q), lastScore: last ? `${last.score}/${last.total}` : undefined };
      return { type: "quiz" as const, title: q.title, date: (last?.at || q.createdAt).slice(0, 10), data, source: data as unknown };
    }),
  ];
}
// Derived text is cached per source object and checked against the content it came from, so a search reuses the
// passages of unchanged records and an edit (even one made in place) is always picked up.
const recordChunkCache = new WeakMap<object, { prose: string; chunks: Source[] }>();
// Study records rebuild lightweight wrapper objects per call, so cache their chunks by id+title+prose in a bounded LRU.
const MAX_STUDY_CHUNK_CACHE = 500;
const studyChunkCache = new Map<string, { title: string; prose: string; chunks: Source[] }>();
const hiddenImageNotes = new WeakMap<object, { content: string; hidden: unknown }>();
/** The note as the assistant sees it: inline image data replaced by `note-image:N` tokens. Same object when it has none. */
function noteWithoutImages<T extends { content?: string; whiteboards?: unknown }>(item: T): T {
  const hasWhiteboards = "whiteboards" in item && item.whiteboards !== undefined;
  if ((!item.content || !hasInlineImages(item.content)) && !hasWhiteboards) return item;
  const cached = item.content && hasInlineImages(item.content) ? hiddenImageNotes.get(item) : undefined;
  if (cached && cached.content === item.content && !hasWhiteboards) return cached.hidden as T;
  const hidden: T = {
    ...item,
    ...(item.content && hasInlineImages(item.content) ? { content: hideNoteImages(item.content) } : {}),
    ...(hasWhiteboards ? { whiteboards: undefined } : {}),
  };
  if (item.content && hasInlineImages(item.content) && !hasWhiteboards) {
    hiddenImageNotes.set(item, { content: item.content, hidden });
  }
  return hidden;
}
const STUDY_TYPES = new Set<RecordType>(["course", "document", "deck", "quiz"]);

const cardNotes = new WeakMap<object, { base: unknown; note: unknown }>();
/** The note with its review questions numbered and its practice results for the assistant, without internals. Same object when it has neither. */
function noteForAssistant(item: BrainState["knowledgeItems"][number]) {
  const base = noteWithoutImages(item);
  if (!item.cards?.length && !item.practice?.length) return base;
  const cached = cardNotes.get(item);
  // Whiteboards make a fresh `base` each time, so compare what the passages are built from.
  if (cached && (cached.base as typeof item).content === base.content && (cached.base as typeof item).cards === item.cards && (cached.base as typeof item).explanations === item.explanations && (cached.base as typeof item).practice === item.practice && (cached.base as typeof item).title === base.title && (cached.base as typeof item).transcript === base.transcript) return cached.note as typeof item;
  const note = { ...base, ...(item.cards?.length ? { cards: noteCards(item).map((c, i) => ({ number: i + 1, front: c.front, back: c.back, due: c.due })) as unknown as typeof item.cards } : {}),
    ...(item.practice?.length ? { practice: item.practice.map(({ at, right, total }) => ({ at, right, total })) as unknown as typeof item.practice } : {}) };
  cardNotes.set(item, { base, note });
  return note;
}

export function records(state: BrainState, type?: RecordType, ctx?: RetrievalContext): BrainRecord[] {
  // Only the requested type is built: a lookup in one list should not walk every other list.
  const want = (t: RecordType) => !type || type === t;
  return ([
    ...(want("task") ? state.tasks : []).map(data => ({ type: "task" as const, title: data.title, date: data.dueDate, data, source: data as unknown })),
    ...(want("habit") ? state.habits : []).map(data => ({ type: "habit" as const, title: data.name, date: undefined, data, source: data as unknown })),
    ...(want("journal") ? state.journalEntries : []).map(data => ({ type: "journal" as const, title: data.title, date: data.date, data, source: data as unknown })),
    // Inline image data would drown the model; it sees `note-image:N` tokens that update_note restores.
    ...(want("knowledge") ? state.knowledgeItems : []).map(item => { const data = noteForAssistant(item);
      return { type: "knowledge" as const, title: data.title || data.subject, date: data.startDate, data, source: data as unknown }; }),
    ...(want("event") ? state.events || [] : []).map(data => ({ type: "event" as const, title: data.title, date: data.date, data, source: data as unknown })),
    ...(want("health") ? state.healthDays || [] : []).map(data => ({ type: "health" as const, title: `Health ${data.date}`, date: data.date, data, source: data as unknown })),
    ...(want("workout") ? state.workouts || [] : []).map(data => ({ type: "workout" as const, title: `${data.name} ${data.date}`, date: data.date, data, source: data as unknown })),
    ...(want("workout_plan") ? state.workoutPlans || [] : []).map(data => ({ type: "workout_plan" as const, title: data.name, date: undefined, data: { ...data, status: data.active ? "in_progress" : "on_hold" }, source: data as unknown })),
    ...(want("progress_photo") ? state.progressPhotos || [] : []).map(data => ({ type: "progress_photo" as const, title: `${poseLabel(data.pose)} photo (${data.date})`, date: data.date, data, source: data as unknown })),
    ...(want("nutrition_log") ? state.nutritionLogs || [] : []).map(data => ({ type: "nutrition_log" as const, title: `${data.name} (${data.meal})`, date: data.date, data, source: data as unknown })),
    ...(want("custom_food") ? state.customFoods || [] : []).map(data => ({ type: "custom_food" as const, title: data.name, date: undefined, data, source: data as unknown })),
    ...(want("file") ? state.studioFiles || [] : []).map(file => ({ type: "file" as const, title: file.title, date: file.updatedAt.slice(0, 10), data: fileForAssistant(file) as Record<string, unknown> & { id: string }, source: file as unknown })),
    ...(want("checkin") ? state.checkIns || [] : []).map(data => ({ type: "checkin" as const, title: `Check-in ${data.date}`, date: data.date, data, source: data as unknown })),
    ...(want("experiment") ? state.experiments || [] : []).map(data => ({ type: "experiment" as const, title: data.title, date: data.startsOn, data, source: data as unknown })),
    ...(want("tracker") ? state.trackerItems || [] : []).map(data => ({
      type: "tracker" as const,
      title: data.title,
      date: trackerDate(data),
      data: { ...data.fields, ...data },
      source: data as unknown,
    })),
    ...(!type || ["course", "document", "deck", "quiz"].includes(type) ? studyRecords(state, ctx) : []),
  ]).filter(r => !type || r.type === type).map(({ source, ...r }) => {
    // Plain records derive everything from their state object; study records are rebuilt each call.
    const key = STUDY_TYPES.has(r.type) ? undefined : source as object;
    const data = { ...r.data };
    return { ...r, id: r.data.id, data,
      // Computed only when read: a search needs the prose, a read needs the JSON, a list needs neither.
      // Document and file text is read as prose after its metadata, not as one escaped JSON string.
      get text() { return r.type === "document" || r.type === "file"
        ? `${JSON.stringify({ ...data, content: undefined })}\n\n${(data as { content?: string }).content ?? "[Text not loaded on this device.]"}`
        : JSON.stringify(data); },
      get index() { return recordProse(r.type, source); },
      [CHUNK_KEY]: key };
  });
}
/** The state object a record was derived from, when its passages can be cached by it. */
const CHUNK_KEY = Symbol("chunkKey");

const PASSAGE = 1200, HARD_LIMIT = 1600;
/** Splits at word boundaries when a single paragraph is longer than a passage. */
function splitLong(text: string): string[] {
  if (text.length <= HARD_LIMIT) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > HARD_LIMIT) {
    const window = rest.slice(0, PASSAGE);
    const cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("\n"), window.lastIndexOf(" "));
    const at = cut > PASSAGE / 2 ? cut + 1 : PASSAGE;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at);
  }
  if (rest.trim()) out.push(rest.trim());
  return out;
}
/**
 * Passages follow the record's structure: short records are one passage; notes split at
 * markdown headings, then paragraphs, into ~1,200-character pieces. Each passage starts with
 * the record title and heading path so it is understandable (and embeddable) on its own.
 */
export function chunks(record: BrainRecord): Source[] {
  const prose = record.index;
  const key = (record as { [CHUNK_KEY]?: object })[CHUNK_KEY];
  if (!key) {
    if (!STUDY_TYPES.has(record.type)) return splitRecord(record, prose);
    const studyKey = `${record.type}:${record.id}`;
    const cached = studyChunkCache.get(studyKey);
    if (cached && cached.prose === prose && cached.title === record.title) {
      studyChunkCache.delete(studyKey);
      studyChunkCache.set(studyKey, cached);
      return cached.chunks;
    }
    const split = splitRecord(record, prose);
    studyChunkCache.set(studyKey, { title: record.title, prose, chunks: split });
    while (studyChunkCache.size > MAX_STUDY_CHUNK_CACHE) {
      studyChunkCache.delete(studyChunkCache.keys().next().value!);
    }
    return split;
  }
  const cached = recordChunkCache.get(key);
  if (cached && cached.prose === prose && cached.chunks[0]?.title === record.title) return cached.chunks;
  const split = splitRecord(record, prose);
  recordChunkCache.set(key, { prose, chunks: split });
  return split;
}
/** Splits Markdown into blocks without splitting inside fenced code blocks or treating code comments as headings. */
function markdownBlocks(text: string): Array<{ text: string; position: number; heading?: RegExpMatchArray }> {
  const blocks: Array<{ text: string; position: number; heading?: RegExpMatchArray }> = [];
  const rawLines = text.split("\n");
  let fence = "";
  let blockStart = 0;
  let current: string[] = [];
  let pos = 0;
  const push = () => {
    if (!current.length) return;
    const joined = current.join("\n");
    const heading = !fence ? joined.match(/^(#{1,6})\s+(.+)/) ?? undefined : undefined;
    blocks.push({ text: joined, position: blockStart, heading });
    current = [];
  };
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const lineLen = line.length + (i < rawLines.length - 1 ? 1 : 0);
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (!fence) {
      if (fenceMatch) {
        fence = fenceMatch[1][0];
        if (!current.length) blockStart = pos;
        current.push(line);
      } else if (!line.trim()) {
        push();
      } else if (/^#{1,6}\s+/.test(line) && current.length) {
        push();
        blockStart = pos;
        current.push(line);
      } else {
        if (!current.length) blockStart = pos;
        current.push(line);
      }
    } else {
      current.push(line);
      if (new RegExp(`^\\s{0,3}${fence}{3,}\\s*$`).test(line)) fence = "";
    }
    pos += lineLen;
  }
  push();
  return blocks;
}
function splitRecord(record: BrainRecord, text = record.index): Source[] {
  const header = (path: string[]) => [record.title, ...path].filter(Boolean).join(" > ");
  const base = { id: record.id, type: record.type, title: record.title };
  if (text.length <= HARD_LIMIT) return [{ ...base, offset: 0, snippet: text }];
  const result: Source[] = [];
  const path: string[] = [];
  let buffer = "", offset = 0;
  const flush = () => {
    if (buffer.trim()) for (const piece of splitLong(buffer.trim())) result.push({ ...base, offset, snippet: result.length || offset ? `${header(path)}\n${piece}` : piece });
    buffer = "";
  };
  for (const block of markdownBlocks(text)) {
    if (block.heading && !block.text.includes("\n")) {
      flush();
      path.splice(block.heading[1].length - 1);
      path[block.heading[1].length - 1] = block.heading[2].trim();
      offset = block.position;
    } else if (block.heading) {
      flush();
      path.splice(block.heading[1].length - 1);
      const firstLine = block.heading[2].split("\n")[0].trim();
      path[block.heading[1].length - 1] = firstLine;
      offset = block.position;
    }
    if (!buffer) offset = block.position;
    if (buffer && buffer.length + block.text.length > PASSAGE) { flush(); offset = block.position; }
    buffer += (buffer ? "\n\n" : "") + block.text;
  }
  flush();
  return result;
}

const STOP_WORDS = new Set("a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or our so than that the their them then there these they this to too was we were what when where which who why will with you your about after again all also am any because before being both each few more most other over same should some such through under until up very just".split(" "));
/** Lowercase words without stop words; a light plural fold lets "deadlines" match "deadline". */
export function tokenize(text: string): string[] {
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(t => !STOP_WORDS.has(t) && (t.length > 1 || /\d/.test(t)))
    .map(t => t.length > 4 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);
}
/** A passage's distinct terms, their counts and its length: all BM25 needs, so unchanged passages are tokenized once. */
export interface TermCounts { length: number; terms: string[]; counts: number[]; /** Term → count, for constant-time lookup. */ lookup?: Map<string, number> }
export function termCounts(tokens: string[]): TermCounts {
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  return { length: tokens.length, terms: [...tf.keys()], counts: [...tf.values()], lookup: tf };
}
const termCount = (d: TermCounts, t: string) => {
  if (d.lookup) return d.lookup.get(t) || 0;
  const at = d.terms.indexOf(t);
  return at < 0 ? 0 : d.counts[at];
};
/** Okapi BM25: rare terms count more than common ones, and long passages do not win by size. */
export function bm25(docs: string[][], query: string[], k1 = 1.2, b = 0.75): number[] {
  return bm25Counts(docs.map(termCounts), query, k1, b);
}
export function bm25Counts(docs: TermCounts[], query: string[], k1 = 1.2, b = 0.75): number[] {
  const terms = [...new Set(query)];
  if (!terms.length || !docs.length) return docs.map(() => 0);
  const avg = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
  // One lookup per passage and query term; the frequencies are reused for IDF and scoring.
  const freq = docs.map(d => terms.map(t => termCount(d, t)));
  const idf = terms.map((_, j) => { const df = freq.reduce((n, f) => n + (f[j] ? 1 : 0), 0); return Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)); });
  return freq.map((f, i) => f.reduce((score, n, j) => score + (n ? idf[j] * (n * (k1 + 1)) / (n + k1 * (1 - b + b * docs[i].length / avg)) : 0), 0));
}

// Separate, content-addressed neural index. Never mixes embedding spaces or accounts.
const MODEL = "openai/text-embedding-3-small";
let dbPromise: Promise<IDBDatabase> | undefined;
function embeddingDB(): Promise<IDBDatabase> {
  return dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("synapse_retrieval_v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("embeddings");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function digest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, "0")).join("");
}
export async function cachedEmbedding(key: string): Promise<number[] | undefined> {
  try {
    const db = await embeddingDB();
    return await new Promise((resolve, reject) => {
      const req = db.transaction("embeddings").objectStore("embeddings").get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch { return undefined; }
}
export async function storeEmbedding(key: string, vector: number[]): Promise<void> {
  try {
    const db = await embeddingDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("embeddings", "readwrite");
      tx.objectStore("embeddings").put(vector, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* An unavailable cache does not invalidate retrieved evidence. */ }
}
/** Reads many cached vectors in one IndexedDB transaction. */
export async function cachedEmbeddings(keys: string[]): Promise<Map<string, number[]>> {
  const found = new Map<string, number[]>();
  if (!keys.length) return found;
  try {
    const db = await embeddingDB();
    // Resolves when every read has answered, all within one transaction.
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("embeddings");
      const store = tx.objectStore("embeddings");
      let pending = keys.length;
      for (const key of keys) {
        const req = store.get(key);
        req.onsuccess = () => { if (req.result) found.set(key, req.result); if (--pending === 0) resolve(); };
        req.onerror = () => reject(req.error);
      }
      tx.onabort = () => reject(tx.error);
    });
  } catch { /* Missing vectors are embedded again. */ }
  return found;
}
/** Writes many vectors in one IndexedDB transaction. */
export async function storeEmbeddings(entries: Array<[string, number[]]>): Promise<void> {
  if (!entries.length) return;
  try {
    const db = await embeddingDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("embeddings", "readwrite");
      const store = tx.objectStore("embeddings");
      for (const [key, vector] of entries) store.put(vector, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch { /* An unavailable cache does not invalidate retrieved evidence. */ }
}
const browserEmbeddingCache: EmbeddingCache = { get: cachedEmbedding, put: storeEmbedding, getMany: cachedEmbeddings, putMany: storeEmbeddings };
async function readVectors(cache: EmbeddingCache, keys: string[]): Promise<Map<string, number[]>> {
  if (!keys.length) return new Map();
  if (cache.getMany) return cache.getMany(keys).catch(() => new Map());
  const found = new Map<string, number[]>();
  await Promise.all(keys.map(async key => { const v = await cache.get(key).catch(() => undefined); if (v) found.set(key, v); }));
  return found;
}
async function writeVectors(cache: EmbeddingCache, entries: Array<[string, number[]]>): Promise<void> {
  if (cache.putMany) return cache.putMany(entries).catch(() => {});
  await Promise.all(entries.map(([key, vector]) => cache.put(key, vector).catch(() => {})));
}
const passageKey = (userId: string | undefined, base: string | undefined, source: Source) => digest(`${userId || "guest"}|${MODEL}|${base ?? ""}|${source.title}|${source.snippet}`);
export async function embed(inputs: string[], key: string, signal?: AbortSignal, base?: string): Promise<number[][]> {
  const res = await providerFetch("embeddings", key, { model: MODEL, input: inputs }, signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000), base);
  if (!res.ok) throw new Error(`Embedding service failed (HTTP ${res.status})`);
  const body = await res.json();
  const sorted = body.data?.sort((a: { index: number }, b: { index: number }) => a.index - b.index);
  if (!sorted || sorted.length !== inputs.length || sorted.some((x: { embedding: number[] }) => !Array.isArray(x.embedding) || !x.embedding.length || x.embedding.some(v => !Number.isFinite(v)))) throw new Error("Invalid embedding response");
  return sorted.map((x: { embedding: number[] }) => x.embedding);
}
// A vector's length never changes, so each stored passage vector's norm is computed once, not on every search.
const vectorNorms = new WeakMap<number[], number>();
function norm(v: number[]): number {
  let n = vectorNorms.get(v);
  if (n === undefined) { n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n); vectorNorms.set(v, n); }
  return n;
}
function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  const na = norm(a), nb = norm(b);
  return na && nb ? dot / (na * nb) : 0;
}
// Vectors for unchanged passages stay in memory, so warm searches skip hashing and IndexedDB reads.
const passageVectors = new Map<string, { snippet: string; key: string; vector?: number[] }>();
const MAX_PASSAGE_VECTORS = 8000;
// Recent query vectors, so typing in search boxes and repeated agent searches do not re-embed.
const queryVectors = new Map<string, number[]>();
// Term counts for unchanged passages, keyed by slot and checked against the passage text, so a
// search only tokenizes passages that are new or edited since the last one.
const passageTerms = new Map<string, { title: string; snippet: string; counts: TermCounts }>();
function passageCounts({ source, slot }: Passage): TermCounts {
  const known = passageTerms.get(slot);
  if (known && known.snippet === source.snippet && known.title === source.title) return known.counts;
  const counts = termCounts([...tokenize(source.snippet), ...tokenize(source.title)]);
  passageTerms.delete(slot);
  passageTerms.set(slot, { title: source.title, snippet: source.snippet, counts });
  return counts;
}

/** Drops in-memory vectors and query embeddings, e.g. on sign-out. The on-disk cache is keyed by account. */
export function clearRetrievalMemory(): void {
  passageVectors.clear();
  queryVectors.clear();
  passageTerms.clear();
  studyChunkCache.clear();
}

type Passage = { source: Source; slot: string; date?: string };
function passages(state: BrainState, type?: RecordType, ctx?: RetrievalContext): Passage[] {
  return records(state, type, ctx).flatMap(record => chunks(record).map((source, i) => ({ source, date: record.date, slot: `${state.userId || "guest"}|${MODEL}|${ctx?.providerBase ?? ""}|${record.type}|${record.id}|${i}` })));
}
const embeddingText = (source: Source) => source.snippet.startsWith(source.title) ? source.snippet : `${source.title}\n${source.snippet}`;

/**
 * The single neural index for every record type. It is derived from the live records on demand:
 * passages whose text is unchanged reuse their cached vector, so nothing has to be "indexed" on save,
 * and deleted or edited text can never be served from a stale entry.
 */
async function passageVectorsFor(state: BrainState, items: Passage[], key: string | undefined, signal?: AbortSignal, progress?: (done: number, total: number) => void, ctx?: RetrievalContext) {
  const cache = ctx?.embeddingCache ?? browserEmbeddingCache;
  type Entry = { snippet: string; key: string; vector?: number[] };
  const entries: Entry[] = new Array(items.length);
  const fresh: number[] = [];
  await Promise.all(items.map(async ({ source, slot }, i) => {
    const known = passageVectors.get(slot);
    if (known?.snippet === source.snippet) { entries[i] = known; return; }
    entries[i] = { snippet: source.snippet, key: await passageKey(state.userId, ctx?.providerBase, source) };
    fresh.push(i);
  }));
  // One lookup for every passage not already in memory, rather than one request per passage.
  const found = await readVectors(cache, [...new Set(fresh.map(i => entries[i].key))]);
  for (const i of fresh) {
    entries[i].vector = found.get(entries[i].key);
    passageVectors.delete(items[i].slot);
    passageVectors.set(items[i].slot, entries[i]);
  }
  while (passageVectors.size > MAX_PASSAGE_VECTORS) passageVectors.delete(passageVectors.keys().next().value!);
  const missing = entries.flatMap((e, i) => e.vector ? [] : [i]);
  if (missing.length && !key?.trim()) throw new Error("No AI provider key is configured");
  const batches: number[][] = [];
  for (let start = 0; start < missing.length; start += 32) batches.push(missing.slice(start, start + 32));
  let completed = 0;
  for (let i = 0; i < batches.length; i += 2) {
    signal?.throwIfAborted();
    const pair = batches.slice(i, i + 2);
    progress?.(completed, missing.length);
    const embedded = await Promise.all(pair.map(async indices => ({
      indices,
      batch: await embed(indices.map(idx => embeddingText(items[idx].source)), key!, signal, ctx?.providerBase),
    })));
    const writes: Array<[string, number[]]> = [];
    for (const { indices, batch } of embedded) {
      indices.forEach((idx, j) => {
        entries[idx].vector = batch[j];
        writes.push([entries[idx].key, batch[j]]);
      });
      completed += indices.length;
    }
    await writeVectors(cache, writes);
  }
  if (missing.length) progress?.(missing.length, missing.length);
  return entries;
}
async function queryVector(query: string, key: string, signal?: AbortSignal, base?: string, userId?: string): Promise<number[]> {
  const cacheKey = `${userId || "guest"}|${base ?? ""}|${query.trim().toLocaleLowerCase()}`;
  const known = queryVectors.get(cacheKey);
  if (known) return known;
  const [vector] = await embed([query], key, signal, base);
  queryVectors.set(cacheKey, vector);
  if (queryVectors.size > 200) queryVectors.delete(queryVectors.keys().next().value!);
  return vector;
}

export interface RankedPassage extends Source { score: number; similarity?: number; date?: string }
/** Hybrid ranking over every passage: BM25 and embeddings fused by rank. */
export async function rankPassages(state: BrainState, query: string, type: RecordType | undefined, key: string | undefined, signal?: AbortSignal, progress?: (s: string) => void, ctx?: RetrievalContext) {
  const items = passages(state, type, ctx);
  if (!items.length || !query.trim()) return { ranked: [] as RankedPassage[], searched: items.length, neural: false, warning: undefined as string | undefined };
  const queryTerms = tokenize(query);
  const lexical = bm25Counts(items.map(passageCounts), queryTerms);
  while (passageTerms.size > MAX_PASSAGE_VECTORS) passageTerms.delete(passageTerms.keys().next().value!);
  let neural: number[] | undefined;
  let warning: string | undefined;
  try {
    const entries = await passageVectorsFor(state, items, key, signal, (done, total) => progress?.(`Indexing notes: ${Math.min(done + 32, total)} of ${total} passages`), ctx);
    const q = await queryVector(query, key!, signal, ctx?.providerBase, state.userId);
    neural = entries.map(e => e.vector ? cosine(q, e.vector) : 0);
  } catch (err) {
    signal?.throwIfAborted();
    warning = `${err instanceof Error ? err.message : "Semantic search unavailable"}. Results use keyword search only; paraphrases may be missed.`;
  }
  // Reciprocal rank fusion: BM25 and cosine are on different scales, so combine ranks, not scores.
  const fused = new Map<number, number>();
  const rankInto = (scores: number[], keep: (score: number) => boolean) => scores
    .map((score, i) => ({ score, i })).filter(x => keep(x.score)).sort((a, b) => b.score - a.score)
    .forEach(({ i }, rank) => fused.set(i, (fused.get(i) || 0) + 1 / (60 + rank + 1)));
  rankInto(lexical, score => score > 0);
  if (neural) rankInto(neural, score => score >= 0.3);
  const ranked = [...fused].sort((a, b) => b[1] - a[1]).map(([i, score]): RankedPassage => ({
    ...items[i].source, score: Number(score.toFixed(5)), date: items[i].date, ...(neural ? { similarity: neural[i] } : {}),
  }));
  return { ranked, searched: items.length, neural: !!neural, warning };
}

export async function searchRecords(state: BrainState, query: string, type: RecordType | undefined, offset: number, key: string, signal?: AbortSignal, progress?: (s: string) => void, ctx?: RetrievalContext) {
  const { ranked: all, searched, neural, warning } = await rankPassages(state, query, type, key, signal, progress, ctx);
  if (!searched) return { results: [], total: 0, nextOffset: null, complete: true, mode: "hybrid" };
  const ranked = all.map(({ offset: _passageOffset, similarity: _similarity, date: _date, ...source }) => source);
  const results = ranked.slice(offset, offset + 6);
  return { results, total: ranked.length, searchedPassages: searched, nextOffset: offset + results.length < ranked.length ? offset + results.length : null,
    complete: offset + results.length >= ranked.length, mode: neural ? "hybrid" : "keyword", warning };
}

/** Embeds any passages that have no cached vector yet, so the first search is fast. */
export async function warmIndex(state: BrainState, key: string, signal?: AbortSignal, progress?: (done: number, total: number) => void): Promise<{ passages: number; embedded: number }> {
  const items = passages(state);
  let embedded = 0;
  await passageVectorsFor(state, items, key, signal, (done, total) => { embedded = total; progress?.(done, total); });
  return { passages: items.length, embedded };
}

/** How much of the workspace the neural index already covers on this device. */
export async function indexStats(state: BrainState): Promise<{ passages: number; records: number; embedded: number; dimensions: number }> {
  const items = passages(state);
  let embedded = 0, dimensions = 0;
  const lookups: string[] = [];
  await Promise.all(items.map(async ({ source, slot }) => {
    const known = passageVectors.get(slot);
    if (known?.snippet === source.snippet && known.vector) { embedded++; dimensions = known.vector.length; return; }
    // Same key as the writer in passageVectorsFor, so stored vectors are found.
    lookups.push(await passageKey(state.userId, undefined, source));
  }));
  const found = await cachedEmbeddings([...new Set(lookups)]);
  for (const key of lookups) { const vector = found.get(key); if (vector) { embedded++; dimensions = vector.length; } }
  return { passages: items.length, records: new Set(items.map(i => `${i.source.type}:${i.source.id}`)).size, embedded, dimensions };
}
