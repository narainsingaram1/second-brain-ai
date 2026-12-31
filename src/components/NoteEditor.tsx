import { queryOpenRouter } from "../services/openrouter";
import { DEFAULT_PROVIDER_BASE, providerBase } from "../services/providerTransport";
import React, { useState, useDeferredValue, useEffect, useRef, lazy, Suspense, useLayoutEffect, useCallback, useMemo, startTransition } from "react";
import { BrainState, KnowledgeItem, NoteFiling, NoteFolder, WhiteboardScene } from "../types";
import { folderPath } from "../utils/noteFolders";
import { createPortal, flushSync } from "react-dom";
import type { NoteAutocompleteStatus, NoteRichTextHandle } from "./NoteRichText";
import { indentTextareaLines } from "./noteIndent";
import { stripNoteFormatting } from "../utils/noteFormat";
import { Keys } from "./noteKeys";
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
import { mergeNoteCards, noteCards, withNoteCards } from "../utils/review";
import { lastExplanation, withExplanation } from "../utils/explain";
import { strugglesOf } from "../utils/weakSpots";
import { openPractice } from "../utils/practice";
import { folderExists, markNoteOpen, mergeTags, relatedLinks } from "../utils/noteFiling";
import { FilingStrip } from "./notes/FilingStrip";
import { noteMaterial } from "../services/studyAI";
const VersionHistory = lazy(() => import("./notes/VersionHistory"));
const LearnDialog = lazy(() => import("./review/LearnDialog").then(module => ({ default: module.LearnDialog })));
import { useIsPhone } from "../hooks/useIsPhone";
import { useNoteTyping } from "../hooks/useNoteTyping";
import { NotePhoneMenu } from "./notes/NotePhoneMenu";
const NoteRichText = lazy(() => import("./NoteRichText").then(module => ({ default: module.NoteRichText })));
import {
  ArrowLeft,
  Folder as FolderIcon,
  Tag,
  Pin,
  Star,
  Trash2,
  ChevronLeft,
  Copy,
  Download,
  PenLine,
  Check,
  Columns2,
  Maximize2,
  Minimize2,
  List,
  CheckSquare,
  Edit3,
  Loader2,
  Mic,
  Network, PanelLeft,
  Sigma,
  Sparkles,
  ChevronDown,
  MoreHorizontal,
  GraduationCap,
  History,
  Target,
} from "lucide-react";

interface NoteEditorProps {
  onSaveFolder?: (folder: NoteFolder) => void;
  note: KnowledgeItem;
  folders: NoteFolder[];
  brainState?: BrainState | null;
  onSave: (note: KnowledgeItem) => void;
  onDelete: (id: string) => void;
  onBack: () => void;
  /** Where Back goes, e.g. "Recent" or a folder's name. */
  backLabel?: string;
  /** Shows or hides the notes sidebar beside the editor. */
  onToggleSidebar?: () => void;
  onOpenNoteById?: (id: string) => void;
  onCreateLinkedNote?: (title: string) => void;
  onOpenFullGraph?: (nodeId?: string) => void;
  onLinkUnlinkedMention?: (hit: UnlinkedMentionHit, target: { id: string; title: string }) => void;
  openRouterKey?: string;
  selectedModel?: string;
  onGenerateTasks?: (tasks: { title: string; priority?: string }[]) => void;
  /** Start recording as soon as the note opens (it was created with "Record"). */
  recordOnOpen?: boolean;
  /** Rendered inside a split pane (adapts defaults so the global preferences stay untouched). */
  inSplitPane?: boolean;
  /** Opens this note alongside another view in split screen. */
  onOpenInSplit?: (noteId: string) => void;
}

/** "Untitled" is a stand-in, so the field shows it as a placeholder you can type over. */
const shownTitle = (title?: string) => (!title || title === "Untitled" ? "" : title);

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
  onSaveFolder,
  note,
  folders,
  brainState,
  onSave,
  onDelete,
  onBack,
  backLabel = "notes",
  onToggleSidebar,
  onOpenNoteById,
  onCreateLinkedNote,
  onOpenFullGraph,
  onLinkUnlinkedMention,
  openRouterKey,
  selectedModel,
  onGenerateTasks,
  recordOnOpen,
  inSplitPane = false,
  onOpenInSplit,
}) => {
  // Saves build on the newest copy, so they never undo a transcript the recorder just added.
  const noteRef = useRef(note);
  noteRef.current = note;
  const [title, setTitle] = useState(shownTitle(note.title || note.subject));
  const [content, setContent] = useState(note.content ?? note.summary ?? "");
  const [folderId, setFolderId] = useState<string | null>(note.folderId || null);
  // Follow moves made outside the editor (dragged in the sidebar, or by the assistant).
  useEffect(() => setFolderId(note.folderId || null), [note.folderId]);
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
  const [studyMenuOpen, setStudyMenuOpen] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [learnOpen, setLearnOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const learnCards = useMemo(() => noteCards(note), [note.cards]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!aiMenuOpen && !mathMenuOpen && !studyMenuOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !(event.target as Element | null)?.closest?.("[data-note-menu]")) {
        setAiMenuOpen(false);
        setMathMenuOpen(false);
        setStudyMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [aiMenuOpen, mathMenuOpen, studyMenuOpen]);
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
    if (inSplitPane) return false;
    try { const saved = localStorage.getItem("synapse.noteContextOpen"); return saved ? saved === "1" : typeof window !== "undefined" ? window.innerWidth >= 1180 : false; } catch { return false; }
  });
  const toggleContextRail = () => {
    setContextOpen(prev => {
      const next = !prev;
      if (!inSplitPane) {
        try { localStorage.setItem("synapse.noteContextOpen", next ? "1" : "0"); } catch { /* ignore */ }
      }
      return next;
    });
  };

  const [textSize, setTextSize] = useState(18);
  const editorRootRef = useRef<HTMLDivElement>(null);
  const richEditorRef = useRef<NoteRichTextHandle>(null);
  const phone = useIsPhone() && !inSplitPane;
  const typing = useNoteTyping(editorRootRef, phone);
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false);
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
  useEffect(() => markNoteOpen(note.id), [note.id]);
  const practiceNote = () => { flushSave(); openPractice({ kind: "notes", ids: [note.id] }); };
  /** Saves a change to where the note is filed, together with the words typed so far. */
  const saveFiling = (status: NoteFiling["status"], change: Partial<KnowledgeItem> = {}) => {
    if (!note.filing) return;
    flushSave();
    onSave({ ...noteRef.current, title: title.trim() || "Untitled", subject: title.trim() || "Untitled", content: currentContent(), folderId, tags, ...change, filing: { ...note.filing, status } });
  };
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
    if (note.title && note.title !== title) setTitle(shownTitle(note.title));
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
    setTitle(shownTitle(note.title || note.subject));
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

  // Keep duplicate/split views and AI-edited notes in sync while this editor isn't actively focused.
  useEffect(() => {
    if (pendingSaveRef.current) return;
    // The editor's menus and link form are drawn at the end of the page, but still belong to it.
    const isFocusedHere = !!editorRootRef.current?.contains(document.activeElement) || !!document.activeElement?.closest(".note-pop, .note-sheet");
    if (isFocusedHere) return;
    const incomingContent = note.content ?? note.summary ?? "";
    const incomingTitle = shownTitle(note.title || note.subject);
    if (incomingContent !== contentRef.current) {
      contentRef.current = incomingContent;
      setContent(incomingContent);
      setEditorRevision(r => r + 1);
    }
    if (incomingTitle !== title) {
      setTitle(incomingTitle);
    }
    setPinned(Boolean(note.pinned));
    setFavorite(Boolean(note.favorite));
    setFolderId(note.folderId || null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.updatedAt, note.content, note.title, note.pinned, note.favorite, note.folderId]);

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
      const text = stripNoteFormatting(stripNoteImages(newContent)).trim();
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
        title: newTitle.trim() || "Untitled",
        subject: newTitle.trim() || "Untitled",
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

  const titleField = useRef<HTMLTextAreaElement>(null);
  const fitTitle = useCallback(() => {
    const field = titleField.current;
    // Measuring lays out the whole note, so only do it where CSS can't size the field (see .note-title-input).
    if (!field || CSS.supports("field-sizing", "content")) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, []);
  useLayoutEffect(() => {
    fitTitle();
  }, [title, fitTitle]);
  useEffect(() => {
    const field = titleField.current;
    if (!field) return;
    const observer = new ResizeObserver(fitTitle);
    observer.observe(field.parentElement || field);
    return () => observer.disconnect();
  }, [fitTitle]);
  // A brand-new note is ready to be named; Enter moves on to the text.
  useEffect(() => { if (!title && !content && !recordOnOpen) titleField.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
  const { characters, words } = useMemo(() => {
    const prose = stripNoteFormatting(stripNoteImages(content)).trim();
    return { characters: prose.length, words: prose ? prose.split(/\s+/).length : 0 };
  }, [content]);
  const readTime = Math.ceil(words / 200);

  // Counting mentions reads every note, so it waits for a pause instead of running on each letter of the title.
  const settledTitle = useDeferredValue(title), settledState = useDeferredValue(brainState);
  const connectionCount = useMemo(() => {
    if (!settledState) return 0;
    const { backlinks, unlinkedMentions } = findBacklinksAndMentions({ type: "knowledge", id: note.id, title: settledTitle }, settledState);
    return backlinks.length + unlinkedMentions.length;
  }, [settledState, note.id, settledTitle]);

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

  const folderOptions = useMemo(
    () =>
      folders
        .map((f) => ({ id: f.id, label: folderPath(folders, f.id).map((p) => p.name).join(" / ") }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [folders],
  );
  const activeFolderLabel = useMemo(
    () => (folderId ? folderOptions.find((f) => f.id === folderId)?.label || "No folder" : "No folder"),
    [folderId, folderOptions],
  );

  // These read every other note, so they follow typing at their own pace and never hold up a keystroke.
  const settledContent = useDeferredValue(content);
  const connections = useMemo(() => settledState && (
    <NoteConnectionsFooter
      noteId={note.id}
      noteTitle={settledTitle}
      content={settledContent}
      state={settledState}
      onOpenNoteById={id => { flushSave(); onOpenNoteById?.(id); }}
      onCreateLinkedNote={newTitle => { flushSave(); onCreateLinkedNote?.(newTitle); }}
      onLinkUnlinkedMention={onLinkUnlinkedMention ? hit => onLinkUnlinkedMention(hit, { id: note.id, title }) : undefined}
    />
  ), [settledState, settledTitle, settledContent, note.id, onOpenNoteById, onCreateLinkedNote, onLinkUnlinkedMention]); // eslint-disable-line react-hooks/exhaustive-deps
  const contextPanel = useMemo(() => contextOpen && settledState && (
    <RelatedContextPanel
      state={settledState}
      current={{ type: "knowledge", id: note.id, title: settledTitle, content: settledContent, tags }}
      showMiniGraph={!isFullscreen}
      onOpenNoteById={id => { flushSave(); onOpenNoteById?.(id); }}
      onOpenFullGraph={nodeId => { flushSave(); onOpenFullGraph?.(nodeId); }}
      onInsertLink={handleInsertLinkFromSidebar}
    />
  ), [contextOpen, settledState, settledTitle, settledContent, note.id, tags, isFullscreen, handleInsertLinkFromSidebar, onOpenNoteById, onOpenFullGraph]); // eslint-disable-line react-hooks/exhaustive-deps

  const deleteNote = () => {
    if (!confirm(`Delete note "${title || "Untitled"}"?`)) return;
    deletedRef.current = true;
    pendingSaveRef.current = null;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    onDelete(note.id);
    onBack();
  };

  /** Phone: just Back, Done while typing, and one menu with everything else. */
  const phoneBar = (
    <div className="note-toolbar is-phone-bar">
      <button type="button" className="note-phone-back" onClick={() => { flushSave(); onBack(); }} aria-label={`Back to ${backLabel}`}>
        <ChevronLeft size={26} strokeWidth={1.9} aria-hidden="true" /><span>{backLabel}</span>
      </button>
      <span className="note-phone-end">
        {session?.status === "recording" && <Mic size={18} className="note-phone-live" aria-label="Recording" />}
        {isAILoading && <Loader2 size={18} className="animate-spin" aria-label="AI is writing" />}
        {mode !== "write" && !typing && <button type="button" className="note-phone-done" onClick={() => { currentContent(); setMode("write"); }}>Formatted</button>}
        {typing && <button type="button" className="note-phone-done" onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); flushSave(); }}>Done</button>}
        <button type="button" className="note-phone-more" aria-label="Note options" aria-haspopup="dialog" onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); setPhoneMenuOpen(true); }}>
          <MoreHorizontal size={24} aria-hidden="true" />
        </button>
      </span>
    </div>
  );

  const editorView = (
    <div
      ref={editorRootRef}
      tabIndex={-1}
      role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isFullscreen ? "Full-screen note editor" : undefined}
      onKeyDownCapture={e => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); flushSave(); } }}
      style={{ "--note-font-size": `${textSize}px` } as React.CSSProperties}
      className={`note-editor w-full flex flex-col ${isFullscreen ? "note-editor-fullscreen" : "note-editor-docked"}`}
    >
      {/* Top bar: back and folder on the left; view, tools and a More menu on the right. */}
      {phone ? phoneBar : <div className="note-toolbar">
        <div className="note-bar-start">
          {onToggleSidebar && !isFullscreen && (
            <button type="button" className="note-bar-btn" onClick={onToggleSidebar} aria-label="Toggle notes sidebar" title="Show or hide the notes sidebar">
              <PanelLeft size={16} />
            </button>
          )}
          <button type="button" className="note-bar-btn" onClick={() => { flushSave(); onBack(); }} aria-label={`Back to ${backLabel}`} title={`Back to ${backLabel}`}>
            <ArrowLeft size={16} />
          </button>
          <label className="note-folder-select" title="Move to folder">
            <FolderIcon size={14} aria-hidden="true" />
            <span className="note-folder-label">
              <span className="note-folder-name">{activeFolderLabel}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </span>
            <select
              aria-label="Note folder"
              value={folderId || ""}
              onChange={(e) => handleFolderChange(e.target.value ? e.target.value : null)}
            >
              <option value="">No folder</option>
              {folderOptions.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </label>
          {(pinned || favorite) && (
            <span className="note-bar-flags">
              {pinned && <Pin size={13} className="fill-current" aria-label="Pinned" />}
              {favorite && <Star size={13} className="fill-current is-favorite" aria-label="Favorite" />}
            </span>
          )}
        </div>

        <div className="note-bar-end">
          <span className="note-save-state" title="Notes save automatically. Sync issues appear in Workspace & Sync.">Saved</span>

          {mode !== "write" && (
            <button type="button" className="note-bar-btn" onClick={() => { currentContent(); setMode("write"); }} title="Back to editing with live formatting">
              <Edit3 size={15} />
              <span>{mode === "source" ? "Leave Markdown" : "Edit"}</span>
            </button>
          )}

          <button type="button" onClick={toggleContextRail} aria-pressed={contextOpen}
            className="note-bar-btn has-label" title="Show connected graph, backlinks, and related context">
            <Network size={15} />
            <span>Context</span>
            {connectionCount > 0 && <em>{connectionCount}</em>}
          </button>

          <button type="button" onClick={() => setRecorderOpen(open => !open)} aria-pressed={!!session || recorderOpen}
            className={`note-bar-btn has-label ${session?.status === "recording" ? "is-recording" : ""}`}
            title="Record a lecture or meeting into this note">
            <Mic size={15} />
            <span>{session?.status === "recording" ? "Recording" : session ? "Paused" : "Record"}</span>
          </button>

          <div className="relative" data-note-menu>
            <button type="button" onClick={() => { setStudyMenuOpen(open => !open); setAiMenuOpen(false); setMathMenuOpen(false); }} disabled={generating}
              aria-expanded={studyMenuOpen} className="note-bar-btn has-label" title="Learn or practice this note">
              <GraduationCap size={15} />
              <span>Study</span>
              {learnCards.length > 0 && <em>{learnCards.length}</em>}
            </button>
            {studyMenuOpen && (
              <div className="note-menu" role="menu">
                <button type="button" role="menuitem" className="has-detail" onClick={() => { setStudyMenuOpen(false); flushSave(); setLearnOpen(true); }}>
                  <GraduationCap size={14} /><span>Learn<small>Turn the note into questions for your daily review</small></span>
                </button>
                <button type="button" role="menuitem" className="has-detail" onClick={() => { setStudyMenuOpen(false); practiceNote(); }}>
                  <Target size={14} /><span>Practice<small>Answer new questions made from this note</small></span>
                </button>
              </div>
            )}
          </div>

          <div className="relative" data-note-menu>
            <button type="button" onClick={() => { setAiMenuOpen(!aiMenuOpen); setMathMenuOpen(false); setStudyMenuOpen(false); }} disabled={isAILoading}
              aria-expanded={aiMenuOpen} className="note-bar-btn has-label is-ai" title="AI writing tools">
              {isAILoading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
              <span>AI</span>
            </button>
            {aiMenuOpen && (
              <div className="note-menu" role="menu">
                <button type="button" role="menuitemcheckbox" onClick={toggleAutocomplete} disabled={!autocompleteKey && !autocompleteEnabled} aria-checked={autocompleteEnabled} className="has-detail">
                  <Sparkles size={14} />
                  <span>
                    Autocomplete{autocompleteEnabled ? " · On" : " · Off"}
                    <small>{autocompleteKey ? "Uses Gemma 4 on OpenRouter’s free tier. Sends relevant excerpts as you write. Tab accepts a suggestion." : "Configure OpenRouter in AI Settings."}</small>
                  </span>
                </button>
                <div className="note-menu-sep" />
                <button type="button" role="menuitem" onClick={() => runAIAssistant("summarize")}><PenLine size={14} /><span>Summarize takeaways</span></button>
                <button type="button" role="menuitem" onClick={() => runAIAssistant("tasks")}><CheckSquare size={14} /><span>Extract action tasks</span></button>
                <button type="button" role="menuitem" onClick={() => runAIAssistant("polish")}><Edit3 size={14} /><span>Polish & clean grammar</span></button>
                <button type="button" role="menuitem" onClick={() => runAIAssistant("expand")}><List size={14} /><span>Continue / expand note</span></button>
              </div>
            )}
          </div>

          <div className="relative" data-note-menu>
            <button type="button" className="note-bar-btn" onClick={() => { setMathMenuOpen(open => !open); setAiMenuOpen(false); setStudyMenuOpen(false); }}
              aria-label="More note options" title="More" aria-expanded={mathMenuOpen}>
              <MoreHorizontal size={17} />
            </button>
            {mathMenuOpen && (
              <div className="note-menu is-wide" role="menu">
                <div className="note-menu-row">
                  <span>View</span>
                  <div className="note-size-switch is-words" role="group" aria-label="Editor mode">
                    {([["write", "Edit"], ["source", "Markdown"], ["preview", "Preview"]] as const).map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={mode === id} onClick={() => { currentContent(); setMode(id); setMathMenuOpen(false); }}>{label}</button>
                    ))}
                  </div>
                </div>
                {onOpenInSplit && !isFullscreen && (
                  <button type="button" role="menuitem" onClick={() => { setMathMenuOpen(false); flushSave(); onOpenInSplit(note.id); }}>
                    <Columns2 size={14} /><span>Open in split view</span>
                  </button>
                )}
                <div className="note-menu-sep" />
                <button type="button" role="menuitem" onClick={() => { handleTogglePin(); setMathMenuOpen(false); }}>
                  <Pin size={14} /><span>{pinned ? "Unpin note" : "Pin to top"}</span>
                </button>
                <button type="button" role="menuitem" onClick={() => { handleToggleFavorite(); setMathMenuOpen(false); }}>
                  <Star size={14} /><span>{favorite ? "Remove from favorites" : "Add to favorites"}</span>
                </button>
                <div className="note-menu-sep" />
                <div className="note-menu-row">
                  <span>Text size</span>
                  <div className="note-size-switch" role="group" aria-label="Note text size">
                    {[16, 18, 20, 22].map(size => (
                      <button key={size} type="button" aria-pressed={textSize === size} onClick={() => setTextSize(size)}>{size}</button>
                    ))}
                  </div>
                </div>
                <div className="note-menu-sep" />
                <button type="button" role="menuitem" onClick={() => { void handleCopy(); setMathMenuOpen(false); }}>
                  {isCopied ? <Check size={14} /> : <Copy size={14} />}<span>Copy Markdown</span>
                </button>
                <button type="button" role="menuitem" onClick={() => { flushSave(true); setHistoryOpen(true); setMathMenuOpen(false); }}><History size={14} /><span>Version history</span></button>
                <button type="button" role="menuitem" onClick={() => { handleExport(); setMathMenuOpen(false); }}>
                  <Download size={14} /><span>Export as Markdown file</span>
                </button>
                <div className="note-menu-sep" />
                <p className="note-menu-label"><Sigma size={12} aria-hidden="true" /> Math (LaTeX)</p>
                <button type="button" role="menuitem" onClick={() => convertNoteMathStyle("dollar")}><span>Normalize to $…$ / $$…$$</span></button>
                <button type="button" role="menuitem" onClick={() => convertNoteMathStyle("latex")}><span>Convert to \(…\) / \[…\]</span></button>
                <button type="button" role="menuitem" onClick={() => copyNoteWithMathStyle("dollar")}><span>Copy with $…$</span><Copy size={13} className="note-menu-trail" /></button>
                <button type="button" role="menuitem" onClick={() => copyNoteWithMathStyle("latex")}><span>Copy with \(…\)</span><Copy size={13} className="note-menu-trail" /></button>
                <div className="note-menu-sep" />
                <button type="button" role="menuitem" className="is-danger" onClick={() => {
                  setMathMenuOpen(false);
                  deleteNote();
                }}>
                  <Trash2 size={14} /><span>Delete note</span>
                </button>
              </div>
            )}
          </div>

          <button
            ref={fullscreenButtonRef}
            aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
            aria-pressed={isFullscreen}
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="note-bar-btn note-fullscreen-button"
            title={isFullscreen ? "Exit full screen (Esc)" : "Full screen"}
          >
            {isFullscreen ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>}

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
            {/* Note Title Input */}
            <div className="pb-1">
              {/* A one-line field that wraps long titles onto more lines instead of cutting them off. */}
              <textarea
                ref={titleField}
                rows={1}
                aria-label="Note title"
                placeholder="Untitled"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value.replace(/[\r\n]+/g, " "))}
                onKeyDown={(e) => {
                  const field = e.currentTarget;
                  const leaving = e.key === "Enter" || ((e.key === "ArrowDown" || e.key === "Tab") && !e.shiftKey && (e.key === "Tab" || field.selectionStart === field.value.length));
                  if (!leaving || e.nativeEvent.isComposing || !richEditorRef.current) return;
                  e.preventDefault();
                  richEditorRef.current.focusStart();
                }}
                className="note-title-input w-full bg-transparent focus:outline-none"
              />
            </div>

            {/* Tags Chips & Add Tag */}
            {note.filing && brainState && <FilingStrip state={brainState} filing={note.filing} unfiled={!folderExists(brainState, folderId)}
              linked={note.filing.related.every((r) => content.includes(`[[knowledge:${r.id}|`))}
              onApply={() => { const nextTags = mergeTags(tags, note.filing!.tags), next = folderExists(brainState, folderId) ? folderId : note.filing!.folderId || null; setTags(nextTags); setFolderId(next); saveFiling("applied", { folderId: next, tags: nextTags }); }}
              onNewFolder={(name) => { const id = `folder-${crypto.randomUUID()}`; onSaveFolder?.({ id, name, parentId: null, color: "blue", createdAt: new Date().toISOString() }); const nextTags = mergeTags(tags, note.filing!.tags); setTags(nextTags); setFolderId(id); saveFiling("applied", { folderId: id, tags: nextTags }); }}
              onLink={() => { const line = relatedLinks(brainState, note.filing!); if (!line) return; const next = `${currentContent().trimEnd()}\n\n${line}`; onSave({ ...noteRef.current, title: title.trim() || "Untitled", subject: title.trim() || "Untitled", content: next, folderId, tags }); contentRef.current = next; setContent(next); setEditorRevision((n) => n + 1); }}
              onDismiss={() => saveFiling("dismissed")} />}
            {(!phone || tags.length > 0) && <div className="note-tags">
              <Tag className="w-3.5 h-3.5" aria-hidden="true" />
              {tags.map((t) => (
                <span
                  key={t}
                  className="note-tag"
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
              {!phone && <div className="flex items-center">
                <input
                  type="text"
                  placeholder="Add tag"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  aria-label="Add tag"
                  className="note-tag-input"
                />
              </div>}
            </div>}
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
          {generating && <div className="note-reading-controls"><span role="status">Generating notes…</span></div>}
          <div className={`note-content-workspace flex-1 min-h-[260px] sm:min-h-[450px] ${generating ? "note-generating" : ""}`} aria-busy={generating || undefined}>
            {mode === "source" ? <textarea
              aria-label="Markdown source"
              value={hideNoteImages(content)}
              onChange={e => handleContentChange(restoreNoteImages(e.target.value, content))}
              onKeyDown={e => {
                if (generating || e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                const field = e.currentTarget;
                const { value, selectionStart, selectionEnd } = indentTextareaLines(
                  field.value,
                  field.selectionStart,
                  field.selectionEnd,
                  e.shiftKey,
                );
                handleContentChange(restoreNoteImages(value, content));
                requestAnimationFrame(() => { field.setSelectionRange(selectionStart, selectionEnd); });
              }}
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
                phone={phone}
                typing={typing === "body"}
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

          {connections}

          <div className="note-editor-footer">
            <span>{words} words · {characters.toLocaleString()} characters · {readTime || 1} min read</span>
            <span className="note-footer-right">
              {mode === "write" && !generating && autocompleteEnabled && autocompleteKey && (
                <span className={`note-footer-ac ${autocompleteStatus === "loading" || autocompleteStatus === "ready" ? "is-active" : ""}`} role="status">
                  {autocompleteLabel}
                </span>
              )}
              {mode === "write" && !generating && <span className="note-shortcut-hint"><Keys keys="/" /> blocks <Keys keys="Mod-/" /> shortcuts</span>}
              <span>{isFullscreen ? "Esc to exit full screen" : "Saved automatically"}</span>
            </span>
          </div>
        </div>

        {contextPanel}
      </div>
    </div>
  );
  return <>
    <div ref={inlineHostRef} />
    {portalHost ? createPortal(editorView, portalHost) : editorView}
    {phone && phoneMenuOpen && (
      <NotePhoneMenu
        onClose={() => setPhoneMenuOpen(false)}
        pinned={pinned} onPin={handleTogglePin}
        favorite={favorite} onFavorite={handleToggleFavorite}
        folderId={folderId} folders={folderOptions} onFolder={handleFolderChange}
        newTag={newTagInput} onNewTag={setNewTagInput} onAddTag={handleAddTag}
        recording={!!session} onRecord={() => { setRecorderOpen(true); editorRootRef.current?.closest(".workspace-main")?.scrollTo({ top: 0 }); }}
        learnCount={learnCards.length} learnDisabled={generating} onLearn={() => { flushSave(); setLearnOpen(true); }} onPractice={practiceNote}
        related={contextOpen} relatedCount={connectionCount} onRelated={() => {
          if (!contextOpen) requestAnimationFrame(() => requestAnimationFrame(() => editorRootRef.current?.querySelector(".nx-context-panel")?.scrollIntoView({ block: "start", behavior: "smooth" })));
          toggleContextRail();
        }}
        aiBusy={isAILoading || generating} onAI={runAIAssistant}
        autocomplete={autocompleteEnabled} autocompleteReady={!!autocompleteKey} onAutocomplete={toggleAutocomplete}
        textSize={textSize} onTextSize={setTextSize}
        markdown={mode === "source"} onMarkdown={() => { currentContent(); setMode(mode === "source" ? "write" : "source"); }}
        onCopy={() => void handleCopy()} onExport={handleExport}
        onConvertMath={convertNoteMathStyle} onCopyMath={copyNoteWithMathStyle}
        onDelete={deleteNote}
      />
    )}
    {historyOpen && (
      <Suspense fallback={null}>
        <VersionHistory user={brainState?.userId || "guest"} noteId={note.id} current={content} onClose={() => setHistoryOpen(false)}
          onRestore={(version) => {
            flushSave(true);
            onSave({ ...noteRef.current, title: title.trim() || "Untitled", subject: title.trim() || "Untitled", content: version.content, folderId, tags });
            contentRef.current = version.content;
            setContent(version.content);
            setEditorRevision((n) => n + 1);
            setHistoryOpen(false);
          }} />
      </Suspense>
    )}
    {learnOpen && (
      <Suspense fallback={null}>
        <LearnDialog
          title={title || "Untitled"}
          material={() => noteMaterial(currentContent(), noteRef.current.transcript)}
          cards={learnCards}
          struggles={strugglesOf(note)}
          lastExplanation={lastExplanation(note)}
          onExplained={(explanation) => {
            flushSave();
            onSave(withExplanation({ ...noteRef.current, title: title.trim() || "Untitled", subject: title.trim() || "Untitled", content: currentContent() }, explanation));
          }}
          apiKey={openRouterKey}
          model={selectedModel}
          onSave={(opened, edited) => {
            flushSave();
            // The flushed text is on its way through app state, so carry the editor's own copy with the questions.
            onSave(withNoteCards({ ...noteRef.current, title: title.trim() || "Untitled", subject: title.trim() || "Untitled", content: currentContent() },
              mergeNoteCards(noteCards(noteRef.current), opened, edited)));
          }}
          onClose={() => setLearnOpen(false)}
        />
      </Suspense>
    )}
  </>;
};
