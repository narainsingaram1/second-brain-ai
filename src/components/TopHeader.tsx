import { Moon, Sun, Bell, Menu } from "lucide-react";
import { AuthSession } from "../types";
interface TopHeaderProps {
  onOpenGlobalSearch: () => void;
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
  home: "Home",
  tasks: "Tasks",
  events: "Events",
  routines: "Routines",
  knowledge: "Notes",
  habits: "Habits",
  journal: "Journal",
  copilot: "Ask Iris",
  settings: "Settings",
};
export function TopHeader({
  onOpenGlobalSearch,
  theme,
  onToggleTheme,
  session,
  onOpenAuth,
  onOpenNotifications,
  activeTab,
  pageTitle,
  onOpenMobileNav,
}: TopHeaderProps) {
  const user = session?.currentUser;
  const name = user?.name || user?.email?.split("@")[0] || "Guest";
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
  return (
    <header className="synapse-header">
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
      <div className="header-location">
        <strong>{pageTitle || titles[activeTab] || "Home"}</strong>
      </div>
      <button
        className="workspace-search"
        onClick={onOpenGlobalSearch}
        aria-label="Talk to Iris"
        title="Talk to Iris (⌘K)"
      >
        <span className="iris-mark" style={{ width: 16, height: 16 }} aria-hidden="true" />
        <span>Ask Iris</span>
        <kbd>⌘K</kbd>
      </button>
      <div className="header-actions">
        <button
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
          className="icon-control"
          onClick={onOpenNotifications}
          aria-label="Activity history"
          title="Activity history"
        >
          <Bell size={17} strokeWidth={1.5} />
        </button>
        <button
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
}
