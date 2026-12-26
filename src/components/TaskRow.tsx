import React from "react";
import { Bell, Calendar, Check, Pencil, Trash2 } from "lucide-react";
import type { Task, TaskStatus } from "../types";
import { remindLabel } from "../utils/nudges";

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

export interface TaskRowActions {
  status: (task: Task, next: TaskStatus) => void;
  priority: (task: Task, next: Task["priority"]) => void;
  edit: (task: Task) => void;
  remove: (id: string) => void;
}
/** One task in the Sections list. Redrawn only when the task itself changes. */
export const TaskRow = React.memo(function TaskRow({ task, today, actions }: { task: Task; today: string; actions: TaskRowActions }) {
  const status = task.status || (task.completed ? "completed" : "not_started"), isCompleted = status === "completed";
  const due = dueLabel(task.dueDate, today, isCompleted), isQuietDate = due.tone === "none";
  const reminder = !isCompleted && task.remindAt && task.remindAt.slice(0, 10) >= today ? remindLabel(task.remindAt, today) : "";
  return (
    <li data-task-id={task.id} className={`tl-row ${isCompleted ? "is-done" : ""}`}>
      <button type="button" onClick={(e) => { e.stopPropagation(); actions.status(task, isCompleted ? "not_started" : "completed"); }}
        className={`tl-check ${isCompleted ? "is-checked" : status === "in_progress" ? "is-progress" : ""}`}
        aria-label={`${task.title}: mark as ${isCompleted ? "uncompleted" : "completed"}`}>
        {isCompleted && <Check size={10} strokeWidth={3.2} />}
      </button>
      <button type="button" className="tl-title" onClick={() => actions.edit(task)}>
        <span className="tl-title-text">{task.title}</span>
        {task.description && <span className="tl-desc">{task.description}</span>}
      </button>
      <div className="tl-meta">
        {reminder && <span className="tl-reminder" title={`Reminder: ${reminder}`}><Bell size={12} aria-hidden="true" /><span className="sr-only">Reminder {reminder}</span></span>}
        <label className={`tl-select tl-priority is-${task.priority} ${task.priority === "medium" || task.priority === "low" ? "is-quiet" : ""}`}>
          <span className="tl-priority-bars" aria-hidden="true"><i /><i /><i /></span>
          <span>{task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}</span>
          <select aria-label={`Priority for ${task.title}`} value={task.priority} onChange={(e) => actions.priority(task, e.target.value as Task["priority"])}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </label>
        <label className={`tl-select tl-status is-${status} ${status !== "in_progress" ? "is-quiet" : ""}`}>
          <span className="tl-status-dot" aria-hidden="true" />
          <span>{status === "in_progress" ? "In progress" : isCompleted ? "Done" : "To do"}</span>
          <select aria-label={`Status for ${task.title}`} value={status} onChange={(e) => actions.status(task, e.target.value as TaskStatus)}>
            <option value="not_started">To do</option>
            <option value="in_progress">In progress</option>
            <option value="completed">Done</option>
          </select>
        </label>
        <button type="button" className={`tl-due is-${due.tone} ${isQuietDate ? "is-quiet" : ""}`} onClick={() => actions.edit(task)}
          title={task.dueDate ? formatDueDateDisplay(task.dueDate) || undefined : "Set a due date"}>
          <Calendar size={12} aria-hidden="true" />
          <span>{isQuietDate ? "Date" : due.text}</span>
        </button>
        <div className="tl-row-actions">
          <button type="button" className="tl-ghost-icon" onClick={() => actions.edit(task)} aria-label={`Edit task ${task.title}`} title="Edit task">
            <Pencil size={13} />
          </button>
          <button type="button" className="tl-ghost-icon is-danger" onClick={() => actions.remove(task.id)} aria-label={`Delete task ${task.title}`} title="Delete task">
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    </li>
  );
});
