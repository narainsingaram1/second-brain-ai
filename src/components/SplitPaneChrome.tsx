import React from "react";
import {
  ArrowLeftRight,
  ArrowUpDown,
  BookOpen,
  Briefcase,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileText,
  Flame,
  FolderOpen,
  GraduationCap,
  HeartPulse,
  Maximize2,
  MessageCircle,
  Repeat,
  Rows2,
  Settings2,
  X,
} from "lucide-react";
import type { BrainState } from "../types";
import { getPaneLabel, isChatTabId, type PaneTarget, type SplitOrientation } from "../utils/splitScreen";

interface SplitPaneBarProps {
  paneIndex: 0 | 1;
  target: PaneTarget;
  state: BrainState;
  focused: boolean;
  orientation: SplitOrientation;
  onFocus: () => void;
  onOpenPicker: () => void;
  onSwap: () => void;
  onToggleOrientation: () => void;
  onMaximize: () => void;
  onClose: () => void;
}

function PaneIcon({ target, state }: { target: PaneTarget; state: BrainState }) {
  if (isChatTabId(target.tab)) return <MessageCircle size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "tasks") return <CheckSquare size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "events") return <CalendarDays size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "routines") return <Repeat size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "knowledge") return <FileText size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "habits") return <Flame size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "journal") return <BookOpen size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab === "settings") return <Settings2 size={13} strokeWidth={1.75} aria-hidden="true" />;
  if (target.tab.startsWith("workspace:")) {
    const ws = state.workspaces?.find(w => w.id === target.tab.slice(10));
    if (ws?.template === "career") return <Briefcase size={13} strokeWidth={1.75} aria-hidden="true" />;
    if (ws?.template === "academic") return <GraduationCap size={13} strokeWidth={1.75} aria-hidden="true" />;
    if (ws?.template === "health") return <HeartPulse size={13} strokeWidth={1.75} aria-hidden="true" />;
  }
  return <FolderOpen size={13} strokeWidth={1.75} aria-hidden="true" />;
}

export const SplitPaneBar = React.memo(function SplitPaneBar({
  paneIndex,
  target,
  state,
  focused,
  orientation,
  onFocus,
  onOpenPicker,
  onSwap,
  onToggleOrientation,
  onMaximize,
  onClose,
}: SplitPaneBarProps) {
  const label = getPaneLabel(target, state);
  const fullLabel = label.secondary ? `${label.secondary} › ${label.primary}` : label.primary;

  return (
    <div
      className="split-pane-bar"
      onMouseDown={onFocus}
      role="toolbar"
      aria-label={`${paneIndex === 0 ? "Primary" : "Secondary"} pane controls`}
    >
      <button
        type="button"
        className="split-pane-picker-btn"
        onClick={onOpenPicker}
        title={`Switch pane (${fullLabel})`}
        aria-label={`Change pane view. Currently ${fullLabel}`}
        aria-haspopup="dialog"
      >
        <PaneIcon target={target} state={state} />
        {label.secondary && (
          <>
            <span className="split-pane-crumb-parent">{label.secondary}</span>
            <ChevronRight size={11} className="split-pane-crumb-sep" aria-hidden="true" />
          </>
        )}
        <span className="split-pane-crumb-current">{label.primary}</span>
        <ChevronDown size={12} className="split-pane-caret" aria-hidden="true" />
      </button>

      <div className="split-pane-actions">
        {paneIndex === 1 && (
          <>
            <button
              type="button"
              className="split-pane-action"
              onClick={onSwap}
              title={orientation === "horizontal" ? "Swap left & right panes" : "Swap top & bottom panes"}
              aria-label="Swap panes"
            >
              {orientation === "horizontal" ? <ArrowLeftRight size={13} /> : <ArrowUpDown size={13} />}
            </button>
            <button
              type="button"
              className="split-pane-action"
              onClick={onToggleOrientation}
              title={orientation === "horizontal" ? "Stack panes top & bottom (⌘⇧\\)" : "Place panes side by side (⌘⇧\\)"}
              aria-label={orientation === "horizontal" ? "Stack vertically" : "Split side by side"}
            >
              {orientation === "horizontal" ? <Rows2 size={13} /> : <Columns2 size={13} />}
            </button>
          </>
        )}
        <button
          type="button"
          className="split-pane-action"
          onClick={onMaximize}
          title={focused ? "Expand this pane to full screen" : "Focus and expand this pane"}
          aria-label={`Expand ${label.primary} to full screen`}
        >
          <Maximize2 size={12} />
        </button>
        <button
          type="button"
          className="split-pane-action"
          onClick={onClose}
          title="Close this pane"
          aria-label={`Close ${label.primary} pane`}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
});

export function ChatElsewhereCard({ onMoveHere, onPickOther }: { onMoveHere: () => void; onPickOther: () => void }) {
  return (
    <div className="split-chat-elsewhere">
      <div className="split-chat-elsewhere-card">
        <MessageCircle size={20} strokeWidth={1.6} aria-hidden="true" />
        <h3>Chat is open in the other pane</h3>
        <p>Iris runs one live conversation across your screen at a time.</p>
        <div className="split-chat-elsewhere-actions">
          <button type="button" className="ws-button ws-primary" onClick={onMoveHere}>Move Chat here</button>
          <button type="button" className="ws-button ws-secondary" onClick={onPickOther}>Pick a page</button>
        </div>
      </div>
    </div>
  );
}
