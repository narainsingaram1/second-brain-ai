import type { AppliedAction, BrainState } from "../../types";
import { FILE_KIND_LABELS, fileSummary } from "../../utils/studioFiles";
import { navigateToRecord } from "../../utils/recordNavigation";
import { KindIcon } from "./fileKinds";
import "../../studio.css";

/** A file Iris made or changed, in the reply that did it. Opens it beside the chat. */
export function FileCard({ action, state }: { action: AppliedAction; state?: BrainState | null }) {
  const file = state?.studioFiles?.find(f => f.id === action.id), made = action.action === "create_file";
  if (!file) return <div className="studio-card is-gone"><KindIcon kind="document" /><span className="studio-card-text"><strong>{action.title}</strong><span>{action.remove ? "Deleted. It is in Recently deleted for 30 days." : "This file was deleted."}</span></span></div>;
  return <button type="button" className="studio-card" onClick={() => navigateToRecord("file", file.id, file.title, state)}>
    <KindIcon kind={file.kind} size={18} />
    <span className="studio-card-text"><strong>{file.title}</strong><span>{FILE_KIND_LABELS[file.kind]}, {fileSummary(file)}{made ? "" : ". Changed"}</span></span>
    <span className="studio-card-open">Open</span>
  </button>;
}
