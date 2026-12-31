import type { BrainState, Course, KnowledgeItem, NoteFolder, NoteFolderColor } from "../types";
import { noteConnections, recordConnections, RECORD_KINDS, type ConnectionKind, type MapRecord, type NoteConnection, type RecordKind } from "./noteConnections";
import { noteTitleOf } from "./noteLinks";
import { courseLabel, studyOf } from "./study";

/**
 * The notes map: every folder is an area with its notes inside, subfolders nest, and lines join notes that relate.
 * Pure layout. A note keeps the place it was first given (or dragged to), so the map looks the same each time.
 */
export interface MapPlaces {
  /** Note to the area it is in and its place there, counted across then down. */
  slots: Record<string, [string, number]>;
  /** By number of columns ("3", or "FOLDER:3" inside a wide folder): which one each area is in. */
  columns: Record<string, Record<string, number>>;
}
export const emptyPlaces = (): MapPlaces => ({ slots: {}, columns: {} });
const record = (value: unknown): Record<string, any> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {});
const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
/** Reads saved places, dropping anything malformed. */
export function cleanPlaces(value: unknown): MapPlaces {
  const raw = record(value);
  return {
    slots: Object.fromEntries(Object.entries(record(raw.slots)).filter(([, v]) => Array.isArray(v) && typeof v[0] === "string" && whole(v[1]))) as MapPlaces["slots"],
    columns: Object.fromEntries(Object.entries(record(raw.columns)).map(([n, areas]) => [n, Object.fromEntries(Object.entries(record(areas)).filter(([, c]) => whole(c)))])) as MapPlaces["columns"],
  };
}

export const LOOSE_AREA = "loose";
export const RECORD_LABELS: Record<RecordKind, string> = { task: "Tasks", event: "Events", journal: "Journal", tracker: "Career", memory: "Memories" };
/** A note is a dot with its title under it. DOT_Y is the dot's centre. */
export const CELL_H = 76, HEADER_H = 42, PAD = 12, GAP = 20, DOT_Y = 18;
/** Room under the last folder, so the zoom buttons never cover a note. */
const CONTROLS_H = 40;
const MIN_COLUMN = 320, MAX_COLUMN = 520, MIN_CELL = 116;
/** Maps up to this many notes start with every folder open. */
export const OPEN_ALL_UP_TO = 40;

export interface MapArea {
  id: string; name: string; color: NoteFolderColor; kind: "folder" | "course" | "loose" | "records";
  /** Where a note dropped here goes. undefined: notes can't go here. */
  folderId?: string | null;
  courseId?: string;
  parent?: string; depth: number; open: boolean;
  /** Notes in it and in everything inside it. */
  count: number;
  x: number; y: number; w: number; h: number; columns: number; cell: number;
}
export interface MapItem { id: string; kind: "knowledge" | RecordKind; recordId: string; title: string; detail: string; area: string; slot: number; x: number; y: number; w: number; color: NoteFolderColor; /** Notes and records it is connected to. */ links: number }
export interface MapLine {
  id: string;
  /** What each end is drawn at: an item, or the closed area that holds it. */
  from: string; to: string;
  kind: ConnectionKind; clash: boolean;
  /** Only similar words, and between two folders: kept quiet so it never drowns the rest. */
  far: boolean;
  connections: NoteConnection[];
  path: string;
}
export interface NoteMap { areas: MapArea[]; items: MapItem[]; lines: MapLine[]; connections: NoteConnection[]; records: MapRecord[]; width: number; height: number; places: MapPlaces; areaOf: Map<string, string> }
export interface MapOptions {
  width: number;
  places?: MapPlaces;
  /** Areas the user opened or closed themselves. */
  open?: Record<string, boolean>;
  /** Only this folder and what is inside it. */
  rootFolderId?: string | null;
  lines?: ReadonlySet<ConnectionKind>;
  records?: ReadonlySet<RecordKind>;
}

interface Group { id: string; name: string; color: NoteFolderColor; kind: MapArea["kind"]; folderId?: string | null; courseId?: string; items: string[]; children: Group[]; count: number }
const ALL_LINES: ReadonlySet<ConnectionKind> = new Set(["linked", "iris", "similar"]);
const squash = (s: string) => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Whether a name is about a course: its code ("CS 1332", "cs1332") or its full name. Code digits must end there. */
export function namesCourse(text: string, course: Pick<Course, "code" | "name">): boolean {
  const hay = squash(text), code = squash(course.code || ""), name = squash(course.name || "");
  if (code.length >= 3) { const at = hay.indexOf(code); if (at >= 0 && !(/\d$/.test(code) && /\d/.test(hay[at + code.length] || ""))) return true; }
  return name.length >= 6 && hay.includes(name);
}
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** Folders as the user keeps them, with their notes. A course's notes lying loose in its workspace folder get an area of their own. */
function groupsOf(state: BrainState, rootFolderId: string | null, records: MapRecord[]): Group[] {
  const folders = state.noteFolders || [], known = new Set(folders.map(f => f.id)), courses = studyOf(state).courses;
  const notes = new Map<string | null, KnowledgeItem[]>(), inside = new Map<string | null, NoteFolder[]>();
  const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  for (const n of state.knowledgeItems) push(notes, n.folderId && known.has(n.folderId) ? n.folderId : null, n);
  for (const f of folders) push(inside, f.parentId && known.has(f.parentId) && f.parentId !== f.id ? f.parentId : null, f);
  const key = (n: KnowledgeItem) => `knowledge:${n.id}`, seen = new Set<string>();
  const folderGroup = (f: NoteFolder): Group | null => {
    if (seen.has(f.id)) return null;
    seen.add(f.id);
    const children = [...(inside.get(f.id) || [])].sort(byName).flatMap(c => folderGroup(c) || []);
    let own = notes.get(f.id) || [];
    if (f.workspaceId) for (const course of courses.filter(c => c.workspaceId === f.workspaceId)) {
      const mine = own.filter(n => namesCourse(`${noteTitleOf(n)} ${(n.tags || []).join(" ")}`, course));
      if (!mine.length) continue;
      own = own.filter(n => !mine.includes(n));
      const folder = children.find(c => c.courseId === course.id);
      // The course already has a folder here, so these stay loose: the map never shows a note in a folder it isn't in.
      if (folder) { own = [...own, ...mine]; continue; }
      children.push({ id: `course:${course.id}`, name: courseLabel(course), color: "slate", kind: "course", folderId: f.id, courseId: course.id, items: mine.map(key), children: [], count: mine.length });
    }
    const count = own.length + children.reduce((n, c) => n + c.count, 0);
    if (!count) return null;
    const course = f.workspaceId ? undefined : courses.find(c => namesCourse(f.name, c));
    return { id: f.id, name: f.name, color: f.color || "slate", kind: "folder", folderId: f.id, ...(course ? { courseId: course.id } : {}), items: own.map(key), children, count };
  };
  const loose = (own: Group["items"], name: string, folderId: string | null): Group[] => (own.length ? [{ id: folderId || LOOSE_AREA, name, color: "slate", kind: "loose", folderId, items: own, children: [], count: own.length }] : []);
  let top: Group[];
  if (rootFolderId) {
    const root = folders.find(f => f.id === rootFolderId), group = root && folderGroup(root);
    top = group ? [...group.children, ...loose(group.items, group.children.length ? "Not in a subfolder" : group.name, rootFolderId)] : [];
  } else {
    const roots = [...(inside.get(null) || [])].sort((a, b) => Number(!!b.workspaceId) - Number(!!a.workspaceId) || byName(a, b));
    top = [...roots.flatMap(f => folderGroup(f) || []), ...loose((notes.get(null) || []).map(key), "Not in a folder", null)];
  }
  return [...top, ...RECORD_KINDS.flatMap((kind): Group[] => {
    const mine = records.filter(r => r.kind === kind);
    return mine.length ? [{ id: `records:${kind}`, name: RECORD_LABELS[kind], color: "slate", kind: "records", items: mine.map(r => r.id), children: [], count: mine.length }] : [];
  })];
}

/** Notes ordered so that connected ones end up next to each other. */
function arrange(items: string[], near: Map<string, string[]>): string[] {
  const left = new Set(items), order: string[] = [], links = (id: string) => (near.get(id) || []).filter(n => left.has(n));
  const ranked = [...items].sort((a, b) => (near.get(b)?.length || 0) - (near.get(a)?.length || 0));
  for (const start of ranked) {
    if (!left.has(start)) continue;
    const queue = [start];
    left.delete(start);
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      for (const next of links(id)) { left.delete(next); queue.push(next); }
    }
  }
  return order;
}

/** Gives each note its saved place, and new ones the first free one. */
function placeItems(group: Group, near: Map<string, string[]>, saved: MapPlaces["slots"]): Map<string, number> {
  const placed = new Map<string, number>(), used = new Set<number>();
  // Places far past the end are left over from notes that have since gone.
  const furthest = group.items.length * 2 + 4;
  for (const id of group.items) {
    const at = saved[id];
    if (at?.[0] === group.id && at[1] < furthest && !used.has(at[1])) { placed.set(id, at[1]); used.add(at[1]); }
  }
  let free = 0;
  for (const id of arrange(group.items.filter(i => !placed.has(i)), near)) {
    while (used.has(free)) free++;
    placed.set(id, free); used.add(free);
  }
  return placed;
}

const edgePoint = (area: MapArea, to: { x: number; y: number }) => ({ x: Math.max(area.x, Math.min(area.x + area.w, to.x)), y: Math.max(area.y, Math.min(area.y + area.h, to.y)) });
const tenth = (n: number) => Math.round(n * 10) / 10;
/** A line between two points. It bows when it would otherwise run through the notes in between. */
function pathOf(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1;
  const upright = Math.abs(dx) < 4, level = Math.abs(dy) < 4;
  const bow = upright ? (Math.abs(dy) > CELL_H * 1.5 ? -Math.min(30, 14 + length * 0.05) : 0) : level ? (length > MIN_CELL * 2 - 20 ? -8 : 0) : Math.min(30, length * 0.08);
  if (!bow) return `M${tenth(a.x)} ${tenth(a.y)}L${tenth(b.x)} ${tenth(b.y)}`;
  const side = upright ? { x: 1, y: 0 } : level ? { x: 0, y: 1 } : { x: -dy / length, y: dx / length };
  return `M${tenth(a.x)} ${tenth(a.y)}Q${tenth((a.x + b.x) / 2 + side.x * bow * 2)} ${tenth((a.y + b.y) / 2 + side.y * bow * 2)} ${tenth(b.x)} ${tenth(b.y)}`;
}

export function buildNoteMap(state: BrainState, options: MapOptions): NoteMap {
  const saved = options.places || emptyPlaces(), root = options.rootFolderId || null, kinds = options.lines || ALL_LINES;
  const extra = recordConnections(state, options.records || new Set());
  const all = [...noteConnections(state), ...extra.connections];
  const near = new Map<string, string[]>();
  for (const c of all) { near.set(c.a, [...(near.get(c.a) || []), c.b]); near.set(c.b, [...(near.get(c.b) || []), c.a]); }

  const groups = groupsOf(state, root, extra.records), notes = groups.filter(g => g.kind !== "records").reduce((n, g) => n + g.count, 0);
  const recordById = new Map(extra.records.map(r => [r.id, r])), noteById = new Map(state.knowledgeItems.map(n => [`knowledge:${n.id}`, n]));
  // A big map starts closed, except for the folder being worked in.
  const startsOpen = new Set<string>();
  if (notes > OPEN_ALL_UP_TO) {
    let latest = "", trail: string[] = [];
    const visit = (g: Group, above: string[]) => {
      for (const id of g.items) { const at = noteById.get(id)?.updatedAt || ""; if (at > latest) { latest = at; trail = [...above, g.id]; } }
      g.children.forEach(c => visit(c, [...above, g.id]));
    };
    groups.filter(g => g.kind !== "records").forEach(g => visit(g, []));
    trail.forEach(id => startsOpen.add(id));
  }
  const isOpen = (g: Group) => options.open?.[g.id] ?? (notes <= OPEN_ALL_UP_TO || g.kind === "records" || startsOpen.has(g.id));

  const width = Math.max(280, options.width), fits = Math.max(1, Math.min(4, Math.floor((width - GAP) / (MIN_COLUMN + GAP))));
  /** A folder of several folders (a workspace with its courses) takes the whole width and sets them side by side. */
  const isWide = (g: Group) => fits > 1 && g.children.length > 1;
  const wide = groups.filter(isWide), narrow = groups.filter(g => !isWide(g));
  const columns = wide.length ? fits : Math.max(1, Math.min(fits, groups.length)), columnW = Math.min(MAX_COLUMN, Math.floor((width - GAP * (columns + 1)) / columns));
  const totalW = columns * columnW + (columns - 1) * GAP;
  const slots = new Map<string, Map<string, number>>();
  const shape = (w: number) => { const inner = w - PAD * 2, across = Math.max(1, Math.floor(inner / MIN_CELL)); return { across, cell: inner / across }; };
  /** Rows the area's notes take. */
  const rowsOf = (g: Group, across: number) => { const at = slots.get(g.id) || slots.set(g.id, placeItems(g, near, saved.slots)).get(g.id)!; return at.size ? Math.floor(Math.max(...at.values()) / across) + 1 : 0; };

  // Columns are filled as if everything were open, then remembered, so opening one folder only pushes down what is below it.
  const columnsNow: MapPlaces["columns"] = {};
  const spread = (list: Group[], key: string, count: number, w: number, gap: number): Record<string, number> => {
    if (columnsNow[key]) return columnsNow[key];
    const before = saved.columns[key] || {}, full = new Array<number>(count).fill(0), at: Record<string, number> = {};
    for (const g of list) if (before[g.id] < count) { at[g.id] = before[g.id]; full[at[g.id]] += heightOf(g, w, true) + gap; }
    for (const g of list) if (at[g.id] === undefined) { at[g.id] = full.indexOf(Math.min(...full)); full[at[g.id]] += heightOf(g, w, true) + gap; }
    return columnsNow[key] = at;
  };
  /** How a folder sets out the folders in it. */
  const inside = (g: Group, w: number, outer: boolean) => {
    const inner = w - PAD * 2, count = outer && isWide(g) ? Math.min(columns, g.children.length) : 1, each = (inner - PAD * (count - 1)) / count;
    return { count, each, at: count > 1 ? spread(g.children, `${g.id}:${count}`, count, each, PAD) : {} as Record<string, number> };
  };
  function heightOf(g: Group, w: number, everythingOpen: boolean, outer = false): number {
    if (!everythingOpen && !isOpen(g)) return HEADER_H;
    const { count, each, at } = inside(g, w, outer), tall = new Array<number>(count).fill(0);
    for (const c of g.children) tall[at[c.id] || 0] += heightOf(c, each, everythingOpen) + PAD;
    const kids = Math.max(...tall);
    return HEADER_H + rowsOf(g, shape(w).across) * CELL_H + (kids || PAD / 2);
  }

  const areas: MapArea[] = [], items: MapItem[] = [], areaOf = new Map<string, string>(), shownAt = new Map<string, string>();
  const hold = (g: Group, holder: string) => { for (const id of g.items) { areaOf.set(id, g.id); shownAt.set(id, holder); } g.children.forEach(c => hold(c, holder)); };
  const lay = (g: Group, x: number, y: number, w: number, depth: number, parent?: string): number => {
    const open = isOpen(g), { across, cell } = shape(w), h = heightOf(g, w, false, !depth);
    areas.push({ id: g.id, name: g.name, color: g.color, kind: g.kind, ...(g.kind === "records" ? {} : { folderId: g.folderId ?? null }), ...(g.courseId ? { courseId: g.courseId } : {}), ...(parent ? { parent } : {}), depth, open, count: g.count, x, y, w, h, columns: across, cell });
    if (!open) { hold(g, g.id); return h; }
    const rows = rowsOf(g, across), at = slots.get(g.id)!;
    for (const id of [...g.items].sort((a, b) => at.get(a)! - at.get(b)!)) {
      const slot = at.get(id)!, r = recordById.get(id), n = noteById.get(id);
      areaOf.set(id, g.id); shownAt.set(id, id);
      items.push({ id, kind: r ? r.kind : "knowledge", recordId: r ? r.recordId : n!.id, title: r ? r.title : noteTitleOf(n!), detail: r?.detail || "", area: g.id, slot, color: g.color, links: 0,
        x: x + PAD + (slot % across) * cell, y: y + HEADER_H + Math.floor(slot / across) * CELL_H, w: cell });
    }
    const { count, each, at: columnOf } = inside(g, w, !depth), below = new Array<number>(count).fill(y + HEADER_H + rows * CELL_H);
    for (const c of g.children) { const n = columnOf[c.id] || 0; below[n] += lay(c, x + PAD + n * (each + PAD), below[n], each, depth + 1, g.id) + PAD; }
    return h;
  };
  const left = Math.max(GAP, (width - totalW) / 2);
  let top = GAP;
  for (const g of wide) top += lay(g, left, top, totalW, 0) + GAP;
  const columnOf = spread(narrow, String(columns), columns, columnW, GAP), bottoms = new Array<number>(columns).fill(top);
  for (const g of narrow) { const c = columnOf[g.id]; bottoms[c] += lay(g, left + c * (columnW + GAP), bottoms[c], columnW, 0) + GAP; }

  const itemById = new Map(items.map(i => [i.id, i])), areaById = new Map(areas.map(a => [a.id, a]));
  const connections = all.filter(c => areaOf.has(c.a) && areaOf.has(c.b)).flatMap((c): NoteConnection[] => {
    const reasons = c.reasons.filter(r => kinds.has(r.kind));
    return reasons.length ? [{ ...c, reasons, kind: reasons[0].kind }] : [];
  });
  const joined = new Map<string, MapLine>();
  for (const c of connections) {
    const from = shownAt.get(c.a)!, to = shownAt.get(c.b)!;
    for (const end of [c.a, c.b]) { const item = itemById.get(end); if (item) item.links++; }
    if (from === to) continue; // Both inside the same closed folder.
    const id = [from, to].sort().join("|"), clash = c.reasons.some(r => r.clash), line = joined.get(id);
    if (line) { line.connections.push(c); line.clash ||= clash; continue; }
    // Connections come strongest first, so the first one decides how the line looks.
    joined.set(id, { id, from, to, kind: c.kind, clash, far: c.kind === "similar" && areaOf.get(c.a) !== areaOf.get(c.b), connections: [c], path: "" });
  }
  const centre = (id: string) => { const i = itemById.get(id); if (i) return { x: i.x + i.w / 2, y: i.y + DOT_Y }; const a = areaById.get(id)!; return { x: a.x + a.w / 2, y: a.y + a.h / 2 }; };
  for (const line of joined.values()) {
    const a = areaById.get(line.from), b = areaById.get(line.to), from = centre(line.from), to = centre(line.to);
    line.path = pathOf(a ? edgePoint(a, to) : from, b ? edgePoint(b, from) : to);
  }

  // Places of notes that are elsewhere (a workspace's own map shows only its notes) are kept; those of deleted notes are not.
  const keptSlots = Object.fromEntries(Object.entries(saved.slots).filter(([id]) => noteById.has(id)));
  for (const [area, at] of slots) for (const [id, slot] of at) if (noteById.has(id)) keptSlots[id] = [area, slot];
  const exists = new Set([...(state.noteFolders || []).map(f => f.id), ...studyOf(state).courses.map(c => `course:${c.id}`), LOOSE_AREA, ...RECORD_KINDS.map(k => `records:${k}`)]);
  const keptColumns = { ...saved.columns };
  for (const [key, at] of Object.entries(columnsNow)) keptColumns[key] = Object.fromEntries(Object.entries({ ...keptColumns[key], ...at }).filter(([id]) => exists.has(id)));
  const places: MapPlaces = { slots: keptSlots, columns: Object.fromEntries(Object.entries(keptColumns).filter(([key]) => !key.includes(":") || exists.has(key.slice(0, key.lastIndexOf(":"))))) };
  return { areas, items, lines: [...joined.values()], connections, records: extra.records, width, height: Math.max(...bottoms, GAP * 2) + CONTROLS_H, places, areaOf };
}

/** Every area that has to be open for something to be seen: a note's folders, or a folder and those around it. */
export function areasToOpen(state: BrainState, target: string, rootFolderId?: string | null): string[] {
  const [type, id] = [target.slice(0, target.indexOf(":")), target.slice(target.indexOf(":") + 1)];
  const map = buildNoteMap(state, { width: 1200, rootFolderId, open: Object.fromEntries([...(state.noteFolders || []).map(f => f.id), ...studyOf(state).courses.map(c => `course:${c.id}`), LOOSE_AREA].map(a => [a, true])) });
  const parents = new Map(map.areas.map(a => [a.id, a.parent])), open: string[] = [];
  for (let at: string | undefined = type === "folder" ? (parents.has(id) ? id : undefined) : map.areaOf.get(target); at; at = parents.get(at)) open.push(at);
  return open;
}

/** What is under a point: the innermost area, and the place in it. */
export function placeAt(map: NoteMap, x: number, y: number): { area: MapArea; slot: number } | null {
  const area = map.areas.filter(a => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h).sort((a, b) => b.depth - a.depth)[0];
  if (!area) return null;
  const last = map.items.filter(i => i.area === area.id).reduce((n, i) => Math.max(n, i.slot), -1);
  const column = Math.max(0, Math.min(area.columns - 1, Math.floor((x - area.x - PAD) / area.cell))), row = Math.max(0, Math.floor((y - area.y - HEADER_H) / CELL_H));
  return { area, slot: Math.min(row * area.columns + column, Math.floor((last + area.columns) / area.columns) * area.columns + column) };
}
/** Puts a note in a place. A note already there trades with it. */
export function moveInArea(map: NoteMap, id: string, slot: number): MapPlaces {
  const [area, was] = map.places.slots[id] || [], slots = { ...map.places.slots };
  if (!area) return map.places;
  const other = map.items.find(i => i.area === area && i.slot === slot && i.id !== id);
  if (other) slots[other.id] = [area, was!];
  slots[id] = [area, slot];
  return { ...map.places, slots };
}
