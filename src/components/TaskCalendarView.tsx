import React, { useEffect, useState } from "react";
import { googleEvents as fetchGoogleEvents, serverFeatures, type GoogleCalendarEvent } from "../services/serverApi";
import { CalendarEvent, Task, TaskStatus } from "../types";
import { eventTimeLabel, formatTime, sortEvents, taskSortKey, EVENT_KINDS } from "../utils/events";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  Check,
  AlertCircle,
  Clock,
  Trash2,
  MapPin,
  Video,
} from "lucide-react";
import { getLocalDateString } from "../utils/habitStreaks";

interface TaskCalendarViewProps {
  tasks: Task[];
  sections: string[];
  subsections: Record<string, string[]>;
  onToggleTask: (taskId: string) => void;
  onStatusChange?: (taskId: string, status: TaskStatus) => void;
  onAddTask: (section?: string, subsection?: string, defaultDueDate?: string) => void;
  onEditTask: (task: Task) => void;
  onSaveTask?: (task: Task) => void;
  onDeleteTask: (taskId: string) => void;
  events?: CalendarEvent[];
  onAddEvent?: (date?: string) => void;
  onEditEvent?: (event: CalendarEvent) => void;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  const m = parseInt(parts[1] || "", 10);
  const d = parseInt(parts[2] || "", 10);
  if (Number.isNaN(m) || Number.isNaN(d)) return dateStr;
  return `${MONTH_NAMES[m - 1]?.slice(0, 3) || ""} ${d}`;
}

export const TaskCalendarView: React.FC<TaskCalendarViewProps> = ({
  tasks,
  sections,
  subsections,
  onToggleTask,
  onStatusChange,
  onAddTask,
  onEditTask,
  onSaveTask,
  onDeleteTask,
  events = [],
  onAddEvent,
  onEditEvent,
}) => {
  const today = new Date();
  const todayStr = getLocalDateString(today);

  const [currentYear, setCurrentYear] = useState<number>(today.getFullYear());
  const [currentMonth, setCurrentMonth] = useState<number>(today.getMonth());
  const [calendarMode, setCalendarMode] = useState<"month" | "week">("month");
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [filterSection, setFilterSection] = useState<string>("all");
  const [showCompleted, setShowCompleted] = useState<boolean>(true);
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);

  useEffect(() => {
    let live = true;
    const from = getLocalDateString(new Date(currentYear, currentMonth, -6));
    const to = getLocalDateString(new Date(currentYear, currentMonth + 1, 7));
    serverFeatures()
      .then((f) => (f.google ? fetchGoogleEvents(from, to) : []))
      .then((items) => {
        if (live) setGoogleEvents(items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [currentYear, currentMonth]);

  const googleOn = (date: string) =>
    googleEvents.filter((e) => e.date <= date && (e.endDate || e.date) >= date);

  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleGoToday = () => {
    setCurrentYear(today.getFullYear());
    setCurrentMonth(today.getMonth());
    setSelectedDate(todayStr);
  };

  const handleToggleComplete = (e: React.MouseEvent, task: Task) => {
    e.stopPropagation();
    const current = task.status || (task.completed ? "completed" : "not_started");
    const next: TaskStatus = current === "completed" ? "not_started" : "completed";
    if (onStatusChange) {
      onStatusChange(task.id, next);
    } else {
      onToggleTask(task.id);
    }
  };

  const filteredTasks = tasks.filter((t) => {
    if (filterSection !== "all" && t.section !== filterSection) return false;
    if (!showCompleted && (t.status === "completed" || t.completed)) return false;
    return true;
  });

  const sortedEvents = sortEvents(events);
  const eventsOn = (date: string) => sortedEvents.filter((e) => e.date === date);
  const tasksOn = (date: string) =>
    filteredTasks
      .filter((t) => t.dueDate === date)
      .sort((a, b) => taskSortKey(a).localeCompare(taskSortKey(b)));
  const kindLabel = (event: CalendarEvent) =>
    EVENT_KINDS.find((k) => k.id === event.kind)?.label || "Event";

  const overdueTasks = filteredTasks.filter(
    (t) => t.status !== "completed" && !t.completed && t.dueDate && t.dueDate < todayStr,
  );

  // Month cells
  const firstDayOfMonth = new Date(currentYear, currentMonth, 1);
  const startDayOfWeek = firstDayOfMonth.getDay();
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const daysInPrevMonth = new Date(currentYear, currentMonth, 0).getDate();

  interface CalendarCell {
    dateStr: string;
    dayNum: number;
    isCurrentMonth: boolean;
    isToday: boolean;
    isSelected: boolean;
  }

  const calendarCells: CalendarCell[] = [];
  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    const dayNum = daysInPrevMonth - i;
    const dateStr = getLocalDateString(new Date(currentYear, currentMonth - 1, dayNum));
    calendarCells.push({
      dateStr,
      dayNum,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selectedDate,
    });
  }
  for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
    const dateStr = getLocalDateString(new Date(currentYear, currentMonth, dayNum));
    calendarCells.push({
      dateStr,
      dayNum,
      isCurrentMonth: true,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selectedDate,
    });
  }
  const remainingCells =
    35 - calendarCells.length > 0 ? 35 - calendarCells.length : 42 - calendarCells.length;
  for (let dayNum = 1; dayNum <= remainingCells; dayNum++) {
    const dateStr = getLocalDateString(new Date(currentYear, currentMonth + 1, dayNum));
    calendarCells.push({
      dateStr,
      dayNum,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selectedDate,
    });
  }

  // Week cells
  const selectedD = new Date(`${selectedDate}T00:00:00`);
  const selectedDayOfWeek = Number.isNaN(selectedD.getDay()) ? 0 : selectedD.getDay();
  const weekStart = new Date(selectedD);
  weekStart.setDate(selectedD.getDate() - selectedDayOfWeek);

  const weekCells: CalendarCell[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    const dateStr = getLocalDateString(d);
    weekCells.push({
      dateStr,
      dayNum: d.getDate(),
      isCurrentMonth: d.getMonth() === currentMonth,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selectedDate,
    });
  }

  const displayedCells = calendarMode === "week" ? weekCells : calendarCells;
  const selectedDayTasks = tasksOn(selectedDate);
  const selectedDayEvents = eventsOn(selectedDate);

  const totalTasksThisMonth = filteredTasks.filter((t) => {
    if (!t.dueDate) return false;
    const [y, m] = t.dueDate.split("-").map(Number);
    return y === currentYear && m === currentMonth + 1;
  }).length;
  const monthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-`;
  const totalEventsThisMonth = events.filter((e) => e.date.startsWith(monthPrefix)).length;

  const selectedDateHeading = new Date(`${selectedDate}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });

  const compactTime = (t?: string) =>
    t ? formatTime(t).replace(":00", "").replace(" ", "").toLowerCase() : "";

  return (
    <div className="tc-root animate-fade-in">
      {/* Clean Calendar Toolbar */}
      <div className="tc-toolbar">
        <div className="tc-toolbar-left">
          <div className="tc-nav-group">
            <button type="button" onClick={handlePrevMonth} aria-label="Previous month" title="Previous month">
              <ChevronLeft size={15} />
            </button>
            <button type="button" className="tc-today-btn" onClick={handleGoToday}>
              Today
            </button>
            <button type="button" onClick={handleNextMonth} aria-label="Next month" title="Next month">
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="tc-month-title">
            <h2>
              {MONTH_NAMES[currentMonth]} {currentYear}
            </h2>
            <span className="tc-month-meta">
              {totalTasksThisMonth} {totalTasksThisMonth === 1 ? "task" : "tasks"}
              {totalEventsThisMonth > 0 && (
                <> · {totalEventsThisMonth} {totalEventsThisMonth === 1 ? "event" : "events"}</>
              )}
            </span>
          </div>
        </div>

        <div className="tc-toolbar-right">
          <div className="segmented tl-view-switch" role="group" aria-label="Calendar range">
            <button
              type="button"
              aria-pressed={calendarMode === "month"}
              onClick={() => setCalendarMode("month")}
            >
              <span>Month</span>
            </button>
            <button
              type="button"
              aria-pressed={calendarMode === "week"}
              onClick={() => setCalendarMode("week")}
            >
              <span>Week</span>
            </button>
          </div>

          <label className="tl-sort">
            <span className="tl-sort-value">
              {filterSection === "all" ? "All sections" : filterSection}
              <ChevronDown size={13} aria-hidden="true" />
            </span>
            <select
              aria-label="Filter calendar by section"
              value={filterSection}
              onChange={(e) => setFilterSection(e.target.value)}
            >
              <option value="all">All sections</option>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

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
      </div>

      {/* Main Layout: Hairline Calendar Grid + Calm Agenda Sidebar */}
      <div className="tc-layout">
        <div className="tc-grid-panel">
          <div className="tc-weekdays">
            {WEEKDAY_NAMES.map((day) => (
              <div key={day} className="tc-weekday">
                <span className="tc-wk-short">{day[0]}</span>
                <span className="tc-wk-full">{day}</span>
              </div>
            ))}
          </div>

          <div className={`tc-cells ${calendarMode === "week" ? "is-week" : ""}`}>
            {displayedCells.map((cell) => {
              const dayTasks = tasksOn(cell.dateStr);
              const dayEvents = eventsOn(cell.dateStr);
              const dayGoogle = googleOn(cell.dateStr);
              const visibleEvents = dayEvents.slice(0, 3);
              const visibleGoogle = dayGoogle.slice(0, Math.max(0, 3 - visibleEvents.length));
              const visibleTasks = dayTasks.slice(
                0,
                Math.max(0, 3 - visibleEvents.length - visibleGoogle.length),
              );
              const hiddenCount =
                dayEvents.length +
                dayGoogle.length +
                dayTasks.length -
                visibleEvents.length -
                visibleGoogle.length -
                visibleTasks.length;
              const pendingDayTasks = dayTasks.filter(
                (t) => t.status !== "completed" && !t.completed,
              );
              const totalMobileItems = dayEvents.length + dayGoogle.length + dayTasks.length;

              return (
                <div
                  key={cell.dateStr}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedDate(cell.dateStr)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedDate(cell.dateStr);
                    }
                  }}
                  className={`tc-cell ${!cell.isCurrentMonth ? "is-outside" : ""} ${cell.isSelected ? "is-selected" : ""} ${cell.isToday ? "is-today" : ""}`}
                >
                  <div className="tc-cell-head">
                    <span className="tc-day-num">{cell.dayNum}</span>
                    <button
                      type="button"
                      className="tc-cell-add"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddTask(sections[0], subsections[sections[0]]?.[0], cell.dateStr);
                      }}
                      title={`Add task on ${cell.dateStr}`}
                      aria-label={`Add task on ${cell.dateStr}`}
                    >
                      <Plus size={12} />
                    </button>
                  </div>

                  {/* Mobile dots */}
                  {totalMobileItems > 0 && (
                    <div className="tc-mobile-dots">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <span key={`m-ev-${ev.id}`} className="tc-dot is-event" />
                      ))}
                      {dayGoogle.slice(0, 1).map((ev) => (
                        <span key={`m-g-${ev.id}`} className="tc-dot is-google" />
                      ))}
                      {pendingDayTasks.slice(0, 2).map((t) => (
                        <span
                          key={`m-t-${t.id}`}
                          className={`tc-dot ${t.priority === "urgent" ? "is-urgent" : t.priority === "high" ? "is-high" : "is-task"}`}
                        />
                      ))}
                    </div>
                  )}

                  {/* Desktop chips */}
                  <div className="tc-chips">
                    {visibleEvents.map((event) => (
                      <button
                        type="button"
                        key={event.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditEvent?.(event);
                        }}
                        title={`${kindLabel(event)}: ${event.title} · ${eventTimeLabel(event)}`}
                        className="tc-chip is-event"
                      >
                        {event.startTime && <span className="tc-chip-time">{compactTime(event.startTime)}</span>}
                        <span className="truncate">{event.title}</span>
                      </button>
                    ))}

                    {visibleGoogle.map((event) => (
                      <a
                        key={`google-${event.id}`}
                        href={event.link}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`Google Calendar: ${event.title}`}
                        className="tc-chip is-google"
                      >
                        {event.startTime && <span className="tc-chip-time">{compactTime(event.startTime)}</span>}
                        <span className="truncate">{event.title}</span>
                      </a>
                    ))}

                    {visibleTasks.map((task) => {
                      const isCompleted = task.status === "completed" || task.completed;
                      const isInProgress = task.status === "in_progress";
                      const chipTone = isCompleted
                        ? "is-done"
                        : task.priority === "urgent"
                          ? "is-urgent"
                          : task.priority === "high"
                            ? "is-high"
                            : isInProgress
                              ? "is-progress"
                              : "is-task";

                      return (
                        <div
                          key={task.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditTask(task);
                          }}
                          className={`tc-chip ${chipTone}`}
                        >
                          <button
                            type="button"
                            onClick={(e) => handleToggleComplete(e, task)}
                            className="tc-chip-check"
                            aria-label={`Toggle ${task.title}`}
                          >
                            {isCompleted ? (
                              <Check size={9} strokeWidth={3} />
                            ) : (
                              <span className={`tc-chip-dot ${isInProgress ? "is-progress" : ""}`} />
                            )}
                          </button>
                          {task.dueTime && <span className="tc-chip-time">{compactTime(task.dueTime)}</span>}
                          <span className="tc-chip-title truncate">{task.title}</span>
                        </div>
                      );
                    })}

                    {hiddenCount > 0 && <div className="tc-more">+{hiddenCount} more</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Calm Day Agenda Sidebar */}
        <aside className="tc-sidebar">
          <div className="tl-group tc-agenda">
            <div className="tl-group-head tc-agenda-head">
              <h3>{selectedDate === todayStr ? `Today · ${formatShortDate(selectedDate)}` : selectedDateHeading}</h3>
              <div className="tl-head-actions">
                {onAddEvent && (
                  <button
                    type="button"
                    className="tl-ghost"
                    onClick={() => onAddEvent(selectedDate)}
                  >
                    <Plus size={13} />
                    <span>Event</span>
                  </button>
                )}
                <button
                  type="button"
                  className="tl-ghost"
                  onClick={() => onAddTask(sections[0], subsections[sections[0]]?.[0], selectedDate)}
                >
                  <Plus size={13} />
                  <span>Task</span>
                </button>
              </div>
            </div>

            <div className="tc-agenda-body">
              {selectedDayEvents.length > 0 && (
                <div className="tc-agenda-events" aria-label="Events">
                  {selectedDayEvents.map((event) => (
                    <button
                      type="button"
                      key={event.id}
                      onClick={() => onEditEvent?.(event)}
                      className="tc-event-row"
                    >
                      <span className="tc-event-bar" aria-hidden="true" />
                      <div className="tc-event-info">
                        <div className="tc-event-top">
                          <span className="tc-event-title">{event.title}</span>
                          <span className="tc-event-kind">{kindLabel(event)}</span>
                        </div>
                        <span className="tc-event-meta">
                          <Clock size={11} />
                          <span>{eventTimeLabel(event)}</span>
                        </span>
                        {event.location && (
                          <span className="tc-event-meta">
                            <MapPin size={11} />
                            <span className="truncate">{event.location}</span>
                          </span>
                        )}
                        {event.link && (
                          <a
                            href={event.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="tc-event-link"
                          >
                            <Video size={11} />
                            <span>Join link</span>
                          </a>
                        )}
                        {event.attendees?.length ? (
                          <span className="tc-event-meta truncate">
                            With {event.attendees.join(", ")}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {selectedDayTasks.length === 0 && selectedDayEvents.length === 0 ? (
                <div className="tc-empty">
                  <p>Nothing scheduled</p>
                  <button
                    type="button"
                    className="tl-inline-reveal"
                    onClick={() => onAddTask(sections[0], subsections[sections[0]]?.[0], selectedDate)}
                  >
                    + Add task
                  </button>
                </div>
              ) : selectedDayTasks.length > 0 ? (
                <ul className="tl-rows tc-agenda-tasks">
                  {selectedDayTasks.map((task) => {
                    const status = task.status || (task.completed ? "completed" : "not_started");
                    const isCompleted = status === "completed";
                    const showPriority = !isCompleted && (task.priority === "urgent" || task.priority === "high");
                    const subMeta = [
                      task.dueTime ? formatTime(task.dueTime) : "",
                      task.subsection || task.section || "",
                    ]
                      .filter(Boolean)
                      .join(" · ");

                    return (
                      <li
                        key={task.id}
                        className={`tl-row tc-agenda-task ${isCompleted ? "is-done" : ""}`}
                      >
                        <button
                          type="button"
                          onClick={(e) => handleToggleComplete(e, task)}
                          className={`tl-check ${isCompleted ? "is-checked" : status === "in_progress" ? "is-progress" : ""}`}
                          aria-label={`${task.title}: mark as ${isCompleted ? "uncompleted" : "completed"}`}
                        >
                          {isCompleted && <Check size={10} strokeWidth={3.2} />}
                        </button>
                        <button type="button" className="tl-title" onClick={() => onEditTask(task)}>
                          <span className="tl-title-text">{task.title}</span>
                          {subMeta && <span className="tl-desc">{subMeta}</span>}
                        </button>
                        <div className="tc-agenda-meta">
                          {showPriority && (
                            <span className={`tl-select tl-priority is-${task.priority} tc-static-badge`}>
                              <span className="tl-priority-bars" aria-hidden="true"><i /><i /><i /></span>
                              <span>{task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}</span>
                            </span>
                          )}
                          <button
                            type="button"
                            className="tl-ghost-icon is-danger tc-agenda-del"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteTask(task.id);
                            }}
                            aria-label={`Delete task ${task.title}`}
                            title="Delete task"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </div>

          {overdueTasks.length > 0 && (
            <div className="tl-group tc-overdue">
              <div className="tl-group-head tc-overdue-head">
                <AlertCircle size={14} className="tc-overdue-icon" aria-hidden="true" />
                <h3>Overdue</h3>
                <span className="tl-group-count">{overdueTasks.length}</span>
              </div>
              <ul className="tl-rows">
                {overdueTasks.map((t) => (
                  <li key={t.id} className="tl-row tc-overdue-row">
                    <button type="button" className="tl-title" onClick={() => onEditTask(t)}>
                      <span className="tl-title-text">{t.title}</span>
                      <span className="tl-desc tc-overdue-date">
                        {formatShortDate(t.dueDate || "")}
                        {t.dueTime ? ` · ${formatTime(t.dueTime)}` : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tc-move-today"
                      onClick={(e) => {
                        e.stopPropagation();
                        (onSaveTask || onEditTask)({ ...t, dueDate: todayStr });
                      }}
                    >
                      Today
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
