import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckSquare, ChevronRight, FileText, Flame, FolderOpen, Layers, MessageCircle, PanelLeftClose, PanelLeftOpen, Plus, Shapes, Settings2, X, ChartSpline } from "lucide-react";
import type { Workspace } from "../types";
import { PageBrowser } from "./PageBrowser";

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenInSplit?: (tab: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSettings?: () => void;
  onPrefetchPage?: (tab: string) => void;
  onNewChat: () => void;
  chatBusy?: boolean;
  history?: ReactNode;
  workspaces?: Workspace[];
  /** Today's habits, shown beside Habits until they are all done. */
  habitsDone?: number;
  habitsDue?: number;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

const shortcuts = [
  { id: "tasks", label: "Tasks", Icon: CheckSquare },
  { id: "habits", label: "Habits", Icon: Flame },
  { id: "knowledge", label: "Notes", Icon: FileText },
  { id: "files", label: "Files", Icon: Shapes },
  { id: "patterns", label: "Patterns", Icon: ChartSpline },
  { id: "workspaces", label: "Workspaces", Icon: FolderOpen },
];

export const Sidebar = React.memo(function Sidebar({
  activeTab, setActiveTab, onOpenInSplit, collapsed, onToggleCollapse, onOpenSettings, onPrefetchPage, onNewChat,
  chatBusy = false, history, workspaces = [], habitsDone = 0, habitsDue = 0, mobileOpen = false, onCloseMobile,
}: SidebarProps) {
  const [pagesOpen, setPagesOpen] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [mobileOpen]);
  const inChat = activeTab === "home" || activeTab === "copilot";
  const activeShortcut = activeTab.startsWith("workspace") ? "workspaces" : activeTab;
  const onPages = !inChat && activeTab !== "settings" && !shortcuts.some(({ id }) => id === activeShortcut);
  const closePages = useCallback(() => setPagesOpen(false), []);
  const navigate = (tab: string) => {
    setActiveTab(tab);
    onCloseMobile?.();
  };
  const selectTab = (tab: string, split = false) => {
    closePages();
    if (split && onOpenInSplit) {
      onOpenInSplit(tab);
      onCloseMobile?.();
      return;
    }
    navigate(tab);
  };

  return (
    <>
      {mobileOpen && <div className="sidebar-backdrop" onClick={onCloseMobile} aria-hidden="true" />}
      <aside
        className={`synapse-sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}
        aria-label="Sidebar navigation"
      >
        <div className="sidebar-brand-row">
          {(!collapsed || mobileOpen) && (
            <button type="button" className="iris-brand" aria-label="Iris chat" onClick={() => selectTab("home")}>
              <span className="iris-mark" aria-hidden="true" />
              Iris
            </button>
          )}
          {onCloseMobile && (
            <button type="button" className="sidebar-mobile-close icon-control" ref={closeButton} onClick={onCloseMobile} aria-label="Close navigation menu">
              <X size={17} />
            </button>
          )}
          <button
            type="button"
            className="sidebar-collapse icon-control"
            onClick={onToggleCollapse}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>
        <button
          type="button"
          className="sidebar-capture"
          onClick={() => {
            setPagesOpen(false);
            onNewChat();
            onCloseMobile?.();
          }}
          title="New chat (⌘N)"
          aria-label="New chat"
          disabled={chatBusy}
        >
          <Plus size={17} />
          {!collapsed && <span>New chat</span>}
        </button>
        <nav className="sidebar-nav" aria-label="Main navigation">
          <button type="button" aria-current={inChat ? "page" : undefined} onClick={event => selectTab("home", event.metaKey || event.altKey)} title="Chat (⌘/Alt+Click to split)">
            <MessageCircle size={17} strokeWidth={1.65} />
            {!collapsed && <span>Chat</span>}
          </button>
          {shortcuts.map(({ id, label, Icon }) => (
            <button key={id} type="button" title={`${label}${id === "habits" && habitsDue ? `, ${habitsDone} of ${habitsDue} done today` : ""} (⌘/Alt+Click to split)`} aria-label={label}
              aria-current={activeShortcut === id ? "page" : undefined}
              onPointerEnter={event => { if (event.pointerType === "mouse") onPrefetchPage?.(id); }}
              onFocus={() => onPrefetchPage?.(id)} onClick={event => selectTab(id, event.metaKey || event.altKey)}>
              <Icon size={17} strokeWidth={1.65} />
              {!collapsed && <span>{label}</span>}
              {!collapsed && id === "habits" && habitsDone < habitsDue && <small aria-hidden="true">{habitsDone}/{habitsDue}</small>}
            </button>
          ))}
          <button
            type="button"
            className="sidebar-pages-toggle"
            data-active={onPages}
            onClick={() => setPagesOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={pagesOpen}
            aria-label="Browse pages"
            title="Browse pages"
          >
            <Layers size={17} strokeWidth={1.65} />
            {!collapsed && <><span>Pages</span><ChevronRight size={14} /></>}
          </button>
        </nav>
        {!collapsed && history}
        <div className="sidebar-bottom">
          <button
            type="button"
            className="sidebar-settings"
            aria-current={activeTab === "settings" ? "page" : undefined}
            onClick={() => {
              onCloseMobile?.();
              if (onOpenSettings) onOpenSettings();
              else selectTab("settings");
            }}
            title="Settings"
          >
            <Settings2 size={17} strokeWidth={1.65} />
            {!collapsed && <span>Settings</span>}
          </button>
        </div>
      </aside>
      {pagesOpen && <PageBrowser activeTab={activeTab} workspaces={workspaces}
        onSelect={navigate} onOpenInSplit={onOpenInSplit} onPrefetch={onPrefetchPage} onClose={closePages} />}
    </>
  );
});
