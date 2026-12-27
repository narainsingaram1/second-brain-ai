import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import type { BrainState } from "../../types";
import { useLiveReply, type LiveReplies } from "../../hooks/useLiveReply";
import { closeStudioFile, setClosedWhileWriting, useStudioFile } from "../../utils/studioPanel";
import { StudioCanvas } from "./StudioCanvas";

const WIDTH_KEY = "synapse.studioWidth", MIN = 32, MAX = 74;
const savedWidth = () => { try { const n = Number(localStorage.getItem(WIDTH_KEY)); return n >= MIN && n <= MAX ? n : 56; } catch { return 56; } };

/** The file beside the chat: the one that is open, or the one being written. Has its own subscription, so typing out a file never redraws the chat. */
export function StudioDock({ state, liveReplies, openId, onChange, onAsk, onSend }: { state?: BrainState | null; liveReplies: LiveReplies; openId?: string; onChange?: (update: (state: BrainState) => BrainState) => void; onAsk: (text: string) => void; onSend: (text: string) => void }) {
  const id = useStudioFile(), draft = useLiveReply(liveReplies, openId).file ?? null, file = id ? state?.studioFiles?.find(f => f.id === id) : undefined;
  const [width, setWidth] = useState(savedWidth), [full, setFull] = useState(false), [narrow, setNarrow] = useState(false), [dismissed, setDismissed] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null), live = draft && draft.id !== dismissed ? draft : null, open = !!(live || file);
  // A file belongs to the conversation it was opened in.
  const chat = useRef(openId);
  useEffect(() => { if (chat.current && chat.current !== openId) closeStudioFile(); chat.current = openId; }, [openId]);
  useEffect(() => { if (!open) setFull(false); }, [open]);
  useEffect(() => { if (draft?.id) setClosedWhileWriting(false); }, [draft?.id]);
  useEffect(() => {
    const parent = root.current?.parentElement;
    if (!open || !parent) return;
    const measure = () => setNarrow(parent.clientWidth < 820);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [open]);
  if (!open) return null;

  const resize = (next: number) => { const clamped = Math.min(MAX, Math.max(MIN, next)); setWidth(clamped); try { localStorage.setItem(WIDTH_KEY, String(Math.round(clamped))); } catch { /* Kept for this visit. */ } };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget, box = root.current!.parentElement!.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    document.documentElement.classList.add("is-resizing-studio");
    const move = (e: globalThis.PointerEvent) => resize((box.right - e.clientX) / box.width * 100);
    const done = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", done); handle.removeEventListener("pointercancel", done); document.documentElement.classList.remove("is-resizing-studio"); };
    handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", done); handle.addEventListener("pointercancel", done);
  };
  const keys = (event: KeyboardEvent) => { if (event.key === "ArrowLeft") { event.preventDefault(); resize(width + 3); } else if (event.key === "ArrowRight") { event.preventDefault(); resize(width - 3); } };
  const cover = full || narrow, leave = () => { if (cover) { setFull(false); if (narrow) close(); } };
  const close = () => { if (draft) { setDismissed(draft.id); setClosedWhileWriting(true); } closeStudioFile(); };
  return <div ref={root} className={`studio-dock ${cover ? "is-cover" : ""}`} style={cover ? undefined : { width: `${width}%` }}>
    {!cover && <div className="studio-resize" role="separator" aria-orientation="vertical" aria-label="Resize the file" aria-valuenow={Math.round(width)} aria-valuemin={MIN} aria-valuemax={MAX} tabIndex={0} onPointerDown={drag} onKeyDown={keys} />}
    <StudioCanvas file={live && live.fileId !== file?.id ? undefined : file} draft={live} state={state} onChange={onChange} onClose={close} closeLabel={narrow ? "Back to the chat" : "Close the file"}
      onAsk={text => { leave(); onAsk(text); }} onSend={text => { leave(); onSend(text); }} full={full} onFull={narrow ? undefined : () => setFull(!full)} />
  </div>;
}
