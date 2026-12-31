import { DialogBackdrop } from "./workspace/DialogBackdrop";
import React, { useEffect, useId, useRef, useState } from "react";
import { Habit, LifeDomain } from "../types";
import { X, Trash2 } from "lucide-react";
import { ChoiceGroup } from "./workspace/ChoiceGroup";

const FREQUENCIES: Array<{ id: Habit["frequency"]; label: string }> = [
  { id: "daily", label: "Every day" }, { id: "weekdays", label: "Weekdays" }, { id: "weekends", label: "Weekends" },
];
type Part = NonNullable<Habit["timeOfDay"]> | "any";
const PARTS: Array<{ id: Part; label: string }> = [
  { id: "morning", label: "Morning" }, { id: "afternoon", label: "Afternoon" }, { id: "evening", label: "Evening" }, { id: "any", label: "Any time" },
];

interface HabitModalProps {
  isOpen: boolean;
  onClose: () => void;
  habit?: Habit | null;
  onSave: (habit: Habit) => void;
  onDelete?: (habitId: string) => void;
}

export const HabitModal: React.FC<HabitModalProps> = ({
  isOpen,
  onClose,
  habit,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [domain, setDomain] = useState<LifeDomain>("health");
  const [frequency, setFrequency] = useState<Habit["frequency"]>("daily");
  const [timeOfDay, setTimeOfDay] = useState<Part>("morning");

  const [minutes, setMinutes] = useState(15);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ids = useId();
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmDelete(false);
    setMinutes(habit?.minutes || (habit ? 0 : 15));
    if (habit) {
      setName(habit.name || "");
      setDescription(habit.description || "");
      setDomain(habit.domain || "health");
      setFrequency(habit.frequency || "daily");
      setTimeOfDay(habit.timeOfDay || "any");
    } else {
      setName("");
      setDescription("");
      setDomain("health");
      setFrequency("daily");
      setTimeOfDay("morning");
    }
  }, [isOpen, habit]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const habitToSave: Habit = {
      id: habit?.id || `habit-${Date.now()}`,
      name: name.trim(),
      description: description.trim() || undefined,
      domain,
      frequency,
      ...(timeOfDay === "any" ? {} : { timeOfDay }),
      ...(minutes ? { minutes } : {}),
      streak: habit?.streak || 0,
      bestStreak: habit?.bestStreak || 0,
      history: habit?.history || {},
      icon: habit?.icon,
    };

    onSave(habitToSave);
    onClose();
  };

  const field = (name: string) => `${ids}-${name}`;

  return (
    <DialogBackdrop
      onClose={onClose}
      initialFocusRef={nameInput}
      label={habit ? "Edit habit" : "New habit"}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 animate-fade-in"
    >
      <div className="workspace-dialog task-dialog">
        <header className="task-dialog-head">
          <h2>{habit ? "Edit habit" : "New habit"}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="task-icon-button"><X aria-hidden="true" /></button>
        </header>

        <form onSubmit={handleSubmit} className="task-form">
          <div className="task-form-body">
            <div className="task-field">
              <label htmlFor={field("name")} className="task-label">Name</label>
              <input id={field("name")} ref={nameInput} type="text" required autoComplete="off" placeholder="Read 20 pages"
                value={name} onChange={(e) => setName(e.target.value)} className="task-input task-input-title" />
            </div>
            <div className="task-field">
              <label htmlFor={field("cue")} className="task-label">When or where you'll do it</label>
              <textarea id={field("cue")} rows={2} placeholder="Right after morning coffee, phone in the other room"
                value={description} onChange={(e) => setDescription(e.target.value)} className="task-input task-textarea" />
            </div>
            <ChoiceGroup label="Repeats" options={FREQUENCIES} value={frequency} onChange={setFrequency} />
            <ChoiceGroup label="Time of day" options={PARTS} value={timeOfDay} onChange={setTimeOfDay} />
            <div className="task-pair">
              <div className="task-field">
                <label htmlFor={field("minutes")} className="task-label">How long</label>
                <select id={field("minutes")} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className="task-input task-picker">
                  <option value={0}>Not set</option>
                  {[...new Set([5, 10, 15, 20, 30, 45, 60, 90, 120, ...(minutes ? [minutes] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} min</option>)}
                </select>
              </div>
              <div className="task-field">
                <label htmlFor={field("domain")} className="task-label">Part of life</label>
                <select id={field("domain")} value={domain} onChange={(e) => setDomain(e.target.value as LifeDomain)} className="task-input task-picker">
                  <option value="health">Health</option>
                  <option value="career">Career</option>
                  <option value="mindset">Mindset</option>
                  <option value="learning">Learning</option>
                  <option value="ai">AI</option>
                </select>
              </div>
            </div>
          </div>

          <footer className="task-dialog-foot">
            {habit && onDelete ? (
              <button type="button" className={`task-button task-button-danger${confirmDelete ? " is-confirming" : ""}`}
                onClick={() => {
                  if (!confirmDelete) return setConfirmDelete(true);
                  onDelete(habit.id);
                  onClose();
                }}>
                <Trash2 aria-hidden="true" />
                {confirmDelete ? "Confirm delete" : "Delete"}
              </button>
            ) : <span />}
            <div className="task-dialog-actions">
              <button type="button" onClick={onClose} className="task-button task-button-ghost">Cancel</button>
              <button type="submit" className="task-button task-button-primary">{habit ? "Save" : "Add habit"}</button>
            </div>
          </footer>
        </form>
      </div>
    </DialogBackdrop>
  );
};
