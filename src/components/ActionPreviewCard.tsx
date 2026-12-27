import { useState } from "react";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Box,
  Briefcase,
  CalendarClock,
  CheckSquare,
  FileText,
  Flame,
  Folder,
  GraduationCap,
  type LucideIcon,
} from "lucide-react";
import type { AppliedAction, BrainState } from "../types";
import { FileCard } from "./studio/FileCard";
import { getRecordLocation, navigateToRecord } from "../utils/recordNavigation";

const TYPE_ICONS: Record<string, LucideIcon> = {
  task: CheckSquare,
  habit: Flame,
  journal: BookOpen,
  knowledge: FileText,
  tracker: Briefcase,
  event: CalendarClock,
  health: Activity,
  course: GraduationCap,
  deck: GraduationCap,
  quiz: GraduationCap,
  workspace: Box,
  folder: Folder,
  section: Folder,
};

type Verb = "created" | "updated" | "deleted" | "applied";
function actionVerb(action: AppliedAction): Verb {
  if (action.remove) return "deleted";
  if (action.action.startsWith("create_") || action.action.startsWith("log_")) return "created";
  if (/^(update|rename|set|record)_/.test(action.action)) return "updated";
  return "applied";
}
const VERB_LABEL: Record<Verb, string> = { created: "Created", updated: "Updated", deleted: "Deleted", applied: "Changed" };

/** "Status: in_progress → completed" → { field: "Status", value: "completed" }. */
function splitDetail(detail: string): { field: string; value: string } {
  const colon = detail.indexOf(":");
  if (colon < 0) return { field: "", value: detail };
  const field = detail.slice(0, colon).trim();
  const rest = detail.slice(colon + 1).trim();
  const arrow = rest.lastIndexOf("→");
  return { field, value: readableValue(arrow >= 0 ? rest.slice(arrow + 1).trim() : rest) };
}

const VALUE_WORDS: Record<string, string> = { completed: "Done", in_progress: "In progress", not_started: "To do", true: "Yes", false: "No" };
/** Stored values read as words: "in_progress" → "In progress", "high" → "High". */
function readableValue(value: string): string {
  const clean = value.replace(/^["']|["']$/g, "");
  if (VALUE_WORDS[clean]) return VALUE_WORDS[clean];
  if (/^[a-z]+(_[a-z]+)*$/.test(clean)) {
    const words = clean.replace(/_/g, " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return clean;
}

const SHOWN_DETAILS = 3;

/**
 * What the assistant changed, one row per record. Each row says where the record lives and opens it in
 * the app in one click; the app then offers a way straight back to the chat.
 */
export function ActionPreviewCard({ actions: all, state }: { actions: AppliedAction[]; state?: BrainState | null }) {
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  if (!all.length) return null;
  // A file gets a card of its own, one however many times it was changed in the turn.
  const files = [...new Map(all.filter(a => a.type === "file").map(a => [a.id, a])).values()].map(a => all.find(b => b.id === a.id && b.action === "create_file" && !a.remove) || a);
  const actions = all.filter(a => a.type !== "file");

  return <>
    {files.map(a => <FileCard key={a.id} action={a} state={state} />)}
    {actions.length > 0 && <ul className="action-list" aria-label="Changes made by assistant">
      {actions.map((action, index) => {
        const Icon = TYPE_ICONS[action.type] || FileText;
        const verb = actionVerb(action);
        const location = getRecordLocation(state, action.type, action.id);
        const details = (action.details || []).map(splitDetail).filter(d => d.value);
        const showAll = expanded.has(index);
        const shown = showAll ? details : details.slice(0, SHOWN_DETAILS);
        const body = <>
          <span className={`action-row-icon is-${verb}`} aria-hidden="true"><Icon size={15} /></span>
          <span className="action-row-text">
            <span className="action-row-title">
              <strong title={action.title}>{action.title}</strong>
              <span className={`action-row-verb is-${verb}`}>{VERB_LABEL[verb]}</span>
            </span>
            <span className="action-row-where">{verb === "deleted" ? "Undo from Activity history" : location.breadcrumb}</span>
          </span>
          {verb !== "deleted" && (
            <span className="action-row-open" aria-hidden="true">Open<ArrowUpRight size={13} /></span>
          )}
        </>;
        return (
          <li key={`${action.type}-${action.id}-${index}`} className="action-row">
            {verb === "deleted"
              ? <div className="action-row-main is-static">{body}</div>
              : <button type="button" className="action-row-main"
                  onClick={() => navigateToRecord(action.type, action.id, action.title, state)}
                  aria-label={`Open ${action.title} in ${location.breadcrumb}`} title={`Open in ${location.breadcrumb}`}>
                  {body}
                </button>}
            {shown.length > 0 && (
              <div className="action-row-changes">
                {shown.map((detail, i) => (
                  <span key={i} className="action-change">
                    {detail.field && <span className="action-change-field">{detail.field}</span>}
                    <span className="action-change-value">{detail.value}</span>
                  </span>
                ))}
                {details.length > SHOWN_DETAILS && (
                  <button type="button" className="action-change-more" onClick={() => setExpanded(previous => {
                    const next = new Set(previous);
                    if (next.has(index)) next.delete(index); else next.add(index);
                    return next;
                  })}>
                    {showAll ? "Show less" : `+${details.length - SHOWN_DETAILS} more`}
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>}
  </>;
}
