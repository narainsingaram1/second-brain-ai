import { queryOpenRouter } from "../services/openrouter";
import { DEFAULT_PROVIDER_BASE, providerBase } from "../services/providerTransport";
import React, { useState, useEffect, useRef, lazy, Suspense, useLayoutEffect, useCallback, useMemo, startTransition } from "react";
import { BrainState, KnowledgeItem, NoteFolder, WhiteboardScene } from "../types";
import { folderPath } from "../utils/noteFolders";
import { createPortal, flushSync } from "react-dom";
import type { NoteAutocompleteStatus, NoteRichTextHandle } from "./NoteRichText";
import { hideNoteImages, restoreNoteImages, stripNoteImages } from "../utils/noteImages";
import { clipboardMathText, convertMathFormat, normalizeMathMarkdown, replaceTextareaSelection, type MathDelimiterStyle } from "../utils/math";
import { extractWhiteboardIds } from "../utils/whiteboard";
import { IMAGE_REF, inlineImageRefs } from "../services/noteImageStore";
import { lectureRecorder } from "../services/lectureRecorder";
import { useLectureRecorder } from "../hooks/useLectureRecorder";
import { RecorderPanel } from "./notes/RecorderPanel";
import { TranscriptView } from "./notes/TranscriptView";
import { NoteConnectionsFooter, RelatedContextPanel } from "./NoteContextPanel";
import {
  findBacklinksAndMentions,
  formatLinkMarkdown,
  resolveWikiTarget,
  type LinkCandidate,
  type LinkTargetType,
  type UnlinkedMentionHit,
} from "../utils/noteLinks";
import { navigateToRecord } from "../utils/recordNavigation";
const NoteRichText = lazy(() => import("./NoteRichText").then(module => ({ default: module.NoteRichText })));
import {
  ArrowLeft,
  Folder as FolderIcon,
  Tag,
  Pin,
  Star,
  Trash2,
  Copy,
  Download,
  PenLine,
  Check,
  Maximize2,
  Minimize2,
  List,
  CheckSquare,
  Code,
  Eye,
  Edit3,
  Loader2,
  Mic,
  Network,
  Sigma,
  Sparkles,
} from "lucide-react";

interface NoteEditorProps {
  note: KnowledgeItem;
  folders: NoteFolder[];
  brainState?: BrainState | null;
  onSave: (note: KnowledgeItem) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
  onOpenNoteById?: (id: string) => void;
  onCreateLinkedNote?: (title: string) => void;
  onOpenFullGraph?: (nodeId?: string) => void;
  onLinkUnlinkedMention?: (hit: UnlinkedMentionHit, target: { id: string; title: string }) => void;
  openRouterKey?: string;
  selectedModel?: string;
  onGenerateTasks?: (tasks: { title: string; priority?: string }[]) => void;
  /** Start recording as soon as the note opens (it was created with "Record"). */
  recordOnOpen?: boolean;
}

type EditorMode = "write" | "source" | "preview";
const AUTOCOMPLETE_STATUS: Record<NoteAutocompleteStatus, string> = {
  idle: "Autocomplete on",
  loading: "Suggesting…",
  ready: "Tab to accept",
  empty: "No suggestion",
  auth: "Check your OpenRouter key in Settings",
  "rate-limited": "OpenRouter free rate limit reached",
  "account-limit": "Check your OpenRouter account limits",
  busy: "OpenRouter is temporarily busy",
  timeout: "Suggestion timed out",
  network: "Couldn't connect to OpenRouter",
  unavailable: "Free model unavailable",
  error: "OpenRouter rejected the request",
};

export const NoteEditor: React.FC<NoteEditorProps> = ({
  note,
  folders,
  brainState,
  onSave,
  onDelete,
  onBack,
  onOpenNoteById,
  onCreateLinkedNote,
  onOpenFullGraph,
  onLinkUnlinkedMention,
  openRouterKey,
  selectedModel,
  onGenerateTasks,
  recordOnOpen,
}) => {
  // Saves build on the newest copy, so they never undo a transcript the recorder just added.
  const noteRef = useRef(note);
  noteRef.current = note;
  const [title, setTitle] = useState(note.title || note.subject || "");
  const [content, setContent] = useState(note.content ?? note.summary ?? "");
  const [folderId, setFolderId] = useState<string | null>(note.folderId || null);
  const [tags, setTags] = useState<string[]>(note.tags || []);
  const [newTagInput, setNewTagInput] = useState("");
  const [pinned, setPinned] = useState(Boolean(note.pinned));
  const [favorite, setFavorite] = useState(Boolean(note.favorite));
  const [whiteboards, setWhiteboards] = useState<Record<string, WhiteboardScene>>(() =>
    note.whiteboards ? { ...note.whiteboards } : {},
  );
  const whiteboardsRef = useRef<Record<string, WhiteboardScene>>(note.whiteboards ? { ...note.whiteboards } : {});

  const [mode, setMode] = useState<EditorMode>("write");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [mathMenuOpen, setMathMenuOpen] = useState(false);

  // AI assistant state
  const [isAILoading, setIsAILoading] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const autocompletePreference = `synapse.noteAutocomplete:${brainState?.userId || "local"}`;
  const [autocompleteAccount, setAutocompleteAccount] = useState(() => {
    try { return localStorage.getItem(autocompletePreference) === "1" ? autocompletePreference : null; }
    catch { return null; }
  });
  const autocompleteEnabled = autocompleteAccount === autocompletePreference;
  const autocompleteKey = providerBase() === DEFAULT_PROVIDER_BASE ? openRouterKey?.trim() : undefined;
  const [autocompleteStatus, setAutocompleteStatus] = useState<NoteAutocompleteStatus>("idle");
  const autocompleteLabel = !autocompleteKey ? "Autocomplete needs OpenRouter"
    : !autocompleteEnabled ? "Autocomplete off" : AUTOCOMPLETE_STATUS[autocompleteStatus];
  const toggleAutocomplete = () => {
    const enabled = !autocompleteEnabled;
    setAutocompleteAccount(enabled ? autocompletePreference : null);
    setAutocompleteStatus("idle");
    try { localStorage.setItem(autocompletePreference, enabled ? "1" : "0"); } catch { /* Device preference. */ }
    setAiMenuOpen(false);
  };
  const [contextOpen, setContextOpen] = useState(() => {
    try { const saved = localStorage.getItem("synapse.noteContextOpen"); return saved ? saved === "1" : typeof window !== "undefined" ? window.innerWidth >= 1180 : false; } catch { return false; }
  });
  const toggleContextRail = () => {
    setContextOpen(prev => {
      const next = !prev;
      try { localStorage.setItem("synapse.noteContextOpen", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };

  const [textSize, setTextSize] = useState(18);
  const editorRootRef = useRef<HTMLDivElement>(null);
  const richEditorRef = useRef<NoteRichTextHandle>(null);
  const contentRef = useRef(content);
  const autoSaveContentRef = useRef<(value: string) => void>(() => {});
  const currentContent = () => richEditorRef.current?.flush() ?? contentRef.current;
  const inlineHostRef = useRef<HTMLDivElement>(null);
  const [portalHost] = useState(() => typeof document === "undefined" ? null : document.createElement("div"));

  // Move a stable portal container so focus mode preserves selection and undo history.
  useLayoutEffect(() => {
    if (!portalHost) return;
    const parent = isFullscreen ? document.body : inlineHostRef.current;
    parent?.appendChild(portalHost);
    return () => { portalHost.remove(); };
  }, [isFullscreen, portalHost]);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const pendingSaveRef = useRef<(() => void) | null>(null);
  const deletedRef = useRef(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const urgentSaveRef = useRef(false);
  const flushSave = (commitNow = false) => {
    urgentSaveRef.current = true;
    try { richEditorRef.current?.flush(); } finally { urgentSaveRef.current = false; }
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    const save = pendingSaveRef.current;
    pendingSaveRef.current = null;
    // When the page is going away, commit the app state now so its emergency copy includes the last words.
    if (save) { if (commitNow) flushSync(save); else save(); }
  };
  // Layout cleanup runs before the child editor detaches, preserving the final keystroke.
  useLayoutEffect(() => () => {
    if (!deletedRef.current) flushSave();
    else if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
  }, []);
  useEffect(() => {
    // Capture phase runs before the app's own hide handlers, which write the emergency copy.
    const onPageHide = () => flushSave(true);
    const onHidden = () => { if (document.visibilityState === "hidden") flushSave(true); };
    window.addEventListener("pagehide", onPageHide, true);
    document.addEventListener("visibilitychange", onHidden, true);
    return () => {
      window.removeEventListener("pagehide", onPageHide, true);
      document.removeEventListener("visibilitychange", onHidden, true);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    editorRootRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setIsFullscreen(false); }
      if (event.key === "Tab" && !event.defaultPrevented) {
        const controls = Array.from(editorRootRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input, select, textarea, [contenteditable="true"], [tabindex="0"]'
        ) || []).filter(el => el.getClientRects().length > 0);
        const first = controls[0]; const last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === editorRootRef.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === editorRootRef.current)) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      // The editor moves back into the page after this cleanup, so restore focus on the next frame.
      requestAnimationFrame(() => (fullscreenButtonRef.current?.isConnected ? fullscreenButtonRef.current : previousFocus)?.focus());
    };
  }, [isFullscreen]);

  // ---- Recording -------------------------------------------------------------------------------
  const recorder = useLectureRecorder();
  const session = recorder.sessions.find(s => s.noteId === note.id);
  const generation = recorder.generations.find(g => g.noteId === note.id);
  const generating = !!generation?.running;
  const busyElsewhere = !!recorder.liveId && recorder.liveId !== session?.id;
  const [recorderOpen, setRecorderOpen] = useState(!!recordOnOpen);
  const [pane, setPane] = useState<"notes" | "transcript">("notes");
  const [editorRevision, setEditorRevision] = useState(0);
  useEffect(() => {
    lectureRecorder.setViewing(note.id);
    return () => lectureRecorder.setViewing(undefined);
  }, [note.id]);
  useEffect(() => {
    // The recorder reads the note to write it up; give it the words typed a moment ago.
    const onFlush = (event: Event) => { if ((event as CustomEvent<{ noteId: string }>).detail?.noteId === note.id) flushSave(true); };
    window.addEventListener("synapse-recorder-flush", onFlush);
    return () => window.removeEventListener("synapse-recorder-flush", onFlush);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);
  // The recorder replaced the body (notes written, or undone): show the new text.
  const revision = note.recording?.revision || 0;
  const seenRevision = useRef(revision);
  useEffect(() => {
    if (revision === seenRevision.current) return;
    seenRevision.current = revision;
    pendingSaveRef.current = null;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    contentRef.current = note.content ?? "";
    setContent(contentRef.current);
    if (note.title && note.title !== title) setTitle(note.title);
    setEditorRevision(r => r + 1);
    setPane("notes");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);
  const hasTranscript = !!note.transcript?.trim();
  const regenerate = () => {
    if (confirm("Rewrite this note from the transcript? The current note body is replaced (you can undo right after).")) void lectureRecorder.generateNotes(note.id);
  };
  const deleteTranscript = () => {
    if (!confirm("Delete this note's transcript? The notes stay; the transcript can't be recovered.")) return;
    lectureRecorder.deleteTranscript(note.id);
    setPane("notes");
  };

  // Update local state when note prop changes
  useEffect(() => {
    setTitle(note.title || note.subject || "");
    contentRef.current = note.content ?? note.summary ?? "";
    setContent(contentRef.current);
    setFolderId(note.folderId || null);
    setTags(note.tags || []);
    setPinned(Boolean(note.pinned));
    setFavorite(Boolean(note.favorite));
    const nextBoards = note.whiteboards ? { ...note.whiteboards } : {};
    whiteboardsRef.current = nextBoards;
    setWhiteboards(nextBoards);
  }, [note.id]);

  // Debounced auto-save
  const triggerAutoSave = (
    newTitle: string,
    newContent: string,
    newFolderId: string | null,
    newTags: string[],
    newPinned: boolean,
    newFavorite: boolean
  ) => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);

    pendingSaveRef.current = () => {
      const text = stripNoteImages(newContent).trim();
      const summarySnippet = text.length > 200 ? text.slice(0, 197) + "..." : text;
      const activeBoardIds = extractWhiteboardIds(newContent);
      const savedWhiteboards: Record<string, WhiteboardScene> = {};
      for (const boardId of activeBoardIds) {
        const scene = whiteboardsRef.current[boardId];
        if (scene) savedWhiteboards[boardId] = scene;
      }

      const updated: KnowledgeItem = {
        ...noteRef.current,
        id: note.id,
        title: newTitle.trim() || "Untitled Note",
        subject: newTitle.trim() || "Untitled Note",
        content: newContent,
        summary: summarySnippet,
        folderId: newFolderId,
        tags: newTags,
        pinned: newPinned,
        favorite: newFavorite,
        whiteboards: Object.keys(savedWhiteboards).length ? savedWhiteboards : undefined,
        updatedAt: new Date().toISOString(),
      };

      onSave(updated);
    };
    saveTimeoutRef.current = setTimeout(flushSave, 600);
  };

  const handleSaveWhiteboard = useCallback((boardId: string, scene: WhiteboardScene) => {
    const next = { ...whiteboardsRef.current, [boardId]: scene };
    whiteboardsRef.current = next;
    setWhiteboards(next);
    triggerAutoSave(title, currentContent(), folderId, tags, pinned, favorite);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, folderId, tags, pinned, favorite]);

  const handleTitleChange = (val: string) => {
    setTitle(val);
    triggerAutoSave(val, currentContent(), folderId, tags, pinned, favorite);
  };

  autoSaveContentRef.current = value => triggerAutoSave(title, value, folderId, tags, pinned, favorite);
  const handleContentChange = useCallback((val: string) => {
    contentRef.current = val;
    setContent(val);
    autoSaveContentRef.current(val);
  }, []);
  // The rich editor already waits for a pause before publishing, so save right away instead of
  // debouncing again (which would serialize the note a second time if typing resumed).
  const handleRichChange = useCallback((val: string) => {
    handleContentChange(val);
    if (urgentSaveRef.current) return; // flushSave is running and commits the pending save itself.
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    const save = pendingSaveRef.current;
    pendingSaveRef.current = null;
    // A routine autosave re-renders the whole app; as a transition, the next keystroke can interrupt it.
    // Saves on close, page hide and unmount go through flushSave instead, synchronously.
    if (save) startTransition(save);
  }, [handleContentChange]);

  const handleFolderChange = (val: string | null) => {
    setFolderId(val);
    triggerAutoSave(title, currentContent(), val, tags, pinned, favorite);
  };

  const handleTogglePin = () => {
    const next = !pinned;
    setPinned(next);
    triggerAutoSave(title, currentContent(), folderId, tags, next, favorite);
  };

  const handleToggleFavorite = () => {
    const next = !favorite;
    setFavorite(next);
    triggerAutoSave(title, currentContent(), folderId, tags, pinned, next);
  };

  const handleAddTag = () => {
    const trimmed = newTagInput.trim().replace(/^#/, "");
    if (trimmed && !tags.includes(trimmed)) {
      const nextTags = [...tags, trimmed];
      setTags(nextTags);
      setNewTagInput("");
      triggerAutoSave(title, currentContent(), folderId, nextTags, pinned, favorite);
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const nextTags = tags.filter((t) => t !== tagToRemove);
    setTags(nextTags);
    triggerAutoSave(title, currentContent(), folderId, nextTags, pinned, favorite);
  };

  // Copy markdown
  // Markdown that leaves the app carries its images inline, since references only resolve in Synapse.
  const copyNoteWithMathStyle = (style: MathDelimiterStyle) => {
    const body = convertMathFormat(currentContent(), style);
    const markdown = `# ${title}\n\n${body}`;
    if (!markdown.includes(IMAGE_REF) || typeof ClipboardItem === "undefined") void navigator.clipboard.writeText(markdown);
    else {
      // WebKit only allows clipboard writes started inside the click, so hand it a promise of the text.
      const text = inlineImageRefs(markdown).then(full => new Blob([full], { type: "text/plain" }));
      void navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]).catch(() => navigator.clipboard.writeText(markdown));
    }
    setIsCopied(true);
    setMathMenuOpen(false);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const handleCopy = () => copyNoteWithMathStyle("dollar");

  const convertNoteMathStyle = (style: MathDelimiterStyle) => {
    const updated = convertMathFormat(currentContent(), style);
    handleContentChange(updated);
    if (style === "latex") setMode("source");
    setMathMenuOpen(false);
  };

  // Export note as text
  const handleExport = async () => {
    const normalized = normalizeMathMarkdown(currentContent());
    const blob = new Blob([`# ${title}\n\n${await inlineImageRefs(normalized)}`], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "note").toLowerCase().replace(/[^a-z0-9]/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // AI Assistance actions
  const runAIAssistant = async (action: "summarize" | "tasks" | "polish" | "expand") => {
    if (!openRouterKey) {
      setAiNotice("Configure OpenRouter API Key in Settings to use AI Note Assistant.");
      setTimeout(() => setAiNotice(null), 4000);
      return;
    }

    const original = currentContent();
    const latestContent = hideNoteImages(original);
    setIsAILoading(true);
    setAiMenuOpen(false);

    let prompt = "";
    if (action === "summarize") {
      prompt = `Provide a concise 3-4 bullet executive summary and key takeaways for this note:\n\nTitle: ${title}\n\n${latestContent}`;
    } else if (action === "tasks") {
      prompt = `Extract all concrete, actionable tasks from this note as a JSON array of strings (e.g. ["task 1", "task 2"]). Only output valid JSON with no preamble:\n\nTitle: ${title}\n\n${latestContent}`;
    } else if (action === "polish") {
      prompt = `Improve clarity, fix typos/grammar, and enhance the structure of this note while preserving all original ideas and technical terms. Return only the revised note in markdown:\n\n${latestContent}`;
    } else if (action === "expand") {
      prompt = `Continue and expand this note with comprehensive, high-value technical context, real-world examples, and next steps:\n\nTitle: ${title}\n\n${latestContent}`;
    }

    try {
      const aiResponse = await queryOpenRouter([{ role: "user", content: prompt }], openRouterKey, selectedModel, undefined, { maxTokens: 4000 });

      if (action === "tasks") {
        try {
          const match = aiResponse.match(/\[[\s\S]*\]/);
          const tasksArr = match ? JSON.parse(match[0]) : [];
          if (Array.isArray(tasksArr) && tasksArr.length > 0 && onGenerateTasks) {
            onGenerateTasks(tasksArr.map((t: string) => ({ title: t, priority: "medium" })));
            setAiNotice(`Created ${tasksArr.length} tasks`);
          } else {
            // Append as checklist to note
            const checklistStr = "\n\n## Actionable Tasks\n" + aiResponse;
            handleContentChange(currentContent() + checklistStr);
            setAiNotice("Action items added to the note");
          }
        } catch {
          handleContentChange(currentContent() + "\n\n## Actionable Tasks\n" + aiResponse);
        }
      } else if (action === "summarize") {
        handleContentChange(currentContent() + "\n\n## AI Summary & Takeaways\n" + aiResponse);
        setAiNotice("Summary added");
      } else if (action === "polish") {
        handleContentChange(restoreNoteImages(aiResponse, original));
        setAiNotice("Note tidied");
      } else if (action === "expand") {
        handleContentChange(currentContent() + "\n\n" + aiResponse);
        setAiNotice("Note expanded");
      }
    } catch (err: any) {
      console.error("AI Error:", err);
      setAiNotice(`AI Assistant error: ${err.message}`);
    } finally {
      setIsAILoading(false);
      setTimeout(() => setAiNotice(null), 4000);
    }
  };

  // Word count & read time
  const prose = useMemo(() => stripNoteImages(content), [content]);
  const words = prose.trim().split(/\s+/).filter(Boolean).length;
  const readTime = Math.ceil(words / 200);

  const connectionCount = useMemo(() => {
    if (!brainState) return 0;
    const { backlinks, unlinkedMentions } = findBacklinksAndMentions({ type: "knowledge", id: note.id, title }, brainState);
    return backlinks.length + unlinkedMentions.length;
  }, [brainState, note.id, title]);

  const handleOpenRecordLink = useCallback(
    (link: { type: LinkTargetType; id: string | null; label: string; syntax: "wiki" | "mention" }) => {
      flushSave();
      if (link.id) {
        if (link.type === "knowledge" && onOpenNoteById) {
          onOpenNoteById(link.id);
        } else {
          navigateToRecord(link.type, link.id, link.label, brainState);
        }
        return;
      }
      const resolved = resolveWikiTarget(link.label, brainState);
      if (resolved.id) {
        if (resolved.type === "knowledge" && onOpenNoteById) onOpenNoteById(resolved.id);
        else navigateToRecord(resolved.type, resolved.id, resolved.label, brainState);
      } else if (resolved.type === "knowledge" && onCreateLinkedNote) {
        onCreateLinkedNote(resolved.label);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [brainState, onOpenNoteById, onCreateLinkedNote],
  );

  const handleInsertLinkFromSidebar = useCallback(
    (candidate: Pick<LinkCandidate, "type" | "id" | "label" | "syntax">) => {
      if (mode === "write" && richEditorRef.current) {
        richEditorRef.current.insertRecordLink(candidate);
        return;
      }
      const formatted = formatLinkMarkdown(candidate);
      const current = currentContent();
      const next = current ? `${current.trimEnd()} ${formatted} ` : `${formatted} `;
      handleContentChange(next);
    },
    [mode, handleContentChange],
  );

  const editorView = (
    <div
      ref={editorRootRef}
      tabIndex={-1}
      role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isFullscreen ? "Full-screen note editor" : undefined}
      onKeyDownCapture={e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); flushSave(); } }}
      style={{ "--note-font-size": `${textSize}px` } as React.CSSProperties}
      className={`note-editor w-full flex flex-col ${isFullscreen ? "note-editor-fullscreen" : "note-editor-docked"}`}
    >
      {/* Top Navigation & Action Bar */}
      <div className="note-toolbar">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => { flushSave(); onBack(); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          {/* Folder Selector Dropdown */}
          <div className="flex items-center gap-1.5 bg-raised px-2.5 py-1 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300">
            <FolderIcon className="w-3.5 h-3.5 text-muted" />
            <select
              aria-label="Note folder"
              value={folderId || ""}
              onChange={(e) => handleFolderChange(e.target.value ? e.target.value : null)}
              className="bg-transparent focus:outline-none cursor-pointer max-w-[110px] sm:max-w-[140px] truncate"
            >
              <option value="">No folder</option>
              {folders
                .map((f) => ({ id: f.id, label: folderPath(folders, f.id).map((p) => p.name).join(" / ") }))
                .sort((a, b) => a.label.localeCompare(b.label))
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
            </select>
          </div>

          {/* Pin & Favorite Buttons */}
          <button
            onClick={handleTogglePin}
            className={`p-1.5 rounded-xl text-xs transition-colors ${
              pinned
                ? "bg-raised text-muted dark:text-slate-400 font-bold"
                : "text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700"
            }`}
            title={pinned ? "Unpin note" : "Pin note to top"}
          >
            <Pin className={`w-3.5 h-3.5 ${pinned ? "fill-current" : ""}`} />
          </button>

          <button
            onClick={handleToggleFavorite}
            className={`p-1.5 rounded-xl text-xs transition-colors ${
              favorite
                ? "bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400"
                : "text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700"
            }`}
            title={favorite ? "Remove from favorites" : "Mark as favorite"}
          >
            <Star className={`w-3.5 h-3.5 ${favorite ? "fill-current" : ""}`} />
          </button>
        </div>

        {/* Right Action Tools: Modes, Autosave Status, AI, Fullscreen */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-400 dark:text-slate-500" title="Notes save automatically. Sync issues appear in Workspace & Sync.">
            <div className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
            <span>Autosave on</span>
          </div>

          {/* View Mode Switcher */}
          <div className="flex items-center bg-raised p-0.5 rounded-xl">
            <button
              onClick={() => { currentContent(); setMode("write"); }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                mode === "write"
                  ? "bg-panel text-ink shadow-xs"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
              title="Edit with live formatting"
            >
              <Edit3 className="w-3 h-3" />
              <span className="hidden md:inline">Edit</span>
            </button>
            <button
              onClick={() => { currentContent(); setMode("source"); }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                mode === "source"
                  ? "bg-panel text-ink shadow-xs"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
              title="Edit Markdown source"
            >
              <Code className="w-3 h-3" />
              <span className="hidden md:inline">Markdown</span>
            </button>
            <button
              onClick={() => { currentContent(); setMode("preview"); }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                mode === "preview"
                  ? "bg-panel text-ink shadow-xs"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
              title="Preview Mode"
            >
              <Eye className="w-3 h-3" />
              <span className="hidden md:inline">Preview</span>
            </button>
          </div>

          <button
            type="button"
            onClick={toggleContextRail}
            aria-pressed={contextOpen}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${contextOpen ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "bg-raised text-muted hover:bg-slate-100 dark:hover:bg-slate-800"}`}
            title="Show connected graph, backlinks, and related context"
          >
            <Network className="w-3.5 h-3.5" />
            <span>Context</span>
            {connectionCount > 0 && <span className="text-[10px] font-mono opacity-80">({connectionCount})</span>}
          </button>

          <button
            type="button"
            onClick={() => setRecorderOpen(open => !open)}
            aria-pressed={!!session || recorderOpen}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${session?.status === "recording" ? "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300" : "bg-raised text-muted hover:bg-slate-100 dark:hover:bg-slate-800"}`}
            title="Record a lecture or meeting into this note"
          >
            <Mic className="w-3.5 h-3.5" />
            <span>{session?.status === "recording" ? "Recording" : session ? "Recording paused" : "Record"}</span>
          </button>

          {/* AI Note Assistant Dropdown */}
          <div className="relative">
            <button
              onClick={() => setAiMenuOpen(!aiMenuOpen)}
              disabled={isAILoading}
              aria-expanded={aiMenuOpen}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-raised hover:bg-slate-100 dark:bg-raised dark:hover:bg-slate-800 text-muted dark:text-slate-400 text-xs font-bold transition-colors shadow-xs"
            >
              {isAILoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PenLine className="w-3.5 h-3.5 text-muted" />
              )}
              <span>AI</span>
            </button>

            {aiMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-32px)] bg-panel rounded-2xl border border-line shadow-xl p-1.5 z-40 flex flex-col gap-1 text-xs font-semibold animate-fade-in">
                <button
                  type="button"
                  onClick={toggleAutocomplete}
                  disabled={!autocompleteKey && !autocompleteEnabled}
                  aria-pressed={autocompleteEnabled}
                  className="flex items-start gap-2 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5 text-muted shrink-0" />
                  <span>
                    Autocomplete{autocompleteEnabled ? " · On" : " · Off"}
                    <span className="block mt-1 font-normal text-muted">
                      {autocompleteKey ? "Uses Gemma 4 on OpenRouter’s free tier. Sends relevant excerpts as you write. Tab accepts a suggestion." : "Configure OpenRouter in AI Settings."}
                    </span>
                  </span>
                </button>
                <button
                  onClick={() => runAIAssistant("summarize")}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <PenLine className="w-3.5 h-3.5 text-muted" />
                  <span>Summarize takeaways</span>
                </button>
                <button
                  onClick={() => runAIAssistant("tasks")}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-muted" />
                  <span>Extract action tasks</span>
                </button>
                <button
                  onClick={() => runAIAssistant("polish")}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <Edit3 className="w-3.5 h-3.5 text-[var(--workspace-success)]" />
                  <span>Polish & clean grammar</span>
                </button>
                <button
                  onClick={() => runAIAssistant("expand")}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <List className="w-3.5 h-3.5 text-muted" />
                  <span>Continue / expand note</span>
                </button>
              </div>
            )}
          </div>

          {/* More Actions: Math format, Copy, Export, Fullscreen, Delete */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMathMenuOpen(open => !open)}
              className="flex items-center gap-1 px-2 py-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 text-xs font-semibold transition-colors"
              title="Convert or copy LaTeX math format"
              aria-label="Math LaTeX format options"
              aria-expanded={mathMenuOpen}
            >
              <Sigma className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">LaTeX</span>
            </button>
            {mathMenuOpen && (
              <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-32px)] bg-panel rounded-2xl border border-line shadow-xl p-1.5 z-40 flex flex-col gap-1 text-xs font-semibold animate-fade-in">
                <button
                  type="button"
                  onClick={() => convertNoteMathStyle("dollar")}
                  className="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <span>Normalize to $...$ / $$...$$</span>
                  <span className="text-[10px] font-mono text-muted">MD</span>
                </button>
                <button
                  type="button"
                  onClick={() => convertNoteMathStyle("latex")}
                  className="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <span>Convert to \(...\) / \[...\]</span>
                  <span className="text-[10px] font-mono text-muted">TeX</span>
                </button>
                <div className="my-0.5 border-t border-line" />
                <button
                  type="button"
                  onClick={() => copyNoteWithMathStyle("dollar")}
                  className="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <span>Copy with $...$ / $$...$$</span>
                  <Copy className="w-3 h-3 text-muted" />
                </button>
                <button
                  type="button"
                  onClick={() => copyNoteWithMathStyle("latex")}
                  className="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-left transition-colors"
                >
                  <span>Copy with \(...\) / \[...\]</span>
                  <Copy className="w-3 h-3 text-muted" />
                </button>
              </div>
            )}
          </div>

          <button
            onClick={handleCopy}
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 transition-colors"
            title="Copy Markdown"
          >
            {isCopied ? <Check className="w-3.5 h-3.5 text-[var(--workspace-success)]" /> : <Copy className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={handleExport}
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 transition-colors"
            title="Export as Markdown File"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            ref={fullscreenButtonRef}
            aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
            aria-pressed={isFullscreen}
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="note-fullscreen-button"
            title={isFullscreen ? "Exit full screen (Esc)" : "Full screen"}
          >
            {isFullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
            <span className="hidden sm:inline">{isFullscreen ? "Exit full screen" : "Full screen"}</span>
          </button>

          <button
            onClick={() => {
              if (confirm(`Delete note "${title || "Untitled"}"?`)) {
                deletedRef.current = true;
                pendingSaveRef.current = null;
                if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
                onDelete(note.id);
                onBack();
              }
            }}
            className="p-1.5 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-400 hover:text-rose-600 transition-colors"
            title="Delete note"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* AI Notice Banner */}
      {aiNotice && (
        <div className="mt-3 px-4 py-2.5 rounded-2xl bg-raised border border-line text-xs font-semibold text-purple-900 dark:text-purple-200 flex items-center justify-between animate-fade-in">
          <div className="flex items-center gap-2">
            <PenLine className="w-4 h-4 text-muted shrink-0" />
            <span>{aiNotice}</span>
          </div>
          <button
            onClick={() => setAiNotice(null)}
            className="text-muted hover:text-ink"
          >
            ✕
          </button>
        </div>
      )}

      {(session || generation || recorderOpen || note.recording?.notesPending) && (
        <RecorderPanel
          noteId={note.id}
          session={session}
          generation={generation}
          blocked={recorder.blocked}
          busyElsewhere={busyElsewhere}
          notesPending={!!note.recording?.notesPending}
          hasTranscript={hasTranscript}
          autoStart={recordOnOpen}
          onClose={recorderOpen && !session ? () => setRecorderOpen(false) : undefined}
        />
      )}

      <div className={`note-workspace-layout ${contextOpen && brainState ? "has-context-rail" : ""}`}>
        <div className="note-workspace-primary">
          <div className="note-document-header">
            <div className="note-document-eyebrow">Note</div>
            {/* Note Title Input */}
            <div className="pt-4 pb-2">
              <input
                type="text"
                aria-label="Note title"
                placeholder="Untitled Note..."
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                className="w-full text-2xl sm:text-4xl font-bold tracking-tight text-ink bg-transparent focus:outline-none placeholder:text-slate-300 dark:placeholder:text-slate-600"
              />
            </div>

            {/* Tags Chips & Add Tag */}
            <div className="flex items-center gap-1.5 flex-wrap py-2 border-b border-slate-100 dark:border-slate-800/80 mb-3">
              <Tag className="w-3 h-3 text-slate-400 mr-1" />
              {tags.map((t) => (
                <span
                  key={t}
                  className="group flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-raised text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                >
                  <span>#{t}</span>
                  <button
                    aria-label={`Remove tag ${t}`}
                    onClick={() => handleRemoveTag(t)}
                    className="opacity-80 sm:opacity-50 hover:opacity-100 text-slate-400 hover:text-rose-500 p-1 -my-0.5 -mr-1 ml-0.5"
                  >
                    ×
                  </button>
                </span>
              ))}
              <div className="flex items-center">
                <input
                  type="text"
                  placeholder="+ Add tag..."
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  className="text-[11px] font-medium bg-transparent text-slate-700 dark:text-slate-300 placeholder:text-slate-400 focus:outline-none w-20 px-1"
                />
              </div>
            </div>
          </div>

          {hasTranscript && (
            <div className="rec-tabs" role="tablist" aria-label="Note or transcript">
              <button type="button" role="tab" aria-selected={pane === "notes"} onClick={() => setPane("notes")}>Notes</button>
              <button type="button" role="tab" aria-selected={pane === "transcript"} onClick={() => { currentContent(); setPane("transcript"); }}>Transcript</button>
            </div>
          )}
          {pane === "transcript" && hasTranscript ? (
            <TranscriptView transcript={note.transcript!} durationSec={note.recording?.durationSec} generating={generating} onRegenerate={regenerate} onDelete={deleteTranscript} />
          ) : <>
          <div className="note-reading-controls">
            {mode === "write" && !generating ? <span role="status">{autocompleteLabel}</span>
              : <span>{mode === "source" ? "Markdown source" : mode === "preview" ? "Reading view" : "Generating notes…"}</span>}
            <label>Text size
              <select aria-label="Note text size" value={textSize} onChange={e => setTextSize(Number(e.target.value))}>
                <option value="16">16</option><option value="18">18</option><option value="20">20</option><option value="22">22</option>
              </select>
            </label>
          </div>
          <div className={`note-content-workspace flex-1 min-h-[260px] sm:min-h-[450px] ${generating ? "note-generating" : ""}`} aria-busy={generating || undefined}>
            {mode === "source" ? <textarea
              aria-label="Markdown source"
              value={hideNoteImages(content)}
              onChange={e => handleContentChange(restoreNoteImages(e.target.value, content))}
              onPaste={e => {
                const extracted = clipboardMathText(e.clipboardData);
                if (!extracted) return;
                e.preventDefault();
                const field = e.currentTarget;
                const { value, cursor } = replaceTextareaSelection(
                  field.value,
                  field.selectionStart,
                  field.selectionEnd,
                  extracted,
                );
                handleContentChange(restoreNoteImages(value, content));
                requestAnimationFrame(() => { field.setSelectionRange(cursor, cursor); });
              }}
              placeholder="Write Markdown here…"
              readOnly={generating}
              className="note-source"
            /> : <Suspense fallback={<div className="min-h-[260px] sm:min-h-[420px] text-slate-400">Loading editor…</div>}>
              <NoteRichText
                ref={richEditorRef}
                key={`${note.id}:${editorRevision}`}
                content={content}
                onChange={handleRichChange}
                readOnly={mode === "preview" || generating}
                brainState={brainState}
                noteId={note.id}
                autocomplete={autocompleteEnabled && autocompleteKey ? {
                  apiKey: autocompleteKey, title, tags, onStatus: setAutocompleteStatus,
                } : undefined}
                whiteboards={whiteboards}
                onSaveWhiteboard={handleSaveWhiteboard}
                onOpenRecordLink={handleOpenRecordLink}
              />
            </Suspense>}
          </div>
          </>}

          {brainState && (
            <NoteConnectionsFooter
              noteId={note.id}
              noteTitle={title}
              content={content}
              state={brainState}
              onOpenNoteById={id => { flushSave(); onOpenNoteById?.(id); }}
              onCreateLinkedNote={newTitle => { flushSave(); onCreateLinkedNote?.(newTitle); }}
              onLinkUnlinkedMention={onLinkUnlinkedMention ? hit => onLinkUnlinkedMention(hit, { id: note.id, title }) : undefined}
            />
          )}

          <div className="note-editor-footer"><span>{words} words · {prose.length.toLocaleString()} characters · {readTime || 1} min read</span><span>{isFullscreen ? "Esc to exit full screen" : "Autosave on"}</span></div>
        </div>

        {contextOpen && brainState && (
          <RelatedContextPanel
            state={brainState}
            current={{ type: "knowledge", id: note.id, title, content, tags }}
            showMiniGraph={!isFullscreen}
            onOpenNoteById={id => { flushSave(); onOpenNoteById?.(id); }}
            onOpenFullGraph={nodeId => { flushSave(); onOpenFullGraph?.(nodeId); }}
            onInsertLink={handleInsertLinkFromSidebar}
          />
        )}
      </div>
    </div>
  );
  return <><div ref={inlineHostRef} />{portalHost ? createPortal(editorView, portalHost) : editorView}</>;
};
