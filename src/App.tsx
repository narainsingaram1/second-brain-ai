// Styles stay in the main stylesheet (in their original order) so shared classes are ready before a view loads.
import "./memory.css";
import { renameTaskIcon } from "./utils/taskAppearance";
import { followSubsectionRename } from "./utils/study";
import { authSession as managedAuthSession, localManagedUser, managedAuthEnabled } from "./services/managedAuth";
import { cloudEnabled, cloudHasUnsavedChanges, cloudStatus, refreshCloud, REMOTE_CHANGE_EVENT } from "./services/cloudSync";
import { useBrainConversation, type AppCommandDetail } from "./hooks/useBrainConversation";
import { createPortal } from "react-dom";
import { BrowserConfirmCard } from "./components/BrowserConfirmCard";
import { APP_COMMAND_EVENT } from "./services/appControl";
import type { HomeTool } from "./components/review/ReviewDialogs";
import { PRACTICE_EVENT, type PracticeScope } from "./utils/practice";
import { revealPassage } from "./utils/revealText";
import { viewingOf } from "./utils/viewing";
import { currentStudioFile, openStudioFile } from "./utils/studioPanel";
import React, { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from "react";
import { BrainState, Task, Habit, JournalEntry, KnowledgeItem, AuthSession, AuditLogEntry, TaskStatus, NoteFolder, CalendarEvent } from "./types";
import { loadCachedState, loadInitialState, persistLatestBrainState, writeEmergencySnapshot } from "./services/storage";
import { rebaseEdits } from "./utils/rebaseEdits";
import { initAuth } from "./services/auth";
import { syncHabitStreaks, getLocalDateString } from "./utils/habitStreaks";
import { habitsToday } from "./utils/habitBoard";
import { tidyHistory, watchChanges } from "./services/localHistory";
import { withInbox } from "./utils/emailInbox";
import { rollRepeats } from "./utils/repeat";
import { nudgeSettings } from "./utils/nudges";
import { normalizeTask, setTaskStatus, toggleTaskCompleted, withFinishTime } from "./utils/taskState";
import { ChatWorkspace } from "./components/ChatWorkspace";
import { Sidebar } from "./components/Sidebar";
import { ChatHistoryRail } from "./components/ChatHistoryRail";
import { TopHeader } from "./components/TopHeader";
import { MobileTabBar } from "./components/MobileTabBar";
import { haptic } from "./utils/haptics";
import "./taskMatrix.css";
import "./academic.css";
import "./health.css";
import "./workspaces.css";
import "./career.css";
import "./split-screen.css";
import { hydrateDocumentTexts } from "./services/studyDocuments";
import type { PreparedImage } from "./utils/imageInput";
import type { SettingsSectionId } from "./components/SettingsView";
import { clearVectorVaultDB } from "./services/database";
import { accessToken, finishGoogleConnect, getStoredKey, serverFeatures } from "./services/serverApi";
import { isServerHeldKey, SERVER_HELD_KEY, setProviderProxyAuth } from "./services/providerTransport";
import { Plus, CheckSquare, Flame, BookOpen, FolderPlus, X, MessageCircle, FileText, ArrowLeft } from "lucide-react";
import { AppSkeleton, PageLoading } from "./components/AppSkeleton";
import { rememberedTab, rememberTab, rememberTheme } from "./utils/startupMemory";
import { getRecordLocation, markNavigation, navigateToRecord, recordPaneTarget, type RecordLocation } from "./utils/recordNavigation";
import { conversationTitle, referenceTitle } from "./utils/chatPresentation";
import { removeFolder, syncWorkspaceFolders } from "./utils/noteFolders";
import { externalizeInlineImages, migrateInlineNoteImages, retryPendingImageUploads } from "./services/noteImageStore";
import { linkMentionRange, type UnlinkedMentionHit } from "./utils/noteLinks";
import { lectureRecorder } from "./services/lectureRecorder";
import { RecordingPill } from "./components/notes/RecordingPill";
import { SplitPaneBar, ChatElsewhereCard } from "./components/SplitPaneChrome";
import { PanePicker } from "./components/PanePicker";
import {
  clampSplitRatio,
  isChatTabId,
  loadLastSecondaryTarget,
  loadSplitState,
  resolvePaneAssignment,
  sanitizePaneTarget,
  saveLastSecondaryTarget,
  saveSplitState,
  smartCompanionTarget,
  SPLIT_DEFAULT_RATIO,
  type PaneTarget,
  type SplitState,
} from "./utils/splitScreen";

// Keep page bundles out of startup. Light pages can warm up when their destination receives intent.
const viewLoaders = {
  tasks: () => import("./components/TaskMatrixView").then(m => ({ default: m.TaskMatrixView })),
  habits: () => import("./components/HabitsView").then(m => ({ default: m.HabitsView })),
  journal: () => import("./components/JournalView").then(m => ({ default: m.JournalView })),
  knowledge: () => import("./components/NotesWorkspace").then(m => ({ default: m.NotesWorkspace })),
  workspace: () => import("./components/WorkspacesView").then(m => ({ default: m.WorkspacesView })),
  routines: () => import("./components/RoutinesView").then(m => ({ default: m.RoutinesView })),
  events: () => import("./components/EventsView").then(m => ({ default: m.EventsView })),
  files: () => import("./components/studio/FilesView").then(m => ({ default: m.FilesView })),
  patterns: () => import("./components/patterns/PatternsView").then(m => ({ default: m.PatternsView })),
  memory: () => import("./components/MemoryModal").then(m => ({ default: m.MemoryModal })),
  settings: () => import("./components/SettingsView").then(m => ({ default: m.SettingsView })),
};
const TaskMatrixView = lazy(viewLoaders.tasks);
const HabitsView = lazy(viewLoaders.habits);
const JournalView = lazy(viewLoaders.journal);
const NotesWorkspace = lazy(viewLoaders.knowledge);
const WorkspacesView = lazy(viewLoaders.workspace);
const RoutinesView = lazy(viewLoaders.routines);
const EventsView = lazy(viewLoaders.events);
const FilesView = lazy(viewLoaders.files);
const PatternsView = lazy(viewLoaders.patterns);
const MemoryModal = lazy(viewLoaders.memory);
const SettingsView = lazy(viewLoaders.settings);
const IrisVoiceOverlay = lazy(() => import("./components/IrisVoiceOverlay").then(m => ({ default: m.IrisVoiceOverlay })));
const CloudControls = lazy(() => import("./components/CloudControls").then(m => ({ default: m.CloudControls })));
const TaskModal = lazy(() => import("./components/TaskModal").then(m => ({ default: m.TaskModal })));
const EventModal = lazy(() => import("./components/EventModal").then(m => ({ default: m.EventModal })));
const HabitModal = lazy(() => import("./components/HabitModal").then(m => ({ default: m.HabitModal })));
const KnowledgeModal = lazy(() => import("./components/KnowledgeModal").then(m => ({ default: m.KnowledgeModal })));
const ManagedAccountModal = lazy(() => import("./components/ManagedAccountModal").then(m => ({ default: m.ManagedAccountModal })));
const AuthModal = lazy(() => import("./components/AuthModal").then(m => ({ default: m.AuthModal })));
const RecentlyDeleted = lazy(() => import("./components/RecentlyDeleted").then(m => ({ default: m.RecentlyDeleted })));
const ReviewDialogs = lazy(() => import("./components/review/ReviewDialogs").then(m => ({ default: m.ReviewDialogs })));
const CatchUp = lazy(() => import("./components/catchup/CatchUp"));
const Nudges = lazy(() => import("./components/catchup/Nudges").then(m => ({ default: m.Nudges })));
const NoteFiler = lazy(() => import("./components/NoteFiler").then(m => ({ default: m.NoteFiler })));
const BrowserCaptures = lazy(() => import("./components/BrowserCaptures").then(m => ({ default: m.BrowserCaptures })));
const IrisDock = lazy(() => import("./components/iris/IrisDock").then(m => ({ default: m.IrisDock })));
const SemanticMemoryVaultModal = lazy(() => import("./components/SemanticMemoryVaultModal").then(m => ({ default: m.SemanticMemoryVaultModal })));
const AuditLogModal = lazy(() => import("./components/AuditLogModal").then(m => ({ default: m.AuditLogModal })));
const warmViews: Partial<Record<string, () => Promise<unknown>>> = {
  tasks: viewLoaders.tasks,
  habits: viewLoaders.habits,
  events: viewLoaders.events,
  routines: viewLoaders.routines,
  files: viewLoaders.files,
  patterns: viewLoaders.patterns,
  knowledge: viewLoaders.knowledge,
  workspace: viewLoaders.workspace,
};
const EMPTY_ARRAY: never[] = [];
/** The desktop app rewrites its whole file on every save, so it waits a little longer between them. Closing still saves at once. */
const SAVE_EVERY_MS = "__TAURI_INTERNALS__" in window ? 1200 : 400;
const prefetchPage = (tab: string) => {
  const destination = tab.startsWith("workspace") ? "workspace" : tab;
  void warmViews[destination]?.().catch(() => {});
};

export const App: React.FC = () => {
  const [startupError, setStartupError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [state, setState] = useState<BrainState | null>(null);
  const [session, setSession] = useState<AuthSession>({ currentUser: null, isGuest: true });
  const [activeTab, setActiveTab] = useState<string>(rememberedTab);
  const [primaryMeta, setPrimaryMeta] = useState<Omit<PaneTarget, "tab">>({});
  const [split, setSplit] = useState<SplitState>(loadSplitState);
  const [paneNonce, setPaneNonce] = useState<[number, number]>([0, 0]);
  const [pickerPane, setPickerPane] = useState<0 | 1 | null>(null);
  const splitStageRef = useRef<HTMLDivElement>(null);
  const splitDividerRef = useRef<HTMLDivElement>(null);
  const bumpPane = useCallback((index: 0 | 1) => {
    setPaneNonce(prev => (index === 0 ? [prev[0] + 1, prev[1]] : [prev[0], prev[1] + 1]));
  }, []);
  useEffect(() => { saveSplitState(split); }, [split]);
  const primaryTarget = useMemo<PaneTarget>(() => ({ tab: activeTab, ...primaryMeta }), [activeTab, primaryMeta]);
  const primaryTargetRef = useRef(primaryTarget);
  primaryTargetRef.current = primaryTarget;
  const splitRef = useRef(split);
  splitRef.current = split;
  /** Folder the Notes page opens at when another page sends you there. */
  const [notesFolder, setNotesFolder] = useState<string | null>(null);
  useEffect(() => { if (activeTab !== "knowledge") setNotesFolder(null); }, [activeTab]);
  useEffect(() => rememberTab(activeTab), [activeTab]);
  const theme = state?.theme;
  useEffect(() => {
    if (!theme) return;
    rememberTheme(theme);
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.querySelectorAll('meta[name="theme-color"]').forEach(el => {
      el.setAttribute("content", theme === "dark" ? "#0a0a0a" : "#fafafa");
    });
    // Home-screen app: light text over the dark theme, dark text over the light one.
    document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute("content", theme === "dark" ? "black-translucent" : "default");
  }, [theme]);
  /**
   * The cached copy on screen while the cloud copy loads (hosted accounts). Saves and cloud refreshes wait until
   * the cloud copy arrives; edits made in the meantime are then carried over onto it.
   */
  const cachedBase = useRef<BrainState | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setIsNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!isNarrow) setMobileNavOpen(false);
    // Phone layout styles (also for dialogs, which render outside the app root) hang off this class.
    document.documentElement.classList.toggle("is-phone", isNarrow);
  }, [isNarrow]);
  const splitActive = split.enabled && !isNarrow;
  const splitActiveRef = useRef(splitActive);
  splitActiveRef.current = splitActive;
  // Clean up references to deleted workspaces, notes, or courses in either pane.
  useEffect(() => {
    if (!state) return;
    const cleanSecondary = sanitizePaneTarget(split.secondary, state);
    if (JSON.stringify(cleanSecondary) !== JSON.stringify(split.secondary)) {
      setSplit(prev => ({ ...prev, secondary: cleanSecondary }));
    }
    const cleanPrimary = sanitizePaneTarget(primaryTarget, state);
    if (JSON.stringify(cleanPrimary) !== JSON.stringify(primaryTarget)) {
      const { tab, ...rest } = cleanPrimary;
      setActiveTab(tab);
      setPrimaryMeta(rest);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.workspaces, state?.knowledgeItems, state?.noteFolders, state?.study?.courses]);
  /** Phone layout: the page has scrolled under the header, which then shows the page's title in small type. */
  const [pageScrolled, setPageScrolled] = useState(false);
  useEffect(() => setPageScrolled(false), [activeTab]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  const isChatTab = activeTab === "home" || activeTab === "copilot";
  const [chatLaunchError, setChatLaunchError] = useState("");
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    let lastHeight = 0;
    let frame = 0;
    const resize = () => {
      const height = Math.round(viewport?.height || window.innerHeight);
      const top = Math.max(0, Math.round(viewport?.offsetTop || 0));
      const keyboardOpen = window.innerHeight - height > 120;
      root.style.setProperty("--app-viewport-height", `${height}px`);
      // iOS slides the visible area up under the keyboard instead of resizing the page. The phone layout pins the
      // app (and its sheets) to the visible area, so nothing is pushed off the top or hidden behind the keyboard.
      root.style.setProperty("--vv-top", `${top}px`);
      // The on-screen keyboard shrinks the visual viewport; the tab bar steps aside while it is up.
      root.classList.toggle("keyboard-open", keyboardOpen);
      if (!keyboardOpen && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
      if (height < lastHeight) {
        // The area shrank: keep the field being typed in on screen.
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const field = document.activeElement as HTMLElement | null;
          if (field?.matches?.("input, textarea, select, [contenteditable='true'], [contenteditable='']")) {
            field.scrollIntoView({ block: "nearest" });
          }
        });
      }
      lastHeight = height;
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
      root.style.removeProperty("--app-viewport-height");
      root.style.removeProperty("--vv-top");
    };
  }, []);

  // Modals & settings page navigation state
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("ai");
  const [settingsRequestNonce, setSettingsRequestNonce] = useState(0);
  const openSettings = useCallback((section?: SettingsSectionId) => {
    if (section) {
      setSettingsSection(section);
      setSettingsRequestNonce(n => n + 1);
    }
    if (splitActiveRef.current) {
      const target: PaneTarget = { tab: "settings", ...(section ? { settingsSection: section } : {}) };
      const resolved = resolvePaneAssignment(primaryTargetRef.current, splitRef.current.secondary, splitRef.current.focused, target);
      const { tab: nextPrimaryTab, ...nextPrimaryMeta } = resolved.primary;
      setActiveTab(nextPrimaryTab);
      setPrimaryMeta(nextPrimaryMeta);
      setSplit(prev => ({ ...prev, secondary: resolved.secondary, focused: resolved.focused }));
      bumpPane(resolved.focused);
    } else {
      setActiveTab("settings");
      setPrimaryMeta({});
    }
  }, [bumpPane]);
  const [isMemoryOpen, setIsMemoryOpen] = useState(false);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | undefined>();
  const closeMemory = useCallback(() => setIsMemoryOpen(false), []);
  useEffect(() => {
    const open = (event: Event) => { setSelectedMemoryId((event as CustomEvent<{ id?: string }>).detail?.id); setIsMemoryOpen(true); };
    window.addEventListener("synapse-open-memory", open);
    return () => window.removeEventListener("synapse-open-memory", open);
  }, []);

  // Destination toast when navigating directly to a record
  // After jumping to a record (from a chat action, a reference, a recording), a small bar names where you
  // are and takes you straight back to where you came from.
  const [navToast, setNavToast] = useState<{ title: string; breadcrumb: string; id: string; tab: string; from: string } | null>(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  // Leaving the destination some other way ends the round trip.
  useEffect(() => {
    if (navToast && activeTab !== navToast.tab) setNavToast(null);
  }, [activeTab, navToast]);

  const assignPane = useCallback((paneIndex: 0 | 1, next: PaneTarget, bump = true) => {
    const resolved = resolvePaneAssignment(primaryTargetRef.current, splitRef.current.secondary, paneIndex, next);
    const { tab: nextPrimaryTab, ...nextPrimaryMeta } = resolved.primary;
    setActiveTab(nextPrimaryTab);
    setPrimaryMeta(nextPrimaryMeta);
    setSplit(prev => ({ ...prev, secondary: resolved.secondary, focused: resolved.focused }));
    if (resolved.secondary.tab && !isChatTabId(resolved.secondary.tab)) saveLastSecondaryTarget(resolved.secondary);
    if (bump) {
      if (isChatTabId(next.tab) && (isChatTabId(primaryTargetRef.current.tab) || isChatTabId(splitRef.current.secondary.tab))) {
        setPaneNonce(prev => [prev[0] + 1, prev[1] + 1]);
      } else {
        bumpPane(paneIndex);
      }
    }
  }, [bumpPane]);

  const navigateTab = useCallback((tab: string) => {
    if (!splitActiveRef.current) {
      setActiveTab(tab);
      setPrimaryMeta({});
      return;
    }
    assignPane(splitRef.current.focused, { tab });
  }, [assignPane]);

  const toggleSplit = useCallback(() => {
    const currentSplit = splitRef.current;
    if (currentSplit.enabled) {
      // Keep whichever pane was focused when leaving split view.
      if (currentSplit.focused === 1) {
        const { tab, ...rest } = currentSplit.secondary;
        setActiveTab(tab);
        setPrimaryMeta(rest);
      }
      setSplit(prev => ({ ...prev, enabled: false, focused: 0 }));
      return;
    }
    const companion = smartCompanionTarget(primaryTargetRef.current.tab, loadLastSecondaryTarget());
    saveLastSecondaryTarget(companion);
    setSplit(prev => ({ ...prev, enabled: true, secondary: companion, focused: 1 }));
    bumpPane(1);
  }, [bumpPane]);

  const openInSplitPane = useCallback((target: PaneTarget) => {
    const clean = target.tab === "copilot" ? { ...target, tab: "home" } : target;
    if (isNarrow) {
      const { tab, ...rest } = clean;
      setActiveTab(tab);
      setPrimaryMeta(rest);
      return;
    }
    const currentPrimary = primaryTargetRef.current;
    const currentSplit = splitRef.current;
    if (!currentSplit.enabled) {
      // Keep Chat alongside when opening a specific note/page from Chat, or open Chat beside if user splits the current note itself.
      const sameNote = clean.tab === "knowledge" && clean.noteId && currentPrimary.tab === "knowledge" && currentPrimary.noteId === clean.noteId;
      const nextSecondary = sameNote ? { tab: "home" } : clean;
      if (sameNote) {
        setPrimaryMeta(prev => ({ ...prev, noteId: clean.noteId, folderId: clean.folderId ?? prev.folderId }));
      }
      saveLastSecondaryTarget(nextSecondary);
      setSplit(prev => ({ ...prev, enabled: true, secondary: nextSecondary, focused: 1 }));
      bumpPane(1);
      return;
    }
    // Split is already open: load in the opposite pane from the focused one so current work stays visible.
    const dest: 0 | 1 = currentSplit.focused === 0 ? 1 : 0;
    assignPane(dest, clean);
  }, [isNarrow, assignPane, bumpPane]);

  const openTabInSplit = useCallback((tab: string) => {
    openInSplitPane({ tab });
  }, [openInSplitPane]);

  const openNoteInSplit = useCallback((noteId: string, folderId?: string | null) => {
    openInSplitPane({ tab: "knowledge", noteId, folderId: folderId ?? null });
  }, [openInSplitPane]);

  const swapPanes = useCallback(() => {
    const p = primaryTargetRef.current;
    const s = splitRef.current.secondary;
    const { tab: nextPrimaryTab, ...nextPrimaryMeta } = s;
    setActiveTab(nextPrimaryTab);
    setPrimaryMeta(nextPrimaryMeta);
    setSplit(prev => ({ ...prev, secondary: p, focused: prev.focused === 0 ? 1 : 0 }));
    setPaneNonce(prev => [prev[1] + 1, prev[0] + 1]);
  }, []);

  const toggleSplitOrientation = useCallback(() => {
    setSplit(prev => ({ ...prev, orientation: prev.orientation === "horizontal" ? "vertical" : "horizontal" }));
  }, []);

  const maximizePane = useCallback((paneIndex: 0 | 1) => {
    if (paneIndex === 1) {
      const { tab, ...rest } = splitRef.current.secondary;
      setActiveTab(tab);
      setPrimaryMeta(rest);
    }
    setSplit(prev => ({ ...prev, enabled: false, focused: 0 }));
  }, []);

  const closePane = useCallback((paneIndex: 0 | 1) => {
    maximizePane(paneIndex === 0 ? 1 : 0);
  }, [maximizePane]);

  const focusPane = useCallback((paneIndex: 0 | 1) => {
    setSplit(prev => (prev.focused === paneIndex ? prev : { ...prev, focused: paneIndex }));
  }, []);

  const patchPaneMeta = useCallback((paneIndex: 0 | 1, patch: Partial<Omit<PaneTarget, "tab">>) => {
    if (paneIndex === 0) {
      setPrimaryMeta(prev => ({ ...prev, ...patch }));
    } else {
      setSplit(prev => {
        const nextSecondary = { ...prev.secondary, ...patch };
        if (!isChatTabId(nextSecondary.tab)) saveLastSecondaryTarget(nextSecondary);
        return { ...prev, secondary: nextSecondary };
      });
    }
  }, []);

  // Zero-lag divider drag: updates CSS var directly, commits to React state only on pointerup.
  const handleDividerPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const stage = splitStageRef.current;
    const divider = splitDividerRef.current;
    if (!stage || !divider) return;
    e.preventDefault();
    divider.setPointerCapture(e.pointerId);
    const vertical = splitRef.current.orientation === "vertical";
    const rect = stage.getBoundingClientRect();
    let latestRatio = splitRef.current.ratio;
    stage.classList.add("is-resizing");

    const onMove = (moveEvent: PointerEvent) => {
      const raw = vertical
        ? ((moveEvent.clientY - rect.top) / Math.max(1, rect.height)) * 100
        : ((moveEvent.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      latestRatio = clampSplitRatio(raw);
      stage.style.setProperty("--split-ratio", `${latestRatio}%`);
      divider.setAttribute("aria-valuenow", String(Math.round(latestRatio)));
    };
    const finish = () => {
      stage.classList.remove("is-resizing");
      divider.removeEventListener("pointermove", onMove);
      divider.removeEventListener("pointerup", finish);
      divider.removeEventListener("pointercancel", finish);
      setSplit(prev => ({ ...prev, ratio: latestRatio }));
    };
    divider.addEventListener("pointermove", onMove);
    divider.addEventListener("pointerup", finish);
    divider.addEventListener("pointercancel", finish);
  }, []);

  const handleDividerKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const vertical = splitRef.current.orientation === "vertical";
    const step = e.shiftKey ? 10 : 5;
    if (e.key === "Home") {
      e.preventDefault();
      setSplit(prev => ({ ...prev, ratio: SPLIT_DEFAULT_RATIO }));
      return;
    }
    const dec = vertical ? e.key === "ArrowUp" : e.key === "ArrowLeft";
    const inc = vertical ? e.key === "ArrowDown" : e.key === "ArrowRight";
    if (!dec && !inc) return;
    e.preventDefault();
    setSplit(prev => ({ ...prev, ratio: clampSplitRatio(prev.ratio + (inc ? step : -step)) }));
  }, []);

  /** The record last jumped to, so a long list draws far enough to show it. */
  const [revealId, setRevealId] = useState<string>();
  const fileOpensInChat = () => chatVisibleRef.current && !splitActiveRef.current;
  const handleNavigateRef = useRef<(event: Event) => void>(() => {});
  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const detail = (event as CustomEvent<{ type: string; id: string; title?: string; location?: RecordLocation; paneId?: string; keepVoice?: boolean }>).detail;
      if (!detail) return;
      // A file opens beside the conversation; everywhere else it opens on the Files page.
      if (detail.type === "file" && !detail.location?.workspaceId && fileOpensInChat()) { openStudioFile(detail.id); if (!detail.keepVoice) closeVoice(); return; }
      setRevealId(detail.id);
      const loc = detail.location || getRecordLocation(state, detail.type, detail.id);
      const nextTarget = recordPaneTarget(detail.type, detail.id, loc);
      // Iris moves the page behind voice mode while she is still talking; voice mode then closes by itself.
      const leaveVoice = () => { if (!detail.keepVoice) closeVoice(); };

      if (splitActiveRef.current) {
        const pChat = isChatTabId(primaryTargetRef.current.tab);
        const sChat = isChatTabId(splitRef.current.secondary.tab);
        // When Chat is open beside another page, navigate the non-Chat pane so the conversation stays visible.
        const dest: 0 | 1 = pChat && !sChat ? 1 : sChat && !pChat ? 0 : splitRef.current.focused;
        const paneId = dest === 0 ? "pane-0" : "pane-1";
        (event as any).detail.paneId = paneId;
        assignPane(dest, nextTarget);
        leaveVoice();

        const attemptScroll = (retries = 12) => {
          const scope = document.querySelector(`[data-pane-id="${paneId}"]`) || document;
          const selector = `[data-record-id="${detail.id}"], [data-task-id="${detail.id}"], [data-tracker-id="${detail.id}"]`;
          const el = scope.querySelector(selector);
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            el.classList.add("record-target-highlight");
            setTimeout(() => el.classList.remove("record-target-highlight"), 3500);
          } else if (retries > 0) {
            setTimeout(() => attemptScroll(retries - 1), 120);
          }
        };
        setTimeout(() => attemptScroll(), 160);
        return;
      }

      if (detail.type === "knowledge") {
        const note = state?.knowledgeItems?.find(n => n.id === detail.id);
        if (note) {
          setActiveEditKnowledge(note);
        }
        setPrimaryMeta({ noteId: detail.id, folderId: loc.folderId ?? null });
      } else if (detail.type === "file") {
        setPrimaryMeta({ fileId: detail.id });
      } else {
        setPrimaryMeta({});
      }

      setActiveTab(loc.tab);
      leaveVoice();

      const from = activeTabRef.current;
      setNavToast(previous => ({
        title: detail.title || referenceTitle(detail.type, detail.id, undefined, state),
        breadcrumb: loc.breadcrumb,
        id: detail.id,
        tab: loc.tab,
        // Jumping again from the destination keeps the original way back.
        from: previous && previous.tab === from ? previous.from : from,
      }));

      const attemptScroll = (retries = 12) => {
        const selector = `[data-record-id="${detail.id}"], [data-task-id="${detail.id}"], [data-tracker-id="${detail.id}"]`;
        const el = document.querySelector(selector);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("record-target-highlight");
          setTimeout(() => el.classList.remove("record-target-highlight"), 3500);
        } else if (retries > 0) {
          setTimeout(() => attemptScroll(retries - 1), 120);
        }
      };
      setTimeout(() => attemptScroll(), 150);
    };
    handleNavigateRef.current = handleNavigate;

    window.addEventListener("synapse-navigate-to-record", handleNavigate);
    return () => window.removeEventListener("synapse-navigate-to-record", handleNavigate);
  }, [state, assignPane]);

  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [taskModalDefaultSection, setTaskModalDefaultSection] = useState<string>("Academic");
  const [taskModalDefaultSubsection, setTaskModalDefaultSubsection] = useState<string>("CS 1332");
  const [taskModalDefaultDueDate, setTaskModalDefaultDueDate] = useState<string>("");
  const [activeEditTask, setActiveEditTask] = useState<Task | null>(null);
  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [activeEditEvent, setActiveEditEvent] = useState<CalendarEvent | null>(null);
  const [eventModalDefaultDate, setEventModalDefaultDate] = useState<string>("");
  const [isHabitModalOpen, setIsHabitModalOpen] = useState(false);
  const [activeEditHabit, setActiveEditHabit] = useState<Habit | null>(null);
  const [isKnowledgeModalOpen, setIsKnowledgeModalOpen] = useState(false);
  const [activeEditKnowledge, setActiveEditKnowledge] = useState<KnowledgeItem | null>(null);
  const [isQuickAddMenuOpen, setIsQuickAddMenuOpen] = useState(false);
  const [isIrisOpen, setIsIrisOpen] = useState(false);
  const [isVaultModalOpen, setIsVaultModalOpen] = useState(false);
  const [voiceOpen, setIsVoiceOpen] = useState<boolean | null>(null);
  const isVoiceOpen = voiceOpen === true;
  /** The chat is on screen, so Iris needs no panel of her own. */
  const chatVisible = splitActive ? isChatTabId(primaryTarget.tab) || isChatTabId(split.secondary.tab) : isChatTab;
  const chatVisibleRef = useRef(chatVisible);
  chatVisibleRef.current = chatVisible;
  /** ⌘J, ⌘⌥N: the panel on any page, or the message box where the chat is already open. */
  const summonIris = useCallback((toggle = false) => {
    if (chatVisibleRef.current) document.querySelector<HTMLTextAreaElement>(".chat-workspace .chat-composer textarea")?.focus();
    else setIsIrisOpen(open => toggle ? !open : true);
  }, []);
  const closeVoice = () => setIsVoiceOpen(open => open === null ? null : false);
  /** Iris opened something from voice mode: it closes once she has finished speaking, and the page is there. */
  const [voiceLeaving, setVoiceLeaving] = useState(false);
  useEffect(() => { if (!isVoiceOpen) setVoiceLeaving(false); }, [isVoiceOpen]);
  /** The conversation Iris's panel carries on with, after she moved the app away from the chat it was in. */
  const [irisThread, setIrisThread] = useState<{ id: string; at: number } | null>(null);
  const [isAuditLogOpen, setIsAuditLogOpen] = useState(false);
  const [isCatchUpOpen, setIsCatchUpOpen] = useState(false);
  useEffect(() => {
    const open = () => setIsCatchUpOpen(true);
    window.addEventListener("synapse-catch-up", open);
    return () => window.removeEventListener("synapse-catch-up", open);
  }, []);

  // Undo / Redo History Stack (30 rolling snapshots)
  const historyPast = useRef<BrainState[]>([]);
  const historyFuture = useRef<BrainState[]>([]);
  const lastMutation = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => { historyPast.current = []; historyFuture.current = []; }, [state?.userId]);
  // Note images saved while offline (or before sign-in finished) are uploaded once an account is ready.
  useEffect(() => { if (state?.userId) void retryPendingImageUploads(); }, [state?.userId]);

  const conversation = useBrainConversation(state, setState, before => {
    historyPast.current = [...historyPast.current.slice(-29), before];
    lastMutation.current = null;
    historyFuture.current = [];
  }, () => {
    // A file open beside the chat is what "this" means, before anything else on screen.
    const file = chatVisibleRef.current ? currentStudioFile() : null;
    if (file) return viewingOf("files", { fileId: file });
    // Chat beside another page: "this note" in a chat message means the one next to it.
    if (!splitActiveRef.current) return undefined;
    const other = isChatTabId(primaryTargetRef.current.tab) ? splitRef.current.secondary : primaryTargetRef.current;
    return viewingOf(other.tab, other);
  });

  const handleNewChat = () => {
    // Other chats keep answering in the background; only a temporary chat must finish first.
    if (conversation.temporary && conversation.busy) return;
    setChatLaunchError("");
    conversation.startNew();
    if (splitActiveRef.current) {
      if (isChatTabId(primaryTargetRef.current.tab)) focusPane(0);
      else if (isChatTabId(splitRef.current.secondary.tab)) focusPane(1);
      else assignPane(splitRef.current.focused, { tab: "home" });
    } else {
      setActiveTab("home");
    }
  };

  /** Opens the Home assistant with a message from any workspace. */
  const askAssistant = async (prompt: string, images?: PreparedImage[]) => {
    setChatLaunchError("");
    if (splitActiveRef.current) {
      if (isChatTabId(primaryTargetRef.current.tab)) focusPane(0);
      else if (isChatTabId(splitRef.current.secondary.tab)) focusPane(1);
      else assignPane(splitRef.current.focused, { tab: "home" });
    } else {
      setActiveTab("home");
    }
    try { await conversation.run(prompt, images?.length ? { images } : undefined); }
    catch (error) { setChatLaunchError(error instanceof Error ? error.message : "Could not send your message. Try again."); }
  };

  // Every workspace owns a notes folder that follows its name and color.
  const workspaceKey = state?.workspaces?.map(w => `${w.id}:${w.name}:${w.color}:${w.notes ? 1 : 0}`).join("|") || "";
  const workspaceFolderKey = state?.noteFolders?.filter(f => f.workspaceId).map(f => `${f.workspaceId}:${f.name}:${f.color}:${f.parentId || ""}`).join("|") || "";
  useEffect(() => {
    // Runs on the cloud copy, not on the cached one shown before it, so stale folders are never carried over.
    if (hydrating) return;
    setState(prev => (prev ? syncWorkspaceFolders(prev) : prev));
  }, [workspaceKey, workspaceFolderKey, hydrating]);

  // Course document text lives outside the snapshot; load it so the assistant can search and read it.
  const studyDocumentKey = state?.study?.documents.map(d => d.id).join(",") || "";
  useEffect(() => {
    if (!state?.userId || !studyDocumentKey) return;
    hydrateDocumentTexts(state.userId, studyDocumentKey.split(",")).catch(() => {});
  }, [state?.userId, studyDocumentKey]);

  useEffect(() => {
    const updateSyncError = () => {
      const status = cloudStatus();
      setSyncError(cloudEnabled && !["Synced", "Saving…", "Connecting…"].includes(status) ? status : "");
    };
    updateSyncError();
    window.addEventListener("synapse-sync-status", updateSyncError);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const heldEdits = !!cachedBase.current && latestSaveState.current !== cachedBase.current;
      const unsaved = !!pendingSave.current || savesInFlight.current > 0 || heldEdits;
      flushSave();
      if (unsaved && latestSaveState.current) writeEmergencySnapshot(latestSaveState.current);
      // Prompt only for edits that would actually be lost. Sync status text (a sticky error, "Saving…") is not
      // enough: that used to prompt on every reload until the next successful save.
      if (cloudEnabled && (unsaved || cloudHasUnsavedChanges())) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("synapse-sync-status", updateSyncError);
    };
  }, []);

  // Load initial session & database state on mount
  useEffect(() => {
    let disposed = false;
    let cloudLoaded = false;
    // Hosted accounts open from the copy saved on this device while the cloud copy loads alongside.
    if (managedAuthEnabled) {
      localManagedUser()
        .then(user => (user ? loadCachedState(user.id).then(cached => (cached ? { user, cached } : null)) : null))
        .then(found => {
          if (disposed || cloudLoaded || !found) return;
          cachedBase.current = found.cached;
          setHydrating(true);
          setProviderProxyAuth(accessToken);
          setSession(managedAuthSession(found.user));
          setState(found.cached);
        })
        .catch(() => {});
    }
    initAuth().then((authSession) => {
      if (disposed) return;
      setSession(authSession);
      return loadInitialState(authSession.currentUser?.id).then((loaded) => {
        if (disposed) return;
        cloudLoaded = true;
        const base = cachedBase.current;
        cachedBase.current = null;
        setHydrating(false);
        setState(current => (base && current && current.userId === loaded.userId ? rebaseEdits(base, current, loaded) : loaded));

        // Hosted accounts: use the provider key stored encrypted on the server when there is one.
        if (managedAuthEnabled && authSession.currentUser) {
          setProviderProxyAuth(accessToken);
          // Returning from Google's consent screen: finish connecting, then show the result in Settings.
          finishGoogleConnect().then(result => { if (result && !disposed) openSettings("connections"); }).catch(() => {});
          serverFeatures().then(async features => {
            if (!features.secrets || disposed) return;
            const stored = await getStoredKey();
            if (disposed) return;
            setState(prev => {
              if (!prev || prev.userId !== loaded.userId) return prev;
              if (stored.configured && !isServerHeldKey(prev.openRouterKey)) return { ...prev, openRouterKey: SERVER_HELD_KEY };
              if (!stored.configured && isServerHeldKey(prev.openRouterKey)) return { ...prev, openRouterKey: "" };
              return prev;
            });
          }).catch(() => {});
        }
        // Embed new or edited passages in the background, so the first search is fast.
        clearVectorVaultDB().catch(() => {});
        // Older notes still holding base64 images inline: move them to the image store while idle.
        const userId = loaded.userId;
        void migrateInlineNoteImages(loaded.knowledgeItems, {
          externalize: content => externalizeInlineImages(content, { durable: true }),
          idle: () => new Promise(resolve => { if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 10000 }); else setTimeout(resolve, 1000); }),
          cancelled: () => disposed,
          apply: (id, from, to) => setState(prev => {
            if (!prev || prev.userId !== userId) return prev;
            const index = prev.knowledgeItems.findIndex(k => k.id === id);
            if (index < 0 || prev.knowledgeItems[index].content !== from) return prev;
            const knowledgeItems = [...prev.knowledgeItems];
            knowledgeItems[index] = { ...knowledgeItems[index], content: to };
            return { ...prev, knowledgeItems };
          }),
        }).catch(() => {});
        if (loaded.openRouterKey?.trim()) {
          const warm = () => {
            if (disposed) return;
            void import("./services/vectorVault").then(({ vectorVault }) => vectorVault.reindexBrain(loaded)).catch(() => {});
          };
          if (typeof requestIdleCallback === "function") requestIdleCallback(warm, { timeout: 10000 }); else setTimeout(warm, 3000);
        }
      });
    }).catch(error => {
      if (disposed) return;
      // Opened from the cached copy: keep it on screen (read-only in effect, since saves are held) and say why.
      if (cachedBase.current) setSyncError("Can't reach the cloud. Showing the copy saved on this device; changes won't be saved until you reload while online.");
      else setStartupError(error.message || "Could not load your records.");
    });
    return () => { disposed = true; };
  }, []);

  // Pull other devices' changes every 15 s, on focus, and right after a save finds a conflict. The latest
  // state is read when the download finishes, so the timer is not recreated on every edit.
  const hasState = !!state;
  const agentActive = conversation.busy || (conversation.runningIds?.length || 0) > 0;
  // Warm up primary view bundles when idle after initial render so tab switching feels instant.
  useEffect(() => {
    if (!hasState) return;
    let cancelled = false;
    const timers: number[] = [];
    const warmAll = () => {
      if (cancelled) return;
      (["tasks", "knowledge", "workspace", "habits", "settings"] as const).forEach((tab, index) => {
        timers.push(window.setTimeout(() => { if (!cancelled) void viewLoaders[tab]().catch(() => {}); }, index * 180));
      });
    };
    const useIdle = typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function";
    const idleId = useIdle
      ? requestIdleCallback(warmAll, { timeout: 2500 })
      : window.setTimeout(warmAll, 1200);
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      if (useIdle) cancelIdleCallback(idleId);
      else clearTimeout(idleId);
    };
  }, [hasState]);
  useEffect(() => {
    if (!cloudEnabled || !hasState || hydrating || agentActive) return;
    let disposed = false;
    const refresh = async () => {
      const base = latestSaveState.current;
      if (document.hidden || !base) return;
      const next = await refreshCloud(base, () => !disposed && latestSaveState.current?.userId === base.userId, () => latestSaveState.current);
      if (next && !disposed) { latestSaveState.current = next; setState(next); }
    };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    window.addEventListener(REMOTE_CHANGE_EVENT, refresh);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener(REMOTE_CHANGE_EVENT, refresh); };
  }, [hasState, hydrating, agentActive]);

  // The desktop app's global shortcut (⌘⌥N or ⌥⇧N) opens Iris's panel.
  useEffect(() => {
    if (!(window as any).__TAURI_INTERNALS__ && !(window as any).__TAURI__) return;
    let unlisten: (() => void) | undefined;
    // MCP clients the user allowed call the agent's browser and Mac-app tools through this window.
    void import("./services/mcpBridge").then(({ startMcpBridge }) => startMcpBridge()).catch(() => {});
    import("@tauri-apps/api/event")
      .then(({ listen }) => {
        return listen("open-quick-capture", () => {
          summonIris();
        }).then((unsub) => {
          unlisten = unsub;
        });
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const latestSaveState = useRef(state);
  latestSaveState.current = state;

  // Sync state to storage & database. The first change saves immediately; further changes within
  // SAVE_EVERY_MS (typing, dragging, rapid toggles) are coalesced into one trailing write. If the page is hidden
  // or closed while a save is pending or in flight, a synchronous emergency copy is kept as well.
  const pendingSave = useRef<{ timer: number; userId?: string } | null>(null);
  const lastSaveAt = useRef(0);
  const savesInFlight = useRef(0);
  const saveNow = useCallback((userId?: string) => {
    lastSaveAt.current = Date.now();
    savesInFlight.current++;
    // Joins a save that is still queued (it reads the newest state when it starts) instead of adding another.
    persistLatestBrainState(() => {
      const latest = latestSaveState.current;
      if (!latest || latest.userId !== userId) throw new Error("Account changed; save stopped.");
      return latest;
    }, userId)
      .catch(error => console.error("State save failed:", error))
      .finally(() => { savesInFlight.current--; });
  }, []);
  const flushSave = useCallback(() => {
    const pending = pendingSave.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingSave.current = null;
    saveNow(pending.userId);
  }, [saveNow]);
  useEffect(() => {
    // The cached copy is not saved; edits to it are saved once they are carried over onto the cloud copy.
    if (!state || hydrating) return;
    if (pendingSave.current && pendingSave.current.userId !== state.userId) flushSave();
    if (!pendingSave.current && Date.now() - lastSaveAt.current > SAVE_EVERY_MS) {
      saveNow(state.userId);
      return;
    }
    if (pendingSave.current) window.clearTimeout(pendingSave.current.timer);
    pendingSave.current = { timer: window.setTimeout(flushSave, SAVE_EVERY_MS), userId: state.userId };
  }, [state, session, hydrating, flushSave, saveNow]);
  useEffect(() => {
    const onHide = () => {
      const unsaved = !!pendingSave.current || savesInFlight.current > 0;
      flushSave();
      if (unsaved && latestSaveState.current) writeEmergencySnapshot(latestSaveState.current);
    };
    const onVisibility = () => { if (document.visibilityState === "hidden") onHide(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      flushSave();
    };
  }, [flushSave]);

  // Handle switching or logging into user accounts
  const handleSessionChange = async (newSession: AuthSession) => {
    setSession(newSession);
    const loaded = await loadInitialState(newSession.currentUser?.id);
    setState(loaded);
  };

  // Record State Mutation in Audit Log & Undo Stack.
  // State is updated immutably everywhere, so snapshots are kept by reference (structural sharing)
  // instead of deep-copying the whole workspace on every change.
  const recordMutation = useCallback((
    action: string,
    entityType: "task" | "habit" | "journal" | "knowledge" | "section" | "event",
    entityTitle: string,
    details?: string
  ) => {
    const current = latestSaveState.current;
    if (!current) return;
    // Repeated edits to the same record (e.g. note autosaves while typing) form one undo step and one audit entry.
    const key = `${action}|${entityType}|${entityTitle}`;
    const now = Date.now();
    const coalesce = action.startsWith("Updated") && lastMutation.current?.key === key && now - lastMutation.current.at < 120000;
    lastMutation.current = { key, at: now };
    if (coalesce) return;
    historyPast.current = [...historyPast.current.slice(-29), current];
    historyFuture.current = [];

    const entry: AuditLogEntry = {
      id: `audit-${now}`,
      timestamp: new Date(now).toISOString(),
      timeString: new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      action,
      entityType,
      entityTitle,
      details,
      canUndo: true,
    };

    setState((prev) => (prev ? {
      ...prev,
      auditLog: [entry, ...(prev.auditLog || []).slice(0, 99)],
    } : null));
  }, []);

  const openVoice = useCallback(() => setIsVoiceOpen(true), []);
  const openChatSettings = useCallback(() => openSettings("ai"), [openSettings]);
  const openDefaultSettings = useCallback(() => openSettings(), [openSettings]);
  const toggleSidebar = useCallback(() => setIsSidebarCollapsed(c => !c), []);
  const openMobileNav = useCallback(() => setMobileNavOpen(true), []);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  const openAuditLog = useCallback(() => setIsAuditLogOpen(true), []);
  const openAuth = useCallback(() => {
    if (managedAuthEnabled) setIsAuthModalOpen(true);
    else if (cloudEnabled) window.location.assign("/signout-with-chatgpt?return_to=/");
    else setIsAuthModalOpen(true);
  }, []);
  const handleSetTheme = useCallback((newTheme: "light" | "dark") => {
    document.documentElement.classList.toggle("dark", newTheme === "dark");
    setState((prev) => (prev ? { ...prev, theme: newTheme } : null));
  }, []);
  const handleToggleTheme = useCallback(() => {
    const current = latestSaveState.current;
    if (current) handleSetTheme(current.theme === "dark" ? "light" : "dark");
  }, [handleSetTheme]);
  const handleSaveKnowledge = useCallback((item: KnowledgeItem) => {
    const current = latestSaveState.current;
    const normalizedItem: KnowledgeItem = {
      ...item,
      title: item.title || item.subject,
      subject: item.title || item.subject,
      content: item.content ?? item.summary ?? "", // An empty body stays empty (not filled with the summary).
      summary:
        item.summary ||
        (item.content && item.content.length > 200
          ? item.content.slice(0, 197) + "..."
          : item.content || item.subject),
      updatedAt: new Date().toISOString(),
    };

    const exists = current?.knowledgeItems.some((k) => k.id === normalizedItem.id);
    recordMutation(exists ? "Updated Note" : "Created Note", "knowledge", normalizedItem.subject);

    setState((prev) => {
      if (!prev) return null;
      const isExist = prev.knowledgeItems.some((k) => k.id === normalizedItem.id);
      return {
        ...prev,
        knowledgeItems: isExist
          ? prev.knowledgeItems.map((k) => (k.id === normalizedItem.id ? normalizedItem : k))
          : [normalizedItem, ...prev.knowledgeItems],
      };
    });
  }, [recordMutation]);
  /** Stable, so the memoized chat doesn't redraw with every app update. */
  const updateState = useCallback((update: (state: BrainState) => BrainState) => setState(prev => prev ? update(prev) : prev), []);
  const handleDeleteKnowledge = useCallback((id: string) => {
    const itemObj = latestSaveState.current?.knowledgeItems.find((k) => k.id === id);
    if (itemObj) {
      recordMutation("Deleted Note", "knowledge", itemObj.subject);
    }
    setState((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        knowledgeItems: prev.knowledgeItems.filter((k) => k.id !== id),
      };
    });
  }, [recordMutation]);
  const handleSaveFolder = useCallback((folder: NoteFolder) => {
    const exists = (latestSaveState.current?.noteFolders || []).some((f) => f.id === folder.id);
    recordMutation(exists ? "Updated Folder" : "Created Folder", "knowledge", folder.name);

    setState((prev) => {
      if (!prev) return null;
      const currentFolders = prev.noteFolders || [];
      const isExist = currentFolders.some((f) => f.id === folder.id);
      return {
        ...prev,
        noteFolders: isExist
          ? currentFolders.map((f) => (f.id === folder.id ? folder : f))
          : [...currentFolders, folder],
      };
    });
  }, [recordMutation]);
  const handleDeleteFolder = useCallback((id: string) => {
    const folderObj = (latestSaveState.current?.noteFolders || []).find((f) => f.id === id);
    if (folderObj) {
      recordMutation("Deleted Folder", "knowledge", folderObj.name);
    }
    if (folderObj?.workspaceId) return; // A workspace's folder goes away only with the workspace.
    // Notes and subfolders inside move up a level; nothing is lost.
    setState((prev) => (prev ? removeFolder(prev, id) : null));
  }, [recordMutation]);
  const handleSaveTask = useCallback((task: Task) => {
    const normalized = withFinishTime(normalizeTask(task), latestSaveState.current?.tasks.find((t) => t.id === task.id));
    const exists = latestSaveState.current?.tasks.some((t) => t.id === normalized.id);
    recordMutation(exists ? "Updated Task" : "Created Task", "task", normalized.title);

    setState((prev) => {
      if (!prev) return null;
      const isExist = prev.tasks.some((t) => t.id === normalized.id);
      return {
        ...prev,
        tasks: isExist
          ? prev.tasks.map((t) => (t.id === normalized.id ? normalized : t))
          : [normalized, ...prev.tasks],
      };
    });
  }, [recordMutation]);
  // Keeps what was deleted, and what notes said before, on this device, whoever or whatever changed them.
  const lastWatched = useRef<BrainState | null>(null);
  useEffect(() => {
    const before = lastWatched.current;
    lastWatched.current = state;
    if (before && state) watchChanges(before, state);
  }, [state]);
  useEffect(() => { const timer = setTimeout(() => void tidyHistory(), 20_000); return () => clearTimeout(timer); }, []);
  // Finishing a repeating task brings up its next one, wherever it was finished (a list, chat, another device).
  const openTasks = state?.tasks;
  useEffect(() => {
    if (!openTasks || rollRepeats(openTasks) === openTasks) return;
    setState((prev) => { const tasks = prev && rollRepeats(prev.tasks); return prev && tasks !== prev.tasks ? { ...prev, tasks: tasks! } : prev; });
  }, [openTasks]);
  const handleToggleTask = useCallback((taskId: string) => {
    const taskObj = latestSaveState.current?.tasks.find((t) => t.id === taskId);
    if (taskObj) {
      recordMutation(taskObj.status === "completed" ? "Reopened Task" : "Completed Task", "task", taskObj.title);
    }
    setState((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? toggleTaskCompleted(t) : t)),
      };
    });
  }, [recordMutation]);
  const openNewTask = useCallback((section?: string, subsection?: string, defaultDueDate?: string) => {
    const current = latestSaveState.current;
    const sec = section || current?.sections[0] || "Academic";
    setTaskModalDefaultSection(sec);
    setTaskModalDefaultSubsection(subsection || current?.subsections[sec]?.[0] || "General");
    setTaskModalDefaultDueDate(defaultDueDate || getLocalDateString());
    setActiveEditTask(null);
    setIsTaskModalOpen(true);
  }, []);
  const openEditTask = useCallback((task: Task) => {
    setActiveEditTask(task);
    setIsTaskModalOpen(true);
  }, []);
  const handleGenerateTasks = useCallback((newTasks: { title: string; priority?: string }[]) => {
    const current = latestSaveState.current;
    if (!current) return;
    const today = getLocalDateString();
    newTasks.forEach((t) => {
      const sec = current.sections[0] || "Academic";
      const sub = current.subsections[sec]?.[0] || "General";
      const task: Task = normalizeTask({
        id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        title: t.title,
        dueDate: today,
        priority: (t.priority as any) || "medium",
        section: sec,
        subsection: sub,
        status: "not_started",
        completed: false,
      });
      handleSaveTask(task);
    });
  }, [handleSaveTask]);
  const handleLinkUnlinkedMention = useCallback((hit: UnlinkedMentionHit, target: { id: string; title: string }) => {
    const linkTarget = { type: "knowledge" as const, id: target.id, label: target.title || "Untitled" };
    recordMutation("Linked Mention", "knowledge", hit.sourceTitle);
    setState((prev) => {
      if (!prev) return null;
      const now = new Date().toISOString();
      if (hit.sourceType === "knowledge") {
        return {
          ...prev,
          knowledgeItems: prev.knowledgeItems.map((n) =>
            n.id === hit.sourceId && n.content
              ? { ...n, content: linkMentionRange(n.content, hit.start, hit.end, linkTarget), updatedAt: now }
              : n,
          ),
        };
      }
      if (hit.sourceType === "journal") {
        return {
          ...prev,
          journalEntries: prev.journalEntries.map((j) =>
            j.id === hit.sourceId && j.content
              ? { ...j, content: linkMentionRange(j.content, hit.start, hit.end, linkTarget) }
              : j,
          ),
        };
      }
      if (hit.sourceType === "task") {
        return {
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === hit.sourceId && t.description
              ? { ...t, description: linkMentionRange(t.description, hit.start, hit.end, linkTarget) }
              : t,
          ),
        };
      }
      if (hit.sourceType === "event") {
        return {
          ...prev,
          events: (prev.events || []).map((e) =>
            e.id === hit.sourceId && e.notes
              ? { ...e, notes: linkMentionRange(e.notes, hit.start, hit.end, linkTarget), updatedAt: now }
              : e,
          ),
        };
      }
      if (hit.sourceType === "tracker") {
        return {
          ...prev,
          trackerItems: (prev.trackerItems || []).map((tr) =>
            tr.id === hit.sourceId && tr.notes
              ? { ...tr, notes: linkMentionRange(tr.notes, hit.start, hit.end, linkTarget), updatedAt: now }
              : tr,
          ),
        };
      }
      return prev;
    });
  }, [recordMutation]);
  const openNotesFolder = useCallback((folderId: string) => {
    if (splitActiveRef.current) {
      assignPane(splitRef.current.focused, { tab: "knowledge", folderId });
    } else {
      setNotesFolder(folderId);
      setActiveTab("knowledge");
    }
  }, [assignPane]);
  const noteActions = useMemo(() => ({
    onSaveNote: handleSaveKnowledge,
    onDeleteNote: handleDeleteKnowledge,
    onSaveFolder: handleSaveFolder,
    onDeleteFolder: handleDeleteFolder,
    onLinkUnlinkedMention: handleLinkUnlinkedMention,
    onGenerateTasks: handleGenerateTasks,
    onOpenFolder: openNotesFolder,
  }), [handleSaveKnowledge, handleDeleteKnowledge, handleSaveFolder, handleDeleteFolder, handleLinkUnlinkedMention, handleGenerateTasks, openNotesFolder]);
  const taskActions = useMemo(() => ({ onToggle: handleToggleTask, onEdit: openEditTask, onNew: openNewTask }), [handleToggleTask, openEditTask, openNewTask]);
  const openChatThread = useCallback((id: string) => {
    const activeId = conversation.openId || latestSaveState.current?.conversationId;
    if (id !== activeId) conversation.resume(id);
    if (splitActiveRef.current) {
      // If Chat is already open in either pane, update that pane without disturbing the other view.
      if (isChatTabId(primaryTargetRef.current.tab)) focusPane(0);
      else if (isChatTabId(splitRef.current.secondary.tab)) focusPane(1);
      else assignPane(splitRef.current.focused, { tab: "home" });
    } else {
      setActiveTab("home");
    }
    setMobileNavOpen(false);
  }, [conversation.openId, conversation.resume, focusPane, assignPane]);
  const chatMessagesForRail = conversation.messages || state?.chatHistory || EMPTY_ARRAY;
  const openIdForRail = conversation.openId || state?.conversationId;
  const archivesForRail = conversation.temporary ? EMPTY_ARRAY : state?.conversations || EMPTY_ARRAY;
  const runningIdsForRail = conversation.runningIds || EMPTY_ARRAY;
  const historyRail = useMemo(() => (
    <ChatHistoryRail
      openId={openIdForRail}
      openMessages={chatMessagesForRail}
      archives={archivesForRail}
      runningIds={runningIdsForRail}
      temporary={conversation.temporary}
      onOpen={openChatThread}
    />
  ), [openIdForRail, chatMessagesForRail, archivesForRail, runningIdsForRail, conversation.temporary, openChatThread]);
  const stableNewChat = useCallback(() => {
    if (conversation.temporary && conversation.busy) return;
    setChatLaunchError("");
    conversation.startNew();
    if (splitActiveRef.current) {
      if (isChatTabId(primaryTargetRef.current.tab)) focusPane(0);
      else if (isChatTabId(splitRef.current.secondary.tab)) focusPane(1);
      else assignPane(splitRef.current.focused, { tab: "home" });
    } else {
      setActiveTab("home");
    }
  }, [conversation.temporary, conversation.busy, conversation.startNew, focusPane, assignPane]);

  // ⌘Z Undo Handler
  const handleUndo = () => {
    if (historyPast.current.length === 0 || !state) return;
    const previousState = historyPast.current.pop()!;
    historyFuture.current.push(state);
    lastMutation.current = null;
    setState(current => current ? { ...previousState, agentMemory: current.agentMemory } : current);
  };

  // ⌘⇧Z / ⌘Y Redo Handler
  const handleRedo = () => {
    if (historyFuture.current.length === 0 || !state) return;
    const nextState = historyFuture.current.pop()!;
    historyPast.current.push(state);
    lastMutation.current = null;
    setState(current => current ? { ...nextState, agentMemory: current.agentMemory } : current);
  };

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // ⌘K: Toggle Iris Voice Assistant overlay (preserve rich-text editor ⌘K link shortcut).
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
        e.preventDefault();
        setIsVoiceOpen((prev) => !prev);
        return;
      }

      // ⌘\ : Toggle split screen. ⌘⇧\ : Toggle horizontal / vertical split orientation.
      if ((e.metaKey || e.ctrlKey) && (e.key === "\\" || e.code === "Backslash") && !e.altKey && !isVoiceOpen) {
        e.preventDefault();
        if (e.shiftKey) {
          if (splitRef.current.enabled) toggleSplitOrientation();
        } else {
          toggleSplit();
        }
        return;
      }

      // ⌘J (or ⌘⌥N, as in the desktop app): Iris's panel, also while writing in a field or note.
      const isAltN = e.altKey && (e.key.toLowerCase() === "n" || e.code === "KeyN");
      if (!isVoiceOpen && (e.metaKey || e.ctrlKey) && (isAltN || (e.key.toLowerCase() === "j" && !e.altKey && !e.shiftKey))) {
        e.preventDefault();
        e.stopPropagation();
        summonIris(true);
        return;
      }

      if (isVoiceOpen || (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest("input, textarea, select")))) return;
      // ⌘Z Undo (without shift)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === "KeyZ") {
        e.preventDefault();
        handleUndo();
        return;
      }

      // ⌘⇧Z or ⌘Y Redo
      if (
        ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "KeyZ") ||
        ((e.metaKey || e.ctrlKey) && e.code === "KeyY")
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // ⌥⇧N types a letter, so it only opens the panel outside text fields.
      if (e.shiftKey && isAltN) {
        e.preventDefault();
        e.stopPropagation();
        summonIris();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === "n" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [state, conversation.busy, conversation.startNew, isVoiceOpen]);

  /** Iris is about to press something that needs a yes: the question is in her panel, so it opens. */
  const pageQuestion = conversation.browserConfirm?.app ? conversation.browserConfirm.id : undefined;
  useEffect(() => { if (pageQuestion && !chatVisibleRef.current && !isVoiceOpen && !document.querySelector("[aria-modal=true]")) setIsIrisOpen(true); }, [pageQuestion]); // eslint-disable-line react-hooks/exhaustive-deps
  /** What Home offers, opened by Iris while Home itself isn't on screen. */
  const [homeTool, setHomeTool] = useState<HomeTool | null>(null);
  useEffect(() => {
    const open = (event: Event) => setHomeTool({ practice: (event as CustomEvent<PracticeScope>).detail });
    window.addEventListener(PRACTICE_EVENT, open);
    return () => window.removeEventListener(PRACTICE_EVENT, open);
  }, []);

  /** Carries out what Iris opens or switches (services/appControl.ts). Only the screen changes, never the data. */
  const beforeIris = useRef<{ primary: PaneTarget; split: SplitState } | null>(null);
  const previousTab = useRef<string | null>(null);
  useEffect(() => () => { previousTab.current = activeTab; }, [activeTab]);
  const runAppCommand = ({ command, conversationId, voice }: AppCommandDetail) => {
    const here = { primary: primaryTargetRef.current, split: splitRef.current };
    const showPrimary = ({ tab, ...meta }: PaneTarget) => { setActiveEditKnowledge(null); setNotesFolder(null); setActiveTab(tab); setPrimaryMeta(meta); bumpPane(0); };
    if (command.do === "used") {
      // She worked the page herself. Once that was all, it is left in view.
      if (voice) setVoiceLeaving(true); else if (command.done) setIsIrisOpen(false);
      return;
    }
    if (command.do === "practice") {
      setHomeTool({ practice: command.scope });
      if (voice) setVoiceLeaving(true); else setIsIrisOpen(false);
      return;
    }
    if (command.do === "control" && (command.action === "start_review" || command.action === "plan_day" || command.action === "week_review")) {
      setHomeTool(command.action === "start_review" ? "review" : command.action === "plan_day" ? "plan" : "synthesis");
      if (voice) setVoiceLeaving(true); else setIsIrisOpen(false);
      return;
    }
    if (command.do === "control") {
      if (command.action === "dark_mode" || command.action === "light_mode") handleSetTheme(command.action === "dark_mode" ? "dark" : "light");
      else if (command.action === "hide_sidebar" || command.action === "show_sidebar") setIsSidebarCollapsed(command.action === "hide_sidebar");
      else if (command.action === "swap_split") { if (splitActiveRef.current) swapPanes(); }
      else if (command.action === "close_split") {
        // Keep the page, not the chat: Iris goes on in her panel.
        if (splitActiveRef.current) closePane(isChatTabId(here.primary.tab) ? 0 : isChatTabId(here.split.secondary.tab) ? 1 : here.split.focused === 0 ? 1 : 0);
      } else {
        // Nothing opened by her yet: the page before this one.
        const back = beforeIris.current ?? (previousTab.current ? { primary: { tab: previousTab.current }, split: here.split } : null);
        if (!back) return;
        beforeIris.current = here;
        showPrimary(back.primary);
        setSplit(back.split);
        bumpPane(1);
        setNavToast(null);
      }
      return;
    }
    if (command.done && !voice) setIsIrisOpen(false);
    if (command.do === "panel") {
      if (voice) setVoiceLeaving(true);
      if (command.panel === "memory") { setSelectedMemoryId(undefined); setIsMemoryOpen(true); }
      else if (command.panel === "catch_up") setIsCatchUpOpen(true);
      else setIsAuditLogOpen(true);
      return;
    }
    beforeIris.current = here;
    if (command.do === "chat") { openChatThread(command.id); return; }
    const target = command.do === "page" ? command.target
      : recordPaneTarget(command.type, command.id, getRecordLocation(latestSaveState.current, command.type, command.id));
    const beside = !!command.beside && !isNarrow;
    const chatIn = isChatTabId(here.primary.tab) ? 0 : splitActiveRef.current && isChatTabId(here.split.secondary.tab) ? 1 : null;
    const toChat = isChatTabId(target.tab);
    if (command.do === "record" && command.type === "file" && chatIn !== null && !splitActiveRef.current) { openStudioFile(command.id); if (voice) setVoiceLeaving(true); return; }
    // With the chat open beside another page, things open in the other pane and the conversation stays where it is.
    if (command.do === "record" && !(beside && !splitActiveRef.current)) navigateToRecord(command.type, command.id, command.title, latestSaveState.current, { keepVoice: voice });
    else {
      if (command.do === "record") markNavigation(command.type, command.id, command.title, latestSaveState.current);
      if (toChat && chatIn !== null) { if (splitActiveRef.current) focusPane(chatIn); }
      else if (beside && !splitActiveRef.current) openInSplitPane(target);
      else if (splitActiveRef.current) assignPane(chatIn !== null ? (chatIn === 0 ? 1 : 0) : beside ? (here.split.focused === 0 ? 1 : 0) : here.split.focused, target);
      else showPrimary(target);
    }
    if (command.do === "page" && target.settingsSection) { setSettingsSection(target.settingsSection as SettingsSectionId); setSettingsRequestNonce(n => n + 1); }
    if (command.do === "record" && command.reveal) revealPassage(command.reveal);
    if (voice) setVoiceLeaving(true);
    else if (chatIn !== null && !toChat && !beside && !splitActiveRef.current) {
      // The chat just left the screen. Iris's panel takes over the conversation, open while she still has work to do
      // (a phone has no room for both, so there her orb shows it).
      setIrisThread({ id: conversationId, at: Date.now() });
      if (!isNarrow && !command.done) setIsIrisOpen(true);
    }
  };
  const runAppCommandRef = useRef(runAppCommand);
  runAppCommandRef.current = runAppCommand;
  useEffect(() => {
    const run = (event: Event) => runAppCommandRef.current((event as CustomEvent<AppCommandDetail>).detail);
    window.addEventListener(APP_COMMAND_EVENT, run);
    return () => window.removeEventListener(APP_COMMAND_EVENT, run);
  }, []);

  if (startupError) return <div className="p-8"><p>{startupError}</p><button onClick={() => window.location.reload()}>Retry</button></div>;

  // The lecture recorder reads and updates notes through these (also to recover a recording after a crash).
  useEffect(() => {
    if (!hasState) return;
    lectureRecorder.configure({
      apiKey: latestSaveState.current?.openRouterKey,
      model: latestSaveState.current?.selectedModel,
      getNote: id => latestSaveState.current?.knowledgeItems.find(n => n.id === id),
      updateNote: (id, change) => setState(prev => prev && ({ ...prev, knowledgeItems: prev.knowledgeItems.map(n => (n.id === id ? change(n) : n)) })),
      createNote: note => setState(prev => prev && ({ ...prev, knowledgeItems: [note, ...prev.knowledgeItems] })),
    });
  }, [hasState, state?.openRouterKey, state?.selectedModel]);

  if (!state) return <AppSkeleton />;

  // Task Handlers (defined above via useCallback for stable references)

  const handleStatusChange = (taskId: string, status: TaskStatus) => {
    const taskObj = state?.tasks.find((t) => t.id === taskId);
    if (taskObj) {
      recordMutation(`Status -> ${status.replace("_", " ")}`, "task", taskObj.title);
    }
    setState((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? setTaskStatus(t, status) : t)),
      };
    });
  };

  const openNewEvent = (date?: string) => {
    setActiveEditEvent(null);
    setEventModalDefaultDate(date || getLocalDateString());
    setIsEventModalOpen(true);
  };
  const openEditEvent = (event: CalendarEvent) => {
    setActiveEditEvent(event);
    setIsEventModalOpen(true);
  };
  const handleSaveEvent = (event: CalendarEvent) => {
    const exists = state?.events?.some((e) => e.id === event.id);
    recordMutation(exists ? "Updated Event" : "Created Event", "event", event.title, `${event.date}${event.startTime ? ` ${event.startTime}` : ""}`);
    setState((prev) => {
      if (!prev) return null;
      const list = prev.events || [];
      return { ...prev, events: list.some((e) => e.id === event.id) ? list.map((e) => (e.id === event.id ? event : e)) : [...list, event] };
    });
  };
  const handleDeleteEvent = (eventId: string) => {
    const event = state?.events?.find((e) => e.id === eventId);
    if (event) recordMutation("Deleted Event", "event", event.title, event.date);
    setState((prev) => (prev ? { ...prev, events: (prev.events || []).filter((e) => e.id !== eventId) } : prev));
  };

  const handleDeleteTask = (taskId: string) => {
    const taskObj = state?.tasks.find((t) => t.id === taskId);
    if (taskObj) {
      recordMutation("Deleted Task", "task", taskObj.title, `Section: ${taskObj.section}`);
    }
    setState((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== taskId),
      };
    });
  };

  // Section Management Handlers
  const handleAddSection = (sectionName: string) => {
    const trimmed = sectionName.trim();
    if (!trimmed) return;
    setState((prev) => {
      if (!prev) return null;
      if (prev.sections.includes(trimmed)) return prev;
      return {
        ...prev,
        sections: [...prev.sections, trimmed],
        subsections: {
          ...prev.subsections,
          [trimmed]: ["General"],
        },
      };
    });
  };

  const handleDeleteSection = (sectionName: string) => {
    recordMutation("Deleted Section", "section", sectionName);
    setState((prev) => {
      if (!prev) return null;
      const remainingSections = prev.sections.filter((s) => s !== sectionName);
      if (remainingSections.length === 0) return prev;
      const fallbackSec = remainingSections[0];
      const fallbackSub = prev.subsections[fallbackSec]?.[0] || "General";

      // Reassign tasks to fallback section and subsection
      const updatedTasks = prev.tasks.map((t) =>
        t.section === sectionName ? { ...t, section: fallbackSec, subsection: fallbackSub } : t
      );

      const updatedSubs = { ...prev.subsections };
      delete updatedSubs[sectionName];

      return {
        ...prev,
        sections: remainingSections,
        subsections: updatedSubs,
        tasks: updatedTasks,
      };
    });
  };

  // Subsection Management Handlers
  const handleAddSubsection = (section: string, subsectionName: string) => {
    const trimmed = subsectionName.trim();
    if (!trimmed) return;
    setState((prev) => {
      if (!prev) return null;
      const currentSubs = prev.subsections[section] || ["General"];
      if (currentSubs.includes(trimmed)) return prev;
      return {
        ...prev,
        subsections: {
          ...prev.subsections,
          [section]: [...currentSubs, trimmed],
        },
      };
    });
  };

  const handleDeleteSubsection = (section: string, subsectionName: string) => {
    setState((prev) => {
      if (!prev) return null;
      const currentSubs = prev.subsections[section] || ["General"];
      const remainingSubs = currentSubs.filter((s) => s !== subsectionName);
      if (remainingSubs.length === 0) return prev;
      const fallbackSub = remainingSubs[0];

      // Reassign tasks in this subsection
      const updatedTasks = prev.tasks.map((t) =>
        t.section === section && (t.subsection || "General") === subsectionName
          ? { ...t, subsection: fallbackSub }
          : t
      );

      return {
        ...prev,
        subsections: {
          ...prev.subsections,
          [section]: remainingSubs,
        },
        tasks: updatedTasks,
      };
    });
  };

  const handleRenameSubsection = (section: string, oldName: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;
    setState((prev) => {
      if (!prev) return null;
      const currentSubs = prev.subsections[section] || ["General"];
      if (currentSubs.includes(trimmed)) {
        alert(`A subsection named "${trimmed}" already exists in ${section}.`);
        return prev;
      }
      const updatedSubs = currentSubs.map((s) => (s === oldName ? trimmed : s));
      const updatedTasks = prev.tasks.map((t) =>
        t.section === section && (t.subsection || "General") === oldName
          ? { ...t, subsection: trimmed }
          : t
      );
      return followSubsectionRename({
        ...prev,
        taskAppearance: renameTaskIcon(prev.taskAppearance, section, oldName, trimmed),
        subsections: {
          ...prev.subsections,
          [section]: updatedSubs,
        },
        tasks: updatedTasks,
      }, section, oldName, trimmed);
    });
  };

  const handleMoveTask = (taskId: string, targetSection: string, targetSubsection?: string) => {
    setState((prev) => {
      if (!prev) return null;
      const subs = prev.subsections[targetSection] || ["General"];
      const sub = targetSubsection || subs[0] || "General";
      return {
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId ? { ...t, section: targetSection, subsection: sub } : t
        ),
      };
    });
  };

  // Habit Handlers (Real continuously computed streaks)
  const handleToggleHabit = (habitId: string, customDate?: string) => {
    const habitObj = state?.habits.find((h) => h.id === habitId);
    if (habitObj) {
      recordMutation("Toggled Habit", "habit", habitObj.name);
    }
    const targetDate = customDate || getLocalDateString();
    setState((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        habits: prev.habits.map((h) => {
          if (h.id !== habitId) return h;
          const isDone = !!h.history[targetDate];
          const newHistory = { ...h.history, [targetDate]: !isDone };
          return syncHabitStreaks({ ...h, history: newHistory });
        }),
      };
    });
  };

  const handleSaveHabit = (habit: Habit) => {
    const synced = syncHabitStreaks(habit);
    const exists = state?.habits.some((h) => h.id === synced.id);
    recordMutation(exists ? "Updated Habit" : "Created Habit", "habit", synced.name);

    setState((prev) => {
      if (!prev) return null;
      const isExist = prev.habits.some((h) => h.id === synced.id);
      return {
        ...prev,
        habits: isExist
          ? prev.habits.map((h) => (h.id === synced.id ? synced : h))
          : [...prev.habits, synced],
      };
    });
  };

  const openNewHabit = () => {
    setActiveEditHabit(null);
    setIsHabitModalOpen(true);
  };

  const openEditHabit = (habit: Habit) => {
    setActiveEditHabit(habit);
    setIsHabitModalOpen(true);
  };

  const handleDeleteHabit = (habitId: string) => {
    const habit = state?.habits.find((h) => h.id === habitId);
    if (habit) recordMutation("Deleted Habit", "habit", habit.name);
    setState((prev) => (prev ? { ...prev, habits: prev.habits.filter((h) => h.id !== habitId) } : prev));
  };

  // Journal Handlers
  const handleSaveJournalEntry = (entry: JournalEntry) => {
    recordMutation("Saved Journal Reflection", "journal", entry.title);
    setState((prev) => {
      if (!prev) return null;
      const exists = prev.journalEntries.some((j) => j.id === entry.id || j.date === entry.date);
      return {
        ...prev,
        journalEntries: exists
          ? prev.journalEntries.map((j) => (j.id === entry.id || j.date === entry.date ? entry : j))
          : [entry, ...prev.journalEntries],
      };
    });
  };

  const handleSynthesizeAI = async (entry: JournalEntry) => {
    const { synthesizeJournalWithAI } = await import("./services/openrouter");
    return synthesizeJournalWithAI(
      entry,
      state.tasks,
      state.habits,
      state.openRouterKey,
      state.selectedModel
    );
  };

  // Knowledge, Folder & Mention Handlers (defined above via useCallback)

  // OpenRouter Key & Model
  const handleSaveOpenRouterKey = (key: string) => {
    setState((prev) => (prev ? { ...prev, openRouterKey: key } : null));
  };

  const handleSelectModel = (model: string) => {
    setState((prev) => (prev ? { ...prev, selectedModel: model } : null));
  };

  // Backup Export
  const handleExportBackup = async () => {
    const jsonStr = JSON.stringify(state, null, 2);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const path = await invoke<string>("export_backup", {
        content: jsonStr,
        filename: `synapse_backup_${new Date().toISOString().split("T")[0]}.json`,
      });
      alert(`Backup exported successfully to:\n${path}`);
    } catch {
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `synapse_backup_${new Date().toISOString().split("T")[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  // Task AI Breakdown
  const handleTriggerAIBreakdown = async (task: Task) => {
    if (!state.openRouterKey) {
      openSettings("ai");
      return;
    }
    try {
      const { breakdownTaskWithAI } = await import("./services/openrouter");
      const subtasks = await breakdownTaskWithAI(task.title, state.openRouterKey, state.selectedModel);
      const newSubObjects = subtasks.map((t, idx) => ({
        id: `sub-${Date.now()}-${idx}`,
        title: t,
        completed: false,
      }));
      handleSaveTask({ ...task, subtasks: [...(task.subtasks || []), ...newSubObjects] });
    } catch (err: any) {
      alert("AI breakdown error: " + err.message);
    }
  };

  const chatMessages = conversation.messages || state.chatHistory;
  const chatTitle = isChatTab && chatMessages.some(message => message.role === "user")
    ? (!conversation.temporary && state.conversations?.find(thread => thread.id === (conversation.openId || state.conversationId))?.aiTitle) || conversationTitle(chatMessages)
    : undefined;
  const focusedTarget = splitActive && split.focused === 1 ? split.secondary : primaryTarget;
  const focusedTab = focusedTarget.tab;
  const showQuickAdd = splitActive
    ? (!isChatTabId(focusedTab) && focusedTab !== "settings" && !focusedTab.startsWith("workspace")
      && !(split.orientation === "horizontal" && isChatTabId(split.secondary.tab)))
    : (!isChatTab && activeTab !== "settings" && !activeTab.startsWith("workspace"));
  /** Phone header "+": the page's own kind of record, or the full menu where there is no single obvious one. */
  const phoneAdd = !showQuickAdd ? undefined : () => {
    haptic();
    if (activeTab === "tasks") openNewTask();
    else if (activeTab === "habits") openNewHabit();
    else if (activeTab === "events") openNewEvent();
    else if (activeTab === "knowledge") window.dispatchEvent(new Event("synapse-new-note"));
    else setIsQuickAddMenuOpen(true);
  };
  const workspaceTitle = activeTab.startsWith("workspace:")
    ? state.workspaces?.find(workspace => workspace.id === activeTab.slice(10))?.name || "Workspaces"
    : activeTab.startsWith("workspace") ? "Workspaces" : undefined;

  const renderPaneContent = (target: PaneTarget, paneIndex: 0 | 1, inSplit: boolean) => {
    const tab = target.tab;
    const isChat = isChatTabId(tab);
    const otherTarget = paneIndex === 0 ? split.secondary : primaryTarget;
    const isPaneFocused = !inSplit || split.focused === paneIndex;
    const paneId = inSplit ? `pane-${paneIndex}` : undefined;
    const nonce = paneNonce[paneIndex];

    if (isChat) {
      if (inSplit && paneIndex === 1 && isChatTabId(otherTarget.tab)) {
        return (
          <ChatElsewhereCard
            onMoveHere={() => assignPane(1, { tab: "home" })}
            onPickOther={() => setPickerPane(1)}
          />
        );
      }
      return (
        <ChatWorkspace
          conversation={conversation}
          state={state}
          messages={chatMessages}
          onSaveNote={handleSaveKnowledge}
          onChange={updateState}
          onOpenSettings={openChatSettings}
          externalError={chatLaunchError}
          voiceOpen={isVoiceOpen}
          onOpenVoice={openVoice}
        />
      );
    }

    const initialNote = target.noteId
      ? state.knowledgeItems.find(n => n.id === target.noteId) || null
      : (paneIndex === 0 && !inSplit ? activeEditKnowledge : null);

    return (
      <div key={`${tab}-${nonce}`} className={`workspace-page page-${tab} w-full mx-auto space-y-6`}>
        <Suspense fallback={<PageLoading />}>
          {tab.startsWith("workspace") && (
            <WorkspacesView
              key={`${state.userId}:${tab}:${nonce}`}
              state={state}
              workspaceId={tab.startsWith("workspace:") ? tab.slice(10) : undefined}
              createInitially={tab === "workspace-new"}
              initialPanel={target.workspacePanel}
              initialHealthView={target.healthView}
              initialCourseId={target.courseId}
              initialNoteId={target.noteId}
              instanceId={paneId}
              inSplitPane={inSplit}
              isFocused={isPaneFocused}
              onSubTargetChange={patch => patchPaneMeta(paneIndex, patch)}
              onOpenNoteInSplit={openNoteInSplit}
              onNavigate={next => (inSplit ? assignPane(paneIndex, { tab: next }) : setActiveTab(next))}
              onAsk={(prompt, images) => { void askAssistant(prompt, images); }}
              onChange={update => setState(prev => prev ? update(prev) : prev)}
              taskActions={taskActions}
              noteActions={noteActions}
            />
          )}
          {tab === "routines" && <RoutinesView state={state} onChange={update => setState(prev => prev ? update(prev) : prev)} />}
          {tab === "files" && <FilesView state={state} fileId={target.fileId} onOpen={fileId => patchPaneMeta(paneIndex, { fileId })} onChange={updateState} onSend={prompt => { void askAssistant(prompt); }} />}
          {tab === "patterns" && <PatternsView state={state} onChange={updateState} onSend={prompt => { void askAssistant(prompt); }} />}
          {tab === "events" && (
            <EventsView events={state.events || []} study={state.study} onAddEvent={openNewEvent} onEditEvent={openEditEvent} />
          )}
          {tab === "tasks" && (
            <TaskMatrixView
              tasks={state.tasks}
              events={state.events || []}
              onAddEvent={openNewEvent}
              onEditEvent={openEditEvent}
              sections={state.sections}
              subsections={state.subsections}
              appearance={state.taskAppearance}
              onAppearanceChange={(taskAppearance) => setState(prev => prev ? { ...prev, taskAppearance } : prev)}
              onToggleTask={handleToggleTask}
              onStatusChange={handleStatusChange}
              onAddTask={openNewTask}
              onEditTask={openEditTask}
              onDeleteTask={handleDeleteTask}
              onSaveTask={handleSaveTask}
              onAIBreakdown={handleTriggerAIBreakdown}
              onAddSection={handleAddSection}
              onDeleteSection={handleDeleteSection}
              onAddSubsection={handleAddSubsection}
              onDeleteSubsection={handleDeleteSubsection}
              onRenameSubsection={handleRenameSubsection}
              onMoveTask={handleMoveTask}
              focusTaskId={navToast?.tab === "tasks" ? navToast.id : undefined}
              revealId={revealId}
            />
          )}
          {tab === "habits" && (
            <HabitsView
              habits={state.habits}
              onToggleHabit={handleToggleHabit}
              onAddHabit={openNewHabit}
              onEditHabit={openEditHabit}
              onDeleteHabit={handleDeleteHabit}
            />
          )}
          {tab === "journal" && (
            <JournalView
              entries={state.journalEntries}
              tasks={state.tasks}
              habits={state.habits}
              brainState={state}
              onSaveEntry={handleSaveJournalEntry}
              onSynthesizeAI={handleSynthesizeAI}
              openRouterKey={state.openRouterKey}
              selectedModel={state.selectedModel}
              onOpenSettings={() => openSettings("ai")}
              onSaveKnowledge={handleSaveKnowledge}
            />
          )}
          {tab === "knowledge" && (
            <NotesWorkspace
              key={`${inSplit ? `s${paneIndex}-${nonce}-` : ""}${(paneIndex === 0 ? (target.folderId ?? notesFolder) : target.folderId) || "notes"}`}
              initialFolderId={paneIndex === 0 ? (target.folderId ?? notesFolder) : target.folderId}
              items={state.knowledgeItems}
              folders={state.noteFolders || []}
              workspaces={state.workspaces || []}
              brainState={state}
              instanceId={paneId}
              inSplitPane={inSplit}
              isFocused={isPaneFocused}
              onSelectedNoteChange={noteId => patchPaneMeta(paneIndex, { noteId, ...(noteId ? { map: null } : {}) })}
              onFolderChange={folderId => {
                // Once you move on, the folder another page asked for no longer applies (Home would reopen it).
                if (paneIndex === 0) setNotesFolder(null);
                patchPaneMeta(paneIndex, { folderId });
              }}
              initialMap={target.map}
              onMapLeft={() => { if (target.map != null) patchPaneMeta(paneIndex, { map: null }); }}
              onOpenNoteInSplit={openNoteInSplit}
              onOpenWorkspace={(id) => (inSplit ? assignPane(paneIndex, { tab: `workspace:${id}` }) : setActiveTab(`workspace:${id}`))}
              onSaveNote={handleSaveKnowledge}
              onDeleteNote={handleDeleteKnowledge}
              onSaveFolder={handleSaveFolder}
              onDeleteFolder={handleDeleteFolder}
              onLinkUnlinkedMention={handleLinkUnlinkedMention}
              openRouterKey={state.openRouterKey}
              selectedModel={state.selectedModel}
              onGenerateTasks={handleGenerateTasks}
              initialSelectedNote={initialNote}
              onClearInitialSelectedNote={() => {
                if (!inSplit || paneIndex === 0) setActiveEditKnowledge(null);
                patchPaneMeta(paneIndex, { noteId: null });
              }}
            />
          )}
          {tab === "settings" && (
            <SettingsView
              openRouterKey={state.openRouterKey}
              onSaveKey={handleSaveOpenRouterKey}
              selectedModel={state.selectedModel}
              onSelectModel={handleSelectModel}
              theme={state.theme}
              onSetTheme={handleSetTheme}
              askBeforeChanges={!!state.preferences?.askBeforeChanges}
              onAskBeforeChanges={value => setState(prev => prev ? { ...prev, preferences: { ...prev.preferences, askBeforeChanges: value } } : prev)}
              deletedItems={<Suspense fallback={null}><RecentlyDeleted state={state} onChange={updateState} /></Suspense>}
              emailChecking={!!state.preferences?.emailInbox?.on}
              onEmailChecking={on => setState(prev => prev ? withInbox(prev, inbox => ({ ...inbox, on, suggestions: on ? inbox.suggestions : [] })) : prev)}
              noteFiling={state.preferences?.noteFiling}
              onNoteFiling={value => setState(prev => prev ? { ...prev, preferences: { ...prev.preferences, noteFiling: value } } : prev)}
              nudges={nudgeSettings(state)}
              onNudges={nudges => setState(prev => prev ? { ...prev, preferences: { ...prev.preferences, nudges } } : prev)}
              onOpenMemory={() => { setSelectedMemoryId(undefined); setIsMemoryOpen(true); }}
              onExportBackup={handleExportBackup}
              workspaceControls={cloudEnabled ? <Suspense fallback={null}><CloudControls state={state} onImport={setState} /></Suspense> : undefined}
              session={session}
              onOpenAuth={() => managedAuthEnabled ? setIsAuthModalOpen(true) : cloudEnabled ? window.location.assign("/signout-with-chatgpt?return_to=/") : setIsAuthModalOpen(true)}
              initialSection={target.settingsSection || settingsSection}
              sectionRequestNonce={settingsRequestNonce}
            />
          )}
        </Suspense>
      </div>
    );
  };

  const todaysHabits = habitsToday(state.habits, getLocalDateString());

  return (
    <div inert={isVoiceOpen} className="synapse-app h-[var(--app-viewport-height,100dvh)] overflow-hidden flex font-sans transition-colors duration-300 relative">
      {syncError && activeTab !== "settings" && (
        <div role="alert" className="fixed bottom-4 left-4 right-4 sm:left-auto sm:max-w-md z-50 rounded-2xl border border-line bg-raised dark:bg-slate-900 p-4 text-xs text-amber-900 dark:text-amber-200 shadow-lg">
          <p>{syncError}</p>
          <button type="button" onClick={() => openSettings("data")} className="mt-2 font-semibold underline">
            Open sync settings
          </button>
        </div>
      )}

      <a className="skip-link" href="#main-content">Skip to content</a>
      {/* Left Sidebar */}
      <Sidebar
        activeTab={focusedTab}
        workspaces={state.workspaces}
        habitsDone={todaysHabits.done}
        habitsDue={todaysHabits.due}
        onPrefetchPage={prefetchPage}
        history={historyRail}
        onNewChat={stableNewChat}
        chatBusy={!!conversation.temporary && conversation.busy}
        setActiveTab={navigateTab}
        onOpenInSplit={isNarrow ? undefined : openTabInSplit}
        collapsed={isNarrow ? false : isSidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        onOpenSettings={openDefaultSettings}
        mobileOpen={mobileNavOpen}
        onCloseMobile={closeMobileNav}
      />

      {/* Main View Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full relative z-10 overflow-hidden">
        <TopHeader
          activeTab={focusedTab}
          pageTitle={splitActive ? "Split view" : (workspaceTitle || chatTitle)}
          onOpenVoice={openVoice}
          theme={state.theme}
          onToggleTheme={handleToggleTheme}
          session={session}
          onOpenAuth={openAuth}
          onOpenNotifications={openAuditLog}
          onOpenMobileNav={openMobileNav}
          phone={isNarrow}
          scrolled={pageScrolled}
          onNewChat={stableNewChat}
          onAdd={phoneAdd}
          splitEnabled={splitActive}
          onToggleSplit={isNarrow ? undefined : toggleSplit}
        />

        {/* Main Content Viewport */}
        {splitActive ? (
          <main id="main-content" className="workspace-main flex-1 min-h-0 w-full flex overflow-hidden">
            <div
              ref={splitStageRef}
              className={`split-stage${split.orientation === "vertical" ? " is-vertical" : ""}`}
              style={{ "--split-ratio": `${split.ratio}%` } as React.CSSProperties}
            >
              <section
                data-pane-id="pane-0"
                className={`split-pane split-pane-primary${split.focused === 0 ? " is-focused" : ""}`}
                onMouseDown={() => focusPane(0)}
                onFocusCapture={() => focusPane(0)}
                aria-label="Primary pane"
              >
                <SplitPaneBar
                  paneIndex={0}
                  target={primaryTarget}
                  state={state}
                  focused={split.focused === 0}
                  orientation={split.orientation}
                  onFocus={() => focusPane(0)}
                  onOpenPicker={() => setPickerPane(0)}
                  onSwap={swapPanes}
                  onToggleOrientation={toggleSplitOrientation}
                  onMaximize={() => maximizePane(0)}
                  onClose={() => closePane(0)}
                />
                <div className={`split-pane-body ${isChatTabId(primaryTarget.tab) ? "is-chat" : "is-page"}`}>
                  {renderPaneContent(primaryTarget, 0, true)}
                </div>
              </section>

              <div
                ref={splitDividerRef}
                role="separator"
                tabIndex={0}
                aria-label="Resize split panes"
                aria-orientation={split.orientation === "vertical" ? "horizontal" : "vertical"}
                aria-valuemin={22}
                aria-valuemax={78}
                aria-valuenow={Math.round(split.ratio)}
                title="Drag to resize · Double-click to center"
                className="split-divider"
                onPointerDown={handleDividerPointerDown}
                onDoubleClick={() => setSplit(prev => ({ ...prev, ratio: SPLIT_DEFAULT_RATIO }))}
                onKeyDown={handleDividerKeyDown}
              />

              <section
                data-pane-id="pane-1"
                className={`split-pane split-pane-secondary${split.focused === 1 ? " is-focused" : ""}`}
                onMouseDown={() => focusPane(1)}
                onFocusCapture={() => focusPane(1)}
                aria-label="Secondary pane"
              >
                <SplitPaneBar
                  paneIndex={1}
                  target={split.secondary}
                  state={state}
                  focused={split.focused === 1}
                  orientation={split.orientation}
                  onFocus={() => focusPane(1)}
                  onOpenPicker={() => setPickerPane(1)}
                  onSwap={swapPanes}
                  onToggleOrientation={toggleSplitOrientation}
                  onMaximize={() => maximizePane(1)}
                  onClose={() => closePane(1)}
                />
                <div className={`split-pane-body ${isChatTabId(split.secondary.tab) ? "is-chat" : "is-page"}`}>
                  {renderPaneContent(split.secondary, 1, true)}
                </div>
              </section>
            </div>
          </main>
        ) : (
          <main id="main-content" className={`workspace-main flex-1 min-h-0 w-full ${isChatTab ? "flex flex-col overflow-hidden" : "overflow-y-auto"}`}
            onScroll={isNarrow && !isChatTab ? event => {
              const past = event.currentTarget.scrollTop > 44;
              if (past !== pageScrolled) setPageScrolled(past);
            } : undefined}>
            {renderPaneContent(primaryTarget, 0, false)}
          </main>
        )}
      </div>

      {/* ========================================================= */}
      {/* FLOATING BOTTOM "+ Add" BUTTON (Tabs other than Home)     */}
      {/* ========================================================= */}
      {showQuickAdd && isNarrow && isQuickAddMenuOpen && (
        <div className="quick-add-sheet-backdrop" role="presentation" onClick={() => setIsQuickAddMenuOpen(false)} />
      )}
      {showQuickAdd && (
        <div className="quick-add-dock fixed bottom-6 right-6 z-30 flex flex-col items-end">
          {/* Quick Pop-up Menu */}
          {isQuickAddMenuOpen && (
            <div className="quick-add-menu">
              <button
                onClick={() => {
                  setIsQuickAddMenuOpen(false);
                  summonIris();
                }}
                className="quick-add-item"
              >
                <MessageCircle size={16} strokeWidth={1.5} />
                <span>Ask Iris</span>
                <kbd>⌘J</kbd>
              </button>

              <button
                onClick={() => {
                  setIsQuickAddMenuOpen(false);
                  setActiveEditTask(null);
                  const sec = state.sections[0] || "Academic";
                  const sub = state.subsections[sec]?.[0] || "General";
                  setTaskModalDefaultSection(sec);
                  setTaskModalDefaultSubsection(sub);
                  setIsTaskModalOpen(true);
                }}
                className="quick-add-item"
              >
                <CheckSquare size={16} strokeWidth={1.5} />
                <span>Task</span>
              </button>

              <button
                onClick={() => {
                  setIsQuickAddMenuOpen(false);
                  const name = prompt("Enter new section name (e.g. Projects, Research, Personal):");
                  if (name) handleAddSection(name);
                }}
                className="quick-add-item"
              >
                <FolderPlus size={16} strokeWidth={1.5} />
                <span>Task section</span>
              </button>

              <button
                onClick={() => {
                  setIsQuickAddMenuOpen(false);
                  openNewHabit();
                }}
                className="quick-add-item"
              >
                <Flame size={16} strokeWidth={1.5} />
                <span>Habit</span>
              </button>

              <button
                onClick={() => {
                  setIsQuickAddMenuOpen(false);
                  setActiveTab("journal");
                }}
                className="quick-add-item"
              >
                <BookOpen size={16} strokeWidth={1.5} />
                <span>Journal entry</span>
              </button>

              <button
                onClick={() => {
                  setIsQuickAddMenuOpen(false);
                  setActiveTab("knowledge");
                  setActiveEditKnowledge(null);
                  setIsKnowledgeModalOpen(true);
                }}
                className="quick-add-item"
              >
                <FileText size={16} strokeWidth={1.5} />
                <span>Note</span>
              </button>
            </div>
          )}

          {/* The Black Pill Button */}
          <button
            onClick={() => setIsQuickAddMenuOpen(!isQuickAddMenuOpen)}
            className="quick-add-button"
          >
            {isQuickAddMenuOpen ? <X size={16} strokeWidth={1.5} /> : <Plus size={16} strokeWidth={1.5} />}
            <span>{isQuickAddMenuOpen ? "Close" : "New"}</span>
          </button>
        </div>
      )}

      {!hydrating && <Suspense fallback={null}><BrowserCaptures notes={state.knowledgeItems} apiKey={state.openRouterKey} onSave={handleSaveKnowledge} /><NoteFiler state={state} onChange={updateState} /><Nudges state={state} onChange={updateState} /></Suspense>}
      {!hydrating && <Suspense fallback={null}><IrisDock conversation={conversation} state={state} visible={!chatVisible && !isVoiceOpen} open={isIrisOpen} onOpenChange={setIsIrisOpen} follow={irisThread}
        viewing={viewingOf(focusedTab, focusedTarget)} onOpenChat={() => { if (conversation.openId) openChatThread(conversation.openId); }} onSaveNote={handleSaveKnowledge} /></Suspense>}
      {pageQuestion && !isVoiceOpen && document.querySelector("[aria-modal=true]") && createPortal(<div className="iris-ask"><BrowserConfirmCard request={conversation.browserConfirm!} onAnswer={conversation.answerBrowserConfirm!} /></div>, document.body)}
      {homeTool && <Suspense fallback={null}><ReviewDialogs open={homeTool} setOpen={setHomeTool} state={state} onChange={updateState} /></Suspense>}
      {isCatchUpOpen && <Suspense fallback={null}><CatchUp state={state} onChange={updateState} onClose={() => setIsCatchUpOpen(false)} onAsk={prompt => { void askAssistant(prompt); }} onOpenChat={openChatThread} onOpenTasks={() => navigateTab("tasks")} /></Suspense>}

      {/* Modals */}
      {isVaultModalOpen && (
        <Suspense fallback={null}>
          <SemanticMemoryVaultModal
            isOpen={isVaultModalOpen}
            onClose={() => setIsVaultModalOpen(false)}
            brainState={state}
            openRouterKey={state.openRouterKey}
          />
        </Suspense>
      )}

      {isMemoryOpen && <Suspense fallback={null}><MemoryModal key={state.userId} state={state} onClose={closeMemory} selectedId={selectedMemoryId} status={conversation.memoryStatus} onChange={conversation.changeMemory} onOpenSource={id => { if (id !== state.conversationId && id !== "current") conversation.resume(id); setActiveTab("home"); setIsMemoryOpen(false); }} /></Suspense>}

      {isTaskModalOpen && (
        <Suspense fallback={null}>
          <TaskModal
            isOpen={isTaskModalOpen}
            onClose={() => {
              setIsTaskModalOpen(false);
              setActiveEditTask(null);
            }}
            task={activeEditTask}
            sections={state.sections}
            subsections={state.subsections}
            defaultSection={taskModalDefaultSection}
            defaultSubsection={taskModalDefaultSubsection}
            defaultDueDate={taskModalDefaultDueDate}
            onSave={handleSaveTask}
            onDelete={handleDeleteTask}
            onAddSubsection={handleAddSubsection}
            openRouterKey={state.openRouterKey}
            selectedModel={state.selectedModel}
            onOpenSettings={() => {
              setIsTaskModalOpen(false);
              setActiveEditTask(null);
              openSettings("ai");
            }}
          />
        </Suspense>
      )}

      {isEventModalOpen && (
        <Suspense fallback={null}>
          <EventModal
            isOpen={isEventModalOpen}
            onClose={() => setIsEventModalOpen(false)}
            event={activeEditEvent}
            defaultDate={eventModalDefaultDate}
            onSave={handleSaveEvent}
            onDelete={handleDeleteEvent}
          />
        </Suspense>
      )}

      {isHabitModalOpen && (
        <Suspense fallback={null}>
          <HabitModal
            isOpen={isHabitModalOpen}
            onClose={() => {
              setIsHabitModalOpen(false);
              setActiveEditHabit(null);
            }}
            habit={activeEditHabit}
            onSave={handleSaveHabit}
            onDelete={handleDeleteHabit}
          />
        </Suspense>
      )}

      {isKnowledgeModalOpen && (
        <Suspense fallback={null}>
          <KnowledgeModal
            isOpen={isKnowledgeModalOpen}
            onClose={() => setIsKnowledgeModalOpen(false)}
            item={activeEditKnowledge}
            folders={state.noteFolders || []}
            onSave={(savedNote) => {
              handleSaveKnowledge(savedNote);
              setActiveEditKnowledge(savedNote);
            }}
            onDelete={handleDeleteKnowledge}
          />
        </Suspense>
      )}

      {isAuthModalOpen && (
        <Suspense fallback={null}>
          {managedAuthEnabled ? (
            <ManagedAccountModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} session={session} />
          ) : (
            <AuthModal
              isOpen={isAuthModalOpen}
              onClose={() => setIsAuthModalOpen(false)}
              session={session}
              onSessionChange={handleSessionChange}
            />
          )}
        </Suspense>
      )}

      {voiceOpen !== null && (
        <Suspense fallback={isVoiceOpen ? <div className="iris-voice-loading"><PageLoading label="Loading Iris voice…" /></div> : null}>
          <IrisVoiceOverlay
            isOpen={isVoiceOpen}
            onClose={closeVoice}
            leaving={voiceLeaving}
            onOpenFullChat={() => setActiveTab("home")}
            conversation={conversation}
            state={state}
            messages={chatMessages}
            externalError={chatLaunchError}
          />
        </Suspense>
      )}

      {isAuditLogOpen && (
        <Suspense fallback={null}>
          <AuditLogModal
            isOpen={isAuditLogOpen}
            onClose={() => setIsAuditLogOpen(false)}
            auditLog={state.auditLog || []}
            onUndo={handleUndo}
            canUndo={historyPast.current.length > 0}
            onClearLog={() =>
              setState((prev) => (prev ? { ...prev, auditLog: [] } : null))
            }
          />
        </Suspense>
      )}

      {isNarrow && (
        <MobileTabBar
          activeTab={activeTab}
          onSelect={tab => { setIsQuickAddMenuOpen(false); setActiveTab(tab); }}
          onPrefetch={prefetchPage}
          workspaces={state.workspaces || EMPTY_ARRAY}
          theme={state.theme}
          onToggleTheme={handleToggleTheme}
          onOpenActivity={openAuditLog}
          onOpenSettings={openDefaultSettings}
          onOpenAccount={openAuth}
        />
      )}

      <RecordingPill
        titleOf={id => { const n = state.knowledgeItems.find(k => k.id === id); return n?.title || n?.subject || "Note"; }}
        onOpen={id => window.dispatchEvent(new CustomEvent("synapse-navigate-to-record", { detail: { type: "knowledge", id } }))}
      />
      {pickerPane !== null && (
        <PanePicker
          paneIndex={pickerPane}
          orientation={split.orientation}
          current={pickerPane === 0 ? primaryTarget : split.secondary}
          state={state}
          onSelect={target => assignPane(pickerPane, target)}
          onPrefetch={prefetchPage}
          onClose={() => setPickerPane(null)}
        />
      )}

      {navToast && navToast.tab === activeTab && !splitActive && (
        <div className="nav-destination-toast" role="status" aria-live="polite">
          {navToast.from !== navToast.tab && (
            <button type="button" className="nav-toast-back" onClick={() => { const back = navToast.from; setNavToast(null); setActiveTab(back); }}>
              <ArrowLeft size={15} aria-hidden="true" />
              <span>{navToast.from === "home" || navToast.from === "copilot" ? "Back to chat" : "Back"}</span>
            </button>
          )}
          <div className="nav-toast-text">
            <strong className="nav-toast-destination" title={navToast.title}>{navToast.title}</strong>
            <span className="nav-toast-eyebrow">{navToast.breadcrumb}</span>
          </div>
          <button type="button" className="nav-toast-dismiss" onClick={() => setNavToast(null)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
