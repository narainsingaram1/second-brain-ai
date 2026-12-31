import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUpRight, ChevronDown, ChevronRight, Columns2, Copy, FileText, Files, Folder, FolderInput, FolderPlus, Home, LayoutGrid,
  Link2, List as ListIcon, Mic, Network, Palette, PanelLeft, Pencil, Pin, PinOff, Plus, Search, Target, Trash2, X,
} from "lucide-react";
import type { BrainState, KnowledgeItem, NoteFolder, Workspace } from "../types";
import { NoteEditor } from "./NoteEditor";
import { useLectureRecorder } from "../hooks/useLectureRecorder";
import { FolderModal } from "./FolderModal";
import { FolderTree, RenameInput, WorkspaceGlyph, type DropBinding } from "./notes/FolderTree";
import { Menu, MenuDivider, MenuItem, MoveToList, byName } from "./notes/Menu";
import { folderMoveBlocked, folderPath, subtreeIds } from "../utils/noteFolders";
import { groupByDay, markNoteOpened, openedNotes, recentNotes, subscribeOpened, type RecentNote } from "../utils/recentNotes";
import { openPractice, type PracticeScope } from "../utils/practice";
import "../notes.css";
import { stripNoteImages } from "../utils/noteImages";
import { stripNoteFormatting } from "../utils/noteFormat";
import { extractNoteLinks, type UnlinkedMentionHit } from "../utils/noteLinks";
import { PageLoading } from "./AppSkeleton";

const NoteMap = lazy(() => import("./notes/NoteMap").then(module => ({ default: module.NoteMap })));
interface NotesWorkspaceProps {
  items: KnowledgeItem[];
  folders: NoteFolder[];
  workspaces?: Workspace[];
  brainState?: BrainState | null;
  /** Show only this folder and what's inside it (a workspace's Notes tab). */
  rootFolderId?: string;
  /** Folder to open first. */
  initialFolderId?: string | null;
  onOpenWorkspace?: (workspaceId: string) => void;
  onOpenInNotes?: (folderId: string) => void;
  onSaveNote: (note: KnowledgeItem) => void;
  onDeleteNote: (id: string) => void;
  onSaveFolder: (folder: NoteFolder) => void;
  onDeleteFolder: (id: string) => void;
  onLinkUnlinkedMention?: (hit: UnlinkedMentionHit, target: { id: string; title: string }) => void;
  openRouterKey?: string;
  selectedModel?: string;
  onGenerateTasks?: (tasks: { title: string; priority?: string }[]) => void;
  initialSelectedNote?: KnowledgeItem | null;
  onClearInitialSelectedNote?: () => void;
  /** Distinct ID when mounted in a split pane to avoid DOM/event collisions. */
  instanceId?: string;
  /** True when rendered inside a split pane (starts with folder sidebar tucked away). */
  inSplitPane?: boolean;
  /** Whether this pane currently owns global quick shortcuts like `synapse-new-note`. */
  isFocused?: boolean;
  /** Notifies parent split pane when the user opens or closes a specific note. */
  onSelectedNoteChange?: (noteId: string | null) => void;
  /** Notifies parent split pane when the user switches folders. */
  onFolderChange?: (folderId: string | null) => void;
  /** Asks for the map: "" for all of it, or the note or folder to show on it (knowledge:ID, folder:ID). */
  initialMap?: string | null;
  /** The user went on from a map that was asked for. */
  onMapLeft?: () => void;
  /** Opens a specific note directly in the split pane. */
  onOpenNoteInSplit?: (noteId: string, folderId?: string | null) => void;
}

type View = { kind: "folder"; id: string | null } | { kind: "recent" } | { kind: "all" } | { kind: "pinned" } | { kind: "map" };
type Sort = "updated" | "created" | "title";
type DragItem = { kind: "note" | "folder"; id: string };
interface Toast { message: string; undo?: () => void }

const ROOT_KEY = "__root__";
const SIDE_RECENT = 5;
const HOME_RECENT = 6;
/** Changing folders remounts this page, so the sidebar's scroll position is kept here. */
const sideScroll = new Map<string, number>();
const store = {
  get<T>(key: string, fallback: T): T {
    try { const raw = localStorage.getItem(`synapse.notes.${key}`); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
  },
  set(key: string, value: unknown) { try { localStorage.setItem(`synapse.notes.${key}`, JSON.stringify(value)); } catch { /* storage unavailable */ } },
};

const titleOf = (n: KnowledgeItem) => n.title || n.subject || "Untitled";
const plainCache = new WeakMap<KnowledgeItem, { content?: string; summary?: string; title?: string; text: string; words: number }>();
const plainInfo = (n: KnowledgeItem) => {
  const cached = plainCache.get(n);
  if (cached && cached.content === n.content && cached.summary === n.summary && cached.title === titleOf(n)) return cached;
  const text = stripNoteFormatting(stripNoteImages(n.content || (n.summary && n.summary !== titleOf(n) ? n.summary : "")))
    .replace(/@\[([^\]\n]+)\]\(synapse:\/\/[a-z]+\/[^\s)]+\)/g, "$1")
    .replace(/\[\[(?:[a-z]+:[^|\]]+\|)?([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => (b || a))
    .replace(/<\/(p|h\d|li|div|blockquote)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/^\s*(#{1,6}|>|[-*+]\s\[[ x]\]|[-*+]|\d+\.)\s+/gm, "").replace(/(\*\*|__|`{1,3}|~~)/g, "")
    .replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const entry = { content: n.content, summary: n.summary, title: titleOf(n), text, words };
  plainCache.set(n, entry);
  return entry;
};
const plainText = (n: KnowledgeItem) => plainInfo(n).text;
/** Preview text without a first line that only repeats the title. */
const previewText = (n: KnowledgeItem) => {
  const text = plainText(n);
  const [first, ...rest] = text.split("\n");
  return first.trim().toLowerCase() === titleOf(n).trim().toLowerCase() ? rest.join("\n").trim() : text;
};
function when(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (diff === 1) return "Yesterday";
  if (diff < 7) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const NotesWorkspace: React.FC<NotesWorkspaceProps> = ({
  items, folders, workspaces = [], brainState, rootFolderId, initialFolderId, onOpenWorkspace, onOpenInNotes,
  onSaveNote, onDeleteNote, onSaveFolder, onDeleteFolder, onLinkUnlinkedMention, openRouterKey, selectedModel, onGenerateTasks,
  initialSelectedNote, onClearInitialSelectedNote, instanceId, inSplitPane = false, isFocused = true,
  onSelectedNoteChange, onFolderChange, onOpenNoteInSplit, initialMap, onMapLeft,
}) => {
  const scopeRoot = rootFolderId ?? null;
  const rootFolder = rootFolderId ? folders.find(f => f.id === rootFolderId) : undefined;
  const scoped = !!rootFolderId;
  const prefix = scoped ? "ws." : "";
  const sidebarDomId = `${instanceId ? `${instanceId}-` : ""}${prefix}notes-sidebar`;

  const [view, setView] = useState<View>(initialMap != null ? { kind: "map" } : { kind: "folder", id: initialFolderId ?? scopeRoot });
  const [mapFocus, setMapFocus] = useState<string | null>(initialMap || null);
  const [selectedNote, setSelectedNote] = useState<KnowledgeItem | null>(initialSelectedNote || null);
  const [query, setQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [layout, setLayout] = useState<"grid" | "list">(() => store.get(`${prefix}layout`, "grid"));
  const [sort, setSort] = useState<Sort>(() => store.get(`${prefix}sort`, "updated"));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(store.get<string[]>("expanded", [])));
  const [sideOpen, setSideOpen] = useState(false);
  // Wide screens: the folder sidebar can be hidden to give notes the full width.
  const [sideCollapsed, setSideCollapsed] = useState<boolean>(() => inSplitPane ? true : store.get(`${prefix}sideCollapsed`, false));
  const rootRef = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState<{ id: string; where: "tree" | "grid" } | null>(null);
  const renamingId = renaming?.id ?? null;
  const setRenamingId = (id: string | null, where: "tree" | "grid" = "grid") => setRenaming(id ? { id, where } : null);
  const [drag, setDrag] = useState<DragItem | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [folderModal, setFolderModal] = useState<{ folder: NoteFolder | null; parentId: string | null } | null>(null);
  const itemsRef = useRef(items); itemsRef.current = items;
  const recorder = useLectureRecorder();
  const recordingNotes = useMemo(() => new Set(recorder.sessions.map(r => r.noteId)), [recorder.sessions]);
  const foldersRef = useRef(folders); foldersRef.current = folders;
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => store.set(`${prefix}layout`, layout), [layout, prefix]);
  useEffect(() => store.set(`${prefix}sort`, sort), [sort, prefix]);
  useEffect(() => store.set("expanded", [...expanded]), [expanded]);
  useEffect(() => { if (!inSplitPane) store.set(`${prefix}sideCollapsed`, sideCollapsed); }, [sideCollapsed, prefix, inSplitPane]);
  /** Too narrow for a docked sidebar (it opens over or above the page instead). */
  const isNarrow = () => inSplitPane
    ? (rootRef.current?.closest(".split-pane-body")?.clientWidth || 0) <= 767
    : typeof window !== "undefined" && window.matchMedia("(max-width: 960px)").matches;
  const toggleSidebar = () => {
    if (isNarrow()) setSideOpen(v => !v);
    else setSideCollapsed(v => !v);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // Quick "/" shortcut to jump to Notes search (ignored when typing or inside an open note).
  useEffect(() => {
    if (selectedNote || !isFocused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      e.preventDefault();
      if (isNarrow()) setSideOpen(true);
      else setSideCollapsed(false);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedNote, isFocused, inSplitPane]);

  useEffect(() => {
    if (!initialSelectedNote) return;
    setSelectedNote(initialSelectedNote);
    if (initialSelectedNote.folderId) setView({ kind: "folder", id: initialSelectedNote.folderId });
  }, [initialSelectedNote]);

  // Iris can ask for the map while Notes is already open.
  useEffect(() => {
    if (initialMap == null) return;
    setSelectedNote(null);
    setQuery("");
    setMapFocus(initialMap || null);
    setView({ kind: "map" });
  }, [initialMap]);

  // If the currently open note is deleted elsewhere (e.g. other split pane or AI), return to list.
  useEffect(() => {
    if (selectedNote && !items.some(n => n.id === selectedNote.id)) {
      setSelectedNote(null);
      onSelectedNoteChange?.(null);
      onClearInitialSelectedNote?.();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, selectedNote?.id]);

  const selectNote = (note: KnowledgeItem | null) => {
    setSelectedNote(note);
    setSideOpen(false);
    onSelectedNoteChange?.(note?.id ?? null);
  };

  const openNoteId = selectedNote?.id ?? null;
  useEffect(() => { if (openNoteId) markNoteOpened(openNoteId); }, [openNoteId]);
  const opened = useSyncExternalStore(subscribeOpened, openedNotes);

  const sideRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (sideRef.current) sideRef.current.scrollTop = sideScroll.get(sidebarDomId) || 0; }, [sidebarDomId]);
  // On narrow screens the sidebar covers an open note; Escape closes it.
  useEffect(() => {
    if (!sideOpen || !openNoteId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSideOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sideOpen, openNoteId]);

  // ---- Scope ------------------------------------------------------------------------------------
  const folderIds = useMemo(() => new Set(folders.map(f => f.id)), [folders]);
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);
  const subfolderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of folders) if (f.parentId) map.set(f.parentId, (map.get(f.parentId) || 0) + 1);
    return map;
  }, [folders]);
  const inScope = useMemo(() => (scoped ? subtreeIds(folders, rootFolderId!) : null), [folders, rootFolderId, scoped]);
  const scopeFolders = useMemo(() => (inScope ? folders.filter(f => inScope.has(f.id)) : folders), [folders, inScope]);
  /** A note's folder, treating a missing folder as "no folder". */
  const folderOfNote = (n: KnowledgeItem) => (n.folderId && folderIds.has(n.folderId) ? n.folderId : null);
  const scopeNotes = useMemo(
    () => (inScope ? items.filter(n => n.folderId && inScope.has(n.folderId)) : items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, inScope, folderIds],
  );

  const recent = useMemo(() => recentNotes(scopeNotes, opened), [scopeNotes, opened]);
  const notesByFolder = useMemo(() => {
    const map = new Map<string, KnowledgeItem[]>();
    for (const n of items) if (n.folderId) map.set(n.folderId, [...(map.get(n.folderId) || []), n]);
    for (const list of map.values()) list.sort((a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true, sensitivity: "base" }));
    return map;
  }, [items]);

  // Notes per folder, counting everything inside its subfolders too.
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    const parent = new Map(folders.map(f => [f.id, f.parentId || null]));
    for (const n of items) {
      const seen = new Set<string>();
      for (let p = n.folderId && parent.has(n.folderId) ? n.folderId : null; p && !seen.has(p); p = parent.get(p) || null) {
        seen.add(p);
        map.set(p, (map.get(p) || 0) + 1);
      }
    }
    return map;
  }, [items, folders]);

  const currentId = view.kind === "folder" ? view.id : null;
  const currentFolder = currentId ? folders.find(f => f.id === currentId) : undefined;
  const workspaceOf = (f?: NoteFolder) => (f?.workspaceId ? workspaces.find(w => w.id === f.workspaceId) : undefined);
  /** What a location is called on screen. */
  const placeOf = (id: string | null) => (id === scopeRoot ? "Home" : folders.find(f => f.id === id)?.name || "Home");
  const nameOf = (id: string | null) => (id ? folders.find(f => f.id === id)?.name || "folder" : "Notes");

  // If the open folder disappears (deleted elsewhere), fall back to the scope's top.
  useEffect(() => {
    if (view.kind === "folder" && view.id && !folderIds.has(view.id)) setView({ kind: "folder", id: scopeRoot });
  }, [view, folderIds, scopeRoot]);

  // Keep the open folder visible in the tree.
  useEffect(() => {
    if (!currentId) return;
    const ancestors = folderPath(folders, currentId).slice(0, -1).map(f => f.id);
    if (ancestors.some(id => !expanded.has(id))) setExpanded(prev => new Set([...prev, ...ancestors]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  // Opening a note reveals it in the tree.
  const openNoteFolder = openNoteId ? items.find(n => n.id === openNoteId)?.folderId || null : null;
  useEffect(() => {
    if (openNoteFolder) setExpanded(prev => new Set([...prev, ...folderPath(folders, openNoteFolder).map(f => f.id)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNoteId, openNoteFolder]);

  const crumbs = useMemo(() => {
    if (!currentId) return [];
    const path = folderPath(folders, currentId);
    return scoped ? path.slice(Math.max(0, path.findIndex(f => f.id === rootFolderId))) : path;
  }, [folders, currentId, scoped, rootFolderId]);

  const subfolders = useMemo(
    () => (view.kind === "folder" && !query ? scopeFolders.filter(f => (f.parentId || null) === currentId && f.id !== rootFolderId).sort(byName) : []),
    [scopeFolders, currentId, view.kind, query, rootFolderId],
  );
  const matchingFolders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? scopeFolders.filter(f => f.id !== rootFolderId && f.name.toLowerCase().includes(q)).sort(byName) : [];
  }, [scopeFolders, query, rootFolderId]);

  const baseNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list: KnowledgeItem[];
    if (q) list = scopeNotes.filter(n => `${titleOf(n)}\n${plainText(n)}\n${(n.tags || []).join(" ")}`.toLowerCase().includes(q));
    else if (view.kind === "recent") list = recent.map(r => r.note);
    else if (view.kind === "all") list = scopeNotes;
    else if (view.kind === "pinned") list = scopeNotes.filter(n => n.pinned);
    else list = items.filter(n => folderOfNote(n) === currentId);
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, scopeNotes, recent, view, currentId, query, folderIds]);

  const availableTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of baseNotes) {
      for (const raw of n.tags || []) {
        const tag = raw.trim();
        if (!tag) continue;
        map.set(tag, (map.get(tag) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
  }, [baseNotes]);

  useEffect(() => {
    if (activeTag && !availableTags.some(([t]) => t === activeTag)) setActiveTag(null);
  }, [activeTag, availableTags]);

  const notes = useMemo(() => {
    const filtered = activeTag ? baseNotes.filter(n => (n.tags || []).some(t => t.trim() === activeTag)) : baseNotes;
    if (view.kind === "recent" && !query) return filtered;
    const key = (n: KnowledgeItem) => (sort === "created" ? n.createdAt || "" : n.updatedAt || n.createdAt || "");
    return [...filtered].sort((a, b) => {
      if (view.kind !== "pinned" && !!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      if (sort === "title") return titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true, sensitivity: "base" });
      return key(b).localeCompare(key(a));
    });
  }, [baseNotes, activeTag, view.kind, sort, query]);

  const pinnedCount = useMemo(() => scopeNotes.filter(n => n.pinned).length, [scopeNotes]);

  // ---- Actions ----------------------------------------------------------------------------------
  const showToast = (message: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), 6000);
  };
  const go = (next: View) => {
    if (selectedNote) { selectNote(null); onClearInitialSelectedNote?.(); }
    setView(next);
    setQuery("");
    setActiveTag(null);
    setSideOpen(false);
    if (next.kind === "folder") onFolderChange?.(next.id);
    if (next.kind !== "map") onMapLeft?.();
  };
  const toggle = (id: string, open?: boolean) =>
    setExpanded(prev => { const s = new Set(prev); (open ?? !s.has(id)) ? s.add(id) : s.delete(id); return s; });

  const createNote = () => {
    const now = new Date().toISOString();
    const folderId = view.kind === "folder" ? currentId : scopeRoot;
    const note: KnowledgeItem = {
      id: `note-${Date.now()}`, title: "Untitled", subject: "Untitled", content: "", summary: "", folderId,
      status: "Synthesized", startDate: now.slice(0, 10), endDate: now.slice(0, 10), domain: nameOf(folderId),
      createdAt: now, updatedAt: now, tags: [], pinned: false, favorite: false,
    };
    onSaveNote(note);
    selectNote(note);
  };
  // The phone layout's header "+" creates a note in whatever folder is open here.
  const createNoteRef = useRef(createNote);
  createNoteRef.current = createNote;
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  useEffect(() => {
    const onNew = (event: Event) => {
      const targetPane = (event as CustomEvent<{ paneId?: string } | undefined>).detail?.paneId;
      if (targetPane && instanceId && targetPane !== instanceId) return;
      if (!targetPane && !isFocusedRef.current) return;
      createNoteRef.current();
    };
    window.addEventListener("synapse-new-note", onNew);
    return () => window.removeEventListener("synapse-new-note", onNew);
  }, [instanceId]);

  /** A new note that starts recording as soon as it opens. */
  const [recordOnOpen, setRecordOnOpen] = useState<string | null>(null);
  const recordNote = () => {
    const now = new Date();
    const iso = now.toISOString();
    const folderId = view.kind === "folder" ? currentId : scopeRoot;
    const title = `Recording · ${now.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
    const note: KnowledgeItem = {
      id: `note-${Date.now()}`, title, subject: title, content: "", summary: "", folderId,
      status: "Synthesized", startDate: iso.slice(0, 10), endDate: iso.slice(0, 10), domain: nameOf(folderId),
      createdAt: iso, updatedAt: iso, tags: [], pinned: false, favorite: false,
    };
    onSaveNote(note);
    setRecordOnOpen(note.id);
    selectNote(note);
  };

  const createFolder = (parentId: string | null) => {
    const siblings = new Set(folders.filter(f => (f.parentId || null) === parentId).map(f => f.name.toLowerCase()));
    let name = "New folder";
    for (let i = 2; siblings.has(name.toLowerCase()); i++) name = `New folder ${i}`;
    const now = new Date().toISOString();
    const parent = folders.find(f => f.id === parentId);
    const folder: NoteFolder = { id: `folder-${Date.now()}`, name, parentId, color: parent?.workspaceId ? "slate" : parent?.color || "slate", createdAt: now, updatedAt: now };
    onSaveFolder(folder);
    if (parentId) toggle(parentId, true);
    setView({ kind: "folder", id: parentId });
    setQuery("");
    setRenamingId(folder.id);
  };

  const renameFolder = (id: string, name: string | null) => {
    setRenamingId(null);
    const f = foldersRef.current.find(x => x.id === id);
    if (f && name && name !== f.name && !f.workspaceId) onSaveFolder({ ...f, name, updatedAt: new Date().toISOString() });
  };

  const deleteFolder = (f: NoteFolder) => {
    const n = counts.get(f.id) || 0;
    const subs = folders.filter(x => x.parentId === f.id).length;
    const inside = [n && plural(n, "note"), subs && plural(subs, "subfolder")].filter(Boolean).join(" and ");
    if (!confirm(`Delete “${f.name}”?${inside ? ` Its ${inside} move up to ${placeOf(f.parentId || null)}.` : ""}`)) return;
    if (currentId === f.id) setView({ kind: "folder", id: f.parentId || scopeRoot });
    onDeleteFolder(f.id);
  };

  const deleteNote = (n: KnowledgeItem) => {
    if (confirm(`Delete “${titleOf(n)}”? This can't be undone.`)) onDeleteNote(n.id);
  };

  const duplicateNote = (n: KnowledgeItem) => {
    const now = new Date().toISOString();
    onSaveNote({ ...n, id: `note-${Date.now()}`, title: `${titleOf(n)} copy`, subject: `${titleOf(n)} copy`, createdAt: now, updatedAt: now, pinned: false });
    showToast(`Duplicated “${titleOf(n)}”`);
  };

  const togglePin = (n: KnowledgeItem) => onSaveNote({ ...n, pinned: !n.pinned, updatedAt: new Date().toISOString() });

  // ---- Moving (drag and drop, or "Move to…") -----------------------------------------------------
  const canMove = (item: DragItem, target: string | null) => {
    if (item.kind === "note") {
      const n = items.find(x => x.id === item.id);
      return !!n && folderOfNote(n) !== target;
    }
    const f = folders.find(x => x.id === item.id);
    return !!f && item.id !== target && (f.parentId || null) !== target && !folderMoveBlocked(folders, item.id, target);
  };

  const move = (item: DragItem, target: string | null) => {
    if (!canMove(item, target)) return;
    const where = placeOf(target);
    if (item.kind === "note") {
      const n = items.find(x => x.id === item.id)!;
      const from = n.folderId || null;
      onSaveNote({ ...n, folderId: target });
      showToast(`Moved “${titleOf(n)}” to ${where}`, () => {
        const latest = itemsRef.current.find(x => x.id === n.id);
        if (latest) onSaveNote({ ...latest, folderId: from });
      });
    } else {
      const f = folders.find(x => x.id === item.id)!;
      const from = f.parentId || null;
      onSaveFolder({ ...f, parentId: target, updatedAt: new Date().toISOString() });
      if (target) toggle(target, true);
      showToast(`Moved “${f.name}” to ${where}`, () => {
        const latest = foldersRef.current.find(x => x.id === f.id);
        if (latest && !folderMoveBlocked(foldersRef.current, f.id, from)) onSaveFolder({ ...latest, parentId: from, updatedAt: new Date().toISOString() });
      });
    }
  };

  const targetOf = (key: string) => (key === ROOT_KEY ? scopeRoot : key);
  const drop = (key: string): DropBinding => ({
    onDragOver: e => {
      if (!drag) return;
      if (canMove(drag, targetOf(key))) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }
      if (over !== key) setOver(key);
    },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(o => (o === key ? null : o)); },
    onDrop: e => {
      e.preventDefault();
      e.stopPropagation();
      const item = drag;
      setOver(null);
      setDrag(null);
      if (item) move(item, targetOf(key));
    },
    "data-drop": drag && over === key ? (canMove(drag, targetOf(key)) ? "ok" : "no") : undefined,
  });
  const dragSource = (kind: DragItem["kind"], id: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = "move";
      const label = kind === "note" ? titleOf(items.find(n => n.id === id)!) : folders.find(f => f.id === id)?.name || "";
      e.dataTransfer.setData("text/plain", label);
      // Changing the page during dragstart can cancel the drag in some browsers, so mark it a tick later.
      window.setTimeout(() => setDrag({ kind, id }), 0);
    },
    onDragEnd: () => { setDrag(null); setOver(null); },
  });

  const moveMenu = (item: DragItem, current: string | null, close: () => void, back: () => void) => (
    <MoveToList folders={scopeFolders} rootId={scopeRoot} rootLabel={scoped ? rootFolder?.name || "Workspace" : "Home (no folder)"}
      currentId={current} blocked={target => !canMove(item, target)} onBack={back}
      onPick={target => { close(); move(item, target); }} />
  );

  // Outgoing + incoming link count per note, so connected notes show a quiet link counter
  const linkedNotes = brainState?.knowledgeItems;
  const linkCounts = useMemo(() => {
    // Only note destinations affect these counts.
    const linkState = linkedNotes ? { knowledgeItems: linkedNotes } : undefined;
    const map = new Map<string, number>();
    for (const n of items) {
      const links = extractNoteLinks(n, linkState);
      if (links.length) map.set(n.id, (map.get(n.id) || 0) + links.length);
      for (const link of links) {
        if (link.type === "knowledge" && link.id && link.id !== n.id) {
          map.set(link.id, (map.get(link.id) || 0) + 1);
        }
      }
    }
    return map;
  }, [items, linkedNotes]);

  const openNoteById = (id: string) => {
    const found = itemsRef.current.find(n => n.id === id);
    if (found) {
      selectNote(found);
      // Going back to the map finds it where you left off.
      if (view.kind === "map") setMapFocus(`knowledge:${id}`);
    }
  };

  const createLinkedNote = (title: string) => {
    const clean = title.trim() || "Untitled";
    const existing = itemsRef.current.find(n => titleOf(n).toLowerCase() === clean.toLowerCase());
    if (existing) {
      selectNote(existing);
      return;
    }
    const now = new Date().toISOString();
    const folderId = selectedNote?.folderId ?? (view.kind === "folder" ? currentId : scopeRoot);
    const note: KnowledgeItem = {
      id: `note-${Date.now()}`, title: clean, subject: clean, content: "", summary: "", folderId,
      status: "Synthesized", startDate: now.slice(0, 10), endDate: now.slice(0, 10), domain: nameOf(folderId),
      createdAt: now, updatedAt: now, tags: [], pinned: false, favorite: false,
    };
    onSaveNote(note);
    selectNote(note);
    showToast(`Created linked note “${clean}”`);
  };

  // ---- Pieces ------------------------------------------------------------------------------------
  const folderMenu = (f: NoteFolder) => (
    <Menu label={`Options for ${f.name}`}>
      {({ close, page, setPage }) => page === "move" ? moveMenu({ kind: "folder", id: f.id }, f.parentId || null, close, () => setPage("main")) : (
        <>
          {f.workspaceId && onOpenWorkspace && !scoped && <MenuItem icon={ArrowUpRight} onSelect={() => { close(); onOpenWorkspace(f.workspaceId!); }}>Open workspace</MenuItem>}
          <MenuItem icon={Target} onSelect={() => { close(); openPractice({ kind: "folder", id: f.id }); }}>Practice this folder</MenuItem>
          <MenuItem icon={FolderPlus} onSelect={() => { close(); createFolder(f.id); }}>New folder inside</MenuItem>
          {!f.workspaceId && <>
            <MenuItem icon={Pencil} onSelect={() => { close(); setRenamingId(f.id); }}>Rename</MenuItem>
            <MenuItem icon={Palette} onSelect={() => { close(); setFolderModal({ folder: f, parentId: f.parentId || null }); }}>Color & location</MenuItem>
            <MenuItem icon={FolderInput} onSelect={() => setPage("move")}>Move to…</MenuItem>
            <MenuDivider />
            <MenuItem icon={Trash2} danger onSelect={() => { close(); deleteFolder(f); }}>Delete folder</MenuItem>
          </>}
        </>
      )}
    </Menu>
  );

  const noteMenu = (n: KnowledgeItem) => (
    <Menu label={`Options for ${titleOf(n)}`}>
      {({ close, page, setPage }) => page === "move" ? moveMenu({ kind: "note", id: n.id }, folderOfNote(n), close, () => setPage("main")) : (
        <>
          {onOpenNoteInSplit && (
            <MenuItem icon={Columns2} onSelect={() => { close(); onOpenNoteInSplit(n.id, folderOfNote(n)); }}>Open in split pane</MenuItem>
          )}
          <MenuItem icon={Target} onSelect={() => { close(); openPractice({ kind: "notes", ids: [n.id] }); }}>Practice this note</MenuItem>
          <MenuItem icon={n.pinned ? PinOff : Pin} onSelect={() => { close(); togglePin(n); }}>{n.pinned ? "Unpin" : "Pin to top"}</MenuItem>
          <MenuItem icon={FolderInput} onSelect={() => setPage("move")}>Move to…</MenuItem>
          <MenuItem icon={Copy} onSelect={() => { close(); duplicateNote(n); }}>Duplicate</MenuItem>
          <MenuDivider />
          <MenuItem icon={Trash2} danger onSelect={() => { close(); deleteNote(n); }}>Delete note</MenuItem>
        </>
      )}
    </Menu>
  );

  const folderChip = (n: KnowledgeItem) => {
    const id = folderOfNote(n);
    if (!id || id === rootFolderId) return null;
    const f = folderById.get(id);
    if (!f) return null;
    return <span className="nx-chip"><span className={`nx-dot nx-c-${f.color || "slate"}`} />{f.name}</span>;
  };
  const showLocation = view.kind !== "folder" || !!query;
  const recentTime = (r: RecentNote) => `${r.action} ${when(new Date(r.at).toISOString()).replace("Yesterday", "yesterday")}`;

  const folderTile = (f: NoteFolder) => {
    const ws = workspaceOf(f);
    const subs = subfolderCounts.get(f.id) || 0;
    const n = counts.get(f.id) || 0;
    return (
      <div key={f.id} className={`nx-folder ${drag?.id === f.id ? "is-dragging" : ""}`} role="button" tabIndex={0}
        {...drop(f.id)} {...(f.workspaceId ? {} : dragSource("folder", f.id))}
        onClick={() => renamingId !== f.id && go({ kind: "folder", id: f.id })}
        onKeyDown={e => { if (e.key === "Enter" && renamingId !== f.id) go({ kind: "folder", id: f.id }); }}>
        <span className={`nx-folder-icon nx-c-${f.color || "slate"}`}>{ws ? <WorkspaceGlyph workspace={ws} size={18} /> : <Folder size={18} />}</span>
        <div className="nx-folder-text">
          {renaming?.id === f.id && renaming.where === "grid"
            ? <RenameInput initial={f.name} onDone={name => renameFolder(f.id, name)} className="nx-rename nx-rename-tile" />
            : <strong title={f.name}>{f.name}</strong>}
          <span>{[plural(n, "note"), subs ? plural(subs, "folder") : ""].filter(Boolean).join(" · ")}</span>
        </div>
        {folderMenu(f)}
      </div>
    );
  };

  const noteCard = (n: KnowledgeItem, time = when(n.updatedAt || n.createdAt), located = showLocation) => {
    const text = previewText(n);
    return (
      <article key={n.id} className={`nx-card ${drag?.id === n.id ? "is-dragging" : ""}`} tabIndex={0} {...dragSource("note", n.id)}
        onClick={() => selectNote(n)} onKeyDown={e => { if (e.key === "Enter") selectNote(n); }}>
        <div className="nx-card-top">
          <h3>{titleOf(n)}</h3>
          {n.pinned && <Pin size={13} className="nx-pin" aria-label="Pinned" />}
          {noteMenu(n)}
        </div>
        <p className={text ? "" : "is-empty"}>{text || "Empty note"}</p>
        <footer>
          {located && folderChip(n)}
          {(n.tags || []).slice(0, 2).map(t => <span key={t} className="nx-tag">#{t}</span>)}
          {(linkCounts.get(n.id) || 0) > 0 && (
            <span className="nx-card-links" title={`${linkCounts.get(n.id)} connections`}>
              <Link2 size={11} />
              {linkCounts.get(n.id)}
            </span>
          )}
          {(n.transcript || recordingNotes.has(n.id)) && <Mic size={12} className="nx-pin" aria-label={recordingNotes.has(n.id) ? "Recording" : "Has a transcript"} />}
          <time>{time}</time>
        </footer>
      </article>
    );
  };

  const noteRow = (n: KnowledgeItem, time = when(n.updatedAt || n.createdAt), located = showLocation) => {
    const { words } = plainInfo(n);
    const text = previewText(n);
    const linksCount = linkCounts.get(n.id) || 0;
    const isRec = recordingNotes.has(n.id);
    return (
      <div key={n.id} className={`nx-row ${drag?.id === n.id ? "is-dragging" : ""}`} role="button" tabIndex={0} {...dragSource("note", n.id)}
        onClick={() => selectNote(n)} onKeyDown={e => { if (e.key === "Enter") selectNote(n); }}>
        <FileText size={15} className="nx-row-icon" />
        <div className="nx-row-main">
          <strong>
            <span className="nx-row-title">{titleOf(n)}</span>
            {n.pinned && <Pin size={11} className="nx-pin" aria-label="Pinned" />}
            {(n.transcript || isRec) && <Mic size={11} className={`nx-pin ${isRec ? "is-rec" : ""}`} aria-label={isRec ? "Recording" : "Has a transcript"} />}
          </strong>
          <span>{text.split("\n")[0] || "Empty note"}</span>
        </div>
        <div className="nx-row-meta">
          {located && folderChip(n)}
          {(n.tags || []).slice(0, 2).map(t => <span key={t} className="nx-tag nx-row-tag">#{t}</span>)}
          {linksCount > 0 && (
            <span className="nx-card-links" title={`${linksCount} connections`}>
              <Link2 size={11} />
              {linksCount}
            </span>
          )}
          <span className="nx-row-words">{plural(words, "word")}</span>
          <time>{time}</time>
        </div>
        {noteMenu(n)}
      </div>
    );
  };

  const folderName = (n: KnowledgeItem) => folderById.get(folderOfNote(n) || "")?.name;
  const sideNote = (n: KnowledgeItem, detail?: string) => (
    <button key={n.id} type="button" className={`nx-nav-row nx-side-note ${openNoteId === n.id ? "is-active" : ""}`} aria-current={openNoteId === n.id ? "page" : undefined}
      title={titleOf(n)} {...dragSource("note", n.id)} onClick={() => selectNote(n)}>
      <FileText size={14} /><span>{titleOf(n)}</span>{detail && <small>{detail}</small>}
    </button>
  );
  /** The page (not an open note or a search) is what the sidebar highlights. */
  const listing = !selectedNote && !query;

  const treeProps = {
    folders: scopeFolders, activeId: selectedNote ? null : currentId, activeNoteId: openNoteId, expanded, counts, notesByFolder, onOpenNote: selectNote, workspaces, renamingId: renaming?.where === "tree" ? renaming.id : null,
    onToggle: toggle, onOpen: (id: string) => go({ kind: "folder", id }), onNewSubfolder: createFolder,
    onRenameStart: (id: string) => setRenamingId(id, "tree"), onRenameDone: renameFolder, drop, drag: dragSource,
  };
  const workspaceFolders = scoped ? [] : folders.filter(f => f.workspaceId && !f.parentId);

  // ---- Heading text ------------------------------------------------------------------------------
  const currentWs = workspaceOf(currentFolder);
  const atScopeRoot = view.kind === "folder" && currentId === scopeRoot;
  const isHome = atScopeRoot && !query;
  const folderCount = scopeFolders.length - (scoped ? 1 : 0);
  const title = query ? "Search" : view.kind === "map" ? "Map" : view.kind === "all" ? "All notes" : view.kind === "pinned" ? "Pinned" : view.kind === "recent" ? "Recent" : atScopeRoot ? "Home" : currentFolder?.name || "Home";
  const subtitle = query
    ? `${plural(notes.length, "note")}${matchingFolders.length ? ` and ${plural(matchingFolders.length, "folder")}` : ""} match “${query.trim()}”`
    : view.kind === "map"
      ? "Your folders, and how the notes in them connect"
      : isHome
      ? [plural(scopeNotes.length, "note"), folderCount ? plural(folderCount, "folder") : ""].filter(Boolean).join(" in ")
      : view.kind === "recent"
      ? "Notes you opened or edited lately"
      : view.kind === "folder"
      ? [subfolders.length ? plural(subfolders.length, "folder") : "", plural(notes.length, "note")].filter(Boolean).join(" · ")
      : plural(notes.length, "note");

  /** Practice covers what is on the page: these results, this folder, or what the last week added. */
  const practiceScope = (): PracticeScope => query || activeTag || view.kind === "pinned" ? { kind: "notes", ids: notes.map(n => n.id), title: query ? `Notes matching “${query.trim()}”` : activeTag ? `#${activeTag}` : "Pinned" }
    : view.kind === "folder" && currentId ? { kind: "folder", id: currentId } : scopeRoot ? { kind: "folder", id: scopeRoot } : { kind: view.kind === "all" ? "all" : "week" };
  const showHomeRecent = isHome && !activeTag && recent.length > 0;
  const empty = !showHomeRecent && !notes.length && !subfolders.length && !matchingFolders.length;

  return (
    <div ref={rootRef} className={`nx ${scoped ? "nx-scoped" : ""} ${drag ? "is-dragging" : ""} ${sideCollapsed ? "is-side-collapsed" : ""} ${selectedNote ? "is-reading" : ""}`}>
      {selectedNote && sideOpen && <button type="button" className="nx-scrim" aria-label="Close sidebar" onClick={() => setSideOpen(false)} />}
      <aside ref={sideRef} onScroll={e => sideScroll.set(sidebarDomId, e.currentTarget.scrollTop)} className={`nx-side ${sideOpen ? "is-open" : ""}`} aria-label="Notes navigation" id={sidebarDomId}>
        <label className="nx-search">
          <Search size={14} />
          <input
            ref={searchInputRef}
            type="search"
            placeholder={scoped ? "Search these notes" : "Search notes"}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape" && query) { e.stopPropagation(); setQuery(""); } }}
          />
          {query
            ? <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={13} /></button>
            : !selectedNote && <kbd className="nx-search-kbd" aria-hidden="true">/</kbd>}
        </label>

        {selectedNote && query.trim() ? (
          <section className="nx-side-group" aria-live="polite">
            <h2>{notes.length ? plural(notes.length, "result") : "No matches"}</h2>
            {notes.slice(0, 30).map(n => sideNote(n, folderName(n)))}
            {!notes.length && <p className="nx-side-empty">Try a different word, or check the spelling.</p>}
          </section>
        ) : <>
        <nav className="nx-nav">
          <button type="button" className={`nx-nav-row ${atScopeRoot && listing ? "is-active" : ""}`} {...drop(ROOT_KEY)} onClick={() => go({ kind: "folder", id: scopeRoot })}>
            <Home size={15} /><span>Home</span>
          </button>
          <button type="button" className={`nx-nav-row ${view.kind === "all" && listing ? "is-active" : ""}`} onClick={() => go({ kind: "all" })}>
            <Files size={15} /><span>All notes</span><em>{scopeNotes.length || ""}</em>
          </button>
          <button type="button" className={`nx-nav-row ${view.kind === "pinned" && listing ? "is-active" : ""}`} onClick={() => go({ kind: "pinned" })}>
            <Pin size={15} /><span>Pinned</span><em>{pinnedCount || ""}</em>
          </button>
          {brainState && (
            <button type="button" className={`nx-nav-row ${view.kind === "map" && listing ? "is-active" : ""}`} onClick={() => { setMapFocus(null); go({ kind: "map" }); }}>
              <Network size={15} /><span>Map</span>
            </button>
          )}
        </nav>

        {recent.length > 0 && (
          <section className="nx-side-group">
            <h2>
              Recent
              {recent.length > SIDE_RECENT && <button type="button" className="nx-side-more" aria-label="See all recent notes" onClick={() => go({ kind: "recent" })}>See all</button>}
            </h2>
            {recent.slice(0, SIDE_RECENT).map(r => sideNote(r.note))}
          </section>
        )}
        {workspaceFolders.length > 0 && (
          <section className="nx-side-group">
            <h2>Workspaces</h2>
            <FolderTree {...treeProps} parentId={null} only={f => !!f.workspaceId} />
          </section>
        )}
        <section className="nx-side-group">
          <h2>
            Folders
            <button type="button" className="nx-icon-btn" aria-label="New folder" onClick={() => createFolder(scopeRoot)}><Plus size={14} /></button>
          </h2>
          {scopeFolders.some(f => (f.parentId || null) === scopeRoot && !f.workspaceId)
            ? <FolderTree {...treeProps} parentId={scopeRoot} only={f => !f.workspaceId} />
            : <p className="nx-side-empty">No folders yet</p>}
        </section>
        {scoped && rootFolderId && onOpenInNotes && (
          <button type="button" className="nx-side-link" onClick={() => onOpenInNotes(currentId || rootFolderId)}>
            Open in Notes <ArrowUpRight size={14} />
          </button>
        )}
        </>}
      </aside>

      {selectedNote ? (
      <div className="note-page">
        <NoteEditor
          key={selectedNote.id}
          note={items.find(n => n.id === selectedNote.id) ?? selectedNote}
          recordOnOpen={recordOnOpen === selectedNote.id}
          folders={scopeFolders}
          brainState={brainState}
          inSplitPane={inSplitPane}
          onToggleSidebar={toggleSidebar}
          backLabel={title}
          onOpenInSplit={onOpenNoteInSplit ? id => onOpenNoteInSplit(id, selectedNote.folderId) : undefined}
          // The editor also saves as it closes, when another note may already be open: keep that one open.
          onSave={updated => { onSaveNote(updated); setSelectedNote(current => (current?.id === updated.id ? updated : current)); }}
          onDelete={id => { onDeleteNote(id); selectNote(null); onClearInitialSelectedNote?.(); }}
          onBack={() => { selectNote(null); onClearInitialSelectedNote?.(); }}
          onOpenNoteById={openNoteById}
          onCreateLinkedNote={createLinkedNote}
          onSaveFolder={onSaveFolder}
          onOpenFullGraph={nodeId => {
            selectNote(null);
            onClearInitialSelectedNote?.();
            setMapFocus(nodeId || `knowledge:${selectedNote.id}`);
            setView({ kind: "map" });
          }}
          onLinkUnlinkedMention={onLinkUnlinkedMention}
          openRouterKey={openRouterKey}
          selectedModel={selectedModel}
          onGenerateTasks={onGenerateTasks}
        />
      </div>
      ) : (
      <main className="nx-main">
        <header className="nx-head">
          <button type="button" className="nx-side-toggle" onClick={toggleSidebar}
            aria-controls={sidebarDomId} aria-label="Toggle folders sidebar"
            title={sideCollapsed ? "Show sidebar" : "Hide sidebar"}>
            <PanelLeft size={17} />
          </button>
          <div className="nx-head-text">
            {crumbs.length > (scoped ? 1 : 0) && !query && view.kind === "folder" && (
              <nav className="nx-crumbs" aria-label="Folder path">
                {!scoped && <><button type="button" {...drop(ROOT_KEY)} onClick={() => go({ kind: "folder", id: null })}>Home</button><ChevronRight size={13} /></>}
                {crumbs.slice(0, -1).map((f, i) => (
                  <React.Fragment key={f.id}>
                    <button type="button" {...drop(scoped && i === 0 ? ROOT_KEY : f.id)} onClick={() => go({ kind: "folder", id: f.id })}>{scoped && i === 0 ? "Home" : f.name}</button>
                    <ChevronRight size={13} />
                  </React.Fragment>
                ))}
              </nav>
            )}
            <h1>
              {view.kind === "folder" && currentFolder && !atScopeRoot && <span className={`nx-title-dot nx-c-${currentFolder.color || "slate"}`} />}
              {title}
            </h1>
            <p>
              {subtitle}
              {currentWs && !scoped && onOpenWorkspace && !query && view.kind === "folder" && (
                <button type="button" className="nx-inline-link" onClick={() => onOpenWorkspace(currentWs.id)}>
                  Open {currentWs.name} workspace <ArrowUpRight size={13} />
                </button>
              )}
            </p>
          </div>
          <div className="nx-head-actions">
            {view.kind !== "map" && <>
              {(query || (view.kind !== "recent" && notes.length > 1)) && <label className="nx-sort">
                <span className="nx-sort-label">
                  {sort === "updated" ? "Edited" : sort === "created" ? "Created" : "Title"}
                  <ChevronDown size={13} aria-hidden="true" />
                </span>
                <select aria-label="Sort notes" value={sort} onChange={e => setSort(e.target.value as Sort)}>
                  <option value="updated">Last edited</option>
                  <option value="created">Date created</option>
                  <option value="title">Title</option>
                </select>
              </label>}
              <div className="nx-seg" role="group" aria-label="Layout">
                <button type="button" aria-pressed={layout === "grid"} aria-label="Cards" title="Cards" onClick={() => setLayout("grid")}><LayoutGrid size={14} /></button>
                <button type="button" aria-pressed={layout === "list"} aria-label="List" title="List" onClick={() => setLayout("list")}><ListIcon size={14} /></button>
              </div>
              <span className="nx-head-divider" aria-hidden="true" />
            </>}
            {view.kind === "folder" && !query && (
              <button type="button" className="nx-btn nx-btn-quiet nx-btn-icon" onClick={() => createFolder(currentId)} aria-label="New folder" title="New folder"><FolderPlus size={15} /></button>
            )}
            {scopeNotes.length > 0 && <button type="button" className="nx-btn nx-btn-quiet" onClick={() => openPractice(practiceScope())} title="Answer new questions made from these notes"><Target size={14} /> Practice</button>}
            <button type="button" className="nx-btn nx-btn-quiet" onClick={recordNote} title="New note that records a lecture or meeting and writes notes from it"><Mic size={14} /> Record</button>
            <button type="button" className="nx-btn nx-btn-primary" onClick={createNote}><Plus size={14} strokeWidth={2.4} /> New note</button>
          </div>
        </header>

        {view.kind === "map" && !query && brainState ? (
          <Suspense fallback={<PageLoading label="Loading the map…" />}>
            <NoteMap
              state={brainState}
              rootFolderId={rootFolderId}
              focus={mapFocus}
              onOpenNote={openNoteById}
              onOpenFolder={id => go({ kind: "folder", id })}
              onMoveNote={(id, folderId) => move({ kind: "note", id }, folderId)}
            />
          </Suspense>
        ) : <>
        {drag && <p className="nx-hint" role="status">Drop on a folder to move it there</p>}

        {availableTags.length > 0 && (
          <div className="nx-tag-bar" role="group" aria-label="Filter notes by tag">
            <button
              type="button"
              className="nx-tag-pill"
              aria-pressed={activeTag === null}
              onClick={() => setActiveTag(null)}
            >
              All
            </button>
            {availableTags.map(([tag, count]) => (
              <button
                key={tag}
                type="button"
                className="nx-tag-pill"
                aria-pressed={activeTag === tag}
                onClick={() => setActiveTag(prev => (prev === tag ? null : tag))}
              >
                <span>#{tag}</span>
                <em>{count}</em>
              </button>
            ))}
          </div>
        )}

        {showHomeRecent && (
          <section className="nx-section">
            <h2 className="nx-section-head">
              Recent
              {recent.length > HOME_RECENT && <button type="button" onClick={() => go({ kind: "recent" })}>See all</button>}
            </h2>
            {layout === "grid"
              ? <div className="nx-cards">{recent.slice(0, HOME_RECENT).map(r => noteCard(r.note, recentTime(r), true))}</div>
              : <div className="nx-rows">{recent.slice(0, HOME_RECENT).map(r => noteRow(r.note, recentTime(r), true))}</div>}
          </section>
        )}

        {!query && view.kind === "folder" && currentId === null && !scoped && subfolders.some(f => f.workspaceId) && (
          <section className="nx-section">
            <h2>Workspaces</h2>
            <div className="nx-folders">{subfolders.filter(f => f.workspaceId).map(folderTile)}</div>
          </section>
        )}
        {(query ? matchingFolders : subfolders.filter(f => !f.workspaceId)).length > 0 && (
          <section className="nx-section">
            <h2>Folders</h2>
            <div className="nx-folders">{(query ? matchingFolders : subfolders.filter(f => !f.workspaceId)).map(folderTile)}</div>
          </section>
        )}

        {view.kind === "recent" && !query && groupByDay(recent.filter(r => !activeTag || notes.includes(r.note))).map(group => (
          <section className="nx-section" key={group.label}>
            <h2>{group.label}</h2>
            {layout === "grid"
              ? <div className="nx-cards">{group.items.map(r => noteCard(r.note, recentTime(r)))}</div>
              : <div className="nx-rows">{group.items.map(r => noteRow(r.note, recentTime(r)))}</div>}
          </section>
        ))}

        {notes.length > 0 && (view.kind !== "recent" || query) && (
          <section className="nx-section">
            {(subfolders.length > 0 || matchingFolders.length > 0 || showHomeRecent) && <h2>{isHome ? "Not in a folder" : "Notes"}</h2>}
            {layout === "grid"
              ? <div className="nx-cards">{notes.map(n => noteCard(n))}</div>
              : <div className="nx-rows">{notes.map(n => noteRow(n))}</div>}
          </section>
        )}

        {empty && (
          <div className="nx-empty" {...(view.kind === "folder" && !query ? drop(currentId === scopeRoot ? ROOT_KEY : currentId!) : {})}>
            <span className="nx-empty-icon">{query ? <Search size={20} /> : view.kind === "pinned" ? <Pin size={20} /> : <FileText size={20} />}</span>
            <h3>{query ? "Nothing matches" : activeTag ? `No notes tagged #${activeTag}` : view.kind === "pinned" ? "No pinned notes" : view.kind === "all" || view.kind === "recent" || isHome ? "No notes yet" : "This folder is empty"}</h3>
            <p>{query ? "Try a different word, or check the spelling." : activeTag ? "Clear the tag filter to see all notes in this view." : view.kind === "pinned" ? "Pin a note from its menu to keep it here." : view.kind !== "folder" || isHome ? "Write your first note, or record a lecture and get notes from it." : "Write a note here, or drop notes onto this folder in the sidebar."}</p>
            {activeTag ? (
              <div className="nx-empty-actions">
                <button type="button" className="nx-btn" onClick={() => setActiveTag(null)}>Clear tag filter</button>
              </div>
            ) : !query && view.kind !== "pinned" && (
              <div className="nx-empty-actions">
                <button type="button" className="nx-btn" onClick={recordNote} title="New note that records a lecture or meeting and writes notes from it"><Mic size={15} /> Record</button>
            <button type="button" className="nx-btn nx-btn-primary" onClick={createNote}><Plus size={15} /> New note</button>
                {view.kind === "folder" && <button type="button" className="nx-btn" onClick={() => createFolder(currentId)}><FolderPlus size={15} /> New folder</button>}
              </div>
            )}
          </div>
        )}
        </>}
      </main>
      )}

      {toast && (
        <div className="nx-toast" role="status">
          <span>{toast.message}</span>
          {toast.undo && <button type="button" onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
          <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}><X size={14} /></button>
        </div>
      )}

      <FolderModal
        isOpen={!!folderModal}
        onClose={() => setFolderModal(null)}
        folder={folderModal?.folder || null}
        folders={scopeFolders}
        rootId={scopeRoot}
        rootLabel={scoped ? rootFolder?.name || "Workspace" : "Top level"}
        defaultParentId={folderModal?.parentId ?? scopeRoot}
        onSave={onSaveFolder}
        onDelete={id => { const f = folders.find(x => x.id === id); if (f) deleteFolder(f); }}
      />
    </div>
  );
};
