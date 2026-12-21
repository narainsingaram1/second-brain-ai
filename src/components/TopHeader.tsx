import React from "react";
import { Moon, Sun, Bell, Menu, AudioLines, Plus, SquarePen, PanelLeft, Columns2 } from "lucide-react";
import { AuthSession } from "../types";
interface TopHeaderProps {
  onOpenVoice: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  session?: AuthSession;
  onOpenAuth: () => void;
  onOpenNotifications: () => void;
  activeTab: string;
  pageTitle?: string;
  onOpenMobileNav?: () => void;
  /** Phone layout: navigation lives in the tab bar, so the header keeps only the page's own actions. */
  phone?: boolean;
  /** Phone layout: the page has scrolled past its large title, which the bar then shows in small type. */
  scrolled?: boolean;
  onNewChat?: () => void;
  onAdd?: () => void;
  splitEnabled?: boolean;
  onToggleSplit?: () => void;
}
const titles: Record<string, string> = {
  tasks: "Tasks",
  events: "Events",
  routines: "Routines",
  knowledge: "Notes",
  habits: "Habits",
  journal: "Journal",
  settings: "Settings",
};
export const TopHeader = React.memo(function TopHeader({
  onOpenVoice,
  theme,
  onToggleTheme,
  session,
  onOpenAuth,
  onOpenNotifications,
  activeTab,
  pageTitle,
  onOpenMobileNav,
  phone = false,
  scrolled = false,
  onNewChat,
  onAdd,
  splitEnabled = false,
  onToggleSplit,
}: TopHeaderProps) {
  const inChat = activeTab === "home" || activeTab === "copilot";
  const title = pageTitle || titles[activeTab];
  const user = session?.currentUser;
  const name = user?.name || user?.email?.split("@")[0] || "Guest";
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
  if (phone) {
    return (
      <header className={`synapse-header is-phone-header${inChat ? " is-chat-header" : " is-page-header"}${scrolled ? " is-scrolled" : ""}`}>
        <div className="phone-header-side">
          {inChat && onOpenMobileNav && (
            <button type="button" className="phone-header-btn" onClick={onOpenMobileNav} aria-label="Chat history">
              <PanelLeft size={22} strokeWidth={1.8} />
            </button>
          )}
        </div>
        <div className="phone-header-title" aria-hidden={!inChat && !scrolled}>
          {title && (inChat ? <h1>{title}</h1> : <strong>{title}</strong>)}
        </div>
        <div className="phone-header-side is-end">
          {inChat ? (
            <>
              <button type="button" className="phone-header-btn" onClick={onOpenVoice} aria-label="Talk to Iris">
                <AudioLines size={21} strokeWidth={1.8} />
              </button>
              {onNewChat && (
                <button type="button" className="phone-header-btn" onClick={onNewChat} aria-label="New chat">
                  <SquarePen size={21} strokeWidth={1.8} />
                </button>
              )}
            </>
          ) : onAdd && (
            <button type="button" className="phone-header-btn is-add" onClick={onAdd} aria-label="Add">
              <Plus size={24} strokeWidth={2} />
            </button>
          )}
        </div>
      </header>
    );
  }
  return (
    <header className={`synapse-header${inChat ? "" : " is-page-header"}`}>
      {onOpenMobileNav && (
        <button
          type="button"
          className="icon-control header-menu-btn"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          title="Menu"
        >
          <Menu size={18} strokeWidth={1.75} />
        </button>
      )}
      {title && (
        <div className="header-location" title={title}>
          {inChat ? <h1>{title}</h1> : <strong>{title}</strong>}
        </div>
      )}
      <div className="header-actions" role="group" aria-label="Workspace controls">
        <button
          type="button"
          className="workspace-search"
          onClick={onOpenVoice}
          aria-label="Talk to Iris"
          aria-keyshortcuts="Meta+K Control+K"
          title="Talk to Iris (⌘K / Ctrl+K)"
        >
          <AudioLines size={16} strokeWidth={1.7} aria-hidden="true" />
          <span>Voice</span>
        </button>
        {onToggleSplit && (
          <button
            type="button"
            className={`icon-control split-toggle-btn${splitEnabled ? " is-active" : ""}`}
            onClick={onToggleSplit}
            aria-label={splitEnabled ? "Close split screen" : "Open split screen"}
            aria-pressed={splitEnabled}
            aria-keyshortcuts="Meta+Backslash Control+Backslash"
            title={splitEnabled ? "Close split screen (⌘\\)" : "Split screen (⌘\\)"}
          >
            <Columns2 size={16} strokeWidth={1.65} />
          </button>
        )}
        <button
          type="button"
          className="icon-control"
          onClick={onToggleTheme}
          aria-label={
            theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
          }
          title={
            theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
          }
        >
          {theme === "dark" ? <Sun size={17} strokeWidth={1.5} /> : <Moon size={17} strokeWidth={1.5} />}
        </button>
        <button
          type="button"
          className="icon-control"
          onClick={onOpenNotifications}
          aria-label="Activity history"
          title="Activity history"
        >
          <Bell size={17} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          className="account-avatar-btn"
          onClick={onOpenAuth}
          aria-label="Account settings"
          title="Account settings"
        >
          <span>{initials}</span>
        </button>
      </div>
    </header>
  );
});
