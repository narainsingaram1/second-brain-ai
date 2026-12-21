import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, BedDouble, BookOpen, Briefcase, CalendarDays, CheckSquare, Code2,
  Dumbbell, FileText, Flame, FolderOpen, GraduationCap, HeartPulse, Layers,
  LayoutGrid, MessageCircle, Pin, Repeat, Scale, Search, Settings2, Sparkles,
  Utensils, X, type LucideIcon,
} from "lucide-react";
import type { BrainState, KnowledgeItem, Workspace } from "../types";
import type { HealthViewId, PaneTarget, SplitOrientation, WorkspacePanelId } from "../utils/splitScreen";
import { DialogBackdrop } from "./workspace/DialogBackdrop";

interface PanePickerProps {
  paneIndex: 0 | 1;
  orientation?: SplitOrientation;
  current: PaneTarget;
  state: BrainState;
  onSelect: (target: PaneTarget) => void;
  onPrefetch?: (tab: string) => void;
  onClose: () => void;
}

const PAGES: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: "home", label: "Chat", icon: MessageCircle },
  { id: "tasks", label: "Tasks", icon: CheckSquare },
  { id: "knowledge", label: "Notes", icon: FileText },
  { id: "events", label: "Events", icon: CalendarDays },
  { id: "routines", label: "Routines", icon: Repeat },
  { id: "habits", label: "Habits", icon: Flame },
  { id: "journal", label: "Journal", icon: BookOpen },
  { id: "workspaces", label: "Workspaces", icon: FolderOpen },
  { id: "settings", label: "Settings", icon: Settings2 },
];

const WORKSPACE_ICONS: Record<Workspace["template"], LucideIcon> = {
  career: Briefcase,
  academic: GraduationCap,
  health: HeartPulse,
  blank: FolderOpen,
};

const HEALTH_SUBVIEWS: Array<{ id: HealthViewId; label: string; icon: LucideIcon }> = [
  { id: "today", label: "Today", icon: Activity },
  { id: "nutrition", label: "Nutrition", icon: Utensils },
  { id: "training", label: "Training", icon: Dumbbell },
  { id: "body", label: "Body", icon: Scale },
  { id: "sleep", label: "Sleep", icon: BedDouble },
  { id: "insights", label: "Insights", icon: Sparkles },
  { id: "trends", label: "Trends", icon: Activity },
  { id: "days", label: "Days", icon: CalendarDays },
];

const MAX_NOTES_SHOWN = 24;
const noteTitle = (n: KnowledgeItem) => n.title || n.subject || "Untitled";

function matches(text: string, term: string): boolean {
  return !term || text.toLocaleLowerCase().includes(term);
}

export function PanePicker({ paneIndex, orientation = "horizontal", current, state, onSelect, onPrefetch, onClose }: PanePickerProps) {
  const [query, setQuery] = useState("");
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const term = query.trim().toLocaleLowerCase();

  const foldersById = useMemo(
    () => new Map((state.noteFolders || []).map(f => [f.id, f])),
    [state.noteFolders],
  );

  const visiblePages = useMemo(
    () => PAGES.filter(page => matches(page.label, term)),
    [term],
  );

  const workspaces = state.workspaces || [];
  const courses = state.study?.courses || [];

  const visibleWorkspaces = useMemo(() => {
    return workspaces.filter(ws => {
      if (matches(ws.name, term) || matches(ws.template, term)) return true;
      if (ws.template === "career" && (matches("leetcode", term) || matches("applications", term) || matches("jobs", term))) return true;
      if (ws.template === "health" && HEALTH_SUBVIEWS.some(v => matches(v.label, term))) return true;
      if (ws.template === "academic" && courses.some(c => c.workspaceId === ws.id && (matches(c.name, term) || matches(c.code || "", term)))) return true;
      return matches("notes", term);
    });
  }, [workspaces, courses, term]);

  const sortedNotes = useMemo(() => {
    const items = state.knowledgeItems || [];
    const filtered = term
      ? items.filter(n => {
          const folderName = n.folderId ? foldersById.get(n.folderId)?.name || "" : "";
          const tags = (n.tags || []).join(" ");
          return matches(`${noteTitle(n)} ${folderName} ${tags}`, term);
        })
      : items;
    return [...filtered]
      .sort((a, b) => {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || "");
      })
      .slice(0, MAX_NOTES_SHOWN);
  }, [state.knowledgeItems, foldersById, term]);

  const firstTarget = useMemo<PaneTarget | null>(() => {
    if (visiblePages[0]) return { tab: visiblePages[0].id };
    if (visibleWorkspaces[0]) return { tab: `workspace:${visibleWorkspaces[0].id}` };
    if (sortedNotes[0]) return { tab: "knowledge", noteId: sortedNotes[0].id, folderId: sortedNotes[0].folderId || null };
    return null;
  }, [visiblePages, visibleWorkspaces, sortedNotes]);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(onClose, 200);
    return () => window.clearTimeout(timer);
  }, [closing, onClose]);

  const dismiss = (target?: PaneTarget) => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (target) onSelect(target);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    setClosing(true);
  };

  const isSamePage = (id: string) => {
    if (id === "home") return current.tab === "home" || current.tab === "copilot";
    if (id === "knowledge") return current.tab === "knowledge" && !current.noteId;
    return current.tab === id;
  };

  const renderWorkspaceCard = (ws: Workspace) => {
    const Icon = WORKSPACE_ICONS[ws.template] || FolderOpen;
    const wsTab = `workspace:${ws.id}`;
    const isActiveWs = current.tab === wsTab;
    const wsCourses = ws.template === "academic" ? courses.filter(c => c.workspaceId === ws.id) : [];

    const pickPanel = (panel: WorkspacePanelId) =>
      dismiss({ tab: wsTab, workspacePanel: panel });

    return (
      <div className="pane-picker-ws-card" key={ws.id}>
        <button
          type="button"
          className="pane-picker-ws-head"
          onPointerEnter={e => { if (e.pointerType === "mouse") onPrefetch?.(wsTab); }}
          onClick={() => dismiss({ tab: wsTab })}
        >
          <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>{ws.name}</span>
          <small>{ws.template}</small>
        </button>
        <div className="pane-picker-ws-chips">
          {ws.template === "career" && (
            <>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && (!current.workspacePanel || current.workspacePanel === "overview") ? "true" : undefined}
                onClick={() => pickPanel("overview")}>
                <LayoutGrid size={12} /> Overview
              </button>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && current.workspacePanel === "leetcode" ? "true" : undefined}
                onClick={() => pickPanel("leetcode")}>
                <Code2 size={12} /> LeetCode
              </button>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && current.workspacePanel === "job_application" ? "true" : undefined}
                onClick={() => pickPanel("job_application")}>
                <Briefcase size={12} /> Applications
              </button>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && current.workspacePanel === "notes" ? "true" : undefined}
                onClick={() => pickPanel("notes")}>
                <FileText size={12} /> Notes
              </button>
            </>
          )}
          {ws.template === "academic" && (
            <>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && (!current.workspacePanel || current.workspacePanel === "overview") && !current.courseId ? "true" : undefined}
                onClick={() => dismiss({ tab: wsTab, workspacePanel: "overview" })}>
                <GraduationCap size={12} /> All courses
              </button>
              {wsCourses.map(course => (
                <button key={course.id} type="button" className="pane-picker-chip"
                  aria-current={isActiveWs && current.courseId === course.id ? "true" : undefined}
                  onClick={() => dismiss({ tab: wsTab, workspacePanel: "overview", courseId: course.id })}>
                  {course.code || course.name}
                </button>
              ))}
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && current.workspacePanel === "notes" ? "true" : undefined}
                onClick={() => pickPanel("notes")}>
                <FileText size={12} /> Notes
              </button>
            </>
          )}
          {ws.template === "health" && (
            <>
              {HEALTH_SUBVIEWS.map(sub => (
                <button key={sub.id} type="button" className="pane-picker-chip"
                  aria-current={isActiveWs && current.workspacePanel !== "notes" && (current.healthView || "today") === sub.id ? "true" : undefined}
                  onClick={() => dismiss({ tab: wsTab, workspacePanel: "overview", healthView: sub.id })}>
                  <sub.icon size={12} /> {sub.label}
                </button>
              ))}
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && current.workspacePanel === "notes" ? "true" : undefined}
                onClick={() => pickPanel("notes")}>
                <FileText size={12} /> Notes
              </button>
            </>
          )}
          {ws.template === "blank" && (
            <>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && (!current.workspacePanel || current.workspacePanel === "overview") ? "true" : undefined}
                onClick={() => pickPanel("overview")}>
                <LayoutGrid size={12} /> Overview
              </button>
              <button type="button" className="pane-picker-chip"
                aria-current={isActiveWs && current.workspacePanel === "notes" ? "true" : undefined}
                onClick={() => pickPanel("notes")}>
                <FileText size={12} /> Notes
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <DialogBackdrop
      label={`Open in ${paneIndex === 0 ? "primary" : "secondary"} pane`}
      onClose={() => dismiss()}
      active={!closing}
      className={`page-browser-overlay${closing ? " is-closing" : ""}`}
      initialFocusRef={searchRef}
    >
      <div
        className="page-browser pane-picker"
        onTransitionEnd={e => {
          if (closing && e.target === e.currentTarget && e.propertyName === "opacity") onClose();
        }}
      >
        <header className="page-browser-header">
          <h2>
            <Layers size={16} strokeWidth={1.75} aria-hidden="true" />
            {orientation === "vertical"
              ? (paneIndex === 0 ? "Top pane" : "Bottom pane")
              : (paneIndex === 0 ? "Left pane" : "Right pane")}
          </h2>
          <label className="page-browser-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Search pages, notes, or workspaces"
              placeholder="Jump to a page, note, or workspace section…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && term && firstTarget) {
                  e.preventDefault();
                  dismiss(firstTarget);
                }
              }}
            />
          </label>
          <button type="button" className="icon-control page-browser-close" onClick={() => dismiss()} aria-label="Close picker">
            <X size={17} />
          </button>
        </header>

        <div className="page-browser-content">
          {visiblePages.length > 0 && (
            <section className="pane-picker-section" aria-label="Pages">
              <div className="pane-picker-section-title">Pages</div>
              <div className="pane-picker-grid">
                {visiblePages.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className="pane-picker-tile"
                    aria-current={isSamePage(id) ? "true" : undefined}
                    onPointerEnter={e => { if (e.pointerType === "mouse") onPrefetch?.(id); }}
                    onClick={() => dismiss({ tab: id })}
                  >
                    <Icon size={15} strokeWidth={1.7} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {visibleWorkspaces.length > 0 && (
            <section className="pane-picker-section" aria-label="Workspaces">
              <div className="pane-picker-section-title">
                Workspaces
                <span>Pick a specific tab or course</span>
              </div>
              <div className="pane-picker-workspaces">
                {visibleWorkspaces.map(renderWorkspaceCard)}
              </div>
            </section>
          )}

          {sortedNotes.length > 0 && (
            <section className="pane-picker-section" aria-label="Notes">
              <div className="pane-picker-section-title">
                Notes
                <span>{term ? `${sortedNotes.length} shown` : "Recent & pinned"}</span>
              </div>
              <div className="pane-picker-notes">
                {sortedNotes.map(note => {
                  const folder = note.folderId ? foldersById.get(note.folderId) : undefined;
                  const title = noteTitle(note);
                  const active = current.tab === "knowledge" && current.noteId === note.id;
                  return (
                    <button
                      key={note.id}
                      type="button"
                      className="pane-picker-note"
                      aria-current={active ? "true" : undefined}
                      onClick={() => dismiss({ tab: "knowledge", noteId: note.id, folderId: note.folderId || null })}
                    >
                      <FileText size={14} strokeWidth={1.7} aria-hidden="true" />
                      <span className="pane-picker-note-title">{title}</span>
                      <span className="pane-picker-note-meta">
                        {note.pinned && <Pin size={11} aria-label="Pinned" />}
                        {folder && <span className="pane-picker-note-folder">{folder.name}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {!visiblePages.length && !visibleWorkspaces.length && !sortedNotes.length && (
            <p className="page-browser-empty" role="status">No matching pages, workspaces, or notes.</p>
          )}
        </div>
      </div>
    </DialogBackdrop>
  );
}
