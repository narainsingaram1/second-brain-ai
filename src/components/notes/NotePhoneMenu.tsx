import { useState } from "react";
import { AlignLeft, CheckSquare, ChevronDown, Code, Copy, Download, Folder, GraduationCap, Mic, Network, PenLine, Pin, Plus, Sigma, Sparkles, Star, Tag, Target, Trash2, Type, WandSparkles } from "lucide-react";
import { haptic } from "../../utils/haptics";
import { PhoneSheet, SheetRow, SheetSelect } from "../PhoneSheet";

interface Props {
  onClose: () => void;
  pinned: boolean; onPin: () => void;
  favorite: boolean; onFavorite: () => void;
  folderId: string | null; folders: { id: string; label: string }[]; onFolder: (id: string | null) => void;
  newTag: string; onNewTag: (tag: string) => void; onAddTag: () => void;
  recording: boolean; onRecord: () => void;
  learnCount: number; learnDisabled: boolean; onLearn: () => void; onPractice: () => void;
  related: boolean; relatedCount: number; onRelated: () => void;
  aiBusy: boolean; onAI: (action: "summarize" | "tasks" | "polish" | "expand") => void;
  autocomplete: boolean; autocompleteReady: boolean; onAutocomplete: () => void;
  textSize: number; onTextSize: (size: number) => void;
  markdown: boolean; onMarkdown: () => void;
  onCopy: () => void; onExport: () => void;
  onConvertMath: (style: "dollar" | "latex") => void; onCopyMath: (style: "dollar" | "latex") => void;
  onDelete: () => void;
}

/** Everything the desktop note toolbar offers, in one sheet, so the note itself stays clear. */
export function NotePhoneMenu(p: Props) {
  const [math, setMath] = useState(false);
  const then = (action: () => void) => () => { haptic(); p.onClose(); action(); };
  return (
    <PhoneSheet title="Note options" onClose={p.onClose}>
      <div className="msheet-group">
        <SheetRow icon={Pin} label="Pin to top" on={p.pinned} onClick={p.onPin} />
        <SheetRow icon={Star} label="Favorite" on={p.favorite} onClick={p.onFavorite} />
        <SheetSelect icon={Folder} label="Folder" value={p.folderId || ""} options={[{ id: "", label: "No folder" }, ...p.folders]} onChange={id => p.onFolder(id || null)} />
        <form className="msheet-row is-plain" onSubmit={event => { event.preventDefault(); p.onAddTag(); }}>
          <Tag size={20} strokeWidth={1.8} />
          <input type="text" aria-label="Add tag" placeholder="Add tag" enterKeyHint="done" autoCapitalize="none" value={p.newTag} onChange={event => p.onNewTag(event.target.value)} />
          {p.newTag.trim() && <button type="submit" className="msheet-add" aria-label="Save tag"><Plus size={20} /></button>}
        </form>
      </div>
      <div className="msheet-group">
        <SheetRow icon={Mic} label={p.recording ? "Show recording" : "Record a lecture"} onClick={then(p.onRecord)} />
        <SheetRow icon={GraduationCap} label="Learn this note" detail={p.learnCount || undefined} disabled={p.learnDisabled} onClick={then(p.onLearn)} />
        <SheetRow icon={Target} label="Practice this note" disabled={p.learnDisabled} onClick={then(p.onPractice)} />
        <SheetRow icon={Network} label={p.related ? "Hide related notes" : "Show related notes"} detail={p.relatedCount || undefined} onClick={then(p.onRelated)} />
      </div>
      <p className="msheet-caption">Ask AI to</p>
      <div className="msheet-group">
        <SheetRow icon={AlignLeft} label="Summarize" disabled={p.aiBusy} onClick={then(() => p.onAI("summarize"))} />
        <SheetRow icon={CheckSquare} label="Pull out tasks" disabled={p.aiBusy} onClick={then(() => p.onAI("tasks"))} />
        <SheetRow icon={WandSparkles} label="Clean up grammar" disabled={p.aiBusy} onClick={then(() => p.onAI("polish"))} />
        <SheetRow icon={PenLine} label="Keep writing" disabled={p.aiBusy} onClick={then(() => p.onAI("expand"))} />
        <SheetRow icon={Sparkles} label="Autocomplete" on={p.autocomplete} disabled={!p.autocompleteReady && !p.autocomplete} onClick={p.onAutocomplete} />
      </div>
      <p className="msheet-note">{p.autocompleteReady ? "Autocomplete sends relevant excerpts to OpenRouter as you write." : "Autocomplete needs an OpenRouter key in Settings."}</p>
      <div className="msheet-group">
        <div className="msheet-row is-plain">
          <Type size={20} strokeWidth={1.8} />
          <span className="msheet-label">Text size</span>
          <span className="msheet-sizes" role="group" aria-label="Note text size">
            {[16, 18, 20, 22].map(size => <button key={size} type="button" aria-pressed={p.textSize === size} onClick={() => p.onTextSize(size)}>{size}</button>)}
          </span>
        </div>
        <SheetRow icon={Code} label="Edit as Markdown" on={p.markdown} onClick={then(p.onMarkdown)} />
        <SheetRow icon={Copy} label="Copy note" onClick={then(p.onCopy)} />
        <SheetRow icon={Download} label="Export as a file" onClick={then(p.onExport)} />
        <button type="button" className="msheet-row is-plain" aria-expanded={math} onClick={() => setMath(open => !open)}>
          <Sigma size={20} strokeWidth={1.8} /><span className="msheet-label">Math format</span><ChevronDown size={18} className="msheet-chevron" />
        </button>
        {math && <>
          <SheetRow icon={Sigma} label="Convert to $…$" onClick={then(() => p.onConvertMath("dollar"))} />
          <SheetRow icon={Sigma} label="Convert to \(…\)" onClick={then(() => p.onConvertMath("latex"))} />
          <SheetRow icon={Copy} label="Copy with $…$" onClick={then(() => p.onCopyMath("dollar"))} />
          <SheetRow icon={Copy} label="Copy with \(…\)" onClick={then(() => p.onCopyMath("latex"))} />
        </>}
      </div>
      <div className="msheet-group">
        <SheetRow icon={Trash2} label="Delete note" danger onClick={then(p.onDelete)} />
      </div>
    </PhoneSheet>
  );
}
