import { useEffect, useRef, useState } from "react";
import {
  BookOpen, Briefcase, CalendarDays, Check, CheckSquare, Columns2, FileText, Flame,
  FolderOpen, GraduationCap, HeartPulse, Layers, Plus, Repeat, Search, Shapes, X,
  type LucideIcon, ChartSpline } from "lucide-react";
import type { Workspace } from "../types";
import { DialogBackdrop } from "./workspace/DialogBackdrop";

const pages = [
  { id: "tasks", label: "Tasks", icon: CheckSquare },
  { id: "events", label: "Events", icon: CalendarDays },
  { id: "routines", label: "Routines", icon: Repeat },
  { id: "knowledge", label: "Notes", icon: FileText },
  { id: "files", label: "Files", icon: Shapes },
  { id: "patterns", label: "Patterns", icon: ChartSpline },
  { id: "habits", label: "Habits", icon: Flame },
  { id: "journal", label: "Journal", icon: BookOpen },
];

const workspaceIcons = { career: Briefcase, academic: GraduationCap, health: HeartPulse, blank: FolderOpen };

interface PageBrowserProps {
  activeTab: string;
  workspaces: Workspace[];
  onSelect: (tab: string) => void;
  onOpenInSplit?: (tab: string) => void;
  onPrefetch?: (tab: string) => void;
  onClose: () => void;
}

export function PageBrowser({ activeTab, workspaces, onSelect, onOpenInSplit, onPrefetch, onClose }: PageBrowserProps) {
  const [query, setQuery] = useState("");
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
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

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(onClose, 240);
    return () => window.clearTimeout(timer);
  }, [closing, onClose]);

  const dismiss = (tab?: string, split = false) => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (tab) {
      if (split && onOpenInSplit) onOpenInSplit(tab);
      else onSelect(tab);
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    setClosing(true);
  };

  const renderPage = (id: string, label: string, Icon: LucideIcon) => (
    <div key={id} className="page-browser-row">
      <button type="button" className="page-browser-item"
        aria-current={activeTab === id ? "page" : undefined}
        onPointerEnter={event => { if (event.pointerType === "mouse") onPrefetch?.(id); }}
        onFocus={() => onPrefetch?.(id)} onClick={event => dismiss(id, event.metaKey || event.altKey)}>
        <span className="page-browser-icon"><Icon size={16} strokeWidth={1.7} aria-hidden="true" /></span>
        <span>{label}</span>
        {activeTab === id && <Check className="page-browser-current" size={14} aria-hidden="true" />}
      </button>
      {onOpenInSplit && (
        <button
          type="button"
          className="page-browser-split-btn split-toggle-btn"
          title={`Open ${label} in split pane`}
          aria-label={`Open ${label} in split pane`}
          onClick={() => dismiss(id, true)}
        >
          <Columns2 size={13} strokeWidth={1.8} />
        </button>
      )}
    </div>
  );

  return (
    <DialogBackdrop label="Browse pages" onClose={() => dismiss()}
      active={!closing}
      className={`page-browser-overlay${closing ? " is-closing" : ""}`}
      initialFocusRef={focusClose ? closeButton : searchInput}>
      <div className="page-browser" onTransitionEnd={event => {
        if (closing && event.target === event.currentTarget && event.propertyName === "opacity") onClose();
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
