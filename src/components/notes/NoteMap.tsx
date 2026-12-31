import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, ChevronDown, ChevronRight, FolderOpen, GraduationCap, Map as MapIcon, Minus, Plus, Search, SlidersHorizontal, Target, X } from "lucide-react";
import type { BrainState } from "../../types";
import { linksAsNames } from "../../utils/noteMaterial";
import { filingText, folderLabel } from "../../utils/noteFiling";
import { reasonLabel, type ConnectionKind, type NoteConnection, type RecordKind, RECORD_KINDS } from "../../utils/noteConnections";
import { areasToOpen, buildNoteMap, CELL_H, cleanPlaces, DOT_Y, moveInArea, placeAt, RECORD_LABELS, type MapArea, type MapItem, type MapPlaces } from "../../utils/noteMap";
import { openPractice } from "../../utils/practice";
import type { LinkTargetType } from "../../utils/noteLinks";
import { navigateToRecord } from "../../utils/recordNavigation";
import { RecordTypeIcon } from "../RecordMentionMenu";
import "../../note-map.css";

const KEY = "synapse.notes.map";
interface Saved { places: MapPlaces; open: Record<string, boolean>; lines: ConnectionKind[]; records: RecordKind[] }
const LINES: { kind: ConnectionKind; label: string; title: string }[] = [
  { kind: "linked", label: "Your links", title: "Links you wrote in a note" },
  { kind: "iris", label: "Found by Iris", title: "What Iris noticed when she filed a note" },
  { kind: "similar", label: "Similar notes", title: "Notes that share distinctive words" },
];
function load(): Saved {
  let raw: Partial<Saved> = {};
  try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { /* Start fresh. */ }
  const open = raw.open && typeof raw.open === "object" ? Object.fromEntries(Object.entries(raw.open).filter(([, v]) => typeof v === "boolean")) : {};
  return { places: cleanPlaces(raw.places), open,
    lines: Array.isArray(raw.lines) ? LINES.map(l => l.kind).filter(k => raw.lines!.includes(k)) : LINES.map(l => l.kind),
    records: Array.isArray(raw.records) ? RECORD_KINDS.filter(k => raw.records!.includes(k)) : [] };
}

/** With more of these than this, lines between folders for similar notes wait until a note or folder is pointed at. */
const MANY_FAR = 40;
const MIN_ZOOM = 0.2, MAX_ZOOM = 2, DRAG_FROM = 5, HOLD_MS = 350, PANEL_W = 320;
interface Camera { x: number; y: number; k: number }
type Selected = { type: "item" | "line"; id: string } | null;
interface Drag { id: string; dx: number; dy: number; over: string | null }

const Item = memo(function Item({ item, faded, active, drag, onSelect, onOpen, onDown }: {
  item: MapItem; faded: boolean; active: boolean; drag: Drag | null; onSelect: (id: string) => void; onOpen: (item: MapItem) => void; onDown: (e: ReactPointerEvent, item: MapItem) => void;
}) {
  // The more it connects to, the bigger the dot.
  const dot = Math.min(24, 11 + Math.sqrt(item.links) * 3.5);
  return (
    <button type="button" className={`nm-item nm-${item.kind} nx-c-${item.color} ${faded ? "is-faded" : ""} ${active ? "is-active" : ""} ${drag ? "is-dragged" : ""}`} aria-pressed={active}
      style={{ left: item.x, top: item.y, width: item.w, height: CELL_H, ...(drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}) }}
      title={item.title} onClick={() => onSelect(item.id)} onDoubleClick={() => onOpen(item)} onPointerDown={e => onDown(e, item)}>
      <span className="nm-dot" aria-hidden="true" style={{ top: DOT_Y, width: dot, height: dot }} />
      <span className="nm-label"><span>{item.title}</span>{item.detail && <small>{item.detail}</small>}</span>
    </button>
  );
});

/**
 * The notes map. Folders are areas that open and close, notes sit inside them, and lines join the ones that relate.
 * Everything on it is a real button, so it works by keyboard and Iris can work it too.
 */
export function NoteMap({ state, rootFolderId, focus, onOpenNote, onOpenFolder, onMoveNote }: {
  state: BrainState;
  rootFolderId?: string | null;
  /** What to show first, as knowledge:ID or folder:ID. */
  focus?: string | null;
  onOpenNote: (id: string) => void;
  onOpenFolder: (id: string | null) => void;
  onMoveNote: (id: string, folderId: string | null) => void;
}) {
  const [saved, setSaved] = useState(load);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const [selected, setSelected] = useState<Selected>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [showing, setShowing] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setSize(s => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // ---- What is on it ----
  const q = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => new Set(q ? state.knowledgeItems.filter(n => `${n.title || n.subject} ${(n.tags || []).map(t => `#${t}`).join(" ")}`.toLocaleLowerCase().includes(q)).map(n => `knowledge:${n.id}`) : []), [q, state.knowledgeItems]);
  // Searching looks inside closed folders without changing which ones the user keeps open.
  const found = useMemo(() => (matches.size && matches.size <= 60 ? Object.fromEntries([...matches].flatMap(id => areasToOpen(state, id, rootFolderId)).map(id => [id, true])) : {}), [matches, state, rootFolderId]);
  const map = useMemo(() => buildNoteMap(state, { width: size.w || 900, places: saved.places, open: { ...saved.open, ...found }, rootFolderId, lines: new Set(saved.lines), records: new Set(saved.records) }),
    [state, size.w, saved, found, rootFolderId]);
  const mapRef = useRef(map); mapRef.current = map;
  const camRef = useRef(cam); camRef.current = cam;
  useEffect(() => {
    if (!size.w) return;
    try { localStorage.setItem(KEY, JSON.stringify({ ...saved, places: map.places })); } catch { /* Storage unavailable: the map still works. */ }
    if (JSON.stringify(map.places) !== JSON.stringify(saved.places)) setSaved(s => ({ ...s, places: map.places }));
  }, [map.places, saved, size.w]);

  const items = useMemo(() => new Map(map.items.map(i => [i.id, i])), [map.items]);
  const titles = useMemo(() => new Map([...state.knowledgeItems.map((n): [string, string] => [`knowledge:${n.id}`, n.title || n.subject || "Untitled"]), ...map.records.map((r): [string, string] => [r.id, r.title])]), [state.knowledgeItems, map.records]);
  const areaNames = useMemo(() => new Map(map.areas.map(a => [a.id, a.name])), [map.areas]);
  /** Pointing at a note brings out its lines. Selecting one also fades every note it has nothing to do with. */
  const picked = selected?.type === "item" ? selected.id : null, lit = picked ?? (selected ? null : hovered);
  const line = selected?.type === "line" ? map.lines.find(l => l.id === selected.id) : undefined;
  const bright = useMemo(() => {
    if (line) return new Set(line.connections.flatMap(c => [c.a, c.b]).concat(line.from, line.to));
    if (!picked) return null;
    const set = new Set([picked]);
    for (const c of map.connections) if (c.a === picked || c.b === picked) { set.add(c.a); set.add(c.b); }
    return set;
  }, [line, picked, map.connections]);
  const hoverHasLines = !selected && !!hovered && map.lines.some(l => l.from === hovered || l.to === hovered);
  // Something selected can go away: deleted, or its folder closed.
  useEffect(() => { if (selected && !(selected.type === "item" ? titles.has(selected.id) : line)) setSelected(null); }, [selected, line, titles]);

  // ---- Moving around ----
  const panel = selected ? (size.w > 700 ? { w: PANEL_W, h: 0 } : { w: 0, h: Math.round(size.h * 0.46) }) : { w: 0, h: 0 };
  const panelRef = useRef(panel); panelRef.current = panel;
  const hold = useCallback((c: Camera): Camera => {
    const el = stage.current, m = mapRef.current, k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, c.k));
    if (!el) return { ...c, k };
    const keep = (at: number, view: number, content: number, spare: number) => { const room = view - spare - content; return Math.max(Math.min(0, room), Math.min(Math.max(0, room), at)); };
    return { k, x: keep(c.x, el.clientWidth, m.width * k, panelRef.current.w), y: keep(c.y, el.clientHeight, m.height * k, panelRef.current.h) };
  }, []);
  useEffect(() => { setCam(c => { const next = hold(c); return next.x === c.x && next.y === c.y ? c : next; }); }, [map.width, map.height, size, panel.w, panel.h, hold]);
  const zoomAt = useCallback((factor: number, px?: number, py?: number) => setCam(c => {
    const el = stage.current!, x = px ?? el.clientWidth / 2, y = py ?? el.clientHeight / 2, k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, c.k * factor));
    return hold({ k, x: x - (x - c.x) * (k / c.k), y: y - (y - c.y) * (k / c.k) });
  }), [hold]);
  const fit = () => { const k = Math.min(1, size.w / map.width, size.h / map.height); setCam(hold({ k, x: (size.w - map.width * k) / 2, y: 0 })); };
  /** Brings a spot into view, moving no more than it has to. */
  const reveal = useCallback((x: number, y: number, w: number, h: number) => setCam(c => {
    const el = stage.current;
    if (!el) return c;
    const vw = el.clientWidth - panelRef.current.w, vh = el.clientHeight - panelRef.current.h, l = x * c.k + c.x, t = y * c.k + c.y, m = 24;
    return hold({ k: c.k, x: c.x + (l < m ? m - l : l + w * c.k > vw - m ? vw - m - l - w * c.k : 0), y: c.y + (t < m ? m - t : t + h * c.k > vh - m ? vh - m - t - h * c.k : 0) });
  }), [hold]);
  // The wheel scrolls the map, and zooms it with ⌘ or a pinch. Where the map can't scroll further, the page does.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest?.(".nm-panel, .nm-show")) return;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); const box = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - box.left, e.clientY - box.top); return; }
      const unit = e.deltaMode === 1 ? 16 : 1, c = camRef.current, next = hold({ k: c.k, x: c.x - (e.shiftKey ? e.deltaY : e.deltaX) * unit, y: c.y - (e.shiftKey ? 0 : e.deltaY) * unit });
      if (next.x === c.x && next.y === c.y) return;
      e.preventDefault();
      camRef.current = next;
      setCam(next);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [hold, zoomAt]);

  // Opened on a note or folder: open what holds it, then bring it into view.
  const arriving = useRef<string | null>(null);
  useEffect(() => {
    if (!focus) return;
    arriving.current = focus;
    setQuery("");
    const open = areasToOpen(state, focus, rootFolderId);
    setSaved(s => ({ ...s, open: { ...s.open, ...Object.fromEntries(open.map(id => [id, true])) } }));
    setSelected(focus.startsWith("knowledge:") ? { type: "item", id: focus } : null);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const at = arriving.current;
    if (!at || !size.w) return;
    const item = items.get(at), area = at.startsWith("folder:") ? map.areas.find(a => a.id === at.slice(7)) : undefined;
    if (item) reveal(item.x, item.y, item.w, CELL_H); else if (area) reveal(area.x, area.y, area.w, Math.min(area.h, size.h - 48)); else return;
    arriving.current = null;
  }, [items, map.areas, size, reveal, selected]);
  // Show the first match while searching.
  const firstMatch = q ? map.items.find(i => matches.has(i.id)) : undefined;
  useEffect(() => { if (firstMatch) reveal(firstMatch.x, firstMatch.y, firstMatch.w, CELL_H); }, [q, firstMatch?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = useCallback((id: string) => {
    if (dragged.current) { dragged.current = false; return; }
    setSelected(s => (s?.type === "item" && s.id === id ? null : { type: "item", id }));
  }, []);
  /** From the panel: the note may be in a closed folder. */
  const goTo = (id: string) => {
    if (!items.has(id)) { const open = areasToOpen(state, id, rootFolderId); setSaved(s => ({ ...s, open: { ...s.open, ...Object.fromEntries(open.map(a => [a, true])) } })); }
    arriving.current = id;
    setSelected({ type: "item", id });
  };
  useEffect(() => { if (selected?.type === "item") { const i = mapRef.current.items.find(x => x.id === selected.id); if (i) reveal(i.x, i.y, i.w, CELL_H); } }, [selected, reveal]);
  const openItem = useCallback((item: Pick<MapItem, "kind" | "recordId" | "title">) => {
    if (item.kind === "knowledge") onOpenNote(item.recordId);
    else if (item.kind === "memory") window.dispatchEvent(new CustomEvent("synapse-open-memory", { detail: { id: item.recordId } }));
    else navigateToRecord(item.kind as LinkTargetType, item.recordId, item.title, state);
  }, [onOpenNote, state]);
  const toggleArea = (area: MapArea) => setSaved(s => ({ ...s, open: { ...s.open, [area.id]: !area.open } }));
  const allOpen = map.areas.every(a => a.open);
  const setAll = (open: boolean) => setSaved(s => ({ ...s, open: Object.fromEntries([...map.areas.map(a => a.id), ...(state.noteFolders || []).map(f => f.id), ...(state.study?.courses || []).map(c => `course:${c.id}`)].map(id => [id, open])) }));

  // ---- Dragging: the background moves the map, a note moves the note ----
  const dragged = useRef(false);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);
  const world = (e: { clientX: number; clientY: number }) => { const box = stage.current!.getBoundingClientRect(), c = camRef.current; return { x: (e.clientX - box.left - c.x) / c.k, y: (e.clientY - box.top - c.y) / c.k }; };
  /** Follows one pointer until it lifts. */
  const follow = (id: number, move: (e: PointerEvent) => void, end: (e: PointerEvent, cancelled: boolean) => void) => {
    stop.current();
    const onMove = (e: PointerEvent) => { if (e.pointerId === id) move(e); };
    const done = (e: PointerEvent) => { if (e.pointerId === id) { stop.current(); end(e, e.type === "pointercancel"); } };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", done); window.addEventListener("pointercancel", done);
    stop.current = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", done); window.removeEventListener("pointercancel", done); stop.current = () => {}; };
  };
  const pan = (e: ReactPointerEvent | PointerEvent) => {
    const from = { x: e.clientX, y: e.clientY }, start = camRef.current;
    let moved = false;
    follow(e.pointerId, m => {
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < DRAG_FROM) return;
      moved = true;
      if (touches.current.size < 2) setCam(c => hold({ k: c.k, x: start.x + m.clientX - from.x, y: start.y + m.clientY - from.y }));
    }, () => { if (moved) { dragged.current = true; setTimeout(() => { dragged.current = false; }, 0); } });
  };
  const target = (e: PointerEvent) => {
    // Only the part of the map that can be seen: not under the details, or outside the frame.
    const box = stage.current!.getBoundingClientRect(), covered = panelRef.current;
    if (e.clientX < box.left || e.clientX > box.right - covered.w || e.clientY < box.top || e.clientY > box.bottom - covered.h) return null;
    const at = world(e), spot = placeAt(mapRef.current, at.x, at.y); return spot && spot.area.folderId !== undefined ? spot : null;
  };
  const carry = (e: ReactPointerEvent | PointerEvent, item: MapItem, now = false) => {
    const from = { x: e.clientX, y: e.clientY };
    let moving = now;
    if (now) setDrag({ id: item.id, dx: 0, dy: 0, over: null });
    follow(e.pointerId, m => {
      if (!moving && Math.hypot(m.clientX - from.x, m.clientY - from.y) < DRAG_FROM) return;
      moving = true;
      const k = camRef.current.k;
      setDrag({ id: item.id, dx: (m.clientX - from.x) / k, dy: (m.clientY - from.y) / k, over: target(m)?.area.id ?? null });
    }, (m, cancelled) => {
      setDrag(null);
      if (!moving) return;
      dragged.current = true;
      setTimeout(() => { dragged.current = false; }, 0);
      const spot = cancelled ? null : target(m);
      if (!spot) return;
      const from = mapRef.current.areas.find(a => a.id === item.area)!;
      // A course's area sits in its workspace's folder, so moving between the two moves nothing.
      if (spot.area.id === item.area) { if (spot.area.open) setSaved(s => ({ ...s, places: moveInArea(mapRef.current, item.id, spot.slot) })); }
      else if (spot.area.folderId !== from.folderId) {
        const taken = mapRef.current.items.some(i => i.area === spot.area.id && i.slot === spot.slot);
        if (spot.area.open && spot.area.kind !== "course" && !taken) setSaved(s => ({ ...s, places: { ...s.places, slots: { ...s.places.slots, [item.id]: [spot.area.id, spot.slot] } } }));
        onMoveNote(item.recordId, spot.area.folderId!);
      }
    });
  };
  const itemDown = useRef<(e: ReactPointerEvent, item: MapItem) => void>(() => {});
  itemDown.current = (e, item) => {
    if (e.button !== 0 || item.kind !== "knowledge") return;
    // A finger on a note usually means to move the map. Holding still picks the note up.
    if (e.pointerType === "touch") {
      const press = e.nativeEvent, from = { x: press.clientX, y: press.clientY };
      const cancel = () => { clearTimeout(timer); window.removeEventListener("pointermove", watch); window.removeEventListener("pointerup", cancel); window.removeEventListener("pointercancel", cancel); };
      const watch = (m: PointerEvent) => { if (Math.hypot(m.clientX - from.x, m.clientY - from.y) > DRAG_FROM) cancel(); };
      const timer = setTimeout(() => { cancel(); if (touches.current.size < 2) carry(press, item, true); }, HOLD_MS);
      window.addEventListener("pointermove", watch); window.addEventListener("pointerup", cancel); window.addEventListener("pointercancel", cancel);
      return;
    }
    e.stopPropagation();
    carry(e, item);
  };
  const onItemDown = useCallback((e: ReactPointerEvent, item: MapItem) => itemDown.current(e, item), []);
  const onStageDown = (e: ReactPointerEvent) => { if (e.button === 0 && !(e.target as Element).closest(".nm-panel, .nm-zoom, .nm-show")) pan(e); };
  // Two fingers zoom.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let apart = 0;
    const spread = () => { const [a, b] = [...touches.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const down = (e: PointerEvent) => { if (e.pointerType !== "touch") return; touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (touches.current.size === 2) { stop.current(); setDrag(null); apart = spread(); } };
    const move = (e: PointerEvent) => {
      if (!touches.current.has(e.pointerId)) return;
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size !== 2) return;
      const now = spread(), [a, b] = [...touches.current.values()], box = el.getBoundingClientRect();
      if (apart > 0 && now > 0) zoomAt(now / apart, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
      apart = now;
    };
    const up = (e: PointerEvent) => { touches.current.delete(e.pointerId); };
    el.addEventListener("pointerdown", down, true); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    return () => { el.removeEventListener("pointerdown", down, true); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, [zoomAt]);

  // On the window, because clicking a button doesn't focus it in every browser.
  useEffect(() => {
    if (!selected && !showing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('[role="dialog"]')) { setShowing(false); setSelected(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, showing]);
  const flip = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter(v => v !== value) : [...list, value]);

  // ---- Details ----
  const connectionRow = (c: NoteConnection, from: string) => {
    const other = c.a === from ? c.b : c.a;
    return <li key={c.id} className={c.reasons.some(r => r.clash) ? "is-clash" : undefined}>
      <button type="button" onClick={() => goTo(other)}><i className={`nm-line-sample is-${c.kind}`} aria-hidden="true" /><strong>{titles.get(other)}</strong></button>
      {c.reasons.map((r, i) => <p key={i}><b>{reasonLabel(r, from)}</b>{r.why && ` · ${r.why}`}</p>)}
    </li>;
  };
  const note = selected?.type === "item" && selected.id.startsWith("knowledge:") ? state.knowledgeItems.find(n => `knowledge:${n.id}` === selected.id) : undefined;
  const chosen = selected?.type === "item" ? map.records.find(r => r.id === selected.id) : undefined;
  const mine = selected?.type === "item" ? map.connections.filter(c => c.a === selected.id || c.b === selected.id) : [];
  const excerpt = useMemo(() => (note ? linksAsNames(filingText(note, 600)).replace(/\s+/g, " ").slice(0, 220) : ""), [note]);

  const related = (area: MapArea) => !bright || area.open || map.lines.some(l => (l.from === area.id || l.to === area.id) && (line ? l.id === line.id : l.connections.some(c => c.a === picked || c.b === picked)));
  const areaClass = (area: MapArea) => `nx-c-${area.color} is-${area.kind} ${area.open ? "is-open" : ""} ${drag?.over === area.id ? "is-over" : ""} ${related(area) ? "" : "is-faded"}`;
  const boxes = useMemo(() => map.areas.map(area => <div key={area.id} data-item={area.open ? undefined : area.id} className={`nm-area ${areaClass(area)}`} style={{ left: area.x, top: area.y, width: area.w, height: area.h }} />),
    [map, drag?.over, bright, picked, line]); // eslint-disable-line react-hooks/exhaustive-deps
  // Above the lines, so a folder's name is never struck through.
  const heads = useMemo(() => map.areas.map(area => (
    <div key={area.id} className={`nm-area-head ${areaClass(area)}`} data-item={area.open ? undefined : area.id} style={{ left: area.x, top: area.y, width: area.w }}>
      <button type="button" className="nm-area-toggle" aria-expanded={area.open} aria-label={`${area.open ? "Close" : "Open"} ${area.name}`} onClick={() => { if (!dragged.current) toggleArea(area); }}>
        {area.open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        <span className="nm-area-dot" aria-hidden="true" /><strong>{area.name}</strong><em>{area.count}</em>
      </button>
      {area.count > 0 && area.kind !== "records" && <button type="button" className="nm-area-go" aria-label={`Practice ${area.name}`} title="Practice these notes"
        onClick={() => openPractice(area.kind === "folder" ? { kind: "folder", id: area.id } : { kind: "notes", title: area.name, ids: [...map.areaOf].filter(([id, at]) => at === area.id && id.startsWith("knowledge:")).map(([id]) => id.slice("knowledge:".length)) })}><Target size={14} /></button>}
      {area.courseId && <button type="button" className="nm-area-go" aria-label={`Go to the course ${area.name}`} title="Go to the course" onClick={() => navigateToRecord("course", area.courseId!, area.name, state)}><GraduationCap size={14} /></button>}
      {area.kind === "folder" && <button type="button" className="nm-area-go" aria-label={`See ${area.name} as a list`} title="See as a list" onClick={() => onOpenFolder(area.id)}><FolderOpen size={14} /></button>}
    </div>
  )), [map, drag?.over, bright, picked, line, state, onOpenFolder]); // eslint-disable-line react-hooks/exhaustive-deps
  const hideFar = map.lines.filter(l => l.far).length > MANY_FAR;

  const noNotes = !map.areas.length;
  return (
    <section className="nm" aria-label="Notes map">
      <div className="nm-bar">
        <label className="nm-search"><Search size={14} aria-hidden="true" />
          <input type="search" placeholder="Find on the map" value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape" && query) { e.stopPropagation(); setQuery(""); } if (e.key === "Enter" && firstMatch) setSelected({ type: "item", id: firstMatch.id }); }} />
          {query && <><span aria-live="polite">{matches.size || "None"}</span><button type="button" aria-label="Clear" onClick={() => setQuery("")}><X size={13} /></button></>}
        </label>
        <div className="nm-lines" role="group" aria-label="Lines to show">
          {LINES.map(l => <button key={l.kind} type="button" aria-pressed={saved.lines.includes(l.kind)} title={l.kind === "similar" && hideFar ? `${l.title}. Point at a note or folder to see the ones in other folders` : l.title} onClick={() => setSaved(s => ({ ...s, lines: flip(s.lines, l.kind) }))}>
            <i className={`nm-line-sample is-${l.kind}`} aria-hidden="true" />{l.label}</button>)}
        </div>
        <button type="button" className="nm-quiet" onClick={() => setAll(!allOpen)}>{allOpen ? "Close all" : "Open all"}</button>
      </div>

      <div ref={stage} className={`nm-stage ${drag ? "is-dragging" : ""}`} onPointerDown={onStageDown} onClick={e => { if (!dragged.current && !(e.target as Element).closest("button, .nm-line, .nm-panel, .nm-zoom, .nm-show")) setSelected(null); }}>
        {noNotes ? <div className="nm-empty"><MapIcon size={24} strokeWidth={1.4} aria-hidden="true" /><h3>Nothing to map yet</h3><p>Write a couple of notes and they show up here, grouped by folder and joined where they relate.</p></div> : <>
          <div className={`nm-world ${bright ? "has-focus" : ""}`} style={{ width: map.width, height: map.height, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})` }}
            onPointerOver={e => { if (e.pointerType === "mouse") setHovered((e.target as Element).closest<HTMLElement>("[data-item]")?.dataset.item ?? null); }} onPointerLeave={() => setHovered(null)}>
            {boxes}
            <svg className="nm-svg" width={map.width} height={map.height} aria-hidden="true">
              {map.lines.map(l => {
                const on = line ? l.id === line.id : lit ? l.from === lit || l.to === lit || l.connections.some(c => c.a === lit || c.b === lit) : false;
                if (l.far && hideFar && !on) return null;
                return <g key={l.id} className={`nm-line is-${l.kind} ${l.clash ? "is-clash" : ""} ${l.far ? "is-far" : ""} ${on ? "is-on" : bright || q || hoverHasLines ? "is-faded" : ""}`} onClick={() => { if (!dragged.current) setSelected({ type: "line", id: l.id }); }}>
                  <path className="nm-line-hit" d={l.path} /><path d={l.path} style={l.connections.length > 1 && !l.far ? { strokeWidth: Math.min(5, 1.4 + l.connections.length * 0.5) } : undefined} />
                </g>;
              })}
            </svg>
            {heads}
            {map.items.map(item => <div key={item.id} data-item={item.id} className="nm-slot">
              <Item item={item} active={selected?.type === "item" && selected.id === item.id} faded={bright ? !bright.has(item.id) : q ? !matches.has(item.id) : false}
                drag={drag?.id === item.id ? drag : null} onSelect={select} onOpen={openItem} onDown={onItemDown} /></div>)}
          </div>
          {drag && <p className="nm-hint" role="status">{drag.over && drag.over !== map.areaOf.get(drag.id) ? `Move to ${areaNames.get(drag.over)}` : "Drop to place it here, or on another folder to move it"}</p>}
          <div className="nm-zoom">
            <button type="button" aria-label="Zoom out" onClick={() => zoomAt(0.8)}><Minus size={14} /></button>
            <span>{Math.round(cam.k * 100)}%</span>
            <button type="button" aria-label="Zoom in" onClick={() => zoomAt(1.25)}><Plus size={14} /></button>
            <button type="button" title="Fit the whole map" onClick={fit}>Fit</button>
            <button type="button" aria-expanded={showing} onClick={() => setShowing(v => !v)}><SlidersHorizontal size={13} aria-hidden="true" />Also show</button>
          </div>
          {showing && <div className="nm-show" role="group" aria-label="Also show">
            <p>Things linked to your notes</p>
            {RECORD_KINDS.map(k => <label key={k}><input type="checkbox" checked={saved.records.includes(k)} onChange={() => setSaved(s => ({ ...s, records: flip(s.records, k) }))} />{RECORD_LABELS[k]}
              {saved.records.includes(k) && !map.records.some(r => r.kind === k) && <small>none linked yet</small>}</label>)}
          </div>}
        </>}
        {(note || chosen || line) && <aside className="nm-panel" aria-label="Details">
          <header>
            {line ? <h3>{line.connections.length === 1 ? "Why these are connected" : `${line.connections.length} connections`}</h3> : <h3>{note ? note.title || note.subject || "Untitled" : chosen!.title}</h3>}
            <button type="button" className="nx-icon-btn" aria-label="Close details" onClick={() => setSelected(null)}><X size={15} /></button>
          </header>
          {line ? <ul className="nm-pairs">{line.connections.slice(0, 40).map(c => <li key={c.id} className={c.reasons.some(r => r.clash) ? "is-clash" : undefined}>
            <div><button type="button" onClick={() => goTo(c.reasons[0].from ?? c.a)}>{titles.get(c.reasons[0].from ?? c.a)}</button><span>{c.reasons[0].label.toLowerCase()}</span><button type="button" onClick={() => goTo((c.reasons[0].from ?? c.a) === c.a ? c.b : c.a)}>{titles.get((c.reasons[0].from ?? c.a) === c.a ? c.b : c.a)}</button></div>
            {c.reasons.map((r, i) => <p key={i}>{i > 0 && <b>{r.from && r.from !== (c.reasons[0].from ?? c.a) ? reasonLabel(r, c.reasons[0].from ?? c.a) : r.label} · </b>}{r.why}</p>)}
          </li>)}</ul> : <>
            <p className="nm-where">{note ? (note.folderId && folderLabel(state, note.folderId)) || "Not in a folder" : <><RecordTypeIcon type={chosen!.kind as LinkTargetType} size={12} />{RECORD_LABELS[chosen!.kind]}{chosen!.detail && ` · ${chosen!.detail}`}</>}</p>
            {excerpt && <p className="nm-excerpt">{excerpt}{excerpt.length === 220 ? "…" : ""}</p>}
            {!!note?.tags?.length && <div className="nm-tags">{note.tags.slice(0, 8).map(t => <button key={t} type="button" title={`Find notes tagged #${t}`} onClick={() => { setSelected(null); setQuery(`#${t}`); }}>#{t}</button>)}</div>}
            <div className="nm-actions"><button type="button" className="nx-btn nx-btn-primary" onClick={() => openItem(note ? { kind: "knowledge", recordId: note.id, title: note.title || note.subject } : chosen!)}>{note ? "Open note" : "Open"}<ArrowUpRight size={14} /></button>
            {note && <button type="button" className="nx-btn" onClick={() => openPractice({ kind: "notes", ids: [note.id] })}><Target size={14} />Practice</button>}</div>
            <h4>{mine.length ? `Connected to ${mine.length}` : "No connections yet"}</h4>
            {mine.length ? <ul>{mine.map(c => connectionRow(c, selected!.id))}</ul> : <p className="nm-none">{saved.lines.length < LINES.length ? "Some lines are turned off above." : "Type [[ in the note to link it to another."}</p>}
          </>}
        </aside>}
      </div>
    </section>
  );
}
