import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Layers, MessageCircle, PanelLeftClose, PanelLeftOpen, Plus, Settings2, X } from "lucide-react";
import type { Workspace } from "../types";
import { PageBrowser } from "./PageBrowser";

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSettings?: () => void;
  onNewChat: () => void;
  chatBusy?: boolean;
  history?: ReactNode;
  workspaces?: Workspace[];
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export function Sidebar({
  activeTab, setActiveTab, collapsed, onToggleCollapse, onOpenSettings, onNewChat,
  chatBusy = false, history, workspaces = [], mobileOpen = false, onCloseMobile,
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
  const onPages = !inChat && activeTab !== "settings";
  const selectTab = (tab: string) => {
    setPagesOpen(false);
    setActiveTab(tab);
    onCloseMobile?.();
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
          <button type="button" aria-current={inChat ? "page" : undefined} onClick={() => selectTab("home")} title="Chat">
            <MessageCircle size={17} strokeWidth={1.65} />
            {!collapsed && <span>Chat</span>}
          </button>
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
        onSelect={selectTab} onClose={() => setPagesOpen(false)} />}
    </>
  );
}
