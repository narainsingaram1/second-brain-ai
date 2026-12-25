import { FolderInput, Link2, X } from "lucide-react";
import type { BrainState, NoteFiling } from "../../types";
import { folderExists, folderLabel } from "../../utils/noteFiling";
import { navigateToRecord } from "../../utils/recordNavigation";
import "../../capture.css";

const LEAD = { related: "Related to", extends: "Builds on", contradicts: "Disagrees with", repeats: "Repeats" } as const;

/** Under a note's title: where it could go, and the notes it bears on. */
export function FilingStrip({ state, filing, unfiled, linked, onApply, onNewFolder, onLink, onDismiss }: {
  state: BrainState; filing: NoteFiling; unfiled: boolean; linked: boolean;
  onApply: () => void; onNewFolder: (name: string) => void; onLink: () => void; onDismiss: () => void;
}) {
  const related = filing.related.flatMap((r) => { const note = state.knowledgeItems.find((n) => n.id === r.id); return note ? [{ ...r, title: note.title || note.subject }] : []; });
  const waiting = filing.status === "suggested", folder = waiting && unfiled && folderExists(state, filing.folderId) ? folderLabel(state, filing.folderId!) : "";
  const place = folder || (waiting && filing.tags.length > 0), fresh = waiting && unfiled && !folder && filing.newFolder;
  if (filing.status === "dismissed" || (!place && !fresh && !related.length)) return null;
  return <aside className="filing-strip" aria-label="Where this note fits">
    {place && <p><FolderInput size={14} aria-hidden="true" /><span>{folder ? <>Looks like it belongs in <strong>{folder}</strong></> : "Suggested tags"}{filing.tags.length > 0 && ` ${filing.tags.map((t) => `#${t}`).join(" ")}`}</span><button type="button" onClick={onApply}>{folder ? "File it" : "Add tags"}</button></p>}
    {fresh && <p><FolderInput size={14} aria-hidden="true" /><span>This and a few other notes could use a folder: <strong>{fresh}</strong></span><button type="button" onClick={() => onNewFolder(fresh)}>Create it</button></p>}
    {related.map((r) => <p key={r.id} className={`is-${r.kind}`}><Link2 size={14} aria-hidden="true" /><span>{LEAD[r.kind]} <button type="button" onClick={() => navigateToRecord("knowledge", r.id, r.title)}>{r.title}</button><small>{r.why}</small></span></p>)}
    <div>{related.length > 0 && !linked && <button type="button" onClick={onLink}>Add {related.length === 1 ? "this link" : "these links"} to the note</button>}
      <button type="button" className="filing-close" aria-label="Hide" onClick={onDismiss}><X size={14} /></button></div>
  </aside>;
}
