import type { BrainState } from "../types";
import type { SettingsSectionId } from "../components/SettingsView";

export type SplitOrientation = "horizontal" | "vertical";
export type WorkspacePanelId = "overview" | "leetcode" | "job_application" | "notes";
export type HealthViewId = "today" | "nutrition" | "training" | "body" | "sleep" | "insights" | "trends" | "days";

export interface PaneTarget {
  tab: string;
  noteId?: string | null;
  folderId?: string | null;
  /** Notes shown as the map: "" for all of it, or the note or folder to show on it (knowledge:ID, folder:ID). */
  map?: string | null;
  workspacePanel?: WorkspacePanelId;
  courseId?: string | null;
  /** The file open on the Files page. */
  fileId?: string | null;
  healthView?: HealthViewId;
  settingsSection?: SettingsSectionId;
}

export interface SplitState {
  enabled: boolean;
  orientation: SplitOrientation;
  /** Size percentage of the primary pane (left or top), clamped to 22..78. */
  ratio: number;
  /** Which pane receives sidebar navigation and quick-add shortcuts. */
  focused: 0 | 1;
  /** Target rendered in the secondary pane (right or bottom). */
  secondary: PaneTarget;
}

export const SPLIT_MIN_RATIO = 22;
export const SPLIT_MAX_RATIO = 78;
export const SPLIT_DEFAULT_RATIO = 50;

const SPLIT_SESSION_KEY = "synapse_split_state_v1";
const SPLIT_LAST_TARGET_KEY = "synapse_split_last_target_v1";
const VALID_TABS = new Set([
  "home", "copilot", "tasks", "events", "routines",
  "knowledge", "habits", "journal", "settings", "workspaces", "workspace-new", "files", "patterns",
]);
const VALID_WS_PANELS = new Set<WorkspacePanelId>(["overview", "leetcode", "job_application", "notes"]);
const VALID_HEALTH_VIEWS = new Set<HealthViewId>([
  "today", "nutrition", "training", "body", "sleep", "insights", "trends", "days",
]);

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_DEFAULT_RATIO;
  return Math.min(SPLIT_MAX_RATIO, Math.max(SPLIT_MIN_RATIO, Math.round(ratio * 10) / 10));
}

export function isChatTabId(tab: string): boolean {
  return tab === "home" || tab === "copilot";
}

export function normalizePaneTarget(raw: unknown, fallback: PaneTarget = { tab: "knowledge" }): PaneTarget {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const input = raw as Record<string, unknown>;
  const tab = typeof input.tab === "string" ? input.tab : "";
  if (!VALID_TABS.has(tab) && !tab.startsWith("workspace:")) return { ...fallback };
  const normalizedTab = tab === "copilot" ? "home" : tab === "workspace-new" ? "workspaces" : tab;
  const target: PaneTarget = { tab: normalizedTab };
  if (typeof input.noteId === "string" && input.noteId) target.noteId = input.noteId;
  if (typeof input.folderId === "string" && input.folderId) target.folderId = input.folderId;
  if (typeof input.map === "string" && normalizedTab === "knowledge" && !target.noteId) target.map = input.map;
  if (typeof input.workspacePanel === "string" && VALID_WS_PANELS.has(input.workspacePanel as WorkspacePanelId)) {
    target.workspacePanel = input.workspacePanel as WorkspacePanelId;
  }
  if (typeof input.courseId === "string" && input.courseId) target.courseId = input.courseId;
  if (typeof input.fileId === "string" && input.fileId) target.fileId = input.fileId;
  if (typeof input.healthView === "string" && VALID_HEALTH_VIEWS.has(input.healthView as HealthViewId)) {
    target.healthView = input.healthView as HealthViewId;
  }
  if (typeof input.settingsSection === "string" && input.settingsSection) {
    target.settingsSection = input.settingsSection as SettingsSectionId;
  }
  return target;
}

export function defaultSplitState(): SplitState {
  return {
    enabled: false,
    orientation: "horizontal",
    ratio: SPLIT_DEFAULT_RATIO,
    focused: 0,
    secondary: { tab: "knowledge" },
  };
}

export function loadSplitState(): SplitState {
  const base = defaultSplitState();
  try {
    const raw = sessionStorage.getItem(SPLIT_SESSION_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SplitState>;
    const orientation: SplitOrientation = parsed.orientation === "vertical" ? "vertical" : "horizontal";
    const focused: 0 | 1 = parsed.focused === 1 ? 1 : 0;
    const secondary = normalizePaneTarget(parsed.secondary, base.secondary);
    return {
      enabled: Boolean(parsed.enabled),
      orientation,
      ratio: clampSplitRatio(typeof parsed.ratio === "number" ? parsed.ratio : SPLIT_DEFAULT_RATIO),
      focused,
      secondary,
    };
  } catch {
    return base;
  }
}

export function saveSplitState(state: SplitState): void {
  try {
    sessionStorage.setItem(SPLIT_SESSION_KEY, JSON.stringify({
      enabled: state.enabled,
      orientation: state.orientation,
      ratio: clampSplitRatio(state.ratio),
      focused: state.focused,
      secondary: normalizePaneTarget(state.secondary),
    }));
  } catch {
    // Storage unavailable (private browsing / quota).
  }
}

export function loadLastSecondaryTarget(): PaneTarget | null {
  try {
    const raw = localStorage.getItem(SPLIT_LAST_TARGET_KEY);
    if (!raw) return null;
    return normalizePaneTarget(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLastSecondaryTarget(target: PaneTarget): void {
  try {
    localStorage.setItem(SPLIT_LAST_TARGET_KEY, JSON.stringify(normalizePaneTarget(target)));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Picks a helpful companion view when turning split mode on from single-screen mode.
 * Avoids duplicating Chat because only one live conversation controller runs at a time.
 */
export function smartCompanionTarget(primaryTab: string, lastUsed?: PaneTarget | null): PaneTarget {
  if (lastUsed) {
    const sameAsPrimaryChat = isChatTabId(primaryTab) && isChatTabId(lastUsed.tab);
    if (!sameAsPrimaryChat) return normalizePaneTarget(lastUsed);
  }
  if (isChatTabId(primaryTab)) return { tab: "knowledge" };
  return { tab: "home" };
}

/**
 * Prevents two panes from simultaneously mounting the live ChatWorkspace instance.
 * If the target pane is moving to Chat while the other pane already holds Chat,
 * swaps the two panes so the user keeps both views alive cleanly.
 */
export function resolvePaneAssignment(
  primary: PaneTarget,
  secondary: PaneTarget,
  paneIndex: 0 | 1,
  next: PaneTarget,
): { primary: PaneTarget; secondary: PaneTarget; focused: 0 | 1 } {
  const normalized = normalizePaneTarget(next);
  if (paneIndex === 0) {
    if (isChatTabId(normalized.tab) && isChatTabId(secondary.tab)) {
      return { primary: normalized, secondary: primary, focused: 0 };
    }
    return { primary: normalized, secondary, focused: 0 };
  }
  if (isChatTabId(normalized.tab) && isChatTabId(primary.tab)) {
    return { primary: secondary, secondary: normalized, focused: 1 };
  }
  return { primary, secondary: normalized, focused: 1 };
}

/**
 * Drops references to deleted workspaces, notes, or courses so a pane never gets stuck on a missing item.
 */
export function sanitizePaneTarget(target: PaneTarget, state: BrainState | null | undefined): PaneTarget {
  if (!state) return target;
  if (target.tab.startsWith("workspace:")) {
    const wsId = target.tab.slice(10);
    const workspace = (state.workspaces || []).find(w => w.id === wsId);
    if (!workspace) return { tab: "workspaces" };
    if (target.noteId && !(state.knowledgeItems || []).some(n => n.id === target.noteId)) {
      const { noteId: _n, ...rest } = target;
      return rest;
    }
    if (target.courseId && !(state.study?.courses || []).some(c => c.id === target.courseId && c.workspaceId === wsId)) {
      const { courseId: _c, ...rest } = target;
      return rest;
    }
    if (workspace.template !== "career" && (target.workspacePanel === "leetcode" || target.workspacePanel === "job_application")) {
      return { ...target, workspacePanel: "overview" };
    }
    if (workspace.template !== "health" && target.healthView) {
      const { healthView: _h, ...rest } = target;
      return rest;
    }
    return target;
  }
  if (target.tab === "files" && target.fileId && !(state.studioFiles || []).some(f => f.id === target.fileId)) return { tab: "files" };
  if (target.tab === "knowledge") {
    let next = target;
    if (target.noteId && !(state.knowledgeItems || []).some(n => n.id === target.noteId)) {
      const { noteId: _n, ...rest } = next;
      next = rest;
    }
    if (target.folderId && !(state.noteFolders || []).some(f => f.id === target.folderId)) {
      const { folderId: _f, ...rest } = next;
      next = rest;
    }
    return next;
  }
  return target;
}

const PAGE_LABELS: Record<string, string> = {
  home: "Chat",
  copilot: "Chat",
  tasks: "Tasks",
  events: "Events",
  routines: "Routines",
  knowledge: "Notes",
  habits: "Habits",
  journal: "Journal",
  settings: "Settings",
  workspaces: "Workspaces",
  "workspace-new": "Workspaces",
  files: "Files",
  patterns: "Patterns",
};

const HEALTH_LABELS: Record<HealthViewId, string> = {
  today: "Today",
  nutrition: "Nutrition",
  training: "Training",
  body: "Body & Photos",
  sleep: "Sleep",
  insights: "Insights",
  trends: "Trends",
  days: "Days",
};

const WS_PANEL_LABELS: Record<WorkspacePanelId, string> = {
  overview: "Overview",
  leetcode: "LeetCode",
  job_application: "Applications",
  notes: "Notes",
};

export interface PaneLabel {
  primary: string;
  secondary?: string;
}

export function getPaneLabel(target: PaneTarget, state?: BrainState | null): PaneLabel {
  if (target.tab === "files" && target.fileId) {
    const file = state?.studioFiles?.find(f => f.id === target.fileId);
    if (file) return { primary: file.title, secondary: "Files" };
  }
  if (target.tab === "knowledge") {
    if (target.noteId) {
      const note = state?.knowledgeItems?.find(n => n.id === target.noteId);
      if (note) return { primary: note.title || note.subject || "Untitled", secondary: "Notes" };
    }
    if (target.folderId) {
      const folder = state?.noteFolders?.find(f => f.id === target.folderId);
      if (folder) return { primary: folder.name, secondary: "Notes" };
    }
    return target.map != null ? { primary: "Map", secondary: "Notes" } : { primary: "Notes" };
  }
  if (target.tab.startsWith("workspace:")) {
    const wsId = target.tab.slice(10);
    const workspace = state?.workspaces?.find(w => w.id === wsId);
    const wsName = workspace?.name || "Workspace";
    if (target.noteId) {
      const note = state?.knowledgeItems?.find(n => n.id === target.noteId);
      if (note) return { primary: note.title || note.subject || "Untitled", secondary: wsName };
    }
    if (target.workspacePanel === "notes") return { primary: "Notes", secondary: wsName };
    if (workspace?.template === "health" && target.healthView) {
      return { primary: HEALTH_LABELS[target.healthView], secondary: wsName };
    }
    if (workspace?.template === "academic" && target.courseId) {
      const course = state?.study?.courses?.find(c => c.id === target.courseId);
      if (course) return { primary: course.code || course.name, secondary: wsName };
    }
    if (target.workspacePanel && target.workspacePanel !== "overview") {
      return { primary: WS_PANEL_LABELS[target.workspacePanel], secondary: wsName };
    }
    return { primary: wsName };
  }
  return { primary: PAGE_LABELS[target.tab] || "Page" };
}

/** Unique React key for a pane target so navigating to a distinct note/workspace mounts cleanly. */
export function paneTargetKey(target: PaneTarget): string {
  if (isChatTabId(target.tab)) return "chat";
  return [
    target.tab,
    target.workspacePanel || "",
    target.healthView || "",
    target.courseId || "",
    target.folderId || "",
    target.noteId || "",
    target.map ?? "-",
    target.fileId || "",
  ].join("|");
}
