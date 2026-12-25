import { lazy, Suspense, useState, useEffect, useMemo } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Check,
  CheckCheck,
  ChevronRight,
  Code2,
  ExternalLink,
  FileText,
  Flame,
  FolderOpen,
  GraduationCap,
  HeartPulse,
  LayoutGrid,
  List,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Target,
  Trash2,
  X,
} from "lucide-react";
import type {
  BrainState,
  ReviewSettings,
  TrackerItem,
  TrackerKind,
  TrackerStatus,
  Workspace,
  WorkspaceColor,
} from "../types";
import {
  addLocalDays,
  APPLICATION_STAGES,
  clampReviewDays,
  defaultReviewDays,
  effectiveReviewSettings,
  MAX_REVIEW_DAYS,
  PROBLEM_STAGES,
  WORKSPACE_COLORS,
  field,
  logSolve,
  practiceDays,
  practiceStreak,
  removeWorkspace,
  safeTrackerUrl,
  workspaceItems,
} from "../utils/workspaces";
import { getLocalDateString } from "../utils/habitStreaks";
import { DialogBackdrop } from "./workspace/DialogBackdrop";
import type { TaskActions } from "./academic/TasksPanel";
import { studyOf } from "../utils/study";
import { deleteDocumentTexts } from "../services/studyDocuments";
import { DIFFICULTIES, JOB_TYPES } from "../utils/trackerFields";
import { ApplicationOverview, ResumeDownload } from "./career/ApplicationOverview";
import { ApplicationActions } from "./career/ApplicationActions";
import { LogSolvePopover, ReviewSettingsDialog } from "./career/ReviewControls";
import { filterApplications, type ApplicationSort } from "../utils/careerApplications";
import { resumeVersionLabel, withApplicationResume } from "../utils/resumes";
import { folderOfWorkspace } from "../utils/noteFolders";
import type { KnowledgeItem, NoteFolder } from "../types";
import type { UnlinkedMentionHit } from "../utils/noteLinks";
import type { PreparedImage } from "../utils/imageInput";
import "../workspaces.css";
import "../career.css";
import type { HealthViewId } from "../utils/splitScreen";
import { useActiveTabInView } from "../hooks/useActiveTabInView";
import { PageLoading } from "./AppSkeleton";

const NotesWorkspace = lazy(() => import("./NotesWorkspace").then(module => ({ default: module.NotesWorkspace })));
const HealthWorkspace = lazy(() => import("./health/HealthWorkspace").then(module => ({ default: module.HealthWorkspace })));
const AcademicWorkspace = lazy(() => import("./academic/AcademicWorkspace").then(module => ({ default: module.AcademicWorkspace })));
type Update = (update: (state: BrainState) => BrainState) => void;
interface Props {
  state: BrainState;
  workspaceId?: string;
  createInitially?: boolean;
  onChange: Update;
  onNavigate: (tab: string) => void;
  onAsk: (prompt: string, images?: PreparedImage[]) => void;
  taskActions: TaskActions;
  noteActions: NoteActions;
  initialPanel?: Panel;
  initialHealthView?: HealthViewId;
  initialCourseId?: string | null;
  initialNoteId?: string | null;
  instanceId?: string;
  inSplitPane?: boolean;
  isFocused?: boolean;
  onSubTargetChange?: (patch: { workspacePanel?: Panel; healthView?: HealthViewId; courseId?: string | null; noteId?: string | null }) => void;
  onOpenNoteInSplit?: (noteId: string, folderId?: string | null) => void;
}
export interface NoteActions {
  onSaveNote: (note: KnowledgeItem) => void;
  onDeleteNote: (id: string) => void;
  onSaveFolder: (folder: NoteFolder) => void;
  onDeleteFolder: (id: string) => void;
  onLinkUnlinkedMention?: (hit: UnlinkedMentionHit, target: { id: string; title: string }) => void;
  onGenerateTasks?: (tasks: { title: string; priority?: string }[]) => void;
  /** Opens the Notes page at this folder. */
  onOpenFolder?: (folderId: string) => void;
}
type Panel = "overview" | "leetcode" | "job_application" | "notes";
const stagesFor = (kind: TrackerKind) =>
  kind === "leetcode" ? PROBLEM_STAGES : APPLICATION_STAGES;
const solved = (item: TrackerItem) =>
  item.status === "done" || item.status === "review";
const dateLabel = (date: string) =>
  date
    ? new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "—";
const initial = (value: string) => value.trim().slice(0, 1).toUpperCase();
const templateLabel = (template: Workspace["template"]) =>
  template === "career"
    ? "Career workspace"
    : template === "academic"
      ? "Academic workspace"
      : template === "health"
        ? "Health workspace"
        : "Personal workspace";
function WorkspaceIcon({ workspace }: { workspace: Workspace }) {
  return (
    <span className={`ws-icon ws-color-${workspace.color}`}>
      {workspace.template === "career" ? (
        <Briefcase size={22} />
      ) : workspace.template === "academic" ? (
        <GraduationCap size={22} />
      ) : workspace.template === "health" ? (
        <HeartPulse size={22} />
      ) : (
        <FolderOpen size={22} />
      )}
    </span>
  );
}
function RecordLink({ item }: { item: TrackerItem }) {
  const url = safeTrackerUrl(item.subjectUrl);
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="ws-record-link"
      aria-label={`Open ${item.title} link`}
      onClick={(event) => event.stopPropagation()}
    >
      <ExternalLink size={14} />
    </a>
  ) : null;
}
function StatusSelect({
  item,
  onChange,
}: {
  item: TrackerItem;
  onChange: (status: TrackerStatus) => void;
}) {
  return (
    <select
      className={`ws-status ws-status-${item.status}`}
      aria-label={`Status for ${item.title}`}
      value={item.status}
      onChange={(event) => onChange(event.target.value as TrackerStatus)}
    >
      {stagesFor(item.kind).map((stage) => (
        <option key={stage.id} value={stage.id}>
          {stage.label}
        </option>
      ))}
    </select>
  );
}

export function WorkspacesView({
  state,
  workspaceId,
  createInitially,
  onChange,
  onNavigate,
  onAsk,
  taskActions,
  noteActions,
  initialPanel,
  initialHealthView,
  initialCourseId,
  initialNoteId,
  instanceId,
  inSplitPane = false,
  isFocused = true,
  onSubTargetChange,
  onOpenNoteInSplit,
}: Props) {
  const workspaces = state.workspaces || [];
  const workspace = workspaces.find((item) => item.id === workspaceId);
  const [panel, setPanel] = useState<Panel>(initialPanel || "overview");
  const tabRow = useActiveTabInView<HTMLDivElement>(`${workspaceId}:${panel}`);
  useEffect(() => {
    if (initialPanel) setPanel(initialPanel);
  }, [initialPanel]);
  const [workspaceEditor, setWorkspaceEditor] = useState<
    Workspace | "new" | null
  >(createInitially ? "new" : null);
  const [itemEditor, setItemEditor] = useState<{
    kind: TrackerKind;
    item?: TrackerItem;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    Workspace | TrackerItem | null
  >(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [difficulty, setDifficulty] = useState("all");
  const [board, setBoard] = useState(false);
  const [locationFilter, setLocationFilter] = useState("all");
  const [applicationSort, setApplicationSort] = useState<ApplicationSort>("applied-newest");
  const [reviewPopover, setReviewPopover] = useState<{
    mode: "solve" | "reschedule";
    item: TrackerItem;
    anchor: HTMLElement;
  } | null>(null);
  const [reviewSettingsOpen, setReviewSettingsOpen] = useState(false);
  const reviewSettings = effectiveReviewSettings(workspace);
  const saveReviewSettings = (next: ReviewSettings) => {
    if (!workspace) return;
    onChange((prev) => ({
      ...prev,
      workspaces: (prev.workspaces || []).map((w) =>
        w.id === workspace.id ? { ...w, reviewSettings: next } : w,
      ),
    }));
  };
  const items = useMemo(
    () => (workspace ? workspaceItems(state.trackerItems || [], workspace.id) : []),
    [state.trackerItems, workspace],
  );
  const { problems, applications, solvedCount, activeApplications, onsiteCount, offerCount, reviewCount, difficultyStats, stageCounts } = useMemo(() => {
    const probs: TrackerItem[] = [];
    const apps: TrackerItem[] = [];
    let solvedTotal = 0;
    let reviewTotal = 0;
    let activeApps = 0;
    let onsites = 0;
    let offers = 0;
    const diffAll: Record<string, number> = {};
    const diffDone: Record<string, number> = {};
    const stages: Record<string, number> = {};
    for (const item of items) {
      if (item.kind === "leetcode") {
        probs.push(item);
        const isSolved = solved(item);
        if (isSolved) solvedTotal++;
        if (item.status === "review") reviewTotal++;
        const diff = field(item, "difficulty");
        if (diff) {
          diffAll[diff] = (diffAll[diff] || 0) + 1;
          if (isSolved) diffDone[diff] = (diffDone[diff] || 0) + 1;
        }
      } else if (item.kind === "job_application") {
        apps.push(item);
        if (item.status === "applied" || item.status === "screening" || item.status === "onsite") activeApps++;
        if (item.status === "onsite") onsites++;
        if (item.status === "offer") offers++;
        stages[item.status] = (stages[item.status] || 0) + 1;
      }
    }
    return {
      problems: probs,
      applications: apps,
      solvedCount: solvedTotal,
      activeApplicationsCount: activeApps,
      activeApplications: apps.filter(item => ["applied", "screening", "onsite"].includes(item.status)),
      onsiteCount: onsites,
      offerCount: offers,
      reviewCount: reviewTotal,
      difficultyStats: { all: diffAll, done: diffDone },
      stageCounts: stages,
    };
  }, [items]);
  const today = getLocalDateString();
  const streak = useMemo(() => practiceStreak(problems), [problems]);
  const switchPanel = (next: Panel) => {
    setPanel(next);
    setSearch("");
    setStatusFilter("all");
    setDifficulty("all");
    setLocationFilter("all");
    onSubTargetChange?.({ workspacePanel: next, ...(next !== "overview" ? { courseId: null } : {}), ...(next !== "notes" ? { noteId: null } : {}) });
  };

  useEffect(() => {
    const checkNavigation = (targetId: string, itemKind: string) => {
      setPanel(itemKind === "leetcode" ? "leetcode" : "job_application");
      setStatusFilter("all");
      setSearch("");
      setDifficulty("all");
      setLocationFilter("all");
      const highlight = (retries = 10) => {
        const el = document.querySelector(`[data-record-id="${targetId}"]`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("record-target-highlight");
          setTimeout(() => el.classList.remove("record-target-highlight"), 3500);
        } else if (retries > 0) {
          setTimeout(() => highlight(retries - 1), 120);
        }
      };
      setTimeout(() => highlight(), 120);
    };

    const lastNav = (window as any).__synapse_last_record_navigation;
    if (lastNav && lastNav.type === "tracker" && Date.now() - lastNav.time < 3000 && (!lastNav.paneId || !instanceId || lastNav.paneId === instanceId)) {
      const match = (state.trackerItems || []).find((t) => t.id === lastNav.id);
      if (match && (!match.workspaceId || match.workspaceId === workspace?.id)) {
        checkNavigation(lastNav.id, match.kind);
      }
    }

    const handleNavigate = (event: Event) => {
      const detail = (event as CustomEvent<{ type: string; id: string; location?: any; paneId?: string }>).detail;
      if (detail?.paneId && instanceId && detail.paneId !== instanceId) return;
      if (!detail || detail.type !== "tracker") return;
      const match = (state.trackerItems || []).find((t) => t.id === detail.id);
      if (match && (!match.workspaceId || match.workspaceId === workspace?.id)) {
        checkNavigation(detail.id, match.kind);
      }
    };

    window.addEventListener("synapse-navigate-to-record", handleNavigate);
    return () => window.removeEventListener("synapse-navigate-to-record", handleNavigate);
  }, [state.trackerItems, workspace?.id, instanceId]);
  const updateItem = (item: TrackerItem) =>
    onChange((prev) => ({
      ...prev,
      trackerItems: (prev.trackerItems || []).map((existing) =>
        existing.id === item.id ? item : existing,
      ),
    }));
  const saveItem = (item: TrackerItem) => {
    if (item.kind === "job_application" && workspace) {
      const resume = workspace.resumes?.find(resume => resume.id === item.fields.resumeId);
      if (!item.fields.resumeId || resume) item = withApplicationResume(item, resume);
    }
    onChange((prev) => ({
      ...prev,
      trackerItems: (prev.trackerItems || []).some(
        (existing) => existing.id === item.id,
      )
        ? prev.trackerItems.map((existing) =>
            existing.id === item.id ? item : existing,
          )
        : [...(prev.trackerItems || []), item],
    }));
    setItemEditor(null);
  };
  const saveWorkspace = (next: Workspace) => {
    onChange((prev) => ({
      ...prev,
      workspaces: (prev.workspaces || []).some(
        (existing) => existing.id === next.id,
      )
        ? prev.workspaces!.map((existing) =>
            existing.id === next.id ? next : existing,
          )
        : [...(prev.workspaces || []), next],
    }));
    setWorkspaceEditor(null);
    onNavigate(`workspace:${next.id}`);
  };
  const closeWorkspaceEditor = () => {
    setWorkspaceEditor(null);
    if (createInitially) onNavigate("workspaces");
  };
  const due = useMemo(() => items
    .filter((item) => {
      if (
        item.kind === "job_application" &&
        ["not_started", "offer", "rejected"].includes(item.status)
      )
        return false;
      const date = field(
        item,
        item.kind === "leetcode" ? "nextReview" : "followUpDate",
      );
      return date && date <= today;
    })
    .sort((a, b) =>
      field(
        a,
        a.kind === "leetcode" ? "nextReview" : "followUpDate",
      ).localeCompare(
        field(b, b.kind === "leetcode" ? "nextReview" : "followUpDate"),
      ),
    ), [items, today]);
  const filteredItems = useMemo(() => {
    if (panel === "job_application") {
      return filterApplications(applications, search, statusFilter, locationFilter, applicationSort);
    }
    const q = search.toLowerCase();
    return items.filter(
      (item) =>
        item.kind === panel &&
        (statusFilter === "all" || item.status === statusFilter) &&
        (difficulty === "all" || field(item, "difficulty") === difficulty) &&
        `${item.title} ${item.subject} ${field(item, "topic")} ${field(item, "location")} ${item.notes || ""}`
          .toLowerCase()
          .includes(q),
    );
  }, [panel, applications, items, search, statusFilter, difficulty, locationFilter, applicationSort]);
  const activity = useMemo(() => practiceDays(problems), [problems]);
  const totalPractice = useMemo(() => activity.reduce((sum, day) => sum + day.count, 0), [activity]);
  const coursesByWorkspace = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of studyOf(state).courses) {
      if (c.workspaceId) map.set(c.workspaceId, (map.get(c.workspaceId) || 0) + 1);
    }
    return map;
  }, [state]);
  const entryCountsByWorkspace = useMemo(() => {
    const map = new Map<string, number>();
    for (const space of workspaces) {
      map.set(space.id, workspaceItems(state.trackerItems || [], space.id).length);
    }
    return map;
  }, [workspaces, state.trackerItems]);

  return (
    <div className={`ws-root ${panel === "job_application" ? "career-application-page" : ""}`}>
      {!workspace ? (
        <>
          <div className="ws-page-heading">
            <div>
              <h1 className="page-title">Workspaces</h1>
            </div>
            <button
              className="ws-button ws-primary"
              onClick={() => setWorkspaceEditor("new")}
            >
              <Plus size={16} />
              New workspace
            </button>
          </div>
          <div className="ws-directory">
            {workspaces.map((space) => {
              const entryCount = entryCountsByWorkspace.get(space.id) || 0;
              return (
                <button
                  className={`ws-workspace-card ws-color-${space.color}`}
                  key={space.id}
                  onClick={() => onNavigate(`workspace:${space.id}`)}
                >
                  <div className="ws-card-top">
                    <WorkspaceIcon workspace={space} />
                    <ArrowRight size={19} />
                  </div>
                  <h2>{space.name}</h2>
                  {space.description && <p>{space.description}</p>}
                  <div className="ws-card-bottom">
                    <span>
                      {templateLabel(space.template)}
                    </span>
                    <span>
                      {space.template === "academic"
                        ? `${coursesByWorkspace.get(space.id) || 0} courses`
                        : space.template === "health"
                          ? `${(state.healthDays || []).length} days of data`
                          : `${entryCount} ${entryCount === 1 ? "entry" : "entries"}`}
                    </span>
                  </div>
                </button>
              );
            })}
            {!workspaces.length && (
              <button className="ws-new-card" onClick={() => setWorkspaceEditor("new")}>
                <span><Plus size={22} /></span>
                <strong>Create a workspace</strong>
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <button className="ws-back" onClick={() => onNavigate("workspaces")}>
            <ArrowLeft size={14} />
            All workspaces
          </button>
          <div className={`ws-hero ws-color-${workspace.color}`}>
            <div className="ws-hero-main">
              <WorkspaceIcon workspace={workspace} />
              <div>
                <div className="ws-hero-eyebrow">
                  {templateLabel(workspace.template)}
                </div>
                <h1>{workspace.name}</h1>
                <p>{workspace.description || "Make room for what matters."}</p>
              </div>
            </div>
            <div className="ws-hero-actions">
              <button
                className="ws-button ws-secondary"
                aria-label="Workspace settings"
                onClick={() => setWorkspaceEditor(workspace)}
              >
                <Settings2 size={15} />
                <span>Customize</span>
              </button>
              <button
                className="ws-icon-button"
                aria-label="Delete workspace"
                onClick={() => setDeleteTarget(workspace)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
          <div
            ref={tabRow}
            className="ws-tabs"
            role="tablist"
            aria-label="Workspace pages"
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
              const index = tabs.indexOf(event.target as HTMLButtonElement);
              if (index < 0) return;
              event.preventDefault();
              const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
              tabs[next].click();
              tabs[next].focus();
            }}
          >
            {(
              [
                workspace.template === "academic"
                  ? { id: "overview", label: "Courses", icon: GraduationCap }
                  : workspace.template === "health"
                    ? { id: "overview", label: "Health", icon: HeartPulse }
                    : { id: "overview", label: "Overview", icon: LayoutGrid },
                ...(workspace.template === "career"
                  ? [
                      { id: "leetcode", label: "LeetCode", icon: Code2 },
                      {
                        id: "job_application",
                        label: "Applications",
                        icon: Briefcase,
                      },
                    ]
                  : []),
                { id: "notes", label: "Notes", icon: FileText },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                tabIndex={panel === tab.id ? 0 : -1}
                id={`ws-tab-${tab.id}`}
                aria-selected={panel === tab.id}
                aria-controls="ws-panel"
                onClick={() => switchPanel(tab.id as Panel)}
              >
                <tab.icon size={16} />
                {tab.label}
                {tab.id === "leetcode" && <span>{problems.length}</span>}
                {tab.id === "job_application" && (
                  <span>{applications.length}</span>
                )}
              </button>
            ))}
          </div>
          <section
            id="ws-panel"
            role="tabpanel"
            aria-labelledby={`ws-tab-${panel}`}
          >
            {panel === "overview" && workspace.template === "academic" && (
              <Suspense fallback={<PageLoading label="Loading academic workspace…" />}>
                <AcademicWorkspace
                  state={state}
                  workspace={workspace}
                  onChange={onChange}
                  onAsk={onAsk}
                  taskActions={taskActions}
                  initialCourseId={initialCourseId}
                  onCourseChange={courseId => onSubTargetChange?.({ courseId })}
                  paneId={instanceId}
                />
              </Suspense>
            )}
            {panel === "overview" && workspace.template === "health" && (
              <Suspense fallback={<PageLoading label="Loading health workspace…" />}>
                <HealthWorkspace
                  state={state}
                  workspace={workspace}
                  onChange={onChange}
                  onAsk={onAsk}
                  initialView={initialHealthView}
                  onViewChange={healthView => onSubTargetChange?.({ healthView })}
                  paneId={instanceId}
                />
              </Suspense>
            )}
            {panel === "overview" &&
              workspace.template !== "academic" &&
              workspace.template !== "health" &&
              (workspace.template === "career" ? (
                <>
                  <div className="ws-stats">
                    {[
                      {
                        label: "Problems solved",
                        value: solvedCount,
                        detail: `${problems.length} in your collection`,
                        icon: Code2,
                        color: "purple",
                      },
                      {
                        label: "Practice streak",
                        value: streak,
                        detail: "consecutive days",
                        icon: Flame,
                        color: "amber",
                      },
                      {
                        label: "Active applications",
                        value: activeApplications.length,
                        detail: `${applications.length} opportunities tracked`,
                        icon: Briefcase,
                        color: "blue",
                      },
                      {
                        label: "Interviews",
                        value: onsiteCount,
                        detail: `${offerCount} offers received`,
                        icon: Target,
                        color: "green",
                      },
                    ].map((stat) => (
                      <div className="ws-stat" key={stat.label}>
                        <div>
                          <span>{stat.label}</span>
                          <stat.icon
                            size={17}
                            className={`ws-text-${stat.color}`}
                          />
                        </div>
                        <strong>{stat.value}</strong>
                        <small>{stat.detail}</small>
                      </div>
                    ))}
                  </div>
                  <div className="ws-overview-grid">
                    <div className="ws-panel">
                      <div className="ws-panel-heading">
                        <div>
                          <h2>Interview practice</h2>
                          <p>Build a little momentum every day.</p>
                        </div>
                        <button
                          className="ws-text-button"
                          onClick={() => switchPanel("leetcode")}
                        >
                          View tracker
                          <ArrowRight size={14} />
                        </button>
                      </div>
                      <div className="ws-practice-summary">
                        <div
                          className="ws-progress-ring"
                          style={
                            {
                              "--progress": `${problems.length ? (solvedCount / problems.length) * 100 : 0}%`,
                            } as CSSProperties
                          }
                        >
                          <span>
                            <strong>{solvedCount}</strong>
                            <small>solved</small>
                          </span>
                        </div>
                        <div className="ws-difficulty-bars">
                          {DIFFICULTIES.map((level) => {
                            const total = difficultyStats.all[level] || 0;
                            const done = difficultyStats.done[level] || 0;
                            return (
                              <div key={level}>
                                <div>
                                  <span
                                    className={`ws-difficulty-${level.toLowerCase()}`}
                                  >
                                    {level}
                                  </span>
                                  <small>
                                    {done}
                                    <span> / {total}</span>
                                  </small>
                                </div>
                                <div
                                  className={`ws-progress-track ws-difficulty-${level.toLowerCase()}`}
                                >
                                  <i
                                    style={{
                                      width: `${total ? (done / total) * 100 : 0}%`,
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      <div className="ws-activity-heading">
                        <span>Last 28 days</span>
                        <small>
                          {totalPractice}{" "}
                          {totalPractice === 1 ? "solve" : "solves"}
                        </small>
                      </div>
                      <div
                        className="ws-activity"
                        aria-label="Practice activity over the last 28 days"
                      >
                        {activity.map((day) => (
                          <span
                            key={day.date}
                            className={
                              day.count > 0
                                ? day.count > 2
                                  ? "is-active is-busy"
                                  : "is-active"
                                : ""
                            }
                            title={`${dateLabel(day.date)}: ${day.count} solves`}
                          />
                        ))}
                      </div>
                      <button
                        className="ws-button ws-secondary ws-full-button"
                        onClick={() => setItemEditor({ kind: "leetcode" })}
                      >
                        <Plus size={15} />
                        Add a problem
                      </button>
                    </div>
                    <div className="ws-panel">
                      <div className="ws-panel-heading">
                        <div>
                          <h2>Application pipeline</h2>
                          <p>Keep your next opportunity moving.</p>
                        </div>
                        <button
                          className="ws-text-button"
                          onClick={() => switchPanel("job_application")}
                        >
                          View all
                          <ArrowRight size={14} />
                        </button>
                      </div>
                      <div className="ws-pipeline">
                        {APPLICATION_STAGES.slice(0, 5).map((stage) => (
                          <button
                            key={stage.id}
                            onClick={() => {
                              switchPanel("job_application");
                              setStatusFilter(stage.id);
                            }}
                          >
                            <span
                              className={`ws-stage-dot ws-status-${stage.id}`}
                            />
                            <span>{stage.label}</span>
                            <strong>
                              {stageCounts[stage.id] || 0}
                            </strong>
                            <ChevronRight size={14} />
                          </button>
                        ))}
                      </div>
                      <button
                        className="ws-button ws-secondary ws-full-button"
                        onClick={() =>
                          setItemEditor({ kind: "job_application" })
                        }
                      >
                        <Plus size={15} />
                        Add an application
                      </button>
                    </div>
                    <div className="ws-panel ws-next-panel">
                      <div className="ws-panel-heading">
                        <div>
                          <h2>On your radar</h2>
                          <p>Reviews and follow-ups due today or earlier.</p>
                        </div>
                        <span className="ws-count">{due.length}</span>
                      </div>
                      {due.length ? (
                        <div className="ws-due-list">
                          {due.slice(0, 8).map((item) => (
                            <button
                              key={item.id}
                              onClick={() =>
                                setItemEditor({ kind: item.kind, item })
                              }
                            >
                              <span
                                className={`ws-small-icon ${item.kind === "leetcode" ? "ws-color-purple" : "ws-color-blue"}`}
                              >
                                {item.kind === "leetcode" ? (
                                  <Code2 size={16} />
                                ) : (
                                  <Briefcase size={16} />
                                )}
                              </span>
                              <span>
                                <strong>{item.title}</strong>
                                <small>
                                  {item.kind === "leetcode"
                                    ? "Review problem"
                                    : `Follow up · ${item.subject}`}
                                </small>
                              </span>
                              <span className="ws-due-date">
                                {dateLabel(
                                  field(
                                    item,
                                    item.kind === "leetcode"
                                      ? "nextReview"
                                      : "followUpDate",
                                  ),
                                )}
                              </span>
                              <ChevronRight size={14} />
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="ws-radar-empty">
                          <CheckCheck size={25} />
                          <div>
                            <strong>You’re all caught up</strong>
                            <p>
                              Add review dates and follow-ups to see what’s
                              next.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="ws-blank-overview ws-panel">
                  <span className="ws-icon">
                    <FileText size={25} />
                  </span>
                  <h2>A fresh space for your ideas</h2>
                  <p>
                    Keep plans, useful links, and next steps in your workspace
                    notes.
                  </p>
                  <button
                    className="ws-button ws-primary"
                    onClick={() => switchPanel("notes")}
                  >
                    Open notes
                    <ArrowRight size={16} />
                  </button>
                </div>
              ))}
            {(panel === "leetcode" || panel === "job_application") && (
              <>
                <div className="ws-tracker-heading">
                  <div>
                    <h2>
                      {panel === "leetcode"
                        ? "LeetCode tracker"
                        : "Job applications"}
                    </h2>
                    <p>
                      {panel === "leetcode"
                        ? `${solvedCount} solved · ${reviewCount} marked to revisit`
                        : "Track your applications, interviews and follow-ups."}
                    </p>
                  </div>
                  <button
                    className="ws-button ws-primary"
                    onClick={() => setItemEditor({ kind: panel })}
                  >
                    <Plus size={16} />
                    {panel === "leetcode" ? "Add problem" : "Add application"}
                  </button>
                </div>
                {panel === "job_application" && <ApplicationOverview workspace={workspace} applications={applications} account={state.userId || "guest"} onChange={onChange} />}
                <div className={`ws-toolbar ${panel === "job_application" ? "career-application-toolbar" : ""}`}>
                  <label className="ws-search">
                    <Search size={16} />
                    <input
                      aria-label={
                        panel === "leetcode"
                          ? "Search problems"
                          : "Search applications"
                      }
                      placeholder={
                        panel === "leetcode"
                          ? "Search problems or topics…"
                          : "Search companies or roles…"
                      }
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                  >
                    <option value="all">{panel === "job_application" ? "All stages" : "All statuses"}</option>
                    {stagesFor(panel).map((stage) => (
                      <option key={stage.id} value={stage.id}>
                        {stage.label}
                      </option>
                    ))}
                  </select>
                  {panel === "leetcode" ? (
                    <select
                      aria-label="Filter by difficulty"
                      value={difficulty}
                      onChange={(event) => setDifficulty(event.target.value)}
                    >
                      <option value="all">All difficulties</option>
                      {DIFFICULTIES.map((level) => (
                        <option key={level}>{level}</option>
                      ))}
                    </select>
                  ) : (
                    <>
                    <select aria-label="Filter applications by location" value={locationFilter} onChange={event => setLocationFilter(event.target.value)}>
                      <option value="all">All locations</option>
                      {[...new Map(applications.map(item => field(item, "location").trim()).filter(Boolean).map(location => [location.toLocaleLowerCase(), location])).entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                    </select>
                    <select aria-label="Sort applications" value={applicationSort} onChange={event => setApplicationSort(event.target.value as ApplicationSort)}>
                      <option value="applied-newest">Applied (newest)</option><option value="applied-oldest">Applied (oldest)</option><option value="company">Company (A–Z)</option><option value="follow-up">Follow-up (soonest)</option>
                    </select>
                    <div className="ws-view-toggle">
                      <button
                        aria-label="Table view"
                        aria-pressed={!board}
                        onClick={() => setBoard(false)}
                      >
                        <List size={16} />
                      </button>
                      <button
                        aria-label="Board view"
                        aria-pressed={board}
                        onClick={() => setBoard(true)}
                      >
                        <LayoutGrid size={16} />
                      </button>
                    </div>
                    </>
                  )}
                </div>
                {filteredItems.length === 0 ? (
                  <div className="ws-empty ws-panel">
                    <span className="ws-empty-icon">
                      {panel === "leetcode" ? (
                        <Code2 size={27} />
                      ) : (
                        <Briefcase size={27} />
                      )}
                    </span>
                    <h3>
                      {search || statusFilter !== "all" || difficulty !== "all" || locationFilter !== "all"
                        ? "No matches"
                        : panel === "leetcode"
                          ? "Your practice starts here"
                          : "Your next opportunity starts here"}
                    </h3>
                    <p>
                      {search || statusFilter !== "all" || difficulty !== "all" || locationFilter !== "all"
                        ? "Try a different search or clear your filters."
                        : panel === "leetcode"
                          ? "Save a problem, track your approach, and come back for a review."
                          : "Save an interesting role and follow it from wishlist to offer."}
                    </p>
                    {search ||
                    statusFilter !== "all" ||
                    difficulty !== "all" || locationFilter !== "all" ? (
                      <button
                        className="ws-button ws-secondary"
                        onClick={() => {
                          setSearch("");
                          setStatusFilter("all");
                          setDifficulty("all");
                          setLocationFilter("all");
                        }}
                      >
                        Clear filters
                      </button>
                    ) : (
                      <button
                        className="ws-button ws-primary"
                        onClick={() => setItemEditor({ kind: panel })}
                      >
                        <Plus size={15} />
                        {panel === "leetcode"
                          ? "Add your first problem"
                          : "Add your first application"}
                      </button>
                    )}
                  </div>
                ) : panel === "job_application" && board ? (
                  <div className="ws-board">
                    {APPLICATION_STAGES.filter(
                      (stage) =>
                        statusFilter === "all" || statusFilter === stage.id,
                    ).map((stage) => (
                      <section className="ws-board-column" key={stage.id}>
                        <h3>
                          <span
                            className={`ws-stage-dot ws-status-${stage.id}`}
                          />
                          {stage.label}
                          <small>
                            {
                              filteredItems.filter(
                                (item) => item.status === stage.id,
                              ).length
                            }
                          </small>
                        </h3>
                        {filteredItems
                          .filter((item) => item.status === stage.id)
                          .map((item) => (
                            <div className="ws-board-card" key={item.id} data-record-id={item.id}>
                              <div className="ws-board-company">
                                <span className="ws-company-avatar">
                                  {initial(item.subject)}
                                </span>
                                <strong>{item.subject}</strong>
                                <RecordLink item={item} />
                              </div>
                              <button
                                className="ws-record-title"
                                onClick={() =>
                                  setItemEditor({ kind: item.kind, item })
                                }
                              >
                                {item.title}
                              </button>
                              {field(item, "location") && (
                                <p>{field(item, "location")}</p>
                              )}
                              <StatusSelect
                                item={item}
                                onChange={(status) =>
                                  updateItem({
                                    ...item,
                                    status,
                                    updatedAt: new Date().toISOString(),
                                  })
                                }
                              />
                              {field(item, "followUpDate") && (
                                <small>
                                  Follow up{" "}
                                  {dateLabel(field(item, "followUpDate"))}
                                </small>
                              )}
                              <button
                                className="ws-text-button"
                                onClick={() =>
                                  setItemEditor({ kind: item.kind, item })
                                }
                              >
                                Edit details
                                <ArrowRight size={13} />
                              </button>
                            </div>
                          ))}
                      </section>
                    ))}
                  </div>
                ) : (
                  <div className="ws-table-wrap">
                    <table className={`ws-table ${panel === "job_application" ? "career-applications-table" : ""}`}>
                      <thead>
                        <tr>
                          {(panel === "leetcode"
                            ? [
                                "Problem",
                                "Difficulty",
                                "Topic",
                                "Status",
                                "Last practiced",
                                "Review",
                                "Actions",
                              ]
                            : [
                                "Company / Role",
                                "Location",
                                "Stage",
                                "Applied",
                                "Follow up",
                                "Résumé",
                                "Actions",
                              ]
                          ).map((column) => (
                            <th key={column}>{column}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredItems.map((item) => (
                          <tr key={item.id} data-record-id={item.id}>
                            <td>
                              <div className="ws-title-cell">
                                {item.kind === "job_application" && (
                                  <span className="ws-company-avatar">
                                    {initial(item.subject)}
                                  </span>
                                )}
                                <div>
                                  {item.kind === "job_application" && <button className="ws-company-name" onClick={() => setItemEditor({ kind: item.kind, item })}>{item.subject}</button>}
                                  <button
                                    className="ws-record-title"
                                    onClick={() =>
                                      setItemEditor({ kind: item.kind, item })
                                    }
                                  >
                                    {item.kind === "leetcode" &&
                                      field(item, "number") && (
                                        <span className="ws-problem-number">
                                          {field(item, "number")}.{" "}
                                        </span>
                                      )}
                                    {item.title}
                                  </button>
                                </div>
                                <RecordLink item={item} />
                              </div>
                            </td>
                            {item.kind === "leetcode" ? (
                              <>
                                <td>
                                  <span
                                    className={`ws-pill ws-difficulty-${field(item, "difficulty").toLowerCase()}`}
                                  >
                                    {field(item, "difficulty") || "—"}
                                  </span>
                                </td>
                                <td>
                                  <span className="ws-topic">
                                    {field(item, "topic") || "—"}
                                  </span>
                                </td>
                              </>
                            ) : (
                              <td>{field(item, "location") || "—"}</td>
                            )}
                            <td>
                              <StatusSelect
                                item={item}
                                onChange={(status) =>
                                  updateItem({
                                    ...item,
                                    status,
                                    updatedAt: new Date().toISOString(),
                                  })
                                }
                              />
                            </td>
                            <td>
                              {dateLabel(
                                field(
                                  item,
                                  item.kind === "leetcode"
                                    ? "lastPractice"
                                    : "appliedDate",
                                ),
                              )}
                            </td>
                            <td>
                              {item.kind === "leetcode" ? (
                                <button
                                  type="button"
                                  className="lc-review-date-btn"
                                  title="Click to reschedule revisit"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setReviewPopover({
                                      mode: "reschedule",
                                      item,
                                      anchor: event.currentTarget,
                                    });
                                  }}
                                >
                                  <span
                                    className={
                                      field(item, "nextReview") &&
                                      field(item, "nextReview") <= today
                                        ? "ws-date-due"
                                        : ""
                                    }
                                  >
                                    {dateLabel(field(item, "nextReview"))}
                                  </span>
                                  {field(item, "reviewIntervalDays") && (
                                    <span
                                      className="lc-review-interval-badge"
                                      title={`Custom revisit interval: ${field(item, "reviewIntervalDays")} days`}
                                    >
                                      {field(item, "reviewIntervalDays")}d
                                    </span>
                                  )}
                                </button>
                              ) : (
                                <span
                                  className={
                                    field(item, "followUpDate") &&
                                    field(item, "followUpDate") <= today
                                      ? "ws-date-due"
                                      : ""
                                  }
                                >
                                  {dateLabel(field(item, "followUpDate"))}
                                </span>
                              )}
                            </td>
                            {item.kind === "job_application" && <td className="career-resume-cell">
                              <select aria-label={`Résumé used for ${item.subject} ${item.title}`} value={field(item, "resumeId")} onChange={event => updateItem({ ...withApplicationResume(item, workspace.resumes?.find(resume => resume.id === event.target.value)), updatedAt: new Date().toISOString() })}>
                                <option value="">Not recorded</option>
                                {field(item, "resumeId") && !workspace.resumes?.some(resume => resume.id === field(item, "resumeId")) && <option value={field(item, "resumeId")}>{field(item, "resumeName") || "Saved résumé version"}</option>}
                                {(workspace.resumes || []).map((resume, index) => <option value={resume.id} key={resume.id}>v{index + 1} · {resumeVersionLabel(resume)}</option>)}
                              </select>
                              {workspace.resumes?.find(resume => resume.id === field(item, "resumeId")) && <ResumeDownload account={state.userId || "guest"} resume={workspace.resumes.find(resume => resume.id === field(item, "resumeId"))!} compact />}
                            </td>}
                            <td>
                              {item.kind === "job_application" ? <ApplicationActions title={`${item.subject} ${item.title}`} url={safeTrackerUrl(item.subjectUrl)} onEdit={() => setItemEditor({ kind: item.kind, item })} onDelete={() => setDeleteTarget(item)} /> : <div className="ws-row-actions">
                                {item.kind === "leetcode" && (
                                  <button
                                    type="button"
                                    className="ws-icon-button ws-solve-button"
                                    aria-label={`Log solve for ${item.title}`}
                                    aria-haspopup="dialog"
                                    title="Log a solve and choose when to revisit"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      setReviewPopover({
                                        mode: "solve",
                                        item,
                                        anchor: event.currentTarget,
                                      });
                                    }}
                                  >
                                    <Check size={16} />
                                  </button>
                                )}
                                <button
                                  className="ws-icon-button"
                                  aria-label={`Edit ${item.title}`}
                                  onClick={() =>
                                    setItemEditor({ kind: item.kind, item })
                                  }
                                >
                                  <MoreHorizontal size={17} />
                                </button>
                                <button
                                  className="ws-icon-button ws-delete-button"
                                  aria-label={`Delete ${item.title}`}
                                  onClick={() => setDeleteTarget(item)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="ws-table-footer">
                      {filteredItems.length} of{" "}
                      {panel === "leetcode"
                        ? problems.length
                        : applications.length}{" "}
                      {panel === "leetcode" ? "problems" : "applications"}
                      {panel === "leetcode" && (
                        <div className="ws-footer-review">
                          <span className="ws-footer-review-text">
                            <Check size={12} />
                            Presets: {reviewSettings.againDays}d / {reviewSettings.hardDays}d / {reviewSettings.goodDays}d / {reviewSettings.easyDays}d
                            {reviewSettings.byDifficulty && Object.keys(reviewSettings.byDifficulty).length > 0 && (
                              <> · By difficulty</>
                            )}
                          </span>
                          <button
                            type="button"
                            className="ws-footer-customize"
                            onClick={() => setReviewSettingsOpen(true)}
                          >
                            <SlidersHorizontal size={11} />
                            Customize
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
            {panel === "notes" && (
              <WorkspaceNotes
                state={state}
                workspace={workspace}
                actions={noteActions}
                initialNoteId={initialNoteId}
                instanceId={instanceId}
                inSplitPane={inSplitPane}
                isFocused={isFocused}
                onSelectedNoteChange={noteId => onSubTargetChange?.({ noteId })}
                onOpenNoteInSplit={onOpenNoteInSplit}
              />
            )}
          </section>
        </>
      )}
      {workspaceEditor && (
        <WorkspaceEditor
          workspace={workspaceEditor === "new" ? undefined : workspaceEditor}
          onSave={saveWorkspace}
          onClose={closeWorkspaceEditor}
        />
      )}
      {itemEditor && workspace && (
        <TrackerEditor
          kind={itemEditor.kind}
          item={itemEditor.item}
          workspaceId={workspace.id}
          resumes={workspace.resumes || []}
          currentResumeId={workspace.currentResumeId}
          reviewSettings={reviewSettings}
          onClose={() => setItemEditor(null)}
          onSave={saveItem}
        />
      )}
      {reviewPopover && (
        <LogSolvePopover
          mode={reviewPopover.mode}
          item={reviewPopover.item}
          anchor={reviewPopover.anchor}
          settings={reviewSettings}
          onClose={() => setReviewPopover(null)}
          onCustomizePresets={() => setReviewSettingsOpen(true)}
          onConfirm={(payload) => {
            const target = reviewPopover.item;
            if (reviewPopover.mode === "solve") {
              updateItem(logSolve(target, new Date(), { ...payload, settings: reviewSettings }));
            } else {
              const nextDate = payload.nextReview
                || addLocalDays(new Date(), clampReviewDays(payload.reviewDays, defaultReviewDays(target, reviewSettings))!);
              updateItem({
                ...target,
                updatedAt: new Date().toISOString(),
                fields: { ...target.fields, nextReview: nextDate },
              });
            }
          }}
        />
      )}
      {reviewSettingsOpen && workspace && (
        <ReviewSettingsDialog
          settings={reviewSettings}
          onSave={saveReviewSettings}
          onClose={() => setReviewSettingsOpen(false)}
        />
      )}
      {deleteTarget && (
        <DialogBackdrop
          label="Confirm deletion"
          onClose={() => setDeleteTarget(null)}
          className="ws-overlay"
        >
          <div className="ws-dialog ws-confirm">
            <span className="ws-confirm-icon">
              <Trash2 size={24} />
            </span>
            <h2>
              Delete{" "}
              {"template" in deleteTarget
                ? deleteTarget.name
                : deleteTarget.title}
              ?
            </h2>
            <p>
              {"template" in deleteTarget
                ? "This removes this workspace, its tracker entries, and any courses with their materials, flashcards and quizzes. Its notes stay in Notes as an ordinary folder. Your other workspaces stay intact."
                : "This entry and its practice history will be permanently removed."}
            </p>
            <div className="ws-dialog-actions">
              <button
                className="ws-button ws-secondary"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                className="ws-button ws-danger"
                onClick={() => {
                  if ("template" in deleteTarget) {
                    const documentIds = studyOf(state)
                      .documents.filter((d) =>
                        studyOf(state).courses.some(
                          (c) => c.id === d.courseId && c.workspaceId === deleteTarget.id,
                        ),
                      )
                      .map((d) => d.id);
                    onChange((prev) => removeWorkspace(prev, deleteTarget.id));
                    deleteDocumentTexts(state.userId || "guest", documentIds).catch(() => {});
                    onNavigate("workspaces");
                  } else {
                    onChange((prev) => ({
                      ...prev,
                      trackerItems: (prev.trackerItems || []).filter(
                        (item) => item.id !== deleteTarget.id,
                      ),
                    }));
                  }
                  setDeleteTarget(null);
                }}
              >
                Delete {"template" in deleteTarget ? "workspace" : "entry"}
              </button>
            </div>
          </div>
        </DialogBackdrop>
      )}
    </div>
  );
}

function WorkspaceNotes({
  state, workspace, actions, initialNoteId, instanceId, inSplitPane = false, isFocused = true, onSelectedNoteChange, onOpenNoteInSplit,
}: {
  state: BrainState;
  workspace: Workspace;
  actions: NoteActions;
  initialNoteId?: string | null;
  instanceId?: string;
  inSplitPane?: boolean;
  isFocused?: boolean;
  onSelectedNoteChange?: (noteId: string | null) => void;
  onOpenNoteInSplit?: (noteId: string, folderId?: string | null) => void;
}) {
  const folder = folderOfWorkspace(state.noteFolders || [], workspace.id);
  const initialNote = initialNoteId ? state.knowledgeItems.find(n => n.id === initialNoteId) || null : null;
  // The folder is made as soon as the workspace exists; this covers the moment before that lands.
  if (!folder) return <div className="ws-panel page-loading" role="status" aria-label="Preparing notes" style={{ minHeight: 240 }} />;
  return (
    <div className="ws-notes-browser">
      <Suspense fallback={<PageLoading label="Loading notes…" />}>
        <NotesWorkspace
          key={folder.id}
          rootFolderId={folder.id}
          items={state.knowledgeItems}
          folders={state.noteFolders || []}
          workspaces={state.workspaces || []}
          brainState={state}
          instanceId={instanceId}
          inSplitPane={inSplitPane}
          isFocused={isFocused}
          initialSelectedNote={initialNote}
          onSelectedNoteChange={onSelectedNoteChange}
          onOpenNoteInSplit={onOpenNoteInSplit}
          onSaveNote={actions.onSaveNote}
          onDeleteNote={actions.onDeleteNote}
          onSaveFolder={actions.onSaveFolder}
          onDeleteFolder={actions.onDeleteFolder}
          onLinkUnlinkedMention={actions.onLinkUnlinkedMention}
          onGenerateTasks={actions.onGenerateTasks}
          onOpenInNotes={actions.onOpenFolder}
          openRouterKey={state.openRouterKey}
          selectedModel={state.selectedModel}
        />
      </Suspense>
    </div>
  );
}

function WorkspaceEditor({
  workspace,
  onSave,
  onClose,
}: {
  workspace?: Workspace;
  onSave: (workspace: Workspace) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(workspace?.name || "");
  const [description, setDescription] = useState(workspace?.description || "");
  const [template, setTemplate] = useState<Workspace["template"]>(
    workspace?.template || "career",
  );
  const [color, setColor] = useState<WorkspaceColor>(
    workspace?.color || "purple",
  );
  return (
    <DialogBackdrop
      label={workspace ? "Customize workspace" : "Create workspace"}
      onClose={onClose}
      className="ws-overlay"
    >
      <form
        className="ws-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onSave({
            ...workspace,
            id: workspace?.id || crypto.randomUUID(),
            name: name.trim(),
            description: description.trim(),
            template,
            color,
            notes: workspace?.notes || "",
            createdAt: workspace?.createdAt || new Date().toISOString(),
            ...(workspace?.health ? { health: workspace.health } : {}),
          });
        }}
      >
        <div className="ws-dialog-heading">
          <div>
            <span className={`ws-icon ws-color-${color}`}>
              <FolderOpen size={22} />
            </span>
            <h2>
              {workspace ? "Make it yours" : "A space for your next chapter"}
            </h2>
            <p>
              {workspace
                ? "Give your workspace a name and a little personality."
                : "Keep a project, a goal, or a whole part of life together."}
            </p>
          </div>
          <button
            className="ws-icon-button"
            type="button"
            aria-label="Close workspace editor"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </div>
        <div className="ws-form-body">
          <label>
            Workspace name
            <input
              autoFocus
              required
              maxLength={80}
              value={name}
              placeholder="e.g. Career, Side projects, Learning"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            Description <small>optional</small>
            <textarea
              maxLength={300}
              rows={2}
              value={description}
              placeholder="What’s this space for?"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {!workspace && (
            <fieldset>
              <legend>Start with</legend>
              <div className="ws-template-options">
                <button
                  type="button"
                  aria-pressed={template === "career"}
                  onClick={() => setTemplate("career")}
                >
                  <Briefcase size={20} />
                  <strong>Career</strong>
                  <span>LeetCode, applications & notes</span>
                  {template === "career" && <Check size={15} />}
                </button>
                <button
                  type="button"
                  aria-pressed={template === "academic"}
                  onClick={() => setTemplate("academic")}
                >
                  <GraduationCap size={20} />
                  <strong>Academic</strong>
                  <span>Courses, materials, flashcards & quizzes</span>
                  {template === "academic" && <Check size={15} />}
                </button>
                <button
                  type="button"
                  aria-pressed={template === "health"}
                  onClick={() => setTemplate("health")}
                >
                  <HeartPulse size={20} />
                  <strong>Health</strong>
                  <span>Workouts, splits, progress & Apple Watch recovery</span>
                  {template === "health" && <Check size={15} />}
                </button>
                <button
                  type="button"
                  aria-pressed={template === "blank"}
                  onClick={() => setTemplate("blank")}
                >
                  <FileText size={20} />
                  <strong>Blank space</strong>
                  <span>A clean page for your notes</span>
                  {template === "blank" && <Check size={15} />}
                </button>
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend>Color</legend>
            <div className="ws-color-picker">
              {WORKSPACE_COLORS.map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-label={`${value} workspace color`}
                  aria-pressed={color === value}
                  className={`ws-color-${value}`}
                  onClick={() => setColor(value)}
                >
                  {color === value && <Check size={16} />}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="ws-dialog-actions">
          <button
            type="button"
            className="ws-button ws-secondary"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="ws-button ws-primary"
            disabled={!name.trim()}
          >
            {workspace ? "Save changes" : "Create workspace"}
            <ArrowRight size={15} />
          </button>
        </div>
      </form>
    </DialogBackdrop>
  );
}

function TrackerEditor({
  kind,
  item,
  workspaceId,
  resumes,
  currentResumeId,
  reviewSettings,
  onSave,
  onClose,
}: {
  kind: TrackerKind;
  item?: TrackerItem;
  workspaceId: string;
  resumes: NonNullable<Workspace["resumes"]>;
  currentResumeId?: string;
  reviewSettings?: ReviewSettings;
  onSave: (item: TrackerItem) => void;
  onClose: () => void;
}) {
  const problem = kind === "leetcode";
  const [title, setTitle] = useState(item?.title || "");
  const [company, setCompany] = useState(item?.subject || "");
  const [url, setUrl] = useState(item?.subjectUrl || "");
  const [status, setStatus] = useState<TrackerStatus>(
    item?.status || "not_started",
  );
  const [notes, setNotes] = useState(item?.notes || "");
  const [fields, setFields] = useState<Record<string, unknown>>(
    item?.fields || (problem ? { difficulty: "Medium" } : { resumeId: currentResumeId || "" }),
  );
  const [error, setError] = useState("");
  const setField = (key: string, value: string) =>
    setFields((prev) => ({ ...prev, [key]: value }));
  const value = (key: string) =>
    typeof fields[key] === "string" || typeof fields[key] === "number"
      ? String(fields[key])
      : "";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || (!problem && !company.trim())) return;
    if (url.trim() && !safeTrackerUrl(url.trim())) {
      setError("Enter a full http:// or https:// link.");
      return;
    }
    const now = new Date().toISOString();
    const cleanedFields: Record<string, unknown> = { ...fields };
    if (problem) {
      const interval = clampReviewDays(cleanedFields.reviewIntervalDays);
      if (interval) cleanedFields.reviewIntervalDays = interval;
      else delete cleanedFields.reviewIntervalDays;
    }
    onSave({
      ...item,
      id: item?.id || crypto.randomUUID(),
      workspaceId,
      kind,
      title: title.trim(),
      subject: problem ? title.trim() : company.trim(),
      subjectUrl: url.trim() || undefined,
      status,
      fields: cleanedFields,
      notes: notes.trim(),
      history: item?.history || {},
      streak: item?.streak || 0,
      bestStreak: item?.bestStreak || 0,
      createdAt: item?.createdAt || now,
      updatedAt: now,
    });
  };
  return (
    <DialogBackdrop
      label={`${item ? "Edit" : "Add"} ${problem ? "problem" : "application"}`}
      onClose={onClose}
      className="ws-overlay"
    >
      <form className="ws-dialog ws-tracker-dialog" onSubmit={submit}>
        <div className="ws-dialog-heading">
          <div>
            <span
              className={`ws-icon ${problem ? "ws-color-purple" : "ws-color-blue"}`}
            >
              {problem ? <Code2 size={22} /> : <Briefcase size={22} />}
            </span>
            <h2>
              {item ? "Edit" : "Add"} {problem ? "a problem" : "an application"}
            </h2>
            <p>
              {problem
                ? "Capture the problem. Keep the approach. Build the habit."
                : "One place for the role, the details, and your next step."}
            </p>
          </div>
          <button
            className="ws-icon-button"
            type="button"
            aria-label="Close tracker editor"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </div>
        <div className="ws-form-body">
          {!problem && (
            <label>
              Company
              <input
                autoFocus
                required
                maxLength={160}
                value={company}
                placeholder="Company name"
                onChange={(event) => setCompany(event.target.value)}
              />
            </label>
          )}
          <label>
            {problem ? "Problem title" : "Role"}
            <input
              autoFocus={problem}
              required
              maxLength={240}
              value={title}
              placeholder={
                problem ? "e.g. Two Sum" : "e.g. Software Engineer Intern"
              }
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <div className="ws-form-grid">
            {problem ? (
              <>
                <label>
                  Problem number
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={value("number")}
                    placeholder="e.g. 1"
                    onChange={(event) => setField("number", event.target.value)}
                  />
                </label>
                <label>
                  Difficulty
                  <select
                    value={value("difficulty") || "Medium"}
                    onChange={(event) =>
                      setField("difficulty", event.target.value)
                    }
                  >
                    {DIFFICULTIES.map((level) => (
                      <option key={level}>{level}</option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  Location
                  <input
                    value={value("location")}
                    placeholder="e.g. Atlanta, GA / Remote"
                    onChange={(event) =>
                      setField("location", event.target.value)
                    }
                  />
                </label>
                <label>
                  Job type
                  <select
                    value={value("jobType")}
                    onChange={(event) =>
                      setField("jobType", event.target.value)
                    }
                  >
                    <option value="">Select type</option>
                    {JOB_TYPES.map(
                      (type) => (
                        <option key={type}>{type}</option>
                      ),
                    )}
                  </select>
                </label>
              </>
            )}
          </div>
          {problem && (
            <label>
              Topic
              <input
                value={value("topic")}
                placeholder="e.g. Arrays, Hash maps"
                maxLength={160}
                onChange={(event) => setField("topic", event.target.value)}
              />
            </label>
          )}
          <label>
            {problem ? "Problem link" : "Job posting link"}{" "}
            <small>optional</small>
            <input
              type="url"
              value={url}
              placeholder={
                problem ? "https://leetcode.com/problems/…" : "https://…"
              }
              onChange={(event) => {
                setUrl(event.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            {problem ? "Status" : "Application stage"}
            <select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as TrackerStatus)
              }
            >
              {stagesFor(kind).map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.label}
                </option>
              ))}
            </select>
          </label>
          <div className="ws-form-grid">
            <label>
              {problem ? "Last practiced" : "Applied date"}
              <input
                type="date"
                value={value(problem ? "lastPractice" : "appliedDate")}
                onChange={(event) =>
                  setField(
                    problem ? "lastPractice" : "appliedDate",
                    event.target.value,
                  )
                }
              />
            </label>
            <label>
              {problem ? "Next review" : "Follow-up date"}
              <input
                type="date"
                value={value(problem ? "nextReview" : "followUpDate")}
                onChange={(event) =>
                  setField(
                    problem ? "nextReview" : "followUpDate",
                    event.target.value,
                  )
                }
              />
            </label>
          </div>
          {problem && (
            <label>
              Custom revisit interval (days) <small>optional</small>
              <input
                type="number"
                min={1}
                max={MAX_REVIEW_DAYS}
                placeholder={`Default (${defaultReviewDays({ fields: { difficulty: value("difficulty") } }, reviewSettings)} days)`}
                value={value("reviewIntervalDays")}
                onChange={(event) => setField("reviewIntervalDays", event.target.value)}
              />
              <div className="lc-interval-chips" role="group" aria-label="Quick revisit intervals">
                {[1, 3, 7, 14, 30].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="lc-interval-chip"
                    aria-pressed={value("reviewIntervalDays") === String(d)}
                    onClick={() =>
                      setField("reviewIntervalDays", value("reviewIntervalDays") === String(d) ? "" : String(d))
                    }
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </label>
          )}
          {!problem && <label>Résumé used
            <select value={value("resumeId")} onChange={event => setField("resumeId", event.target.value)}>
              <option value="">Not recorded</option>
              {value("resumeId") && !resumes.some(resume => resume.id === value("resumeId")) && <option value={value("resumeId")}>{typeof fields.resumeName === "string" ? fields.resumeName : "Saved résumé version"}</option>}
              {resumes.map((resume, index) => <option value={resume.id} key={resume.id}>v{index + 1} · {resumeVersionLabel(resume)}{resume.id === currentResumeId ? " (current)" : ""}</option>)}
            </select>
            <small>{item ? "Changing your current résumé does not change this application." : "Your current résumé is selected for new applications. Upload versions above the application list."}</small>
          </label>}
          {!problem && (
            <label>
              Contact / recruiter <small>optional</small>
              <input
                value={value("contact")}
                placeholder="Name, email, or LinkedIn"
                onChange={(event) => setField("contact", event.target.value)}
              />
            </label>
          )}
          <label>
            {problem ? "Approach & notes" : "Notes & next steps"}
            <textarea
              rows={4}
              maxLength={10000}
              value={notes}
              placeholder={
                problem
                  ? "Key insight, complexity, mistakes to watch for…"
                  : "Interview details, referral, next steps…"
              }
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
          {error && (
            <p className="ws-form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="ws-dialog-actions">
          <button
            type="button"
            className="ws-button ws-secondary"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="ws-button ws-primary"
            disabled={!title.trim() || (!problem && !company.trim())}
          >
            <Check size={15} />
            {item
              ? "Save changes"
              : problem
                ? "Add problem"
                : "Add application"}
          </button>
        </div>
      </form>
    </DialogBackdrop>
  );
}
