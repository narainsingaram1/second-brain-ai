import React, { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, CalendarClock, CalendarX, Check, ChevronRight, RotateCcw, Trash2 } from "lucide-react";
import type { Task, TaskStatus } from "../types";
import { haptic } from "../utils/haptics";
import { getLocalDateString } from "../utils/habitStreaks";
import { LongList } from "./LongList";
import { PHONE_GROUPS, SWIPE_ACTIONS, SWIPE_COMPLETE, groupPhoneTasks, phoneDue, phoneGroup, rescheduleOptions, swipeOutcome, type PhoneGroup } from "../utils/phoneTasks";
import { PhoneSheet, SheetRow } from "./PhoneSheet";

interface Props {
  tasks: Task[];
  /** Only this section; empty shows them all. */
  section: string;
  onEditTask: (task: Task) => void;
  onSaveTask: (task: Task) => void;
  onStatusChange: (task: Task, status: TaskStatus) => void;
  onDeleteTask: (id: string) => void;
  /** A task a link just jumped to; its group opens. */
  focusId?: string;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TaskPhoneView({ tasks, section, onEditTask, onSaveTask, onStatusChange, onDeleteTask, focusId }: Props) {
  const today = getLocalDateString();
  const groups = useMemo(() => groupPhoneTasks(tasks, today, section), [tasks, today, section]);
  const [shut, setShut] = useState<Partial<Record<PhoneGroup, boolean>>>({ later: true, none: true, done: true });
  const [openRow, setOpenRow] = useState("");
  const [moving, setMoving] = useState<Task | null>(null);
  const [picked, setPicked] = useState("");
  const [toast, setToast] = useState<{ text: string; before: Task } | null>(null);

  useEffect(() => {
    const task = focusId && tasks.find(item => item.id === focusId);
    if (task) setShut(now => ({ ...now, [phoneGroup(task, today)]: false }));
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggle = (task: Task) => {
    haptic();
    const done = phoneGroup(task, today) === "done";
    onStatusChange(task, done ? "not_started" : "completed");
    setToast({ text: done ? "Moved back to your list" : "Completed", before: task });
  };
  const remove = (task: Task) => {
    haptic();
    setOpenRow("");
    onDeleteTask(task.id);
    setToast({ text: "Task deleted", before: task });
  };
  const move = (date: string) => {
    if (!moving) return;
    haptic();
    onSaveTask({ ...moving, dueDate: date, dueTime: date ? moving.dueTime : undefined });
    setToast({ text: date ? "Task moved" : "Date removed", before: moving });
    setMoving(null);
  };
  const undo = () => {
    if (!toast) return;
    haptic();
    // An empty date means "no date"; leaving it out would turn it into today.
    onSaveTask({ ...toast.before, dueDate: toast.before.dueDate || "" });
    setToast(null);
  };

  const clear = !groups.overdue.length && !groups.today.length;
  return (
    <div className="tp">
      {clear && <p className="tp-clear">{groups.week.length + groups.later.length + groups.none.length ? "Nothing due today." : "No open tasks. Tap + to add one."}</p>}
      {PHONE_GROUPS.map(({ id, label }) => {
        const list = groups[id];
        if (!list.length) return null;
        const closed = !!shut[id];
        return (
          <section key={id} className={`tp-group is-${id}`}>
            {/* Today is what the page is about, so it needs no heading of its own unless Overdue comes first. */}
            {(id !== "today" || groups.overdue.length > 0) && (
              <h2>
                <button type="button" aria-expanded={!closed} onClick={() => setShut(now => ({ ...now, [id]: !closed }))}>
                  <span>{label}</span><em>{list.length}</em><ChevronRight size={18} aria-hidden="true" />
                </button>
              </h2>
            )}
            {!closed && (
              <ul>
                <LongList items={list} revealId={focusId}>{task => (
                  <SwipeRow key={task.id} task={task} group={id} open={openRow === task.id} onOpen={open => setOpenRow(open ? task.id : "")}
                    onToggle={() => toggle(task)} onEdit={() => onEditTask(task)} onMove={() => { setOpenRow(""); setPicked(""); setMoving(task); }} onDelete={() => remove(task)} />
                )}</LongList>
              </ul>
            )}
          </section>
        );
      })}

      {toast && (
        <div className="tp-toast" role="status">
          <span>{toast.text}</span>
          <button type="button" onClick={undo}>Undo</button>
        </div>
      )}
      {moving && (
        <PhoneSheet title="Move to" closeLabel="Cancel" onClose={() => setMoving(null)}>
          <div className="msheet-group">
            {rescheduleOptions(today).map(option => <SheetRow key={option.id} icon={Calendar} label={option.label} detail={option.detail} onClick={() => move(option.date)} />)}
            {/* iPhone reports every date the wheel passes, so a picked date waits for a tap on Move. */}
            <div className="msheet-row is-plain">
              <CalendarClock size={20} strokeWidth={1.8} />
              <span className="msheet-label">Pick a date</span>
              <input type="date" aria-label="Pick a date" value={picked || moving.dueDate || today} onChange={event => setPicked(event.target.value)} />
              {picked && <button type="button" className="msheet-add" onClick={() => move(picked)}>Move</button>}
            </div>
            {moving.dueDate && <SheetRow icon={CalendarX} label="No date" onClick={() => move("")} />}
          </div>
        </PhoneSheet>
      )}
    </div>
  );
}

/** Swipe right to finish; swipe left for Move and Delete. Tapping the row opens the task, where both are also available. */
function SwipeRow({ task, group, open, onOpen, onToggle, onEdit, onMove, onDelete }: {
  task: Task; group: PhoneGroup; open: boolean;
  onOpen: (open: boolean) => void; onToggle: () => void; onEdit: () => void; onMove: () => void; onDelete: () => void;
}) {
  const front = useRef<HTMLDivElement>(null);
  const item = useRef<HTMLLIElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; at: number; active: boolean } | null>(null);
  const swiped = useRef(false);
  const leaving = useRef(false);
  const done = group === "done";

  const place = (x: number, animate: boolean) => {
    const el = front.current;
    if (!el) return;
    el.style.transition = animate ? "" : "none";
    el.style.transform = x ? `translateX(${x}px)` : "";
    item.current?.classList.toggle("is-right", x > 0);
    item.current?.classList.toggle("is-ready", x >= SWIPE_COMPLETE);
  };
  useEffect(() => place(open ? -SWIPE_ACTIONS : 0, true), [open]);

  const finish = () => {
    if (leaving.current) return;
    leaving.current = true;
    const commit = () => { leaving.current = false; onToggle(); };
    if (reducedMotion()) { commit(); return; }
    place(window.innerWidth, true);
    window.setTimeout(commit, 180);
  };
  const onPointerDown = (event: React.PointerEvent) => {
    swiped.current = false;
    if (event.button || leaving.current || !event.isPrimary) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: 0, active: false };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const now = drag.current;
    if (!now || now.id !== event.pointerId) return;
    const dx = event.clientX - now.x, dy = event.clientY - now.y;
    if (!now.active) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) { drag.current = null; return; } // Scrolling the list.
      now.active = swiped.current = true;
      front.current?.setPointerCapture(event.pointerId);
    }
    const x = (open ? -SWIPE_ACTIONS : 0) + dx;
    // Past its last stop the row drags more slowly.
    now.at = x < -SWIPE_ACTIONS ? -SWIPE_ACTIONS + (x + SWIPE_ACTIONS) / 4 : open ? Math.min(0, x) : x;
    place(now.at, false);
  };
  const settle = (event: React.PointerEvent, cancelled = false) => {
    const now = drag.current;
    if (!now || now.id !== event.pointerId) return;
    drag.current = null;
    if (!now.active) return;
    const next = cancelled ? (open ? "open" : "closed") : swipeOutcome(now.at, open);
    if (next === "complete") { finish(); return; }
    place(next === "open" ? -SWIPE_ACTIONS : 0, true);
    if ((next === "open") !== open) onOpen(next === "open");
  };

  const due = phoneDue(task, group);
  const steps = task.subtasks?.length ? `${task.subtasks.filter(step => step.completed).length} of ${task.subtasks.length} steps` : "";
  const where = task.subsection && task.subsection !== "General" ? task.subsection : task.section;
  return (
    <li ref={item} className={`tp-item${done ? " is-done" : ""}`} data-record-id={task.id}>
      <span className="tp-finish" aria-hidden="true">{done ? <RotateCcw size={22} /> : <Check size={24} strokeWidth={2.6} />}</span>
      <span className="tp-actions" inert={!open}>
        <button type="button" className="is-move" onClick={onMove}><CalendarClock size={20} aria-hidden="true" />Move</button>
        <button type="button" className="is-delete" onClick={onDelete}><Trash2 size={20} aria-hidden="true" />Delete</button>
      </span>
      <div ref={front} className="tp-row" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={event => settle(event)} onPointerCancel={event => settle(event, true)}
        onClickCapture={event => {
          if (!swiped.current && !open) return;
          event.preventDefault();
          event.stopPropagation();
          if (!swiped.current) onOpen(false);
          swiped.current = false;
        }}>
        <button type="button" className={`tp-check is-${task.priority}${task.status === "in_progress" ? " is-progress" : ""}`} aria-label={`${task.title}: mark as ${done ? "not done" : "done"}`} onClick={finish}>
          <span>{done && <Check size={14} strokeWidth={3} />}</span>
        </button>
        <button type="button" className="tp-body" onClick={onEdit}>
          <span className="tp-title">{task.title}</span>
          <span className="tp-meta">
            {due && <span className="tp-due">{due}</span>}
            {!done && (task.priority === "urgent" || task.priority === "high") && <span className={`tp-priority is-${task.priority}`}>{task.priority === "urgent" ? "Urgent" : "High"}</span>}
            {where && <span>{where}</span>}
            {steps && <span>{steps}</span>}
          </span>
        </button>
      </div>
    </li>
  );
}
