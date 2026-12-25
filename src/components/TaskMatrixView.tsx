import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Task, TaskStatus, TaskAppearance, CalendarEvent } from "../types";
import {
  Calendar,
  CalendarPlus,
  Plus,
  Check,
  Trash2,
  FolderPlus,
  FolderMinus,
  Pencil,
  X,
  Layers,
  CheckSquare,
  Palette,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  SlidersHorizontal,
  ArrowUpDown,
  ListFilter,
  Sun,
} from "lucide-react";
import { useIsPhone } from "../hooks/useIsPhone";
import { PhoneSheet, SheetRow, SheetSelect } from "./PhoneSheet";
import { TaskPhoneView } from "./TaskPhoneView";
import { TaskAppearanceEditor, TaskIcon } from "./TaskAppearanceEditor";
import {
  TASK_ACCENTS,
  defaultTaskIcon,
  normalizeTaskAppearance,
  taskIconKey,
  taskAccentStyle,
  subsectionStyle,
} from "../utils/taskAppearance";
import "../taskMatrix.css";
import "../taskList.css";
import { TaskCalendarView } from "./TaskCalendarView";
import { TaskSimpleView } from "./TaskSimpleView";

interface TaskMatrixViewProps {
  tasks: Task[];
  events?: CalendarEvent[];
  onAddEvent?: (date?: string) => void;
  onEditEvent?: (event: CalendarEvent) => void;
  appearance?: TaskAppearance;
  onAppearanceChange?: (appearance: TaskAppearance) => void;
  sections: string[];
  subsections: Record<string, string[]>;
  onToggleTask: (taskId: string) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  onAddTask: (
    section?: string,
    subsection?: string,
    defaultDueDate?: string,
  ) => void;
  onEditTask: (task: Task) => void;
  onDeleteTask: (taskId: string) => void;
  onSaveTask?: (task: Task) => void;
  onAIBreakdown?: (task: Task) => void;
  onAddSection: (sectionName: string) => void;
  onDeleteSection: (sectionName: string) => void;
  onAddSubsection: (section: string, subsectionName: string) => void;
  onDeleteSubsection: (section: string, subsectionName: string) => void;
  onRenameSubsection: (
    section: string,
    oldName: string,
    newName: string,
  ) => void;
  onMoveTask: (
    taskId: string,
    targetSection: string,
    targetSubsection?: string,
  ) => void;
  /** A task a link just jumped to, so the phone list can open its group. */
  focusTaskId?: string;
}

type PhoneViewMode = "today" | "main" | "calendar";
type FilterTab = "all" | "upcoming" | "in_progress" | "completed";
type SortOption = "dueDate" | "priority" | "status" | "title";

const PRIORITY_ORDER: Record<Task["priority"], number> = {
  urgent: 1,
  high: 2,
  medium: 3,
  low: 4,
};

const STATUS_ORDER: Record<TaskStatus, number> = {
  in_progress: 1,
  not_started: 2,
  completed: 3,
};

export const formatDueDateDisplay = (dueDate?: string) => {
  if (!dueDate) return null;
  const parts = dueDate.split("-");
  if (parts.length < 3) return dueDate;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return dueDate;
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ];
  const m = months[month - 1] || "";
  const d = String(day).padStart(2, "0");
  return `${m} ${d}`;
};

/** A short, relative due label: "Overdue · Nov 4", "Today", "Tomorrow", a weekday this week, or the date. */
export function dueLabel(dueDate: string | undefined, todayStr: string, done = false): { text: string; tone: "none" | "overdue" | "today" | "soon" | "later" } {
  if (!dueDate) return { text: "No date", tone: "none" };
  const short = formatDueDateDisplay(dueDate)?.replace(/ 0(\d)$/, " $1") || dueDate;
  if (done) return { text: short, tone: "later" };
  const day = (value: string) => { const [y, m, d] = value.split("-").map(Number); return Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000; };
  const diff = Math.round(day(dueDate) - day(todayStr));
  if (Number.isNaN(diff)) return { text: short, tone: "later" };
  if (diff < 0) return { text: `Overdue · ${short}`, tone: "overdue" };
  if (diff === 0) return { text: "Today", tone: "today" };
  if (diff === 1) return { text: "Tomorrow", tone: "soon" };
  if (diff < 7) return { text: new Date(day(dueDate) * 86_400_000).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }), tone: "soon" };
  return { text: short, tone: "later" };
}

export const TaskMatrixView: React.FC<TaskMatrixViewProps> = ({
  tasks,
  events = [],
  onAddEvent,
  onEditEvent,
  appearance: savedAppearance,
  onAppearanceChange,
  sections,
  subsections,
  onToggleTask,
  onStatusChange,
  onAddTask,
  onEditTask,
  onDeleteTask,
  onSaveTask,
  onAddSection,
  onDeleteSection,
  onAddSubsection,
  onDeleteSubsection,
  onRenameSubsection,
  onMoveTask: _onMoveTask,
  focusTaskId,
}) => {
  // The phone opens on Today and remembers its own view, so a phone never inherits a big screen's choice.
  const phone = useIsPhone();
  const [phoneView, setPhoneView] = useState<PhoneViewMode>(() => {
    const saved = localStorage.getItem("synapse_task_phone_view");
    return saved === "main" || saved === "calendar" ? saved : "today";
  });
  const [phoneSection, setPhoneSection] = useState("");
  const [phoneOptions, setPhoneOptions] = useState(false);
  useEffect(() => { if (phoneSection && !sections.includes(phoneSection)) setPhoneSection(""); }, [phoneSection, sections]);
  const choosePhoneView = (next: PhoneViewMode) => {
    setPhoneView(next);
    localStorage.setItem("synapse_task_phone_view", next);
  };
  // Links jump to a task in the Today list, which can always show it.
  useEffect(() => { if (focusTaskId) { setPhoneView("today"); setPhoneSection(""); } }, [focusTaskId]);
  const [viewMode, setViewMode] = useState<"main" | "calendar" | "simple">(
    () => {
      const saved = localStorage.getItem("synapse_task_active_view");
      return saved === "calendar" || saved === "simple" ? saved : "main";
    },
  );

  const [activeFilter, setActiveFilter] = useState<FilterTab>("all");
  const [sortBy, setSortBy] = useState<SortOption>("dueDate");
  const [showCompleted, setShowCompleted] = useState<boolean>(() => {
    const saved = localStorage.getItem("synapse_task_show_completed");
    return saved !== null ? saved === "true" : true;
  });

  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [collapsedSubsections, setCollapsedSubsections] = useState<Record<string, boolean>>({});

  const [isAddingSection, setIsAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");
  const [activeAddingSubFor, setActiveAddingSubFor] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState("");

  const [editingSubKey, setEditingSubKey] = useState<string | null>(null);
  const [editingSubValue, setEditingSubValue] = useState("");

  const [openMenuSubKey, setOpenMenuSubKey] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [editor, setEditor] = useState<{
    section?: string;
    subsection?: string;
    tab?: "style" | "icons";
  } | null>(null);
  const closeEditor = useCallback(() => setEditor(null), []);

  const appearance = normalizeTaskAppearance(savedAppearance);
  const accent =
    TASK_ACCENTS.find((item) => item.id === appearance.accent) ||
    TASK_ACCENTS[0];

  const iconName = (section: string, sub?: string) =>
    appearance.icons[taskIconKey(section, sub)] ||
    defaultTaskIcon(sub || section);

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  // Close dropdown menu on outside click
  useEffect(() => {
    if (!openMenuSubKey) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenuSubKey(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [openMenuSubKey]);

  const handleToggleShowCompleted = (checked: boolean) => {
    setShowCompleted(checked);
    localStorage.setItem("synapse_task_show_completed", String(checked));
  };

  const handleViewChange = (mode: "main" | "calendar" | "simple") => {
    setViewMode(mode);
    localStorage.setItem("synapse_task_active_view", mode);
  };

  const handleCreateSection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSectionName.trim()) return;
    onAddSection(newSectionName.trim());
    setNewSectionName("");
    setIsAddingSection(false);
  };

  const handleCreateSubsection = (section: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubName.trim()) return;
    onAddSubsection(section, newSubName.trim());
    setNewSubName("");
    setActiveAddingSubFor(null);
  };

  const handleSaveRename = (section: string, oldSub: string) => {
    const trimmed = editingSubValue.trim();
    if (trimmed && trimmed !== oldSub) {
      onRenameSubsection(section, oldSub, trimmed);
    }
    setEditingSubKey(null);
  };

  const handleTaskStatusChange = (task: Task, nextStatus: TaskStatus) => {
    if (onStatusChange) {
      onStatusChange(task.id, nextStatus);
    } else if (onSaveTask) {
      onSaveTask({
        ...task,
        status: nextStatus,
        completed: nextStatus === "completed",
      });
    } else {
      onToggleTask(task.id);
    }
  };

  const handleCheckboxClick = (e: React.MouseEvent, task: Task) => {
    e.stopPropagation();
    const isCompleted = (task.status || (task.completed ? "completed" : "not_started")) === "completed";
    handleTaskStatusChange(task, isCompleted ? "not_started" : "completed");
  };

  const handlePriorityChange = (task: Task, nextPriority: Task["priority"]) => {
    if (onSaveTask) {
      onSaveTask({ ...task, priority: nextPriority });
    } else {
      onEditTask({ ...task, priority: nextPriority });
    }
  };

  // Counts for filter pills and summary (single pass)
  const { openCount, overdueCount, todayCount, upcomingCount, inProgressCount, completedCount } = useMemo(() => {
    let open = 0;
    let overdue = 0;
    let dueToday = 0;
    let upcoming = 0;
    let inProgress = 0;
    let completed = 0;
    for (const t of tasks) {
      const status = t.status || (t.completed ? "completed" : "not_started");
      if (status === "completed") {
        completed++;
      } else {
        open++;
        if (status === "in_progress") inProgress++;
        if (t.dueDate && t.dueDate < todayStr) overdue++;
        if (t.dueDate === todayStr) dueToday++;
        if (!t.dueDate || t.dueDate >= todayStr) upcoming++;
      }
    }
    return {
      openCount: open,
      overdueCount: overdue,
      todayCount: dueToday,
      upcomingCount: upcoming,
      inProgressCount: inProgress,
      completedCount: completed,
    };
  }, [tasks, todayStr]);

  const { rawBySub, displayedBySub } = useMemo(() => {
    const raw = new Map<string, Task[]>();
    const groupedDisplayed = new Map<string, Task[]>();
    const shouldInclude = (t: Task) => {
      const status = t.status || (t.completed ? "completed" : "not_started");
      if (activeFilter === "upcoming") return status !== "completed" && (!t.dueDate || t.dueDate >= todayStr);
      if (activeFilter === "in_progress") return status === "in_progress";
      if (activeFilter === "completed") return status === "completed";
      if (!showCompleted) return status !== "completed";
      return true;
    };
    for (const task of tasks) {
      const sec = task.section || "Academic";
      const sub = task.subsection || "General";
      const key = `${sec}::${sub}`;
      const rawList = raw.get(key);
      if (rawList) rawList.push(task);
      else raw.set(key, [task]);
      if (shouldInclude(task)) {
        const dispList = groupedDisplayed.get(key);
        if (dispList) dispList.push(task);
        else groupedDisplayed.set(key, [task]);
      }
    }
    const compare = (a: Task, b: Task) => {
      if (sortBy === "dueDate") {
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate.localeCompare(b.dueDate);
      }
      if (sortBy === "priority") {
        return (PRIORITY_ORDER[a.priority] || 3) - (PRIORITY_ORDER[b.priority] || 3);
      }
      if (sortBy === "status") {
        const statusA = a.status || (a.completed ? "completed" : "not_started");
        const statusB = b.status || (b.completed ? "completed" : "not_started");
        return (STATUS_ORDER[statusA] || 2) - (STATUS_ORDER[statusB] || 2);
      }
      return a.title.localeCompare(b.title);
    };
    for (const list of groupedDisplayed.values()) list.sort(compare);
    return { rawBySub: raw, displayedBySub: groupedDisplayed };
  }, [tasks, activeFilter, showCompleted, sortBy, todayStr]);

  const view = phone ? phoneView : viewMode;
  const allTabCount = showCompleted ? tasks.length : openCount;

  return (
    <div
      className={`task-workspace tl-root animate-fade-in ${view === "calendar" ? "is-calendar" : ""}`}
      style={
        {
          "--task-accent-light": accent.light,
          "--task-accent-dark": accent.dark,
          "--task-rgb": accent.rgb,
        } as React.CSSProperties
      }
    >
      {/* ========================================================= */}
      {/* PAGE HEADER: Title, Live Summary & Calm Action Controls   */}
      {/* ========================================================= */}
      {phone ? (
        <header className="tp-head">
          <div>
            <h1 className="page-title">{view === "today" ? "Today" : view === "calendar" ? "Calendar" : "All tasks"}</h1>
            <p>{view === "today" ? today.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) : `${openCount} open`}{phoneSection && view === "today" ? ` in ${phoneSection}` : ""}</p>
          </div>
          <button type="button" aria-label="Views and filters" aria-haspopup="dialog" onClick={() => setPhoneOptions(true)}><SlidersHorizontal size={22} strokeWidth={1.8} /></button>
        </header>
      ) : <>
      <header className="tl-page-head">
        <div className="tl-page-title-wrap">
          <h1 className="page-title">Tasks</h1>
          <p className="tl-page-summary">
            <span>{openCount} open</span>
            {overdueCount > 0 && (
              <>
                <span className="tl-dot-sep" aria-hidden="true">·</span>
                <span className="tl-summary-overdue">{overdueCount} overdue</span>
              </>
            )}
            {todayCount > 0 && (
              <>
                <span className="tl-dot-sep" aria-hidden="true">·</span>
                <span className="tl-summary-today">{todayCount} due today</span>
              </>
            )}
            {completedCount > 0 && (
              <>
                <span className="tl-dot-sep" aria-hidden="true">·</span>
                <span>{completedCount} done</span>
              </>
            )}
          </p>
        </div>

        <div className="tl-page-actions">
          <button
            type="button"
            className="tl-head-btn tl-head-icon-btn"
            onClick={() => setEditor({})}
            aria-label="Appearance"
            title="Appearance"
          >
            <Palette size={15} />
          </button>
          <button
            type="button"
            className="tl-head-btn"
            onClick={() => {
              setIsAddingSection(true);
              handleViewChange("main");
            }}
          >
            <FolderPlus size={15} />
            <span>Section</span>
          </button>
          {onAddEvent && (
            <button
              type="button"
              className="tl-head-btn"
              onClick={() => onAddEvent()}
            >
              <CalendarPlus size={15} />
              <span>Event</span>
            </button>
          )}
          <button
            type="button"
            className="workspace-primary tl-primary-btn"
            onClick={() => onAddTask(sections[0] || "Academic")}
          >
            <Plus size={15} strokeWidth={2.4} />
            <span>Add task</span>
          </button>
        </div>
      </header>

      {/* ========================================================= */}
      {/* UNIFIED TOOLBAR: Views + Filters + Sort + Completed       */}
      {/* ========================================================= */}
      <div className="tl-topbar">
        <div className="tl-topbar-left">
          <div className="segmented tl-view-switch" role="group" aria-label="Task view">
            {(
              [
                { id: "main", label: "Sections", Icon: Layers },
                { id: "calendar", label: "Calendar", Icon: Calendar },
                { id: "simple", label: "Checklist", Icon: CheckSquare },
              ] as const
            ).map(({ id, label, Icon }) => {
              const isActive = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleViewChange(id)}
                >
                  <Icon size={14} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {view === "main" && (
            <>
              <span className="tl-topbar-divider" aria-hidden="true" />
              <div className="tl-filters" role="group" aria-label="Filter tasks">
                {([
                  ["all", "All", allTabCount],
                  ["upcoming", "Upcoming", upcomingCount],
                  ["in_progress", "In progress", inProgressCount],
                  ["completed", "Completed", completedCount],
                ] as const).map(([id, label, count]) => (
                  <button
                    key={id}
                    type="button"
                    className={`tl-filter ${count === 0 && activeFilter !== id ? "is-zero" : ""}`}
                    aria-pressed={activeFilter === id}
                    onClick={() => setActiveFilter(id)}
                  >
                    <span>{label}</span>
                    <span className="tl-filter-count">{count}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {view === "main" && (
          <div className="tl-toolbar-end">
            <label className="tl-sort">
              <span className="tl-muted">Sort</span>
              <span className="tl-sort-value">
                {sortBy === "dueDate" ? "Due date" : sortBy === "priority" ? "Priority" : sortBy === "status" ? "Status" : "Title"}
                <ChevronDown size={13} aria-hidden="true" />
              </span>
              <select aria-label="Sort tasks by" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortOption)}>
                <option value="dueDate">Due date</option>
                <option value="priority">Priority</option>
                <option value="status">Status</option>
                <option value="title">Title</option>
              </select>
            </label>
            <label className="tl-switch">
              <input
                type="checkbox"
                role="switch"
                checked={showCompleted}
                onChange={(e) => handleToggleShowCompleted(e.target.checked)}
              />
              <span className="tl-switch-track" aria-hidden="true" />
              <span>Completed</span>
            </label>
          </div>
        )}
      </div>

      </>}
      {phone && phoneOptions && (
        <PhoneSheet title="Tasks" onClose={() => setPhoneOptions(false)}>
          <div className="msheet-group" role="group" aria-label="Task view">
            {([["today", "Today", Sun], ["main", "All tasks by section", Layers], ["calendar", "Calendar", Calendar]] as const).map(([id, label, Icon]) => (
              <SheetRow key={id} icon={Icon} label={label} detail={view === id ? <Check size={20} aria-label="Showing now" /> : undefined}
                onClick={() => { choosePhoneView(id); setPhoneOptions(false); }} />
            ))}
          </div>
          {view === "today" && <div className="msheet-group">
            <SheetSelect icon={ListFilter} label="Section" value={phoneSection} onChange={setPhoneSection}
              options={[{ id: "", label: "All" }, ...sections.map(name => ({ id: name, label: name }))]} />
          </div>}
          {view === "main" && <div className="msheet-group">
            <SheetSelect icon={ListFilter} label="Show" value={activeFilter} onChange={id => setActiveFilter(id as FilterTab)}
              options={[{ id: "all", label: "All" }, { id: "upcoming", label: "Upcoming" }, { id: "in_progress", label: "In progress" }, { id: "completed", label: "Completed" }]} />
            <SheetSelect icon={ArrowUpDown} label="Sort by" value={sortBy} onChange={id => setSortBy(id as SortOption)}
              options={[{ id: "dueDate", label: "Due date" }, { id: "priority", label: "Priority" }, { id: "status", label: "Status" }, { id: "title", label: "Title" }]} />
            <SheetRow icon={CheckSquare} label="Show completed" on={showCompleted} onClick={() => handleToggleShowCompleted(!showCompleted)} />
          </div>}
          <div className="msheet-group">
            {onAddEvent && <SheetRow icon={CalendarPlus} label="New event" onClick={() => { setPhoneOptions(false); onAddEvent(); }} />}
            <SheetRow icon={FolderPlus} label="New section" onClick={() => { setPhoneOptions(false); choosePhoneView("main"); setIsAddingSection(true); }} />
            <SheetRow icon={Palette} label="Appearance" onClick={() => { setPhoneOptions(false); setEditor({}); }} />
          </div>
        </PhoneSheet>
      )}

      {/* Main Sections View vs Calendar vs Checklist */}
      {view === "today" ? (
        <TaskPhoneView tasks={tasks} section={phoneSection} focusId={focusTaskId}
          onEditTask={onEditTask} onSaveTask={onSaveTask || onEditTask} onStatusChange={handleTaskStatusChange} onDeleteTask={onDeleteTask} />
      ) : view === "calendar" ? (
        <TaskCalendarView
          tasks={tasks}
          sections={sections}
          subsections={subsections}
          onToggleTask={onToggleTask}
          onStatusChange={onStatusChange}
          onAddTask={onAddTask}
          onEditTask={onEditTask}
          onSaveTask={onSaveTask || onEditTask}
          onDeleteTask={onDeleteTask}
          events={events}
          onAddEvent={onAddEvent}
          onEditEvent={onEditEvent}
        />
      ) : view === "simple" ? (
        <TaskSimpleView
          tasks={tasks}
          sections={sections}
          subsections={subsections}
          onToggleTask={onToggleTask}
          onStatusChange={onStatusChange}
          onAddTask={onAddTask}
          onEditTask={onEditTask}
          onDeleteTask={onDeleteTask}
          onSaveTask={onSaveTask || onEditTask}
        />
      ) : (
        <div className="task-sections-container tl">
          {isAddingSection && (
            <form className="tl-inline-form" onSubmit={handleCreateSection}>
              <FolderPlus size={16} className="tl-muted" aria-hidden="true" />
              <input autoFocus aria-label="New section name" placeholder="New section name…" value={newSectionName}
                onChange={(event) => setNewSectionName(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Escape") setIsAddingSection(false); }} />
              <button type="submit" className="tl-form-submit">Create section</button>
              <button type="button" className="tl-ghost-icon" onClick={() => setIsAddingSection(false)} aria-label="Cancel new section"><X size={15} /></button>
            </form>
          )}

          {sections.length === 0 && !isAddingSection && (
            <div className="tl-empty-page">
              <Layers size={28} aria-hidden="true" />
              <h4>A little space to get organized</h4>
              <p>Create your first section for work, study, or life.</p>
              <button type="button" className="task-secondary" onClick={() => setIsAddingSection(true)}>
                <Plus size={15} /> New section
              </button>
            </div>
          )}

          <div className="tl-sections">
            {sections.map((section) => {
              const sectionSubs = subsections[section] || ["General"];
              const isSectionCollapsed = collapsedSections[section];

              let sectionOpen = 0;
              let sectionTotal = 0;
              let sectionVisible = 0;
              for (const sub of sectionSubs) {
                const subKey = `${section}::${sub}`;
                const subAll = rawBySub.get(subKey) || [];
                sectionTotal += subAll.length;
                sectionOpen += subAll.filter((t) => (t.status || (t.completed ? "completed" : "not_started")) !== "completed").length;
                sectionVisible += (displayedBySub.get(subKey) || []).length;
              }
              const sectionCountLabel =
                sectionTotal === 0
                  ? ""
                  : activeFilter === "completed"
                    ? `${sectionVisible} done`
                    : sectionOpen === 0
                      ? `${sectionTotal} done`
                      : `${sectionOpen} open`;

              return (
                <section key={section} className="tl-section" aria-label={section}>
                  <header className="tl-section-head">
                    <button
                      type="button"
                      className="tl-chevron"
                      onClick={() => setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }))}
                      aria-label={isSectionCollapsed ? `Expand ${section}` : `Collapse ${section}`}
                      aria-expanded={!isSectionCollapsed}
                    >
                      <ChevronRight size={14} className={isSectionCollapsed ? "" : "is-open"} />
                    </button>
                    <button
                      type="button"
                      className="tl-section-icon"
                      onClick={() => setEditor({ section, tab: "icons" })}
                      title="Change section icon"
                      aria-label={`Change icon for ${section}`}
                    >
                      <TaskIcon name={iconName(section)} className="w-[14px] h-[14px]" />
                    </button>
                    <button
                      type="button"
                      className="tl-section-title-btn"
                      onClick={() => setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }))}
                    >
                      <h2>{section}</h2>
                    </button>
                    {sectionCountLabel && (
                      <span className="tl-section-count">{sectionCountLabel}</span>
                    )}
                    <div className="tl-head-actions">
                      <button type="button" className="tl-ghost" onClick={() => { setActiveAddingSubFor(section); setNewSubName(""); }}>
                        <Plus size={14} /> <span>Subsection</span>
                      </button>
                      {sections.length > 1 && (
                        <button type="button" className="tl-ghost-icon is-danger" aria-label={`Delete section ${section}`} title="Delete section"
                          onClick={() => { if (confirm(`Delete the "${section}" section? All tasks inside will be moved to another section.`)) onDeleteSection(section); }}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </header>

                  {activeAddingSubFor === section && (
                    <form className="tl-inline-form" onSubmit={(event) => handleCreateSubsection(section, event)}>
                      <input autoFocus aria-label={`New subsection in ${section}`} placeholder="Subsection or course name…" value={newSubName}
                        onChange={(event) => setNewSubName(event.target.value)}
                        onKeyDown={(event) => { if (event.key === "Escape") setActiveAddingSubFor(null); }} />
                      <button type="submit" className="tl-form-submit">Add</button>
                      <button type="button" className="tl-ghost-icon" aria-label="Cancel new subsection" onClick={() => setActiveAddingSubFor(null)}><X size={15} /></button>
                    </form>
                  )}

                  {!isSectionCollapsed && (
                    <div className="tl-groups">
                      {sectionSubs.map((sub) => {
                        const localStyle = subsectionStyle(appearance, section, sub);
                        const subKey = `${section}::${sub}`;
                        const subTasks = rawBySub.get(subKey) || [];
                        const displayedTasks = displayedBySub.get(subKey) || [];
                        const subOpenCount = subTasks.filter((t) => (t.status || (t.completed ? "completed" : "not_started")) !== "completed").length;
                        const subDoneCount = subTasks.length - subOpenCount;
                        const isSubCollapsed = collapsedSubsections[subKey];
                        const isMenuOpen = openMenuSubKey === subKey;
                        const hasHiddenCompleted = activeFilter === "all" && !showCompleted && displayedTasks.length === 0 && subDoneCount > 0;
                        const isFilteredEmpty = displayedTasks.length === 0 && subTasks.length > 0;
                        const isTrulyEmpty = subTasks.length === 0;
                        const isCompact = isFilteredEmpty || isTrulyEmpty;

                        const countText = isTrulyEmpty
                          ? ""
                          : activeFilter === "completed"
                            ? `${displayedTasks.length}`
                            : hasHiddenCompleted
                              ? `${subDoneCount} done`
                              : isFilteredEmpty
                                ? `0 matching`
                                : showCompleted && subDoneCount > 0
                                  ? `${subOpenCount} open · ${subDoneCount} done`
                                  : `${subOpenCount}`;

                        return (
                          <div
                            key={sub}
                            style={taskAccentStyle(localStyle.accent)}
                            className={`tl-group ${isCompact ? "is-compact" : ""}`}
                            aria-label={`${section} / ${sub}`}
                          >
                            <div className="tl-group-head">
                              <button
                                type="button"
                                className="tl-chevron"
                                onClick={() => setCollapsedSubsections((prev) => ({ ...prev, [subKey]: !prev[subKey] }))}
                                aria-label={isSubCollapsed ? `Expand ${sub}` : `Collapse ${sub}`}
                                aria-expanded={!isSubCollapsed}
                                style={isCompact ? { visibility: "hidden" } : undefined}
                              >
                                <ChevronRight size={14} className={isSubCollapsed ? "" : "is-open"} />
                              </button>
                              <button
                                type="button"
                                className="tl-group-icon"
                                onClick={() => setEditor({ section, subsection: sub, tab: "icons" })}
                                title="Change subsection icon"
                                aria-label={`Change icon for ${sub}`}
                              >
                                <TaskIcon name={iconName(section, sub)} className="w-[14px] h-[14px]" />
                              </button>
                              {editingSubKey === subKey ? (
                                <form className="tl-rename" onSubmit={(event) => { event.preventDefault(); handleSaveRename(section, sub); }}>
                                  <input autoFocus aria-label="Subsection name" value={editingSubValue}
                                    onChange={(event) => setEditingSubValue(event.target.value)}
                                    onKeyDown={(event) => { if (event.key === "Escape") setEditingSubKey(null); }} />
                                  <button type="submit" className="tl-ghost-icon" aria-label="Save subsection name"><Check size={14} /></button>
                                  <button type="button" className="tl-ghost-icon" onClick={() => setEditingSubKey(null)} aria-label="Cancel rename"><X size={14} /></button>
                                </form>
                              ) : (
                                <h3 onDoubleClick={() => { setEditingSubKey(subKey); setEditingSubValue(sub); }}>{sub}</h3>
                              )}

                              {countText && (
                                <span
                                  className="tl-group-count"
                                  title={`${subOpenCount} open of ${subTasks.length}`}
                                >
                                  {countText}
                                </span>
                              )}

                              {hasHiddenCompleted && (
                                <button
                                  type="button"
                                  className="tl-inline-reveal"
                                  onClick={() => handleToggleShowCompleted(true)}
                                >
                                  Show
                                </button>
                              )}

                              <div className="tl-head-actions tl-group-actions">
                                <button
                                  type="button"
                                  className={isTrulyEmpty ? "tl-ghost tl-empty-add-inline" : "tl-ghost-icon"}
                                  onClick={() => onAddTask(section, sub)}
                                  aria-label={`Add task to ${sub}`}
                                  title="Add task"
                                >
                                  <Plus size={14} />
                                  {isTrulyEmpty && <span>Add task</span>}
                                </button>
                                <div className="relative">
                                  <button
                                    type="button"
                                    className="tl-ghost-icon"
                                    onClick={() => setOpenMenuSubKey(isMenuOpen ? null : subKey)}
                                    aria-label={`Options for ${sub}`}
                                    aria-expanded={isMenuOpen}
                                  >
                                    <MoreHorizontal size={15} />
                                  </button>
                                  {isMenuOpen && (
                                    <div ref={menuRef} className="tl-menu" role="menu">
                                      <button type="button" role="menuitem" onClick={() => { setEditingSubKey(subKey); setEditingSubValue(sub); setOpenMenuSubKey(null); }}>
                                        <Pencil size={13} /> <span>Rename</span>
                                      </button>
                                      <button type="button" role="menuitem" onClick={() => { setEditor({ section, subsection: sub, tab: "style" }); setOpenMenuSubKey(null); }}>
                                        <Palette size={13} /> <span>Customize appearance</span>
                                      </button>
                                      {sectionSubs.length > 1 && (
                                        <button type="button" role="menuitem" className="is-danger" onClick={() => {
                                          setOpenMenuSubKey(null);
                                          if (confirm(`Delete "${sub}"? Tasks will move to ${sectionSubs.find((name) => name !== sub)}.`)) onDeleteSubsection(section, sub);
                                        }}>
                                          <FolderMinus size={13} /> <span>Delete subsection</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            {!isSubCollapsed && !isCompact && (
                              <ul className="tl-rows">
                                {displayedTasks.map((task) => {
                                  const status = task.status || (task.completed ? "completed" : "not_started");
                                  const isCompleted = status === "completed";
                                  const due = dueLabel(task.dueDate, todayStr, isCompleted);
                                  const isQuietDate = due.tone === "none";
                                  const isQuietStatus = status !== "in_progress";
                                  const isQuietPriority = task.priority === "medium" || task.priority === "low";
                                  return (
                                    <li key={task.id} data-task-id={task.id} className={`tl-row ${isCompleted ? "is-done" : ""}`}>
                                      <button
                                        type="button"
                                        onClick={(e) => handleCheckboxClick(e, task)}
                                        className={`tl-check ${isCompleted ? "is-checked" : status === "in_progress" ? "is-progress" : ""}`}
                                        aria-label={`${task.title}: mark as ${isCompleted ? "uncompleted" : "completed"}`}
                                      >
                                        {isCompleted && <Check size={10} strokeWidth={3.2} />}
                                      </button>
                                      <button type="button" className="tl-title" onClick={() => onEditTask(task)}>
                                        <span className="tl-title-text">{task.title}</span>
                                        {task.description && <span className="tl-desc">{task.description}</span>}
                                      </button>
                                      <div className="tl-meta">
                                        <label className={`tl-select tl-priority is-${task.priority} ${isQuietPriority ? "is-quiet" : ""}`}>
                                          <span className="tl-priority-bars" aria-hidden="true"><i /><i /><i /></span>
                                          <span>{task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}</span>
                                          <select aria-label={`Priority for ${task.title}`} value={task.priority}
                                            onChange={(e) => handlePriorityChange(task, e.target.value as Task["priority"])}>
                                            <option value="low">Low</option>
                                            <option value="medium">Medium</option>
                                            <option value="high">High</option>
                                            <option value="urgent">Urgent</option>
                                          </select>
                                        </label>
                                        <label className={`tl-select tl-status is-${status} ${isQuietStatus ? "is-quiet" : ""}`}>
                                          <span className="tl-status-dot" aria-hidden="true" />
                                          <span>{status === "in_progress" ? "In progress" : status === "completed" ? "Done" : "To do"}</span>
                                          <select aria-label={`Status for ${task.title}`} value={status}
                                            onChange={(e) => handleTaskStatusChange(task, e.target.value as TaskStatus)}>
                                            <option value="not_started">To do</option>
                                            <option value="in_progress">In progress</option>
                                            <option value="completed">Done</option>
                                          </select>
                                        </label>
                                        <button
                                          type="button"
                                          className={`tl-due is-${due.tone} ${isQuietDate ? "is-quiet" : ""}`}
                                          onClick={() => onEditTask(task)}
                                          title={task.dueDate ? formatDueDateDisplay(task.dueDate) || undefined : "Set a due date"}
                                        >
                                          <Calendar size={12} aria-hidden="true" />
                                          <span>{isQuietDate ? "Date" : due.text}</span>
                                        </button>
                                        <div className="tl-row-actions">
                                          <button type="button" className="tl-ghost-icon" onClick={() => onEditTask(task)} aria-label={`Edit task ${task.title}`} title="Edit task">
                                            <Pencil size={13} />
                                          </button>
                                          <button type="button" className="tl-ghost-icon is-danger" onClick={() => onDeleteTask(task.id)} aria-label={`Delete task ${task.title}`} title="Delete task">
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      </div>
                                    </li>
                                  );
                                })}
                                <li className="tl-add-li">
                                  <button type="button" className="tl-add-row" onClick={() => onAddTask(section, sub)}>
                                    <Plus size={14} aria-hidden="true" />
                                    <span>Add task</span>
                                  </button>
                                </li>
                              </ul>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* Task Appearance Editor Modal */}
      {editor && (
        <TaskAppearanceEditor
          appearance={appearance}
          iconTarget={editor.subsection || editor.section}
          initialTab={editor.tab || "style"}
          selectedStyle={
            editor.section && editor.subsection
              ? subsectionStyle(appearance, editor.section, editor.subsection)
              : undefined
          }
          onStyleChange={(style) => {
            if (!editor.section || !editor.subsection) return;
            onAppearanceChange?.({
              ...appearance,
              subsections: {
                ...appearance.subsections,
                [taskIconKey(editor.section, editor.subsection)]: style,
              },
            });
          }}
          selectedIcon={
            editor.section
              ? iconName(editor.section, editor.subsection)
              : undefined
          }
          onChange={(next) => onAppearanceChange?.(next)}
          onIcon={(icon) => {
            if (!editor.section) return;
            const icons = { ...appearance.icons };
            const key = taskIconKey(editor.section, editor.subsection);
            if (icon) icons[key] = icon;
            else delete icons[key];
            onAppearanceChange?.({ ...appearance, icons });
          }}
          onClose={closeEditor}
        />
      )}
    </div>
  );
};
