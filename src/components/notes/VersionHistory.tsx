import { useEffect, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { readVersions, type NoteVersion } from "../../services/localHistory";
import { hideNoteImages } from "../../utils/noteImages";
import { DialogBackdrop } from "../workspace/DialogBackdrop";
import "../../capture.css";

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
const label = (v: NoteVersion) => new Date(Number(v.key.slice(v.key.lastIndexOf("|") + 1))).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** Earlier versions of one note. Restoring one keeps the current words as a version too. */
export default function VersionHistory({ user, noteId, current, onRestore, onClose }: { user: string; noteId: string; current: string; onRestore: (version: NoteVersion) => void; onClose: () => void }) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [picked, setPicked] = useState("");
  useEffect(() => { let live = true; readVersions(user, noteId).catch(() => []).then((list) => { if (live) { setVersions(list); setPicked(list[0]?.key || ""); } }); return () => { live = false; }; }, [user, noteId]);
  const version = versions?.find((v) => v.key === picked), now = wordCount(current);
  return <DialogBackdrop label="Version history" onClose={onClose} className="ws-overlay learn-overlay">
    <div className="ws-dialog version-dialog">
      <div className="ws-dialog-heading"><div><h2>Version history</h2><p>Kept on this device for 60 days, as the note was before each round of edits.</p></div>
        <button className="ws-icon-button" type="button" aria-label="Close" onClick={onClose}><X size={19} /></button></div>
      {versions && !versions.length ? <div className="ws-form-body"><p>No earlier versions yet. One is saved each time you come back and change this note.</p></div> : <div className="version-panes">
        <ul>{versions?.map((v) => { const diff = wordCount(v.content) - now; return <li key={v.key}><button type="button" aria-pressed={v.key === picked} onClick={() => setPicked(v.key)}><strong>Before {label(v)}</strong><small>{diff === 0 ? "Same length as now" : `${Math.abs(diff).toLocaleString()} ${Math.abs(diff) === 1 ? "word" : "words"} ${diff > 0 ? "more" : "fewer"} than now`}</small></button></li>; })}</ul>
        <div className="version-text" tabIndex={0} aria-label="The note at that time">{version && <><h3>{version.title}</h3><pre>{hideNoteImages(version.content)}</pre></>}</div>
      </div>}
      <div className="ws-dialog-actions"><button type="button" className="ws-button ws-secondary" onClick={onClose}>Close</button>
        <button type="button" className="ws-button ws-primary" disabled={!version || version.content === current} onClick={() => version && onRestore(version)}><RotateCcw size={14} />Restore this version</button></div>
    </div>
  </DialogBackdrop>;
}
