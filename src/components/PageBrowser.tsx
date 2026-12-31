import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  BookOpen, Briefcase, CalendarDays, ChartSpline, CheckSquare, Columns2, FileText, Flame,
  FolderOpen, GraduationCap, HeartPulse, LayoutGrid, Plus, Repeat, Search, Shapes, X, type LucideIcon,
} from "lucide-react";
import type { Workspace } from "../types";
import { DialogBackdrop } from "./workspace/DialogBackdrop";

interface Destination {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Other words people type when they mean this. */
  also?: string;
  kind?: "Workspace";
  action?: boolean;
}

const pages: Destination[] = [
  { id: "tasks", label: "Tasks", icon: CheckSquare, also: "todo to-do due" },
  { id: "habits", label: "Habits", icon: Flame, also: "streak daily" },
  { id: "events", label: "Events", icon: CalendarDays, also: "calendar schedule" },
  { id: "knowledge", label: "Notes", icon: FileText, also: "knowledge writing documents" },
  { id: "journal", label: "Journal", icon: BookOpen, also: "diary reflection mood" },
  { id: "files", label: "Files", icon: Shapes, also: "studio documents" },
  { id: "patterns", label: "Patterns", icon: ChartSpline, also: "insights check-in experiments" },
  { id: "routines", label: "Routines", icon: Repeat, also: "automations scheduled" },
];
const workspaceActions: Destination[] = [
  { id: "workspaces", label: "All workspaces", icon: LayoutGrid, action: true },
  { id: "workspace-new", label: "New workspace", icon: Plus, also: "create add", action: true },
];

const workspaceIcons = { career: Briefcase, academic: GraduationCap, health: HeartPulse, blank: FolderOpen };

/** Lower is a better match; undefined is none. */
function rank({ label, also = "" }: Destination, term: string): number | undefined {
  const name = label.toLocaleLowerCase();
  if (name.startsWith(term)) return 0;
  if (name.split(/\s+/).some(word => word.startsWith(term))) return 1;
  if (name.includes(term)) return 2;
  return also.split(" ").some(word => word.startsWith(term)) ? 3 : undefined;
}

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
  const lists = useRef<HTMLDivElement>(null);
  const [focusClose] = useState(() => typeof window !== "undefined"
    && window.matchMedia("(max-width: 767px), (pointer: coarse)").matches);
  const term = query.trim().toLocaleLowerCase();
  const spaces: Destination[] = workspaces.map(workspace => ({
    id: `workspace:${workspace.id}`, label: workspace.name, icon: workspaceIcons[workspace.template] || FolderOpen, kind: "Workspace",
  }));
  const results = term
    ? [...pages, ...spaces, ...workspaceActions]
      .map(item => ({ item, score: rank(item, term) }))
      .filter((r): r is { item: Destination; score: number } => r.score !== undefined)
      .sort((a, b) => a.score - b.score)
      .map(r => r.item)
    : [];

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

  /** Up and down stay in a list, left and right cross to the other one; typing goes back to the search. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    const inSearch = target === searchInput.current;
    const columns = [...(lists.current?.querySelectorAll(".pages-nav-list") || [])]
      .map(list => [...list.querySelectorAll<HTMLButtonElement>(".pages-nav-item")]);
    const column = columns.findIndex(items => items.includes(target as HTMLButtonElement));
    const row = column < 0 ? -1 : columns[column].indexOf(target as HTMLButtonElement);
    const go = (node?: HTMLElement | null) => { event.preventDefault(); node?.focus(); node?.scrollIntoView({ block: "nearest" }); };

    if (event.key === "Enter") {
      const split = event.metaKey || event.ctrlKey || event.altKey;
      const id = inSearch && term ? results[0]?.id : target.dataset.destination;
      if (!id) return;
      event.preventDefault();
      dismiss(id, split);
    } else if (inSearch) {
      // The first result is already the one Enter opens, so down goes to the next.
      if (event.key === "ArrowDown") go(columns[0]?.[term ? 1 : 0] || columns[0]?.[0]);
    } else if (column >= 0) {
      const items = columns[column];
      if (event.key === "ArrowDown") go(items[Math.min(row + 1, items.length - 1)]);
      else if (event.key === "ArrowUp") go(row ? items[row - 1] : searchInput.current);
      else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const next = columns[column + (event.key === "ArrowRight" ? 1 : -1)];
        if (next) go(next[Math.min(row, next.length - 1)]);
      } else if ((event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) || event.key === "Backspace") {
        searchInput.current?.focus();
      }
    }
  };

  const renderItem = ({ id, label, icon: Icon, kind, action }: Destination, index: number) => {
    const canSplit = !!onOpenInSplit && !action;
    const current = activeTab === id;
    return (
      <li key={id} className={`pages-nav-row${canSplit ? " can-split" : ""}`}>
        <button type="button" data-destination={id}
          className={`pages-nav-item${action ? " is-action" : ""}${term && index === 0 ? " is-first" : ""}`}
          aria-current={current ? "page" : undefined}
          onPointerEnter={event => { if (event.pointerType === "mouse") onPrefetch?.(id); }}
          onFocus={() => onPrefetch?.(id)} onClick={event => dismiss(id, event.metaKey || event.altKey)}>
          <Icon size={17} strokeWidth={1.65} aria-hidden="true" />
          <span title={label}>{label}</span>
          {current ? <small>Open now</small> : term && kind ? <small>{kind}</small> : null}
        </button>
        {canSplit && (
          <button type="button" tabIndex={-1} className="pages-nav-split split-toggle-btn" title={`Open ${label} in split pane`}
            aria-label={`Open ${label} in split pane`} onClick={() => dismiss(id, true)}>
            <Columns2 size={14} strokeWidth={1.65} />
          </button>
        )}
      </li>
    );
  };

  return (
    <DialogBackdrop label="Browse pages" onClose={() => dismiss()} active={!closing} onKeyDown={onKeyDown}
      className={`page-browser-overlay${closing ? " is-closing" : ""}`}
      initialFocusRef={focusClose ? closeButton : searchInput}>
      <div className="page-browser pages-nav" onTransitionEnd={event => {
        if (closing && event.target === event.currentTarget && event.propertyName === "opacity") onClose();
      }}>
        <div className="pages-nav-search">
          <Search size={17} strokeWidth={1.65} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Find a page or workspace" placeholder="Go to a page or workspace"
            autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
          <button type="button" className="icon-control" ref={closeButton} onClick={() => dismiss()} aria-label="Close Pages">
            <X size={17} strokeWidth={1.65} />
          </button>
        </div>
        <div ref={lists} className={`pages-nav-lists${term ? " is-results" : ""}`}>
          {term ? (
            <nav className="pages-nav-list" aria-label="Results">
              {results.length ? <ul>{results.map(renderItem)}</ul>
                : <p className="pages-nav-empty" role="status">Nothing called “{query.trim()}”</p>}
            </nav>
          ) : (
            <>
              <nav className="pages-nav-list" aria-label="Pages">
                <h2>Pages</h2>
                <ul>{pages.map(renderItem)}</ul>
              </nav>
              <nav className="pages-nav-list" aria-label="Workspaces">
                <h2>Workspaces</h2>
                <ul>{[...spaces, ...workspaceActions].map(renderItem)}</ul>
              </nav>
            </>
          )}
        </div>
        <footer className="pages-nav-keys" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> Move</span>
          <span><kbd>↵</kbd> Open</span>
          {onOpenInSplit && <span><kbd>⌘</kbd><kbd>↵</kbd> Open in split</span>}
        </footer>
      </div>
    </DialogBackdrop>
  );
}
