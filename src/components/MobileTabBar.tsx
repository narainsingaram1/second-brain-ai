import React, { useEffect, useRef, useState } from "react";
import {
  Activity, BookOpen, Briefcase, CalendarDays, CheckSquare, ChevronRight, FileText, Flame, FolderOpen,
  GraduationCap, HeartPulse, Moon, MoreHorizontal, Repeat, Settings2, Shapes, Sun, UserRound, type LucideIcon, ChartSpline } from "lucide-react";
import type { Workspace } from "../types";
import { haptic } from "../utils/haptics";

/** The Iris mark as a tab icon: a ring that fills in when Chat is the current tab. */
const IrisTabIcon = ({ active }: { active: boolean }) => (
  <svg width="25" height="25" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8.6" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" />
    <circle cx="9.4" cy="11" r="1.15" fill={active ? "var(--mtab-bg-solid)" : "currentColor"} />
    <circle cx="14.6" cy="11" r="1.15" fill={active ? "var(--mtab-bg-solid)" : "currentColor"} />
    <path d="M9.2 14.2c1.6 1.4 4 1.4 5.6 0" fill="none" stroke={active ? "var(--mtab-bg-solid)" : "currentColor"} strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const tabs: { id: string; label: string; Icon?: LucideIcon }[] = [
  { id: "home", label: "Iris" },
  { id: "tasks", label: "Tasks", Icon: CheckSquare },
  { id: "knowledge", label: "Notes", Icon: FileText },
  { id: "habits", label: "Habits", Icon: Flame },
  { id: "more", label: "More", Icon: MoreHorizontal },
];

const morePages: { id: string; label: string; Icon: LucideIcon; tint: string }[] = [
  { id: "files", label: "Files", Icon: Shapes, tint: "#0a84ff" },
  { id: "patterns", label: "Patterns", Icon: ChartSpline, tint: "#64748b" },
  { id: "events", label: "Events", Icon: CalendarDays, tint: "#ff453a" },
  { id: "routines", label: "Routines", Icon: Repeat, tint: "#30d158" },
  { id: "journal", label: "Journal", Icon: BookOpen, tint: "#ff9f0a" },
];

const workspaceIcons: Record<string, LucideIcon> = { career: Briefcase, academic: GraduationCap, health: HeartPulse, blank: FolderOpen };

interface Props {
  activeTab: string;
  onSelect: (tab: string) => void;
  onPrefetch?: (tab: string) => void;
  workspaces: Workspace[];
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenActivity: () => void;
  onOpenSettings: () => void;
  onOpenAccount: () => void;
}

export const tabForPage = (tab: string) => {
  if (tab === "home" || tab === "copilot") return "home";
  if (tab === "tasks" || tab === "knowledge" || tab === "habits") return tab;
  return "more";
};

export const MobileTabBar = React.memo(function MobileTabBar({
  activeTab, onSelect, onPrefetch, workspaces, theme, onToggleTheme, onOpenActivity, onOpenSettings, onOpenAccount,
}: Props) {
  const [moreOpen, setMoreOpen] = useState(false);
  const current = tabForPage(activeTab);

  const pick = (id: string) => {
    haptic();
    if (id === "more") { setMoreOpen(true); return; }
    if (id === activeTab) {
      // Tapping the current tab scrolls its page back to the top, as on iOS.
      document.getElementById("main-content")?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    onSelect(id);
  };

  return (
    <>
      <nav className="mobile-tabbar" aria-label="Main navigation">
        {tabs.map(({ id, label, Icon }) => {
          const active = current === id;
          return (
            <button key={id} type="button" className="mobile-tab" aria-current={active ? "page" : undefined}
              aria-haspopup={id === "more" ? "dialog" : undefined}
              onTouchStart={() => onPrefetch?.(id)} onClick={() => pick(id)}>
              {Icon ? <Icon size={24} strokeWidth={active ? 2.1 : 1.7} aria-hidden="true" /> : <IrisTabIcon active={active} />}
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      {moreOpen && (
        <MoreSheet
          activeTab={activeTab}
          workspaces={workspaces}
          theme={theme}
          onClose={() => setMoreOpen(false)}
          onSelect={tab => { setMoreOpen(false); onSelect(tab); }}
          onToggleTheme={onToggleTheme}
          onAction={action => { setMoreOpen(false); action(); }}
          actions={{ onOpenActivity, onOpenSettings, onOpenAccount }}
        />
      )}
    </>
  );
});

function MoreSheet({ activeTab, workspaces, theme, onClose, onSelect, onToggleTheme, onAction, actions }: {
  activeTab: string;
  workspaces: Workspace[];
  theme: "light" | "dark";
  onClose: () => void;
  onSelect: (tab: string) => void;
  onToggleTheme: () => void;
  onAction: (action: () => void) => void;
  actions: { onOpenActivity: () => void; onOpenSettings: () => void; onOpenAccount: () => void };
}) {
  const sheet = useDragToClose(onClose);
  const row = (key: string, label: string, Icon: LucideIcon, tint: string, onClick: () => void, current = false, trailing?: React.ReactNode) => (
    <button key={key} type="button" className="msheet-row" aria-current={current ? "page" : undefined} onClick={() => { haptic(); onClick(); }}>
      <span className="msheet-icon" style={{ background: tint }}><Icon size={16} strokeWidth={2} aria-hidden="true" /></span>
      <span className="msheet-label">{label}</span>
      {trailing ?? <ChevronRight size={16} className="msheet-chevron" aria-hidden="true" />}
    </button>
  );

  return (
    <div className={`msheet-backdrop${sheet.closing ? " is-closing" : ""}`} onClick={sheet.close} role="presentation">
      <div ref={sheet.ref} className={`msheet${sheet.closing ? " is-closing" : ""}`} role="dialog" aria-modal="true" aria-label="More"
        onClick={event => event.stopPropagation()} {...sheet.handlers}>
        <div className="msheet-grabber" aria-hidden="true" />
        <div className="msheet-header">
          <h2>More</h2>
          <button type="button" className="msheet-done" onClick={sheet.close}>Done</button>
        </div>
        <div className="msheet-scroll">
          <div className="msheet-group">
            {morePages.map(page => row(page.id, page.label, page.Icon, page.tint, () => onSelect(page.id), activeTab === page.id))}
          </div>
          <p className="msheet-caption">Workspaces</p>
          <div className="msheet-group">
            {workspaces.map(workspace => {
              const Icon = workspaceIcons[workspace.template] || FolderOpen;
              const tab = `workspace:${workspace.id}`;
              return row(workspace.id, workspace.name, Icon, workspaceTint(workspace.color), () => onSelect(tab), activeTab === tab);
            })}
            {row("workspaces", "All workspaces", FolderOpen, "#8e8e93", () => onSelect("workspaces"), activeTab === "workspaces")}
          </div>
          <div className="msheet-group">
            {row("activity", "Activity", Activity, "#5e5ce6", () => onAction(actions.onOpenActivity))}
            {row("theme", theme === "dark" ? "Dark appearance" : "Light appearance", theme === "dark" ? Moon : Sun, "#64d2ff", onToggleTheme, false,
              <span className={`msheet-switch${theme === "dark" ? " is-on" : ""}`} aria-hidden="true"><span /></span>)}
            {row("settings", "Settings", Settings2, "#8e8e93", () => onAction(actions.onOpenSettings), activeTab === "settings")}
            {row("account", "Account", UserRound, "#0a84ff", () => onAction(actions.onOpenAccount))}
          </div>
        </div>
      </div>
    </div>
  );
}

const tints: Record<string, string> = {
  slate: "#8e8e93", gray: "#8e8e93", red: "#ff453a", rose: "#ff375f", orange: "#ff9f0a", amber: "#ff9f0a", yellow: "#ffd60a",
  green: "#30d158", emerald: "#30d158", teal: "#40c8e0", cyan: "#64d2ff", sky: "#64d2ff", blue: "#0a84ff", indigo: "#5e5ce6",
  violet: "#bf5af2", purple: "#bf5af2", pink: "#ff375f",
};
const workspaceTint = (color?: string) => (color && (tints[color] || (color.startsWith("#") ? color : undefined))) || "#5e5ce6";

/** A bottom sheet that closes on a downward drag from its top, or on Escape, with a slide-out animation. */
export function useDragToClose(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const drag = useRef<{ y: number; dy: number; at: number } | null>(null);
  const done = useRef(onClose);
  done.current = onClose;

  const close = () => {
    if (closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { done.current(); return; }
    setClosing(true);
    window.setTimeout(() => done.current(), 220);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handlers = {
    onTouchStart: (event: React.TouchEvent) => {
      const scroller = (event.target as HTMLElement).closest(".msheet-scroll");
      // Drags inside the list scroll it; they only move the sheet once the list is at its top.
      if (scroller && scroller.scrollTop > 0) return;
      drag.current = { y: event.touches[0].clientY, dy: 0, at: Date.now() };
    },
    onTouchMove: (event: React.TouchEvent) => {
      if (!drag.current || !ref.current) return;
      const dy = Math.max(0, event.touches[0].clientY - drag.current.y);
      drag.current.dy = dy;
      ref.current.style.transition = "none";
      ref.current.style.transform = `translateY(${dy}px)`;
    },
    onTouchEnd: () => {
      const state = drag.current;
      drag.current = null;
      const el = ref.current;
      if (!state || !el) return;
      el.style.transition = "";
      const velocity = state.dy / Math.max(1, Date.now() - state.at);
      if (state.dy > 120 || (state.dy > 40 && velocity > 0.6)) {
        el.style.transform = "";
        close();
      } else {
        el.style.transform = "";
      }
    },
  };

  return { ref, closing, close, handlers };
}
