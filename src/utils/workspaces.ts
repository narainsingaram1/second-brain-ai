import type {
  BrainState,
  ReviewConfidence,
  ReviewSettings,
  TrackerItem,
  TrackerStatus,
  Workspace,
  WorkspaceColor,
} from "../types";
import { getLocalDateString } from "./habitStreaks";
import { removeWorkspaceCourses } from "./study";
import { normalizeHealthProfile } from "./health";
import { normalizeResumes } from "./resumes";
import { unlinkWorkspaceFolder } from "./noteFolders";

export const CAREER_WORKSPACE_ID = "workspace-career";
export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = {
  againDays: 1,
  hardDays: 3,
  goodDays: 7,
  easyDays: 14,
};
export const REVIEW_CONFIDENCE_OPTIONS: {
  id: ReviewConfidence;
  label: string;
  hint: string;
  key: "againDays" | "hardDays" | "goodDays" | "easyDays";
}[] = [
  { id: "again", label: "Struggled", hint: "Couldn't solve cleanly", key: "againDays" },
  { id: "hard", label: "Needed help", hint: "Used a hint or solution", key: "hardDays" },
  { id: "good", label: "Solid", hint: "Solved with minor friction", key: "goodDays" },
  { id: "easy", label: "Confident", hint: "Fast and effortless", key: "easyDays" },
];
export const MAX_REVIEW_DAYS = 365;

export function clampReviewDays(value: unknown, fallback?: number): number | undefined {
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded < 1) return fallback !== undefined ? fallback : undefined;
  return Math.min(MAX_REVIEW_DAYS, rounded);
}

export function normalizeReviewSettings(value: unknown): ReviewSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const byDiffRaw = input.byDifficulty && typeof input.byDifficulty === "object" && !Array.isArray(input.byDifficulty)
    ? (input.byDifficulty as Record<string, unknown>)
    : undefined;
  const byDifficulty: NonNullable<ReviewSettings["byDifficulty"]> = {};
  if (byDiffRaw) {
    const easy = clampReviewDays(byDiffRaw.Easy);
    const medium = clampReviewDays(byDiffRaw.Medium);
    const hard = clampReviewDays(byDiffRaw.Hard);
    if (easy) byDifficulty.Easy = easy;
    if (medium) byDifficulty.Medium = medium;
    if (hard) byDifficulty.Hard = hard;
  }
  return {
    againDays: clampReviewDays(input.againDays, DEFAULT_REVIEW_SETTINGS.againDays)!,
    hardDays: clampReviewDays(input.hardDays, DEFAULT_REVIEW_SETTINGS.hardDays)!,
    goodDays: clampReviewDays(input.goodDays, DEFAULT_REVIEW_SETTINGS.goodDays)!,
    easyDays: clampReviewDays(input.easyDays, DEFAULT_REVIEW_SETTINGS.easyDays)!,
    ...(Object.keys(byDifficulty).length ? { byDifficulty } : {}),
  };
}

export function effectiveReviewSettings(workspace?: Pick<Workspace, "reviewSettings"> | null): ReviewSettings {
  return normalizeReviewSettings(workspace?.reviewSettings) || DEFAULT_REVIEW_SETTINGS;
}

export function reviewDaysForConfidence(
  confidence: ReviewConfidence,
  settings?: ReviewSettings | null,
): number {
  const resolved = normalizeReviewSettings(settings) || DEFAULT_REVIEW_SETTINGS;
  const opt = REVIEW_CONFIDENCE_OPTIONS.find((o) => o.id === confidence);
  return opt ? resolved[opt.key] : resolved.goodDays;
}

/** Resolves default revisit interval: problem custom interval > workspace difficulty default > workspace Solid preset > 7 days. */
export function defaultReviewDays(
  item: Pick<TrackerItem, "fields">,
  settings?: ReviewSettings | null,
): number {
  const custom = clampReviewDays(item.fields?.reviewIntervalDays);
  if (custom) return custom;
  const resolved = normalizeReviewSettings(settings) || DEFAULT_REVIEW_SETTINGS;
  const difficulty = typeof item.fields?.difficulty === "string" ? item.fields.difficulty : "";
  if (difficulty === "Easy" || difficulty === "Medium" || difficulty === "Hard") {
    const diffDays = resolved.byDifficulty?.[difficulty];
    if (diffDays) return diffDays;
  }
  return resolved.goodDays;
}

export function addLocalDays(date: Date, days: number): string {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return getLocalDateString(next);
}

export interface LogSolveOptions {
  /** Override days until next revisit (1–365). */
  reviewDays?: number;
  /** Explicit YYYY-MM-DD revisit date. Takes precedence over reviewDays/confidence. */
  nextReview?: string;
  /** Confidence preset key used to pick days from `settings`. */
  confidence?: ReviewConfidence;
  /** Workspace review settings used for presets and difficulty defaults. */
  settings?: ReviewSettings | null;
  /** Optional new per-problem custom default interval (days) saved alongside the solve. */
  saveProblemInterval?: number | null;
}

export const WORKSPACE_COLORS: WorkspaceColor[] = [
  "purple",
  "blue",
  "green",
  "amber",
  "rose",
];
export const PROBLEM_STAGES: { id: TrackerStatus; label: string }[] = [
  { id: "not_started", label: "To do" },
  { id: "in_progress", label: "Attempting" },
  { id: "done", label: "Solved" },
  { id: "review", label: "Revisit" },
];
export const APPLICATION_STAGES: { id: TrackerStatus; label: string }[] = [
  { id: "not_started", label: "Wishlist" },
  { id: "applied", label: "Applied" },
  { id: "screening", label: "Screening" },
  { id: "onsite", label: "Interview" },
  { id: "offer", label: "Offer" },
  { id: "rejected", label: "Closed" },
];
export function normalizeWorkspaces(value: unknown): Workspace[] {
  if (!Array.isArray(value))
    return [
      {
        id: CAREER_WORKSPACE_ID,
        name: "Career",
        description:
          "Your next chapter, one step at a time. Interview practice and applications, together.",
        template: "career",
        color: "purple",
        notes: "",
        createdAt: new Date().toISOString(),
      },
    ];
  const seen = new Set<string>();
  return value.flatMap((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.id !== "string" ||
      !item.id ||
      seen.has(item.id)
    )
      return [];
    seen.add(item.id);
    const resumes = normalizeResumes(item.resumes);
    return [
      {
        id: item.id,
        name:
          typeof item.name === "string" && item.name.trim()
            ? item.name.trim().slice(0, 80)
            : "Untitled workspace",
        description:
          typeof item.description === "string" ? item.description : "",
        template:
          item.template === "career" || item.template === "academic" || item.template === "health"
            ? (item.template as "career" | "academic" | "health")
            : ("blank" as const),
        color: WORKSPACE_COLORS.includes(item.color)
          ? (item.color as WorkspaceColor)
          : ("purple" as const),
        notes: typeof item.notes === "string" ? item.notes : "",
        createdAt:
          typeof item.createdAt === "string"
            ? item.createdAt
            : new Date().toISOString(),
        ...(item.template === "health" && normalizeHealthProfile(item.health)
          ? { health: normalizeHealthProfile(item.health) }
          : {}),
        ...(item.template === "career" && normalizeReviewSettings(item.reviewSettings)
          ? { reviewSettings: normalizeReviewSettings(item.reviewSettings) }
          : {}),
        ...(Array.isArray(item.resumes) ? { resumes, currentResumeId: resumes.some(resume => resume.id === item.currentResumeId) ? item.currentResumeId : undefined } : {}),
      },
    ];
  });
}
export function normalizeTrackerItems(value: unknown): TrackerItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.id !== "string" ||
      !item.id ||
      seen.has(item.id) ||
      !["leetcode", "job_application"].includes(item.kind)
    )
      return [];
    seen.add(item.id);
    const stages =
      item.kind === "leetcode" ? PROBLEM_STAGES : APPLICATION_STAGES;
    return [
      {
        ...item,
        workspaceId:
          typeof item.workspaceId === "string"
            ? item.workspaceId
            : CAREER_WORKSPACE_ID,
        title: typeof item.title === "string" ? item.title : "Untitled",
        subject: typeof item.subject === "string" ? item.subject : "",
        status: stages.some((stage) => stage.id === item.status)
          ? item.status
          : "not_started",
        fields:
          item.fields &&
          typeof item.fields === "object" &&
          !Array.isArray(item.fields)
            ? item.fields
            : {},
        history:
          item.history &&
          typeof item.history === "object" &&
          !Array.isArray(item.history)
            ? item.history
            : {},
        streak: Number.isFinite(item.streak) ? item.streak : 0,
        bestStreak: Number.isFinite(item.bestStreak) ? item.bestStreak : 0,
        notes: typeof item.notes === "string" ? item.notes : "",
        createdAt: item.createdAt || new Date().toISOString(),
        updatedAt: item.updatedAt || new Date().toISOString(),
      } as TrackerItem,
    ];
  });
}
export function workspaceItems(items: TrackerItem[], workspaceId: string) {
  return items.filter(
    (item) => (item.workspaceId || CAREER_WORKSPACE_ID) === workspaceId,
  );
}
export function removeWorkspace(state: BrainState, id: string): BrainState {
  return {
    ...state,
    ...(state.study
      ? { study: removeWorkspaceCourses(state.study, id).study }
      : {}),
    workspaces: (state.workspaces || []).filter(
      (workspace) => workspace.id !== id,
    ),
    ...(state.noteFolders ? { noteFolders: unlinkWorkspaceFolder(state.noteFolders, id) } : {}),
    trackerItems: (state.trackerItems || []).filter(
      (item) => (item.workspaceId || CAREER_WORKSPACE_ID) !== id,
    ),
  };
}
export function field(item: TrackerItem, key: string): string {
  const value = item.fields[key];
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}
export function safeTrackerUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
export function logSolve(
  item: TrackerItem,
  date = new Date(),
  options?: LogSolveOptions,
): TrackerItem {
  const today = getLocalDateString(date);
  const explicitDate = options?.nextReview && /^\d{4}-\d{2}-\d{2}$/.test(options.nextReview)
    ? options.nextReview
    : undefined;
  const days = options?.reviewDays !== undefined
    ? clampReviewDays(options.reviewDays, defaultReviewDays(item, options.settings))!
    : options?.confidence
      ? reviewDaysForConfidence(options.confidence, options.settings)
      : defaultReviewDays(item, options?.settings);
  const nextReview = explicitDate || addLocalDays(date, days);
  const fields: Record<string, unknown> = {
    ...item.fields,
    lastPractice: today,
    nextReview,
  };
  if (options?.saveProblemInterval === null) {
    delete fields.reviewIntervalDays;
  } else if (options?.saveProblemInterval !== undefined) {
    const saved = clampReviewDays(options.saveProblemInterval);
    if (saved) fields.reviewIntervalDays = saved;
  }
  return {
    ...item,
    status: "done",
    updatedAt: date.toISOString(),
    history: { ...item.history, [today]: Number(item.history[today] || 0) + 1 },
    fields,
  };
}
export function practiceDays(
  items: TrackerItem[],
  now = new Date(),
  count = 28,
) {
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(now);
    day.setDate(day.getDate() - (count - index - 1));
    const date = getLocalDateString(day);
    return {
      date,
      count: items.reduce(
        (total, item) => total + (Number(item.history[date]) || 0),
        0,
      ),
    };
  });
}
export function practiceStreak(items: TrackerItem[], now = new Date()) {
  const dates = new Set(
    items.flatMap((item) =>
      Object.keys(item.history).filter(
        (date) => Number(item.history[date]) > 0,
      ),
    ),
  );
  const cursor = new Date(now);
  if (!dates.has(getLocalDateString(cursor)))
    cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (dates.has(getLocalDateString(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
