import type { BrainState } from "../types";
import { findRecord, referenceTitle } from "./chatPresentation";
import type { PaneTarget } from "./splitScreen";

export interface RecordLocation {
  tab: string;
  workspaceId?: string;
  workspaceName?: string;
  panel?: "overview" | "tasks" | "notes" | "study" | "leetcode" | "job_application";
  healthView?: "today" | "nutrition" | "training" | "body" | "sleep" | "insights" | "trends" | "days";
  panelLabel?: string;
  section?: string;
  subsection?: string;
  folderId?: string;
  folderName?: string;
  breadcrumb: string;
  label: string;
}

/**
 * Resolves the precise location within the Second Brain UI where a record lives.
 */
export function getRecordLocation(
  state: BrainState | null | undefined,
  type: string,
  id: string
): RecordLocation {
  const record = findRecord(state, type, id);

  switch (type) {
    case "tracker": {
      const tracker = record && "kind" in record ? (record as any) : undefined;
      const kind = tracker?.kind || "job_application";
      const isJob = kind === "job_application";
      const panel = isJob ? "job_application" : "leetcode";
      const panelLabel = isJob ? "Job applications" : "LeetCode practice";

      // Match workspace by ID, or find career template, or fallback to first workspace
      const workspace =
        (tracker?.workspaceId && state?.workspaces?.find((w) => w.id === tracker.workspaceId)) ||
        state?.workspaces?.find((w) => w.template === "career") ||
        state?.workspaces?.[0];

      const workspaceName = workspace?.name || "Career";
      const tab = workspace ? `workspace:${workspace.id}` : "workspaces";

      return {
        tab,
        workspaceId: workspace?.id,
        workspaceName,
        panel,
        panelLabel,
        breadcrumb: `${workspaceName} › ${panelLabel}`,
        label: isJob ? "Job Application" : "LeetCode Problem",
      };
    }

    case "task": {
      const task = record && "section" in record ? (record as any) : undefined;
      const section = task?.section || "Academic";
      const subsection = task?.subsection;
      const subLabel = subsection ? ` › ${subsection}` : "";

      return {
        tab: "tasks",
        section,
        subsection,
        breadcrumb: `Tasks › ${section}${subLabel}`,
        label: "Task Matrix",
      };
    }

    case "habit": {
      return {
        tab: "habits",
        breadcrumb: "Habits",
        label: "Habit",
      };
    }

    case "knowledge": {
      const note = record && "folderId" in record ? (record as any) : undefined;
      const folder = note?.folderId
        ? state?.noteFolders?.find((f) => f.id === note.folderId)
        : undefined;

      return {
        tab: "knowledge",
        folderId: note?.folderId,
        folderName: folder?.name,
        breadcrumb: `Notes${folder?.name ? ` › ${folder.name}` : ""}`,
        label: "Note",
      };
    }

    case "journal": {
      return {
        tab: "journal",
        breadcrumb: "Journal",
        label: "Journal Entry",
      };
    }

    case "event": {
      return {
        tab: "events",
        breadcrumb: "Calendar",
        label: "Event",
      };
    }

    case "file":
      return { tab: "files", breadcrumb: "Files", label: "File" };

    case "checkin":
    case "experiment":
      return { tab: "patterns", breadcrumb: "Patterns", label: type === "checkin" ? "Check-in" : "Experiment" };

    case "routine":
      return { tab: "routines", breadcrumb: "Routines", label: "Routine" };

    case "document":
    case "course":
    case "deck":
    case "quiz": {
      const courseId =
        type === "course"
          ? id
          : (record as any)?.courseId ||
            state?.study?.decks?.find((d) => d.id === id)?.courseId ||
            state?.study?.quizzes?.find((q) => q.id === id)?.courseId;

      const course = state?.study?.courses?.find((c) => c.id === courseId);

      const workspace =
        (course?.workspaceId && state?.workspaces?.find((w) => w.id === course.workspaceId)) ||
        state?.workspaces?.find((w) => w.template === "academic") ||
        state?.workspaces?.[0];

      const workspaceName = workspace?.name || "Academic";
      const tab = workspace ? `workspace:${workspace.id}` : "workspaces";

      return {
        tab,
        workspaceId: workspace?.id,
        workspaceName,
        panel: "study",
        panelLabel: "Course Materials",
        breadcrumb: `${workspaceName} › Course materials`,
        label: type === "course" ? "Course" : type === "deck" ? "Flashcards" : "Quiz",
      };
    }

    case "health":
    case "workout":
    case "workout_plan":
    case "progress_photo":
    case "nutrition_log":
    case "custom_food": {
      const workspace = state?.workspaces?.find((w) => w.template === "health") || state?.workspaces?.[0];
      const workspaceName = workspace?.name || "Health";
      const tab = workspace ? `workspace:${workspace.id}` : "workspaces";
      const healthView =
        type === "progress_photo"
          ? "body"
          : type === "nutrition_log" || type === "custom_food"
          ? "nutrition"
          : type === "health"
          ? "today"
          : "training";
      const panelLabel =
        type === "progress_photo"
          ? "Body & Photos"
          : type === "nutrition_log" || type === "custom_food"
          ? "Nutrition"
          : type === "health"
          ? "Health"
          : "Training";
      return {
        tab,
        workspaceId: workspace?.id,
        workspaceName,
        panel: "overview",
        healthView,
        panelLabel,
        breadcrumb: `${workspaceName} › ${panelLabel}`,
        label:
          type === "progress_photo"
            ? "Progress Photo"
            : type === "nutrition_log"
            ? "Food Log"
            : type === "custom_food"
            ? "Custom Food"
            : type === "health"
            ? "Health Day"
            : type === "workout"
            ? "Workout"
            : "Training Plan",
      };
    }

    default: {
      return {
        tab: "home",
        breadcrumb: "Workspace",
        label: type,
      };
    }
  }
}

/** The page, and what is open on it, that shows a record. */
export function recordPaneTarget(type: string, id: string, location: RecordLocation): PaneTarget {
  return {
    tab: location.tab,
    ...(type === "knowledge" ? { noteId: id, folderId: location.folderId ?? null } : {}),
    ...(location.panel && location.panel !== "study" && location.panel !== "tasks" ? { workspacePanel: location.panel } : {}),
    ...(location.healthView ? { healthView: location.healthView } : {}),
    ...(type === "course" ? { courseId: id } : {}),
    ...(type === "file" ? { fileId: id } : {}),
  };
}

/** Tells a page that is about to open which record to show (a deck, a quiz, a journal day). */
export function markNavigation(type: string, id: string, title?: string, state?: BrainState | null): { type: string; id: string; title: string; location: RecordLocation } {
  const location = getRecordLocation(state, type, id);
  const detail = { type, id, title: title || referenceTitle(type, id, undefined, state), location };
  (window as any).__synapse_last_record_navigation = { ...detail, time: Date.now() };
  return detail;
}

/**
 * Global navigation event: switches view, opens right panel/tab, and scrolls/pulses target element.
 */
export function navigateToRecord(
  type: string,
  id: string,
  title?: string,
  state?: BrainState | null,
  extra: { keepVoice?: boolean } = {}
): void {
  if (typeof window === "undefined") return;

  window.dispatchEvent(new CustomEvent("synapse-navigate-to-record", { detail: { ...markNavigation(type, id, title, state), ...extra } }));
}
