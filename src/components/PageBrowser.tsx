import { useEffect, useRef, useState } from "react";
import {
  BookOpen, Briefcase, CalendarDays, Check, CheckSquare, FileText, Flame,
  FolderOpen, GraduationCap, HeartPulse, Layers, Plus, Repeat, Search, X,
  type LucideIcon,
} from "lucide-react";
import type { Workspace } from "../types";
import { DialogBackdrop } from "./workspace/DialogBackdrop";

const pages = [
  { id: "tasks", label: "Tasks", icon: CheckSquare },
  { id: "events", label: "Events", icon: CalendarDays },
  { id: "routines", label: "Routines", icon: Repeat },
  { id: "knowledge", label: "Notes", icon: FileText },
  { id: "habits", label: "Habits", icon: Flame },
  { id: "journal", label: "Journal", icon: BookOpen },
];

const workspaceIcons = { career: Briefcase, academic: GraduationCap, health: HeartPulse, blank: FolderOpen };

interface PageBrowserProps {
  activeTab: string;
  workspaces: Workspace[];
  onSelect: (tab: string) => void;
  onClose: () => void;
}

export function PageBrowser({ activeTab, workspaces, onSelect, onClose }: PageBrowserProps) {
  const [query, setQuery] = useState("");
  const [closing, setClosing] = useState(false);
  const finishRef = useRef<(() => void) | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [focusClose] = useState(() => typeof window !== "undefined"
    && window.matchMedia("(max-width: 767px), (pointer: coarse)").matches);
  const term = query.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(term);
  const visiblePages = pages.filter(page => matches(page.label));
  const visibleWorkspaces = workspaces.filter(workspace => matches(workspace.name));
  const showDirectory = matches("All workspaces");
  const showCreate = matches("New workspace");
  const firstMatch = visiblePages[0]?.id
    || (visibleWorkspaces[0] ? `workspace:${visibleWorkspaces[0].id}` : undefined)
    || (showDirectory ? "workspaces" : undefined)
    || (showCreate ? "workspace-new" : undefined);

  const finishClose = () => {
    const finish = finishRef.current;
    finishRef.current = null;
    finish?.();
  };

  useEffect(() => {
    if (!closing) return;
    // A fallback for interrupted transitions, including a change to reduced motion.
    const timer = window.setTimeout(finishClose, 240);
    return () => window.clearTimeout(timer);
  }, [closing]);

  const dismiss = (tab?: string) => {
    if (finishRef.current) return;
    const finish = tab ? () => onSelect(tab) : onClose;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    finishRef.current = finish;
    setClosing(true);
  };

  const renderPage = (id: string, label: string, Icon: LucideIcon) => (
    <button type="button" key={id} className="page-browser-item"
      aria-current={activeTab === id ? "page" : undefined} onClick={() => dismiss(id)}>
      <span className="page-browser-icon"><Icon size={16} strokeWidth={1.7} aria-hidden="true" /></span>
      <span>{label}</span>
      {activeTab === id && <Check className="page-browser-current" size={14} aria-hidden="true" />}
    </button>
  );

  return (
    <DialogBackdrop label="Browse pages" onClose={() => dismiss()}
      className={`page-browser-overlay${closing ? " is-closing" : ""}`}
      initialFocusRef={focusClose ? closeButton : searchInput}
      onKeyDown={event => {
        if (closing) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
      <div className="page-browser" onTransitionEnd={event => {
        if (closing && event.target === event.currentTarget && event.propertyName === "opacity") finishClose();
      }}>
        <header className="page-browser-header">
          <h2><Layers size={17} strokeWidth={1.7} aria-hidden="true" /> Pages</h2>
          <label className="page-browser-search">
            <Search size={16} aria-hidden="true" />
            <input ref={searchInput} type="search" aria-label="Find a page or workspace" placeholder="Find a page or workspace"
              value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && term && firstMatch) {
                  event.preventDefault();
                  dismiss(firstMatch);
                }
              }} />
          </label>
          <button type="button" className="icon-control page-browser-close" ref={closeButton}
            onClick={() => dismiss()} aria-label="Close Pages">
            <X size={17} />
          </button>
        </header>
        <div className="page-browser-content">
          {visiblePages.length > 0 && (
            <nav className="page-browser-grid" aria-label="Pages">
              {visiblePages.map(({ id, label, icon }) => renderPage(id, label, icon))}
            </nav>
          )}
          {(visibleWorkspaces.length > 0 || showDirectory || showCreate) && (
            <section className="page-browser-workspaces" aria-label="Workspaces">
              <div className="page-browser-section-header">
                <h3>Workspaces</h3>
                <div className="page-browser-workspace-actions">
                  {showDirectory && (
                    <button type="button" onClick={() => dismiss("workspaces")} aria-label="All workspaces"
                      aria-current={activeTab === "workspaces" ? "page" : undefined}>View all</button>
                  )}
                  {showCreate && (
                    <button type="button" onClick={() => dismiss("workspace-new")} aria-label="New workspace">
                      <Plus size={14} aria-hidden="true" /> New
                    </button>
                  )}
                </div>
              </div>
              {visibleWorkspaces.length > 0 && (
                <nav className="page-browser-grid" aria-label="Workspace destinations">
                  {visibleWorkspaces.map(workspace =>
                    renderPage(`workspace:${workspace.id}`, workspace.name, workspaceIcons[workspace.template] || FolderOpen)
                  )}
                </nav>
              )}
            </section>
          )}
          {!firstMatch && <p className="page-browser-empty" role="status">No matching pages or workspaces.</p>}
        </div>
      </div>
    </DialogBackdrop>
  );
}
