// Isolated visual preview: synthetic records, no account or network calls.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/pages.css";
import "../../src/forms.css";
import "../../src/iris-shell.css";
import "../../src/iris-pages.css";
import { renameTaskIcon } from "../../src/utils/taskAppearance";
import { TaskMatrixView } from "../../src/components/TaskMatrixView";
import type { Task, TaskAppearance } from "../../src/types";
function Preview() {
  const [appearance, setAppearance] = useState<TaskAppearance>({
    accent: "purple",
    icons: { '["Academic","CS 3600"]': "Brain" },
    subsections: {
      '["Academic","CS 2110"]': { accent: "purple", visual: "circuit" },
      '["Academic","LMC 3403"]': { accent: "blue", visual: "book" },
      '["Academic","CS 3600"]': { accent: "green", visual: "network" },
    },
  });
  const [dark, setDark] = useState(false);
  const [subsections, setSubsections] = useState({
    Academic: ["CS 2110", "LMC 3403", "CS 3600"],
    Career: ["Applications", "Interviews"],
  });
  const [tasks, setTasks] = useState<Task[]>([
    {
      id: "1",
      title: "Quiz 3",
      section: "Academic",
      subsection: "CS 2110",
      dueDate: "2026-11-04",
      priority: "medium",
      status: "not_started",
      completed: false,
    },
    {
      id: "2",
      title: "Journal 9",
      description: "Due Nov 4 — 11:59 PM (but finish before that)",
      section: "Academic",
      subsection: "LMC 3403",
      dueDate: "2026-11-04",
      priority: "medium",
      status: "in_progress",
      completed: false,
    },
    { id: "3", title: "Finish the pitch project deck", description: "Major Artifact 3 — slides plus speaker notes", section: "Academic", subsection: "LMC 3403", dueDate: "2026-11-28", priority: "high", status: "in_progress", completed: false },
    { id: "4", title: "Read chapter 7: memory-mapped I/O", section: "Academic", subsection: "CS 2110", dueDate: "2026-12-03", priority: "low", status: "not_started", completed: false },
    { id: "5", title: "Homework 5 — TRAP routines", section: "Academic", subsection: "CS 2110", dueDate: "2026-11-20", priority: "high", status: "completed", completed: true },
    { id: "6", title: "Apply to TASL Lab research", description: "Statement of interest + resume", section: "Career", subsection: "Applications", dueDate: "2026-12-01", priority: "high", status: "not_started", completed: false },
    { id: "7", title: "Friday OA for Chakra and Snowflake", section: "Career", subsection: "Applications", dueDate: "2026-12-04", priority: "medium", status: "not_started", completed: false },
    { id: "8", title: "Prep for Esri interview", description: "Behavioral stories, system design warm-up", section: "Career", subsection: "Interviews", dueDate: "2026-12-08", priority: "medium", status: "in_progress", completed: false },
  ]);
  return (
    <div className="synapse-app workspace-page" style={{ padding: "24px 40px", minHeight: "100vh" }}>
      <button
        style={{ marginBottom: "20px" }}
        onClick={() => {
          document.documentElement.classList.toggle("dark");
          setDark(!dark);
        }}
      >
        Switch to {dark ? "light" : "dark"} mode
      </button>
      <TaskMatrixView
        tasks={tasks}
        sections={["Academic", "Career"]}
        subsections={subsections}
        appearance={appearance}
        onAppearanceChange={setAppearance}
        onToggleTask={() => {}}
        onStatusChange={(id, status) =>
          setTasks(
            tasks.map((task) =>
              task.id === id
                ? { ...task, status, completed: status === "completed" }
                : task,
            ),
          )
        }
        onAddTask={() => {}}
        onEditTask={() => {}}
        onDeleteTask={(id) => setTasks(tasks.filter((task) => task.id !== id))}
        onAddSection={() => {}}
        onDeleteSection={() => {}}
        onAddSubsection={() => {}}
        onDeleteSubsection={() => {}}
        onRenameSubsection={(section, oldName, name) => {
          setAppearance((current) =>
            renameTaskIcon(current, section, oldName, name),
          );
          setSubsections({
            ...subsections,
            [section]: subsections[section as keyof typeof subsections].map((item) =>
              item === oldName ? name : item,
            ),
          });
          setTasks(
            tasks.map((task) =>
              task.subsection === oldName
                ? { ...task, subsection: name }
                : task,
            ),
          );
        }}
        onMoveTask={(id, section, subsection) =>
          setTasks(
            tasks.map((task) =>
              task.id === id ? { ...task, section, subsection } : task,
            ),
          )
        }
      />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
