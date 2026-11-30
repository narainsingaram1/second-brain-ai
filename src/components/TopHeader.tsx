import React from "react";
import { Moon, Sun, Bell, Menu, AudioLines } from "lucide-react";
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
