import { AppWindow, FileCode2, FileText, Presentation, Table2, type LucideIcon } from "lucide-react";
import type { StudioFileKind } from "../../types";

export const KIND_ICONS: Record<StudioFileKind, LucideIcon> = { document: FileText, sheet: Table2, slides: Presentation, page: AppWindow, code: FileCode2 };
export function KindIcon({ kind, size = 16 }: { kind: StudioFileKind; size?: number }) {
  const Icon = KIND_ICONS[kind];
  return <span className={`studio-kind is-${kind}`} aria-hidden="true"><Icon size={size} strokeWidth={1.75} /></span>;
}
/** "Just now", "12 min ago", "Tuesday", "Mar 4" */
export function when(iso: string, now = Date.now()): string {
  const at = new Date(iso), minutes = Math.round((now - at.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60 && at.getDate() === new Date(now).getDate()) return at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (minutes < 6 * 24 * 60) return at.toLocaleDateString([], { weekday: "long" });
  return at.toLocaleDateString([], { month: "short", day: "numeric", ...(at.getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}
