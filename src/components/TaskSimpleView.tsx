import React, { useState } from "react";
import { formatTime } from "../utils/events";
import { Task, TaskStatus } from "../types";
import { normalizeTask } from "../utils/taskState";
import {
  Plus,
  Check,
  ChevronRight,
  Calendar,
  Trash2,
  Pencil,
} from "lucide-react";
import { getLocalDateString } from "../utils/habitStreaks";
import { LongList } from "./LongList";

interface TaskSimpleViewProps {
  tasks: Task[];
  sections: string[];
  subsections: Record<string, string[]>;
  onToggleTask: (taskId: string) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  onAddTask: (section?: string, subsection?: string, defaultDueDate?: string) => void;
  onEditTask: (task: Task) => void;
  onDeleteTask: (taskId: string) => void;
  onSaveTask: (task: Task) => void;
  revealId?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function checklistDueLabel(
  dueDate: string | undefined,
  dueTime: string | undefined,
  todayStr: string,
  done: boolean,
): { text: string; tone: "none" | "overdue" | "today" | "soon" | "later" } {
  if (!dueDate) return { text: "Date", tone: "none" };
  const parts = dueDate.split("-");
  const m = parseInt(parts[1] || "", 10);
  const d = parseInt(parts[2] || "", 10);
  const short = !Number.isNaN(m) && !Number.isNaN(d) ? `${MONTHS[m - 1] || ""} ${d}` : dueDate;
  const timeSuffix = dueTime ? ` · ${formatTime(dueTime)}` : "";
  if (done) return { text: `${short}${timeSuffix}`, tone: "later" };

  const toDay = (val: string) => {
    const [y, mo, da] = val.split("-").map(Number);
    return Date.UTC(y, (mo || 1) - 1, da || 1) / 86_400_000;
  };
  const diff = Math.round(toDay(dueDate) - toDay(todayStr));
  if (Number.isNaN(diff)) return { text: `${short}${timeSuffix}`, tone: "later" };
  if (diff < 0) return { text: `Overdue · ${short}`, tone: "overdue" };
  if (diff === 0) return { text: `Today${timeSuffix}`, tone: "today" };
  if (diff === 1) return { text: `Tomorrow${timeSuffix}`, tone: "soon" };
  if (diff < 7) {
    const wk = new Date(toDay(dueDate) * 86_400_000).toLocaleDateString("en-US", {
      weekday: "short",
      timeZone: "UTC",
    });
    return { text: `${wk}${timeSuffix}`, tone: "soon" };
  }
  return { text: `${short}${timeSuffix}`, tone: "later" };
}

export const TaskSimpleView: React.FC<TaskSimpleViewProps> = ({
  tasks,
  sections,
  subsections,
  onToggleTask,
  onStatusChange,
  onAddTask,
  onEditTask,
  onDeleteTask,
  onSaveTask,
  revealId,
}) => {
  const todayStr = getLocalDateString();

  const [groupBy, setGroupBy] = useState<"section" | "status" | "date">("section");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [quickAddTitle, setQuickAddTitle] = useState("");
  const [quickAddSection, setQuickAddSection] = useState(sections[0] || "Academic");
  const [showCompleted, setShowCompleted] = useState(false);

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  const getStatus = (task: Task): TaskStatus =>
    task.status || (task.completed ? "completed" : "not_started");

  const handleStatusChange = (task: Task, next: TaskStatus) => {
    if (onStatusChange) {
      onStatusChange(task.id, next);
    } else if (next === "completed" || getStatus(task) === "completed") {
      onToggleTask(task.id);
    } else {
      onSaveTask({ ...task, status: next, completed: false });
    }
  };

  const handleCheckboxClick = (e: React.MouseEvent, task: Task) => {
    e.stopPropagation();
    const isCompleted = getStatus(task) === "completed";
    handleStatusChange(task, isCompleted ? "not_started" : "completed");
  };

  const handlePriorityChange = (task: Task, nextPriority: Task["priority"]) => {
    onSaveTask({ ...task, priority: nextPriority });
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAddTitle.trim()) return;

    const availableSubs = subsections[quickAddSection] || ["General"];
    const newTask: Task = normalizeTask({
      id: `task-${Date.now()}`,
      title: quickAddTitle.trim(),
      dueDate: undefined,
      priority: "medium",
      section: quickAddSection,
      subsection: availableSubs[0] || "General",
      status: "not_started",
    });

    onSaveTask(newTask);
    setQuickAddTitle("");
  };

  const activeTasks = tasks.filter((t) => getStatus(t) !== "completed");
  const completedTasks = tasks.filter((t) => getStatus(t) === "completed");

  let groups: { id: string; title: string; tasks: Task[]; hiddenDone?: number }[] = [];

  if (groupBy === "section") {
    groups = sections.map((sec) => {
      const secTasks = tasks.filter((t) => (t.section || "Academic") === sec);
      const visible = showCompleted
        ? secTasks
        : secTasks.filter((t) => getStatus(t) !== "completed");
      const hiddenDone = showCompleted
        ? 0
        : secTasks.length - visible.length;
      return { id: sec, title: sec, tasks: visible, hiddenDone };
    });
  } else if (groupBy === "status") {
    const inProgress = tasks.filter((t) => getStatus(t) === "in_progress");
    const notStarted = tasks.filter((t) => getStatus(t) === "not_started");
    const done = tasks.filter((t) => getStatus(t) === "completed");

    groups = [
      { id: "in_progress", title: "In progress", tasks: inProgress },
      { id: "not_started", title: "To do", tasks: notStarted },
    ];
    if (showCompleted) {
      groups.push({ id: "completed", title: "Completed", tasks: done });
    }
  } else {
    const overdue = activeTasks.filter((t) => t.dueDate && t.dueDate < todayStr);
    const todayList = activeTasks.filter((t) => t.dueDate === todayStr);
    const upcoming = activeTasks.filter((t) => t.dueDate && t.dueDate > todayStr);
    const noDate = activeTasks.filter((t) => !t.dueDate);

    groups = [
      { id: "overdue", title: "Overdue", tasks: overdue },
      { id: "today", title: "Today", tasks: todayList },
      { id: "upcoming", title: "Upcoming", tasks: upcoming },
      { id: "no_date", title: "No date", tasks: noDate },
    ];
  }

  return (
    <div className="ts-root animate-fade-in">
      {/* Compact Toolbar matching Sections view */}
      <div className="ts-toolbar">
        <div className="ts-toolbar-left">
          <span className="tl-muted ts-toolbar-label">Group by</span>
          <div className="segmented tl-view-switch" role="group" aria-label="Group checklist by">
            {(
              [
                { id: "section", label: "Section" },
                { id: "status", label: "Status" },
                { id: "date", label: "Date" },
              ] as const
            ).map((g) => (
              <button
                key={g.id}
                type="button"
                aria-pressed={groupBy === g.id}
                onClick={() => setGroupBy(g.id)}
              >
                <span>{g.label}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="tl-switch">
          <input
            type="checkbox"
            role="switch"
            checked={showCompleted}
            onChange={(e) => setShowCompleted(e.target.checked)}
          />
          <span className="tl-switch-track" aria-hidden="true" />
          <span>Completed</span>
        </label>
      </div>

      {/* Sleek Quick Add Input */}
      <form onSubmit={handleQuickAdd} className="ts-quick-add">
        <Plus size={15} className="tl-muted shrink-0" aria-hidden="true" />
        <input
          type="text"
          aria-label="Quick add task"
          placeholder="Add a task… press Enter to save"
          value={quickAddTitle}
          onChange={(e) => setQuickAddTitle(e.target.value)}
        />
        <select
          aria-label="Section for new task"
          value={quickAddSection}
          onChange={(e) => setQuickAddSection(e.target.value)}
          className="ts-quick-select"
        >
          {sections.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className={`ts-quick-submit ${quickAddTitle.trim() ? "is-ready" : ""}`}
          disabled={!quickAddTitle.trim()}
        >
          Add
        </button>
      </form>

      {/* Clean Groups reusing Sections styling */}
      <div className="tl-groups ts-groups">
        {groups.map((group) => {
          const isCollapsed = !!collapsedGroups[group.id];
          const isEmpty = group.tasks.length === 0;
          const hasHiddenDone = isEmpty && (group.hiddenDone || 0) > 0;
          const isCompact = isEmpty;

          const countLabel = isEmpty
            ? hasHiddenDone
              ? `${group.hiddenDone} done`
              : ""
            : `${group.tasks.length}`;

          return (
            <div key={group.id} className={`tl-group ${isCompact ? "is-compact" : ""}`}>
              <div
                className={`tl-group-head ${!isCompact ? "cursor-pointer" : ""}`}
                onClick={() => !isCompact && toggleGroup(group.id)}
              >
                <button
                  type="button"
                  className="tl-chevron"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleGroup(group.id);
                  }}
                  aria-label={isCollapsed ? `Expand ${group.title}` : `Collapse ${group.title}`}
                  aria-expanded={!isCollapsed}
                  style={isCompact ? { visibility: "hidden" } : undefined}
                >
                  <ChevronRight size={14} className={isCollapsed ? "" : "is-open"} />
                </button>
                <h3 className={group.id === "overdue" && !isEmpty ? "ts-heading-overdue" : undefined}>
                  {group.title}
                </h3>
                {countLabel && <span className="tl-group-count">{countLabel}</span>}
                {hasHiddenDone && (
                  <button
                    type="button"
                    className="tl-inline-reveal"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowCompleted(true);
                    }}
                  >
                    Show
                  </button>
                )}
                <div className="tl-head-actions tl-group-actions">
                  <button
                    type="button"
                    className={isEmpty && !hasHiddenDone ? "tl-ghost tl-empty-add-inline" : "tl-ghost-icon"}
                    onClick={(e) => {
                      e.stopPropagation();
                      const targetSec = groupBy === "section" ? group.id : sections[0];
                      onAddTask(targetSec);
                    }}
                    aria-label={`Add task to ${group.title}`}
                    title="Add task"
                  >
                    <Plus size={14} />
                    {isEmpty && !hasHiddenDone && <span>Add task</span>}
                  </button>
                </div>
              </div>

              {!isCollapsed && !isCompact && (
                <ul className="tl-rows">
                  <LongList items={group.tasks} revealId={revealId}>{(task) => {
                    const status = getStatus(task);
                    const isCompleted = status === "completed";
                    const due = checklistDueLabel(task.dueDate, task.dueTime, todayStr, isCompleted);
                    const isQuietDate = due.tone === "none";
                    const isQuietStatus = status !== "in_progress";
                    const isQuietPriority = task.priority === "medium" || task.priority === "low";
                    const contextLabel =
                      groupBy !== "section"
                        ? [task.section, task.subsection].filter(Boolean).join(" · ")
                        : task.subsection || "";

                    return (
                      <li
                        key={task.id}
                        data-record-id={task.id}
                        className={`tl-row ${isCompleted ? "is-done" : ""}`}
                      >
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
                          {contextLabel && <span className="tl-desc">{contextLabel}</span>}
                        </button>

                        <div className="tl-meta">
                          <label className={`tl-select tl-priority is-${task.priority} ${isQuietPriority ? "is-quiet" : ""}`}>
                            <span className="tl-priority-bars" aria-hidden="true"><i /><i /><i /></span>
                            <span>{task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}</span>
                            <select
                              aria-label={`Priority for ${task.title}`}
                              value={task.priority}
                              onChange={(e) => handlePriorityChange(task, e.target.value as Task["priority"])}
                            >
                              <option value="low">Low</option>
                              <option value="medium">Medium</option>
                              <option value="high">High</option>
                              <option value="urgent">Urgent</option>
                            </select>
                          </label>

                          <label className={`tl-select tl-status is-${status} ${isQuietStatus ? "is-quiet" : ""}`}>
                            <span className="tl-status-dot" aria-hidden="true" />
                            <span>{status === "in_progress" ? "In progress" : status === "completed" ? "Done" : "To do"}</span>
                            <select
                              aria-label={`Status for ${task.title}`}
                              value={status}
                              onChange={(e) => handleStatusChange(task, e.target.value as TaskStatus)}
                            >
                              <option value="not_started">To do</option>
                              <option value="in_progress">In progress</option>
                              <option value="completed">Done</option>
                            </select>
                          </label>

                          <button
                            type="button"
                            className={`tl-due is-${due.tone} ${isQuietDate ? "is-quiet" : ""}`}
                            onClick={() => onEditTask(task)}
                          >
                            <Calendar size={12} aria-hidden="true" />
                            <span>{due.text}</span>
                          </button>

                          <div className="tl-row-actions">
                            <button
                              type="button"
                              className="tl-ghost-icon"
                              onClick={() => onEditTask(task)}
                              aria-label={`Edit task ${task.title}`}
                              title="Edit task"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="tl-ghost-icon is-danger"
                              onClick={() => onDeleteTask(task.id)}
                              aria-label={`Delete task ${task.title}`}
                              title="Delete task"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  }}</LongList>
                </ul>
              )}
            </div>
          );
        })}

        {!showCompleted && completedTasks.length > 0 && groupBy !== "section" && (
          <div className="ts-done-footer">
            <button type="button" className="tl-inline-reveal" onClick={() => setShowCompleted(true)}>
              Show {completedTasks.length} completed
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
