import { createLiveReplies, type LiveReplies } from "./useLiveReply";
import { Dispatch, SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { conversationTitle } from "../utils/chatPresentation";
import { boundConversations } from "../utils/conversationBudget";
import { attachmentOf, rememberImage, sessionImage, type PreparedImage } from "../utils/imageInput";
import { rememberFileText, savedFile, sessionFileText } from "../utils/chatFiles";
import { AgentStep, AIMessage, ApprovalRequest, AuditLogEntry, BrainState, ConversationThread } from "../types";
import type {
  ExternalToolset,
  RunConversation,
  AgentExecutionResult,
} from "../services/agentDispatcher";
import type { Mutation } from "../services/brainTools";
import type { CardChange } from "../services/irisCards";
import type { IrisCardState, IrisUiSpec } from "../utils/irisUi";
import { persistBrainState } from "../services/storage";
import { storeNoteImage } from "../services/noteImageStore";
import { adoptServerChanges, usesRecordStorage } from "../services/cloudSync";
import { isServerHeldKey } from "../services/providerTransport";
import { IRIS_VOICE_CHANNEL_NOTE, VOICE_EXCLUDED_TOOLS, VOICE_LEAN_CHANNEL_NOTE } from "../utils/voiceChannel";
import { apiJson, readUrlOnServer, serverFeatures } from "../services/serverApi";
import type { SavedRecord } from "../services/recordSync";
import type { RemoteTurn } from "../services/remoteAgent";
import type { OpenRouterTool } from "../services/openrouter";
import type { BrowserConfirmRequest } from "../services/browserAgent";
import type { UserAnswers, UserQuestionRequest } from "../services/askUser";
import type { ActivityToast } from "../services/toolRouter";
import { APP_COMMAND_EVENT, doneSoFar, joinTurns, needsPage, type AppCommand, type PageRequest, type PageResult } from "../services/appControl";
import type { PageGate } from "../utils/pageMatch";
import type { Viewing } from "../utils/viewing";
import type { FileDraft } from "../utils/fileDraft";
import { openSavedFile } from "../utils/studioPanel";
import { hasNativeApproval, nativeConfirm, withdrawNative } from "../services/nativeApproval";

type BrowserAnswer = boolean | "deny_site";
import type { LearnerStatus, MemoryLearner } from "../services/memoryLearning";
type TurnSample = Parameters<MemoryLearner["enqueue"]>[0][number];
import {
  applyMemoryChange,
  clearMemoryIndex,
  normalizeAgentMemory,
  type AgentMemory,
  type MemoryChange,
} from "../services/agentMemory";

export interface BrainConversation {
  run: RunConversation;
  decideApproval: (messageId: string, approvalId: string, decision: "approve" | "reject") => Promise<void>;
  /** Creates the checklist rows the user ticked on an interactive card. */
  addCardTasks: (messageId: string, block: number, spec: Extract<IrisUiSpec, { type: "checklist" }>, indexes: number[], path?: string) => Promise<void>;
  setCardState: (messageId: string, block: number, next: IrisCardState) => void;
  setMessageFeedback?: (messageId: string, feedback: "like" | "dislike" | undefined) => void;
  /** Ticks a task off (or back on) or marks a habit done, from a card showing live records. */
  changeFromCard: (changes: CardChange[]) => Promise<void>;
  /** The open conversation is waiting on an answer. Other conversations may be answering at the same time. */
  busy: boolean;
  /** Conversations with a reply in progress, open or not. */
  runningIds?: string[];
  /** The id of the conversation on screen. */
  openId?: string;
  /** Draft text and activity have a separate subscription from the app shell. */
  liveReplies: LiveReplies;
  /** Suggested next messages for the newest answer. */
  followUps?: { messageId: string; items: string[]; loading: boolean } | null;
  stop: () => void;
  /** Opens an empty conversation and returns its ID (nothing when a temporary chat must finish first). */
  startNew: () => string | void;
  resume: (id: string) => void;
  /**
   * Sends a user message again, optionally with new text, and answers it afresh. For an assistant message, its
   * question is asked again (regenerate). Later messages are dropped, unless `branch` keeps the original
   * conversation in the archive and continues in a new one.
   */
  resubmit?: (messageId: string, prompt?: string, options?: { branch?: boolean }) => Promise<AgentExecutionResult | undefined>;
  temporary?: boolean;
  setTemporary?: (temporary: boolean) => void;
  /**
   * Voice mode talks in its own unsaved session: it never becomes a chat. Beginning one sets the open chat aside;
   * ending it drops the voice session (stopping any reply still running) and brings that chat back.
   */
  beginVoiceSession?: () => void;
  endVoiceSession?: () => void;
  messages?: AIMessage[];
  changeMemory?: (change: MemoryChange) => Promise<AgentMemory>;
  memoryStatus?: LearnerStatus;
  /** A step on a website waiting for the user's go-ahead while the assistant works. */
  browserConfirm?: BrowserConfirmRequest | null;
  /** true allows, false declines, "deny_site" declines and turns the agent off for that site. */
  answerBrowserConfirm?: (answer: BrowserAnswer) => void;
  /** Soft (T1) steps the assistant just took on a website, shown without stopping it. */
  agentToasts?: ActivityToast[];
  dismissAgentToast?: (id: string) => void;
  /** Questions the assistant asked mid-task, waiting for the user's answers. */
  userQuestion?: UserQuestionRequest | null;
  /** The answers by question id, or null for "not now". */
  answerUserQuestion?: (answers: UserAnswers | null) => void;
}

/** How long a question waits for an answer before the assistant carries on without one. */
const QUESTION_WAIT_MS = 20 * 60_000;

/** Website work gets more room than an ordinary turn: pages load slowly and tasks take many steps. */
const BROWSER_BUDGET = { steps: 120, tools: 240, timeMs: 15 * 60_000 };
function upsertConversation(
  conversations: ConversationThread[] | undefined,
  id: string,
  messages: AIMessage[],
  updatedAt: string,
): ConversationThread[] {
  const archived = conversations || [];
  if (!messages.some((m) => m.role === "user")) return archived;
  const existing = archived.find((t) => t.id === id);
  const thread: ConversationThread = {
    id,
    title: existing?.aiTitle || conversationTitle(messages),
    messages,
    updatedAt,
    ...(existing?.aiTitle ? { aiTitle: existing.aiTitle, aiTitleFinal: existing.aiTitleFinal } : {}),
  };
  return boundConversations([thread, ...archived.filter((t) => t.id !== id)]);
}
function archiveCurrent(state: BrainState): ConversationThread[] {
  const archived = state.conversations || [];
  if (!state.chatHistory.some((m) => m.role === "user")) return archived;
  const id = state.conversationId || crypto.randomUUID();
  const existing = archived.find((t) => t.id === id);
  if (existing && existing.messages === state.chatHistory) return archived;
  return upsertConversation(archived, id, state.chatHistory, existing?.updatedAt || new Date().toISOString());
}
/** Updates the open chat's messages in place without changing its recency timestamp. */
function withOpenMessages(state: BrainState, change: (messages: AIMessage[]) => AIMessage[]): BrainState {
  const chatHistory = change(state.chatHistory);
  const id = state.conversationId;
  const existing = id ? state.conversations?.find((t) => t.id === id) : undefined;
  if (!existing) return { ...state, chatHistory };
  return {
    ...state,
    chatHistory,
    conversations: upsertConversation(state.conversations, existing.id, chatHistory, existing.updatedAt),
  };
}
/** Changes one conversation's messages, whether it is the one on screen or waiting in the archive. */
function withMessages(state: BrainState, id: string, change: (messages: AIMessage[]) => AIMessage[]): BrainState {
  const now = new Date().toISOString();
  if (state.conversationId === id) {
    const chatHistory = change(state.chatHistory);
    return {
      ...state,
      chatHistory,
      conversations: upsertConversation(state.conversations, id, chatHistory, now),
    };
  }
  const thread = state.conversations?.find(t => t.id === id);
  if (!thread) return state;
  return { ...state, conversations: upsertConversation(state.conversations, id, change(thread.messages), now) };
}
/** An app command with the conversation it came from. */
export interface AppCommandDetail { command: AppCommand; conversationId: string; voice: boolean }
/** What one conversation's reply in progress shows. */
interface RunView {
  browserConfirm: BrowserConfirmRequest | null;
  userQuestion: UserQuestionRequest | null;
  agentToasts: ActivityToast[];
}
const EMPTY_RUN: RunView = { browserConfirm: null, userQuestion: null, agentToasts: [] };
/** What the user would call their data, to see whether a press on a page changed any. */
const USER_RECORDS = ["tasks", "habits", "journalEntries", "knowledgeItems", "events", "trackerItems", "workspaces", "study", "healthDays", "workouts", "workoutPlans",
  "progressPhotos", "nutritionLogs", "customFoods", "studioFiles", "routines", "followUps", "sections", "subsections", "noteFolders", "agentMemory", "preferences"] as const satisfies readonly (keyof BrainState)[];
export function useBrainConversation(
  state: BrainState | null,
  setState: Dispatch<SetStateAction<BrainState | null>>,
  onBeforeMutation: (state: BrainState) => void,
  /** What is open beside the chat, for messages sent from the chat itself. */
  screen?: () => Viewing | undefined,
) {
  const latest = useRef(state);
  latest.current = state;
  // Each conversation answering right now, by conversation id. Several can run at once.
  const controllers = useRef(new Map<string, AbortController>());
  const [liveReplies] = useState(createLiveReplies);
  const [runs, setRuns] = useState<Record<string, RunView>>({});
  const patchRun = (id: string, patch: Partial<RunView> | ((run: RunView) => Partial<RunView>)) =>
    setRuns(previous => previous[id] ? { ...previous, [id]: { ...previous[id], ...(typeof patch === "function" ? patch(previous[id]) : patch) } } : previous);
  const abortAll = () => controllers.current.forEach(controller => controller.abort());
  const learner = useRef<{ enqueue: (turns: TurnSample[]) => void; flush: () => Promise<void>; dispose: () => void } | null>(null);
  const changeMemoryRef = useRef<(change: MemoryChange, agentOwned?: boolean) => Promise<AgentMemory>>(null!);
  const [memoryStatus, setMemoryStatus] = useState<LearnerStatus>({ state: "idle" });
  const generation = useRef(0);
  const confirmResolvers = useRef(new Map<string, (answer: BrowserAnswer) => void>());
  const nativeConfirms = useRef(new Set<string>());
  const questionResolvers = useRef(new Map<string, (answers: UserAnswers | null) => void>());
  const dismissAgentToast = (id: string) => setRuns(previous => Object.fromEntries(Object.entries(previous).map(([key, run]) => [key, { ...run, agentToasts: run.agentToasts.filter(t => t.id !== id) }])));
  const answerConfirm = (runId: string, answer: BrowserAnswer) => {
    const resolve = confirmResolvers.current.get(runId); confirmResolvers.current.delete(runId); patchRun(runId, { browserConfirm: null });
    // In the desktop app only the approval window can allow; from here a request can only be withdrawn.
    if (nativeConfirms.current.has(runId)) { nativeConfirms.current.delete(runId); void withdrawNative(); return; }
    resolve?.(answer);
  };
  const answerQuestion = (runId: string, answers: UserAnswers | null) => {
    const resolve = questionResolvers.current.get(runId); questionResolvers.current.delete(runId); patchRun(runId, { userQuestion: null });
    resolve?.(answers);
  };
  // Quick replies for the newest answer. Held here, not saved: they only matter until the next message.
  const [followUps, setFollowUps] = useState<{ messageId: string; items: string[]; loading: boolean } | null>(null);
  const followUpRequest = useRef<AbortController | null>(null);
  const clearFollowUps = () => { followUpRequest.current?.abort(); followUpRequest.current = null; setFollowUps(null); };
  const [temporary, setTemporaryState] = useState(false),
    [temporaryMessages, setTemporaryMessages] = useState<AIMessage[]>([]);
  const tempLatest = useRef(temporaryMessages);
  tempLatest.current = temporaryMessages;
  const tempId = useRef(crypto.randomUUID());
  const temporaryRef = useRef(temporary);
  temporaryRef.current = temporary;
  /** While voice mode is open: the temporary-chat state it set aside, restored when it ends. */
  const voiceSession = useRef<{ wasTemporary: boolean; id: typeof tempId.current; messages: AIMessage[] } | null>(null);
  /** The conversation on screen right now. */
  const currentOpenId = () => temporaryRef.current ? tempId.current : latest.current?.conversationId || "";
  const stopRun = (runId: string) => { answerConfirm(runId, false); answerQuestion(runId, null); controllers.current.get(runId)?.abort(); };
  const publish = (next: BrainState) => {
    latest.current = next;
    setState(next);
  };
  // ⌘⌥. (desktop app) stops the assistant: Rust halts desktop steps, this ends the turn and any browser work.
  useEffect(() => {
    if (!hasNativeApproval()) return;
    let unlisten: (() => void) | undefined, gone = false;
    void import("@tauri-apps/api/event").then(({ listen }) => listen("agent-stop", () => { [...controllers.current.keys()].forEach(stopRun); }))
      .then(off => { if (gone) off(); else unlisten = off; }).catch(() => {});
    return () => { gone = true; unlisten?.(); };
  }, []);
  useEffect(() => {
    const runGen = ++generation.current;
    abortAll();
    controllers.current.clear();
    clearMemoryIndex();
    void import("../services/memorySemantic").then(({ setMemoryAccount }) => {
      if (generation.current === runGen) setMemoryAccount(state?.userId || "guest");
    }).catch(() => {});
    setTemporaryState(false);
    setTemporaryMessages([]);
    voiceSession.current = null;
    setRuns({});
    liveReplies.clear();
    clearFollowUps();
    setMemoryStatus({ state: "idle" });
    let disposed = false;
    let instance: MemoryLearner | null = null;
    let loader: Promise<MemoryLearner | null> | null = null;
    const pendingTurns: TurnSample[] = [];
    const ensureLearner = () => {
      if (disposed) return Promise.resolve(null);
      if (instance) return Promise.resolve(instance);
      return (loader ??= import("../services/memoryLearning").then(({ MemoryLearner }) => {
        if (disposed) return null;
        instance = new MemoryLearner({
          getState: () => latest.current,
          commit: (changes) => changeMemoryRef.current({ kind: "batch", changes }, true),
          onStatus: setMemoryStatus,
          // Marks the reply to each message that taught something, so the user can see and review it.
          onLearned: (byMessage) => {
            const current = latest.current;
            if (!current) return;
            const assistantAfter = new Map<string, string[]>();
            current.chatHistory.forEach((message, index) => {
              const ids = byMessage.get(message.id), next = current.chatHistory[index + 1];
              if (ids && next?.role === "assistant") assistantAfter.set(next.id, ids);
            });
            if (assistantAfter.size)
              publish(withOpenMessages(current, (messages) => messages.map((m) => assistantAfter.has(m.id) ? { ...m, rememberedIds: [...new Set([...(m.rememberedIds || []), ...assistantAfter.get(m.id)!])] } : m)));
          },
        });
        if (pendingTurns.length) instance.enqueue(pendingTurns.splice(0));
        return instance;
      }).catch(() => null));
    };
    const background = {
      enqueue(turns: TurnSample[]) {
        if (disposed || !turns.length) return;
        if (instance) instance.enqueue(turns);
        else {
          pendingTurns.push(...turns);
          void ensureLearner();
        }
      },
      async flush() {
        const l = instance || (pendingTurns.length ? await ensureLearner() : null);
        if (l) await l.flush();
      },
      dispose() {
        disposed = true;
        pendingTurns.length = 0;
        instance?.dispose();
        instance = null;
      },
    };
    learner.current = background;
    // Hiding the tab may be the last chance to read what was just said on this device.
    const flushHidden = () => { if (document.visibilityState === "hidden") void background.flush(); };
    document.addEventListener("visibilitychange", flushHidden);
    return () => {
      generation.current++;
      abortAll();
      document.removeEventListener("visibilitychange", flushHidden);
      background.dispose();
      learner.current = null;
      clearMemoryIndex();
      void import("../services/memorySemantic").then(({ setMemoryAccount }) => setMemoryAccount("")).catch(() => {});
    };
  }, [state?.userId]);
  // Picks up anything in the open conversation not yet read, such as turns from before the tab last closed.
  const openConversation = state?.conversationId, loaded = Boolean(state);
  useEffect(() => {
    const current = latest.current;
    if (!loaded || !current) return;
    void import("../services/memoryLearning").then(({ turnsOf }) => {
      if (latest.current === current) learner.current?.enqueue(turnsOf(current.chatHistory.slice(-40), current.conversationId || "current"));
    }).catch(() => {});
  }, [loaded, openConversation, state?.userId]);
  const changeMemory = async (
    change: MemoryChange,
    agentOwned = false,
  ): Promise<AgentMemory> => {
    if (!agentOwned) abortAll();
    const account = latest.current?.userId,
      run = generation.current;
    if (!latest.current) throw new Error("Workspace is loading.");
    let saved: AgentMemory | undefined;
    const previousEntries = normalizeAgentMemory(
      latest.current.agentMemory,
    ).entries;
    await persistBrainState(
      () => {
        const current = latest.current;
        if (
          !current ||
          current.userId !== account ||
          generation.current !== run
        )
          throw new Error("Account changed; memory save stopped.");
        saved = applyMemoryChange(current.agentMemory, change);
        return { ...current, agentMemory: saved };
      },
      account,
      (snapshot) => {
        const current = latest.current;
        if (
          !current ||
          current.userId !== account ||
          generation.current !== run
        )
          throw new Error("Account changed during memory save.");
        publish({ ...current, agentMemory: snapshot.agentMemory });
      },
    );
    clearMemoryIndex();
    if (change.kind !== "settings") {
      const changedIds = previousEntries
        .filter((previous) => {
          const next = saved!.entries.find((entry) => entry.id === previous.id);
          return (
            !next ||
            next.content !== previous.content ||
            next.topic !== previous.topic
          );
        })
        .map((entry) => entry.id);
      if (changedIds.length) {
        const { invalidateMemoryEmbedding } = await import("../services/memorySemantic");
        await Promise.all(
          changedIds.map((id) =>
            invalidateMemoryEmbedding(account || "guest", id),
          ),
        );
      }
    }
    return saved!;
  };
  changeMemoryRef.current = changeMemory;
  /** One turn. `carried` keeps an edited message's images when only their description is left. */
  const runTurn = async (prompt: string, options: Parameters<RunConversation>[1] = {}, carried: Pick<AIMessage, "attachments" | "imageDescription"> = {}): Promise<AgentExecutionResult> => {
    const workspace = latest.current;
    if (!workspace) throw new Error("Your records are still loading.");
    // Read at call time: voice mode may have just switched to its unsaved session.
    const temporary = temporaryRef.current;
    const conversationId = workspace.conversationId || crypto.randomUUID();
    // The conversation this turn belongs to, even after the user moves to another one.
    const runId = temporary ? tempId.current : conversationId;
    // A voice session isn't saved either, but unlike a private chat it may still use what Iris remembers.
    const privateChat = temporary && !voiceSession.current;
    if (controllers.current.has(runId))
      throw new Error("This chat is still answering. Stop it, or start a new chat to ask something else.");
    const runGeneration = generation.current;
    const controller = new AbortController();
    controllers.current.set(runId, controller);
    setRuns(previous => ({ ...previous, [runId]: EMPTY_RUN }));
    clearFollowUps();
    const live = () => controllers.current.get(runId) === controller;
    const signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal;
    const isCurrent = () =>
      latest.current?.userId === workspace.userId &&
      generation.current === runGeneration;
    const timestamp = () =>
      new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const images = options.images || [];
    images.forEach(rememberImage);
    const files = options.files || [];
    files.forEach(rememberFileText);
    // The turn reads the whole extracted text; saved conversations keep a capped copy.
    const user: AIMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: prompt,
      timestamp: timestamp(),
      ...(images.length ? { attachments: images.map(attachmentOf) } : carried.attachments?.length ? { attachments: carried.attachments } : {}),
      ...(!images.length && carried.imageDescription ? { imageDescription: carried.imageDescription } : {}),
      ...(files.length ? { files } : {}),
    };
    const saved: AIMessage = files.length ? { ...user, files: files.map(savedFile) } : user;
    const initial = temporary
      ? {
          ...workspace,
          chatHistory: tempLatest.current,
          conversations: [],
          conversationId: tempId.current,
        }
      : { ...workspace, conversationId };
    if (temporary) {
      tempLatest.current = [...tempLatest.current, saved];
      setTemporaryMessages(tempLatest.current);
    } else {
      const nextHistory = [...workspace.chatHistory, saved];
      publish({
        ...workspace,
        conversationId,
        chatHistory: nextHistory,
        conversations: upsertConversation(workspace.conversations, conversationId, nextHistory, new Date().toISOString()),
      });
    }
    // Only the mounted live reply subscribes to draft and step updates.
    const assistantId = crypto.randomUUID();
    let streamedText = "";
    let shownText = "";
    let replyFrame: ReturnType<typeof setTimeout> | number | undefined;
    let replyFrameIsRaf = false;
    let activityChanged = false;
    const steps = new Map<string, AgentStep>();
    const hasRaf = typeof requestAnimationFrame === "function" && typeof cancelAnimationFrame === "function";
    const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const cancelReplyFrame = () => {
      if (replyFrame === undefined) return;
      if (replyFrameIsRaf && hasRaf) cancelAnimationFrame(replyFrame as number);
      else clearTimeout(replyFrame as ReturnType<typeof setTimeout>);
      replyFrame = undefined;
    };
    // Text arrives in uneven network bursts. It is revealed at a steady pace that follows the incoming rate,
    // keeping a small buffer, so words flow evenly instead of bursting in and then stalling.
    let revealPos = 0;
    let revealAt = 0;
    let incomingRate = 0;
    let lastArrival = 0;
    let streamDone = false;
    let drained: (() => void) | undefined;
    const now = () => typeof performance !== "undefined" ? performance.now() : Date.now();
    const nextShownText = (): string => {
      if (reducedMotion || !streamedText || !streamedText.startsWith(shownText)) {
        revealPos = streamedText.length;
        return streamedText;
      }
      const time = now();
      const elapsed = revealAt ? Math.min(64, time - revealAt) / 1000 : 1 / 60;
      revealAt = time;
      revealPos = Math.max(revealPos, shownText.length);
      const backlog = streamedText.length - revealPos;
      if (backlog <= 0) return streamedText;
      // Characters per second: the incoming pace, plus whatever drains the backlog within ~0.45s
      // (faster once the stream has ended, so the finished answer never waits long).
      const rate = Math.max(45, incomingRate * 0.85 + backlog / (streamDone ? 0.22 : 0.45));
      revealPos = Math.min(streamedText.length, revealPos + rate * elapsed);
      let end = Math.floor(revealPos);
      if (end >= streamedText.length) return streamedText;
      // Whole words only: stop at the last space, unless that would hold back a very long token.
      const space = streamedText.lastIndexOf(" ", end);
      const newline = streamedText.lastIndexOf("\n", end);
      const boundary = Math.max(space, newline);
      if (boundary > shownText.length && end - boundary < 24) end = boundary;
      return end > shownText.length ? streamedText.slice(0, end) : shownText;
    };
    const queueReplyUpdate = () => {
      if (replyFrame !== undefined) return;
      const flush = () => {
        replyFrame = undefined;
        if (!isCurrent() || !live()) { drained?.(); return; }
        const previous = liveReplies.get(runId);
        const nextText = nextShownText();
        const textChanged = nextText !== (previous.draft?.content ?? "");
        shownText = nextText;
        if (textChanged || activityChanged) {
          liveReplies.update(runId, {
            ...(textChanged ? { draft: nextText ? { id: assistantId, content: nextText } : null } : {}),
            ...(activityChanged ? { activity: [...steps.values()] } : {}),
          });
          activityChanged = false;
        }
        if (shownText.length < streamedText.length && streamedText.startsWith(shownText)) {
          queueReplyUpdate();
        } else if (drained) {
          const done = drained;
          drained = undefined;
          done();
        }
      };
      if (hasRaf) {
        replyFrameIsRaf = true;
        replyFrame = requestAnimationFrame(flush);
      } else {
        replyFrameIsRaf = false;
        replyFrame = setTimeout(flush, 16);
      }
    };
    const onStep = (step: AgentStep) => {
      if (!isCurrent()) return;
      steps.set(step.id, step);
      activityChanged = true;
      queueReplyUpdate();
    };
    /** A file as it is written, shown beside the chat until the saved one takes its place. */
    const onDraft = (file: FileDraft | null) => { if (isCurrent() && live()) liveReplies.update(runId, { file }); };
    const fileSaved = (id: string) => {
      onDraft(null);
      if (currentOpenId() === runId && !voiceSession.current) openSavedFile(id);
    };
    const onText = (text: string) => {
      options.onText?.(text);
      if (!isCurrent() || text === streamedText) return;
      const time = now();
      const added = text.length - streamedText.length;
      if (added > 0 && text.startsWith(streamedText)) {
        // Smoothed arrival rate in characters per second; a long pause is not counted as slow typing.
        if (lastArrival && time - lastArrival < 1500) {
          const instant = added / Math.max(0.016, (time - lastArrival) / 1000);
          incomingRate = incomingRate ? incomingRate * 0.75 + instant * 0.25 : instant;
        }
        lastArrival = time;
      } else {
        revealPos = 0;
      }
      streamedText = text;
      queueReplyUpdate();
    };
    /** Lets the streamed text finish revealing before the saved answer replaces it (at most ~0.9s). */
    const finishReveal = (finalText: string) => new Promise<void>(resolve => {
      streamDone = true;
      if (reducedMotion || !shownText || !finalText.startsWith(shownText) || finalText.length === shownText.length) { resolve(); return; }
      streamedText = finalText;
      const timer = setTimeout(() => { drained = undefined; resolve(); }, 900);
      drained = () => { clearTimeout(timer); resolve(); };
      queueReplyUpdate();
    });
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // Strip heavy client-only metadata (`activity`, `usage`, `cardState`) so long chats fit in `/api/agent` requests.
    const leanHistory: AIMessage[] = (initial.chatHistory || []).map(
      ({ id, role, content, timestamp, files, attachments, imageDescription, rememberedIds }) => ({
        id,
        role,
        content,
        timestamp,
        ...(files?.length ? { files } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(imageDescription ? { imageDescription } : {}),
        ...(rememberedIds?.length ? { rememberedIds } : {}),
      }),
    );
    /** Something the assistant opens or switches. The app shell carries it out (after this change has been drawn). */
    let movedAt = 0;
    const moveApp = (command: AppCommand): boolean => {
      // Whoever is reading another chat by now isn't pulled away from it.
      if (signal.aborted || !isCurrent() || currentOpenId() !== runId) return false;
      if (command.do !== "used") movedAt = Date.now();
      setTimeout(() => window.dispatchEvent(new CustomEvent<AppCommandDetail>(APP_COMMAND_EVENT, { detail: { command, conversationId: runId, voice: !!voiceSession.current } })), 0);
      return true;
    };
    const viewing = options.viewing ?? screen?.();
    const { getVisionAlways, getVisionModel } = await import("../services/openrouter");
    // Hosted accounts whose key is stored on the server run the turn there; otherwise it runs here.
    const turn: RemoteTurn = {
      message: user, chatHistory: leanHistory, conversationId: initial.conversationId, model: options.model || initial.selectedModel,
      visionModel: getVisionModel(), visionAlways: getVisionAlways() || undefined, temporary: privateChat, images: images.length ? images : undefined,
      timeZone, ...(options.voice ? { voice: true } : {}), ...(viewing ? { viewing } : {}), app: true, page: true,
    };
    // Work on websites runs here, where the browser extension is; the rest may run on the server.
    // In Chrome, the extension's bridge on this page; in the desktop app, Chrome through Rust (native messaging).
    const browserEnabled = (() => { try { return typeof window !== "undefined" && localStorage.getItem("synapse.browserAgent") !== "false"; } catch { return true; } })();
    const browserAgentMod = browserEnabled ? await import("../services/browserAgent") : null;
    const bridge = browserAgentMod && browserAgentMod.browserAgentEnabled()
      ? (hasNativeApproval() ? (await import("../services/browserLink")).nativeBrowserLink() : browserAgentMod.browserBridge())
      : null;
    const browser = bridge && browserAgentMod!.needsBrowser(prompt, initial.chatHistory) && (await bridge.status()) === "ready" ? bridge : null;
    let routerRef: { denyHost: (site: string) => void } | null = null;
    /** Stops the agent on a site for good: the user's policy, and the router for the rest of this request. */
    const neverOn = async (site: string) => {
      const { loadUserPolicy, saveUserPolicy } = await import("../services/agentPolicy");
      const policy = loadUserPolicy();
      saveUserPolicy({ ...policy, deniedHosts: [...policy.deniedHosts, site] });
      routerRef?.denyHost(site);
    };
    const confirmStep = async (request: BrowserConfirmRequest, stepSignal: AbortSignal): Promise<boolean> => {
      if (hasNativeApproval()) {
        // The chat shows that the assistant is waiting; the answer comes from the native window.
        nativeConfirms.current.add(runId);
        patchRun(runId, { browserConfirm: { ...request, native: true } });
        try {
          const decision = await nativeConfirm({ label: request.label, site: request.site, ...(request.reason ? { reason: request.reason } : {}),
            ...(request.screenshot ? { screenshot: request.screenshot } : {}), ...(request.grant ? { grant: request.grant } : {}) }, stepSignal);
          if (decision === "deny_site") await neverOn(request.site);
          return decision === "allow";
        } catch (error) {
          if (stepSignal.aborted) return false;
          console.warn("Native approval window unavailable; asking in the chat instead.", error);
        } finally {
          nativeConfirms.current.delete(runId);
          patchRun(runId, run => ({ browserConfirm: run.browserConfirm?.id === request.id ? null : run.browserConfirm }));
        }
      }
      const answer = await askInChat(request, stepSignal);
      if (answer === "deny_site") await neverOn(request.site);
      return answer === true;
    };
    /** A question the assistant asks mid-task: the card waits in the chat, and the turn goes on with the answers. */
    /**
     * Answers given on a question card are the user's own words, like a message: the memory learner reads them too,
     * so an email, a LinkedIn link or a story told for one application isn't asked for again on the next.
     */
    const learnAnswers = (request: UserQuestionRequest, answers: UserAnswers) => {
      if (temporary) return;
      const lines = request.questions.flatMap(q => answers[q.id]?.trim() ? [`Asked "${q.question}", I answered: ${answers[q.id].trim()}`] : []);
      if (!lines.length) return;
      const message: AIMessage = { id: `${user.id}-answers-${request.id}`, role: "user", timestamp: timestamp(),
        content: [request.context ? `${request.context}.` : "", ...lines].filter(Boolean).join("\n") };
      learner.current?.enqueue([{ message, conversationId: initial.conversationId || "current" }]);
    };
    const askUser = (request: UserQuestionRequest, stepSignal: AbortSignal) => new Promise<UserAnswers | null>(resolve => {
      questionResolvers.current.get(runId)?.(null);
      const done = (answers: UserAnswers | null) => {
        stepSignal.removeEventListener("abort", onAbort); clearTimeout(timer);
        if (answers) learnAnswers(request, answers);
        resolve(answers);
      };
      const onAbort = () => { if (questionResolvers.current.get(runId) === done) { questionResolvers.current.delete(runId); patchRun(runId, { userQuestion: null }); } done(null); };
      const timer = setTimeout(() => { if (questionResolvers.current.get(runId) === done) answerQuestion(runId, null); }, QUESTION_WAIT_MS);
      stepSignal.addEventListener("abort", onAbort, { once: true });
      questionResolvers.current.set(runId, done);
      if (isCurrent()) patchRun(runId, { userQuestion: request }); else done(null);
    });
    const askInChat = (request: BrowserConfirmRequest, stepSignal: AbortSignal) => new Promise<BrowserAnswer>(resolve => {
      confirmResolvers.current.get(runId)?.(false);
      const done = (answer: BrowserAnswer) => { stepSignal.removeEventListener("abort", onAbort); clearTimeout(timer); resolve(answer); };
      const onAbort = () => { if (confirmResolvers.current.get(runId) === done) { confirmResolvers.current.delete(runId); patchRun(runId, { browserConfirm: null }); } done(false); };
      const timer = setTimeout(() => { if (confirmResolvers.current.get(runId) === done) answerConfirm(runId, false); }, 5 * 60_000);
      stepSignal.addEventListener("abort", onAbort, { once: true });
      confirmResolvers.current.set(runId, done);
      patchRun(runId, { browserConfirm: request });
    });
    /** Presses and types on the page the user has open. Anything risky waits on a card in this conversation. */
    const workPage = async (request: PageRequest, gate: PageGate, stepSignal: AbortSignal): Promise<PageResult> => {
      if (!isCurrent() || currentOpenId() !== runId || request.go && !moveApp(request.go)) throw new Error("The user has moved on to another chat, so their screen was left alone. Say so.");
      const { operatePage } = await import("../services/pageControl");
      return operatePage(request, gate, {
        signal: stepSignal, moved: Date.now() - movedAt < 1500,
        confirm: async (label, reason) => await askInChat({ id: crypto.randomUUID(), label, reason, site: "Synapse", tabId: -1, app: true }, stepSignal) === true,
        records: () => USER_RECORDS.map(key => latest.current?.[key]),
      });
    };
    // Every browser step passes the router: policy, rate limits, text carried between sites, audit.
    // Native Mac apps, in the desktop app, when the request is about one and the user allowed some.
    const desktopMod = hasNativeApproval() ? await import("../services/desktopAgent") : null;
    const desktop = desktopMod && desktopMod.needsDesktop(prompt, initial.chatHistory) && await desktopMod.desktopReady();
    const router = browser || desktop ? await Promise.all([
      import("../services/toolRouter"),
      import("../services/agentPolicy"),
      import("../services/agentAudit"),
    ]).then(([{ createAgentRouter }, { loadUserPolicy }, { AgentAuditLog }]) => createAgentRouter({
      policy: loadUserPolicy(), audit: new AgentAuditLog(), turnId: crypto.randomUUID(), confirm: confirmStep,
      notify: toast => {
        if (!isCurrent()) return;
        patchRun(runId, run => ({ agentToasts: [...run.agentToasts.slice(-2), toast] }));
        setTimeout(() => dismissAgentToast(toast.id), 5000);
      },
    })) : null;
    routerRef = router;
    // Saved logins (macOS app): the assistant can see which sites have one, never a password.
    const vaultMod = hasNativeApproval() ? await import("../services/vaultAgent") : null;
    const vault = !!(vaultMod && vaultMod.needsVault(prompt));
    // Python runs on this device, so a turn that may need it does too.
    const codeMod = options.externalTools || options.voice || options.liveCall ? null : await import("../services/codeTool");
    const runsCode = !!codeMod?.needsCode(prompt, initial.chatHistory, user);
    const remoteMod = !browser && !desktop && !vault && !runsCode && isServerHeldKey(initial.openRouterKey) && usesRecordStorage()
      ? await import("../services/remoteAgent")
      : null;
    const runsOnServer = async () => !!(remoteMod && (await serverFeatures()).agent
      && new Blob([JSON.stringify(turn)]).size <= remoteMod.MAX_REMOTE_TURN_BYTES);
    const runOnServer = async () => {
      let saved = 0;
      try {
        // The server reads the workspace from the database, so pending edits are saved first.
        await persistBrainState(() => latest.current!, initial.userId);
        return await remoteMod!.runRemoteTurn(turn, {
        signal,
        onText,
        onStep,
        onDraft,
        onApp: command => { moveApp(command); },
        onProgress: message => { if (isCurrent() && live()) liveReplies.update(runId, { progress: message }); options.onProgress?.(message); },
        onSaved: (records, preferences, action, entityType, title) => {
          const before = latest.current;
          if (!before || !isCurrent()) return;
          onBeforeMutation(before);
          const next = adoptServerChanges(before, records, preferences);
          if (entityType === "memory") { publish(next); return; }
          const audit = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), timeString: timestamp(), action,
            entityType: entityType as AuditLogEntry["entityType"], entityTitle: title, canUndo: true };
          publish({ ...next, auditLog: [audit, ...(next.auditLog || [])].slice(0, 100) });
          saved++;
          const file = records.find(r => r.collection === "studioFiles" && r.data);
          if (file) fileSaved(file.id);
        },
        });
      } catch (error) {
        // Same shape as a failed in-browser turn: say what happened and whether anything was saved.
        const cancelled = signal.aborted;
        const savedNote = saved ? `\n\n${saved} change${saved === 1 ? " was" : "s were"} saved before this stopped and remain saved.` : "\n\nNo changes were saved.";
        return { actionType: "query_brain", entityType: "query", headline: cancelled ? "Stopped" : "Assistant unavailable", explanation: saved ? `${saved} changes saved` : "No changes saved",
          queryAnswer: (cancelled ? "The request was stopped." : `I couldn’t finish this request: ${error instanceof Error ? error.message : "the server did not respond"}`) + savedNote,
          actions: [], citations: [], status: cancelled ? "cancelled" : "error", rememberedIds: [] } satisfies AgentExecutionResult;
      }
    };
    const googleNames = new Set<string>();
    const loadGoogleToolset = async (): Promise<ExternalToolset | undefined> => {
      if (!usesRecordStorage()) return undefined;
      const features = await serverFeatures().catch(() => null);
      if (!features?.google && !features?.connectors) return undefined;
      const meta = await apiJson<{ connected: boolean; definitions: OpenRouterTool[]; instructions: string }>(
        `/api/google?action=tools&timeZone=${encodeURIComponent(timeZone)}`,
        { signal },
      ).catch(() => null);
      if (!meta?.connected || !meta.definitions?.length) return undefined;
      meta.definitions.forEach(d => googleNames.add(d.function.name));
      return {
        definitions: meta.definitions,
        instructions: meta.instructions,
        execute: async (name, args, stepSignal) => {
          const done = await apiJson<{ output: unknown; summary?: string; link?: string; records?: SavedRecord[] }>(
            "/api/google?action=tool",
            { method: "POST", body: JSON.stringify({ tool: name, args, timeZone }), signal: stepSignal },
          );
          if (done.records?.length && latest.current && isCurrent()) publish(adoptServerChanges(latest.current, done.records));
          return done;
        },
      };
    };
    try {
      // A turn with its own chat provider (voice through Groq) uses a key held on this device, so it runs here.
      // So does a turn carrying the user's recording: it goes straight to the provider, not through a saved turn.
      // A live voice tool call runs here too: the voice session's model is waiting on its output.
      // And one that will work the page in front of the user, which only this app can do.
      const remote = !options.chatProvider && !options.audio && !options.liveCall && !needsPage(prompt, initial.chatHistory) && await runsOnServer();
      const loadHere = () => Promise.all([
        import("../services/agentDispatcher"),
        import("../services/batchChanges"),
        import("../services/brainTools"),
        options.externalTools ? undefined : import("../services/webTools"),
        options.externalTools ? undefined : loadGoogleToolset(),
        !options.externalTools && browser && router ? import("../services/browserFiles") : undefined,
        options.externalTools ? undefined : import("../services/webSearchPrefs"),
      ]).then(([{ AutonomousBrainAgent }, { applyBatch }, tools, webMod, googleTools, filesMod, searchPrefs]) => ({
        AutonomousBrainAgent, applyBatch, tools, webMod, googleTools, filesMod, webSearchAccess: searchPrefs?.webSearchAccess ?? (() => ({})),
      }));
      let local = remote ? null : await loadHere();
      signal.throwIfAborted();
      /** Runs the turn in this app. `before` is what the server already did of it, when it handed the rest over. */
      const runHere = (local: Awaited<ReturnType<typeof loadHere>>, before?: AgentExecutionResult) => local.AutonomousBrainAgent.execute(
        prompt,
        before ? { ...initial, ...latest.current!, chatHistory: initial.chatHistory, conversationId: initial.conversationId, openRouterKey: initial.openRouterKey, selectedModel: initial.selectedModel } : initial,
        initial.openRouterKey,
        options.model || initial.selectedModel,
        {
          ...options,
          ...(options.voice ? {
            channelNote: [options.channelNote, options.chatProvider?.lean ? VOICE_LEAN_CHANNEL_NOTE : IRIS_VOICE_CHANNEL_NOTE].filter(Boolean).join("\n\n"),
            excludeTools: [...(options.excludeTools || []), ...VOICE_EXCLUDED_TOOLS],
          } : {}),
          signal,
          viewing,
          app: moveApp,
          page: workPage,
          ...(before ? { channelNote: [options.channelNote, options.voice ? IRIS_VOICE_CHANNEL_NOTE : "", doneSoFar(before)].filter(Boolean).join("\n\n") } : {}),
          temporary: privateChat,
          currentMessage: user,
          persistImage: async (attachmentNumber) => {
            const recent = (latest.current?.chatHistory || []).filter(m => m.role === "user" && m.attachments?.length).slice(-1)[0]?.attachments;
            const currentPick = options.images?.[attachmentNumber - 1];
            const histPick = !options.images?.length ? recent?.[attachmentNumber - 1] : undefined;
            const dataUrl = currentPick?.dataUrl || (histPick ? sessionImage(histPick.id) : undefined);
            if (!dataUrl) throw new Error(`Attached image #${attachmentNumber} is not available here. Attach the image again.`);
            const blob = await (await fetch(dataUrl)).blob();
            return storeNoteImage(blob);
          },
          getState: () => (isCurrent() ? latest.current! : initial),
          // Search goes through the AI provider. Links are read by the app's server, since browsers can't
          // read most other sites; without a server (desktop builds) this browser tries them directly.
          externalTools: options.externalTools ?? local.webMod!.combineToolsets(
            local.webMod!.webToolset({ fetch: (...args) => fetch(...args), manualRedirects: false, relay: readUrlOnServer, ...local.webSearchAccess() }, initial.openRouterKey, initial.selectedModel),
            browser && router && browserAgentMod && local.filesMod ? router.wrap(browserAgentMod.browserToolset(browser, { confirm: router.confirm, files: local.filesMod.browserFiles(() => latest.current, () => user) })) : undefined,
            desktop && router && desktopMod ? router.wrap(desktopMod.desktopToolset()) : undefined,
            vault && vaultMod ? vaultMod.vaultToolset() : undefined,
            codeMod?.codeToolset({ state: () => latest.current || initial, messages: () => [...initial.chatHistory, user] },
              message => { if (isCurrent() && live()) liveReplies.update(runId, { progress: message }); }, storeNoteImage),
            local.googleTools),
          ...(browser || desktop ? { budget: BROWSER_BUDGET } : {}),
          // Turns that run here can ask the user live; Telegram and server turns ask in the reply instead.
          ask: options.ask ?? askUser,
          getMemory: () =>
            isCurrent()
              ? latest.current?.agentMemory
              : { ...normalizeAgentMemory(undefined), enabled: false },
          commitMemory: async (change) => {
            signal.throwIfAborted();
            if (!isCurrent()) throw new Error("Account changed.");
            const memory = await changeMemory(change, true);
            return memory;
          },
          onText,
          onStep,
          onDraft,
          onProgress: (message) => {
            if (isCurrent() && live()) liveReplies.update(runId, { progress: message });
            options.onProgress?.(message);
          },
          // Connected Google approvals go through the server action log; local record writes stay on the client.
          propose: async (change) => {
            if (!change.mutation && !change.mutations && googleNames.has(change.tool) && usesRecordStorage()) {
              return await apiJson<ApprovalRequest>("/api/google?action=propose", {
                method: "POST",
                body: JSON.stringify({
                  tool: change.tool,
                  args: change.args,
                  timeZone,
                  conversationId: initial.conversationId,
                  messageId: user.id,
                  reason: change.reason,
                  summary: change.summary,
                  details: change.details,
                }),
                signal,
              });
            }
            return { id: crypto.randomUUID(), tool: change.tool, summary: change.summary, details: change.details,
              reason: change.reason, status: "pending", remote: false, mutation: change.mutations ?? change.mutation };
          },
          // A batch is one write: every change lands or none does, with one undo point.
          commitBatch: async (mutations) => {
            signal.throwIfAborted();
            const before = latest.current;
            if (!before || !isCurrent()) throw new Error("Account changed; action stopped.");
            const audits = mutations.map(mutation => ({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), timeString: timestamp(),
              action: mutation.action, entityType: mutation.type, entityTitle: local.tools.recordTitle(mutation.record, "Note"), canUndo: true })).reverse(); // Newest first.
            const apply = (base: BrainState) => {
              const next = local.applyBatch(base, mutations);
              return { ...next, auditLog: [...audits, ...(base.auditLog || [])].slice(0, 100) };
            };
            await persistBrainState(
              () => {
                const current = latest.current;
                if (!current || !isCurrent()) throw new Error("Account changed; action stopped.");
                return apply(current);
              },
              initial.userId,
              saved => {
                if (!isCurrent()) return;
                onBeforeMutation(before);
                // Keep anything edited while saving; if that edit touched these records, show what was saved.
                let shown = saved;
                try { shown = apply(latest.current!); } catch { /* Saved state is still correct. */ }
                publish(shown);
                const file = mutations.find(m => m.type === "file" && !m.remove);
                if (file) fileSaved(file.record.id);
              },
            );
          },
          commit: async (mutation) => {
            signal.throwIfAborted();
            const before = latest.current;
            if (!before || !isCurrent())
              throw new Error("Account changed; action stopped.");
            const audit = {
              id: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              timeString: timestamp(),
              action: mutation.action,
              entityType: mutation.type,
              entityTitle:
                local.tools.recordTitle(mutation.record, "Note"),
              canUndo: true,
            };
            await persistBrainState(
              () => {
                const current = latest.current;
                if (!current || !isCurrent())
                  throw new Error("Account changed; action stopped.");
                if (mutation.expected) {
                  const record = local.tools.mutationRecords(current, mutation.type).find(
                    (r) => r.id === mutation.record.id,
                  );
                  if (
                    JSON.stringify(record) !== JSON.stringify(mutation.expected)
                  )
                    throw new Error(
                      "This record changed during the conversation. Start a new turn to review its current state.",
                    );
                }
                return {
                  ...local.tools.applyMutation(current, mutation),
                  auditLog: [audit, ...(current.auditLog || [])].slice(0, 100),
                };
              },
              initial.userId,
              (saved) => {
                if (!isCurrent()) return;
                onBeforeMutation(before);
                let shown = saved;
                try {
                  shown = {
                    ...local.tools.applyMutation(latest.current!, mutation),
                    auditLog: [
                      audit,
                      ...(latest.current!.auditLog || []),
                    ].slice(0, 100),
                  };
                } catch { /* Saved state is still correct. */ }
                publish(shown);
                if (mutation.type === "file" && !mutation.remove) fileSaved(mutation.record.id);
              },
            );
          },
        },
      );
      let result = local ? await runHere(local) : await runOnServer();
      if (result.handOff && isCurrent()) {
        // The page is here, not on the server: go on from what it did.
        signal.throwIfAborted();
        local = await loadHere();
        result = joinTurns(result, await runHere(local, result));
      }
      if (isCurrent() && live() && result.status !== "cancelled") await finishReveal(result.queryAnswer);
      const [recordTitle, actionPolicyMod] = await Promise.all([
        local?.tools.recordTitle ?? (isCurrent() && result.actions.length
          ? import("../services/brainTools").then(tools => tools.recordTitle).catch(() => undefined)
          : undefined),
        isCurrent() && result.actions?.length
          ? import("../services/actionPolicy")
          : undefined,
      ]);
      if (isCurrent()) {
        const assistant: AIMessage = {
          id: assistantId,
          role: "assistant",
          content: result.queryAnswer,
          timestamp: timestamp(),
          sources: result.citations.map(({ id, type, title, offset, url }) => ({
            id,
            type,
            title,
            offset,
            ...(url ? { url } : {}),
          })),
          ...(result.usage ? { usage: result.usage } : {}),
          rememberedIds: result.rememberedIds,
          memoryNotice: result.memoryNotice,
          ...(result.approvals?.length ? { approvals: result.approvals } : {}),
          ...(result.actions?.length ? {
            actions: result.actions.map(m => {
              const { summary, details } = actionPolicyMod!.describeMutation(m.action, m);
              const title = recordTitle?.(m.record, "Untitled") ?? "Untitled";
              return {
                action: m.action,
                type: m.type,
                id: m.record.id,
                title,
                summary,
                details,
                remove: !!m.remove,
              };
            }),
          } : {}),
          ...(result.external?.length ? { external: result.external } : {}),
          ...(result.activity?.length ? { activity: result.activity } : {}),
        };
        // Keep the vision model's reading of the images with the message so follow-ups work after reload.
        const withDescription = (messages: AIMessage[]) => result.imageDescription
          ? messages.map(m => m.id === user.id ? { ...m, imageDescription: result.imageDescription!.slice(0, 12000) } : m)
          : messages;
        if (temporary) {
          // A temporary chat that was closed is gone, and so is its answer.
          if (tempId.current === runId) {
            tempLatest.current = [...withDescription(tempLatest.current), assistant];
            setTemporaryMessages(tempLatest.current);
          }
        } else
          // The answer goes to its own conversation, which may no longer be the one on screen.
          publish(withMessages(latest.current!, runId, messages => [...withDescription(messages), assistant]));
        // Temporary chats are never read. Everything else joins the background queue, which batches it.
        if (!temporary && (result.status === "complete" || result.status === "partial"))
          learner.current?.enqueue([{ message: saved, reply: result.queryAnswer, conversationId: initial.conversationId || "current" }]);
        // Name the conversation from what was actually said, the way other chat apps do. A greeting gets a
        // provisional name that is rewritten once a real topic comes up, for the first few exchanges.
        if (!temporary && (result.status === "complete" || result.status === "partial") && initial.openRouterKey?.trim()) {
          const named = latest.current?.conversations?.find(t => t.id === runId);
          const exchanges = (named?.messages || []).flatMap((m, i, all) => m.role === "user"
            ? [{ question: m.content, answer: all.slice(i + 1).find(n => n.role === "assistant")?.content || "" }] : []);
          if (named && !named.aiTitleFinal && exchanges.length && exchanges.length <= 4)
            void import("../services/chatSuggestions")
              .then(({ generateChatTitle }) => generateChatTitle(initial, exchanges, AbortSignal.timeout(15_000)))
              .catch(() => null)
              .then(name => {
                const current = latest.current;
                if (!name || !current || !isCurrent()) return;
                const thread = current.conversations?.find(t => t.id === runId);
                if (!thread || thread.aiTitleFinal) return;
                const renamed = { ...thread, title: name.title, aiTitle: name.title, aiTitleFinal: name.final };
                publish({ ...current, conversations: current.conversations!.map(t => t === thread ? renamed : t) });
              });
        }
        // Anything waiting on approval already has its next step on screen.
        if (!options.liveCall && currentOpenId() === runId && (result.status === "complete" || result.status === "partial") && !result.approvals?.length && initial.openRouterKey?.trim()) {
          const request = new AbortController();
          followUpRequest.current = request;
          setFollowUps({ messageId: assistantId, items: [], loading: true });
          const changes = result.actions.map(m => `${m.action}: ${recordTitle?.(m.record, "note") ?? "note"}`);
          const earlierQuestions = initial.chatHistory.filter(m => m.role === "user").map(m => m.content);
          void import("../services/chatSuggestions")
            .then(({ generateFollowUps }) => generateFollowUps(initial, { question: prompt, answer: result.queryAnswer, earlierQuestions, changes }, AbortSignal.any([request.signal, AbortSignal.timeout(15_000)])))
            .catch(() => [] as string[])
            .then(items => { if (followUpRequest.current === request) setFollowUps({ messageId: assistantId, items, loading: false }); });
        }
      }
      return result;
    } finally {
      cancelReplyFrame();
      if (live()) {
        controllers.current.delete(runId);
        confirmResolvers.current.delete(runId);
        questionResolvers.current.delete(runId);
        nativeConfirms.current.delete(runId);
        liveReplies.remove(runId);
        setRuns(previous => { const { [runId]: _, ...rest } = previous; return rest; });
      }
    }
  };
  const run: RunConversation = (prompt, options) => runTurn(prompt, options);
  const resubmit = async (messageId: string, prompt?: string, { branch = false }: { branch?: boolean } = {}) => {
    const current = latest.current;
    if (!current || controllers.current.has(currentOpenId())) return undefined;
    const history = temporary ? tempLatest.current : current.chatHistory;
    let index = history.findIndex(m => m.id === messageId);
    while (index >= 0 && history[index].role !== "user") index--;
    if (index < 0) return undefined;
    const original = history[index], kept = history.slice(0, index);
    const text = prompt ?? original.content;
    // Images still held this session are looked at again; otherwise the earlier reading of them is kept.
    const images = (original.attachments || []).flatMap((a): PreparedImage[] => { const dataUrl = sessionImage(a.id); return dataUrl ? [{ ...a, dataUrl }] : []; });
    const allImages = !!original.attachments?.length && images.length === original.attachments.length;
    const files = original.files?.map(f => ({ ...f, text: sessionFileText(f.id) || f.text }));
    clearFollowUps();
    if (temporary) { tempLatest.current = kept; setTemporaryMessages(kept); }
    else if (branch) publish({ ...current, conversations: archiveCurrent(current), conversationId: crypto.randomUUID(), chatHistory: kept });
    else publish({ ...current, chatHistory: kept });
    return runTurn(text, { ...(allImages ? { images } : {}), ...(files?.length ? { files } : {}) },
      allImages ? {} : { attachments: original.attachments, imageDescription: original.imageDescription });
  };
  /** Opens another conversation. Replies in progress carry on and land in their own conversation. */
  const switchConversation = useCallback((id?: string): string | undefined => {
    // A temporary chat is never saved, so it can only be left once it has finished.
    if (!latest.current || (temporaryRef.current && controllers.current.has(tempId.current))) return;
    clearFollowUps();
    if (temporaryRef.current && !id) {
      tempId.current = crypto.randomUUID();
      tempLatest.current = [];
      setTemporaryMessages([]);
      return tempId.current;
    }
    setTemporaryState(false);
    setTemporaryMessages([]);
    const current = latest.current,
      thread = id ? current.conversations?.find((t) => t.id === id) : undefined;
    if (id && !thread) return;
    const conversationId = thread?.id || crypto.randomUUID();
    publish({
      ...current,
      conversations: archiveCurrent(current),
      conversationId,
      chatHistory: thread?.messages || [],
    });
    return conversationId;
  }, []);
  const beginVoiceSession = useCallback(() => {
    if (voiceSession.current) return;
    voiceSession.current = { wasTemporary: temporaryRef.current, id: tempId.current, messages: tempLatest.current };
    clearFollowUps();
    tempId.current = crypto.randomUUID();
    tempLatest.current = [];
    temporaryRef.current = true;
    setTemporaryMessages([]);
    setTemporaryState(true);
  }, []);
  const endVoiceSession = useCallback(() => {
    const before = voiceSession.current;
    if (!before) return;
    voiceSession.current = null;
    // The voice session is gone, so a reply still running for it has nowhere to land.
    if (controllers.current.has(tempId.current)) stopRun(tempId.current);
    clearFollowUps();
    tempId.current = before.id;
    tempLatest.current = before.messages;
    temporaryRef.current = before.wasTemporary;
    setTemporaryMessages(before.messages);
    setTemporaryState(before.wasTemporary);
  }, []);
  const setTemporary = useCallback((value: boolean) => {
    if (controllers.current.has(tempId.current)) return;
    clearFollowUps();
    tempId.current = crypto.randomUUID();
    tempLatest.current = [];
    setTemporaryMessages([]);
    setTemporaryState(value);
  }, []);
  /** Updates one approval request on the message that carries it, wherever that conversation is shown. */
  const setApproval = (messageId: string, approvalId: string, patch: Partial<ApprovalRequest>) => {
    const update = (messages: AIMessage[]) => messages.map(m => m.id !== messageId ? m : { ...m, approvals: m.approvals?.map(a => a.id === approvalId ? { ...a, ...patch } : a) });
    if (tempLatest.current.some(m => m.id === messageId)) { tempLatest.current = update(tempLatest.current); setTemporaryMessages(tempLatest.current); return; }
    const current = latest.current;
    if (current) publish(withOpenMessages(current, update));
  };
  /**
   * Applies or rejects a change the assistant proposed. Hosted requests are decided and run on the server,
   * which re-checks the exact payload; local ones re-check that the record has not changed since.
   */
  const decideApproval = async (messageId: string, approvalId: string, decision: "approve" | "reject") => {
    const findApproval = (state: BrainState | null) => [...tempLatest.current, ...(state?.chatHistory || [])]
      .find(message => message.id === messageId)?.approvals?.find(item => item.id === approvalId);
    let current = latest.current;
    const approval = findApproval(current);
    if (!current || !approval || approval.status !== "pending") return;
    if (approval.remote) {
      try {
        const result = await apiJson<{ status: "rejected" | "executed" | "failed"; error?: string; records?: SavedRecord[]; preferences?: Record<string, unknown>; action?: string; entityType?: string; title?: string }>(
          "/api/actions", { method: "POST", body: JSON.stringify({ id: approval.id, decision, payloadHash: approval.payloadHash }) });
        if (result.status === "executed" && latest.current) {
          onBeforeMutation(latest.current);
          const next = adoptServerChanges(latest.current, result.records || [], result.preferences);
          const audit = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), timeString: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            action: result.action || approval.tool, entityType: (result.entityType || "task") as AuditLogEntry["entityType"], entityTitle: result.title || approval.summary, canUndo: true };
          publish({ ...next, auditLog: [audit, ...(next.auditLog || [])].slice(0, 100) });
        }
        setApproval(messageId, approvalId, { status: result.status, ...(result.error ? { error: result.error } : {}) });
      } catch (error) {
        setApproval(messageId, approvalId, { status: "expired", error: error instanceof Error ? error.message : "This request is no longer available." });
      }
      return;
    }
    if (decision === "reject") { setApproval(messageId, approvalId, { status: "rejected" }); return; }
    const accountGeneration = generation.current;
    const [{ applyMutation, mutationRecords, recordTitle }, { applyBatch }] = await Promise.all([
      import("../services/brainTools"), import("../services/batchChanges"),
    ]);
    current = latest.current;
    if (!current || accountGeneration !== generation.current || findApproval(current)?.status !== "pending") return;
    if (Array.isArray(approval.mutation)) {
      // A batch: every change is re-checked against the state the ones before it leave, then applied together.
      const mutations = approval.mutation as Mutation[];
      let next: BrainState;
      try { next = applyBatch(current, mutations); } catch (error) {
        setApproval(messageId, approvalId, { status: "failed", error: error instanceof Error ? error.message : "These changes could not be applied." });
        return;
      }
      onBeforeMutation(current);
      const audits = mutations.map(mutation => ({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), timeString: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        action: mutation.action, entityType: mutation.type, entityTitle: recordTitle(mutation.record, "Note"), canUndo: true })).reverse();
      publish({ ...next, auditLog: [...audits, ...(current.auditLog || [])].slice(0, 100) });
      setApproval(messageId, approvalId, { status: "executed", mutation: undefined });
      return;
    }
    const mutation = approval.mutation as Mutation | undefined;
    const target = mutation && mutationRecords(current, mutation.type).find(r => r.id === mutation.record.id);
    if (!mutation || JSON.stringify(target ?? null) !== JSON.stringify(mutation.expected ?? null)) {
      setApproval(messageId, approvalId, { status: "failed", error: "The record changed after this was proposed, so it was not applied. Ask again to work from its current version." });
      return;
    }
    onBeforeMutation(current);
    const audit = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), timeString: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      action: mutation.action, entityType: mutation.type, entityTitle: recordTitle(mutation.record, "Note"), canUndo: true };
    publish({ ...applyMutation(current, mutation), auditLog: [audit, ...(current.auditLog || [])].slice(0, 100) });
    setApproval(messageId, approvalId, { status: "executed", mutation: undefined });
  };
  const withCardState = (messages: AIMessage[], messageId: string, block: number, change: (card: IrisCardState) => IrisCardState) =>
    messages.map(m => m.id !== messageId ? m : { ...m, cardState: { ...m.cardState, [block]: change(m.cardState?.[block] || {}) } });
  const setCardState = useCallback((messageId: string, block: number, next: IrisCardState) => {
    if (tempLatest.current.some(m => m.id === messageId)) { tempLatest.current = withCardState(tempLatest.current, messageId, block, () => next); setTemporaryMessages(tempLatest.current); return; }
    const current = latest.current;
    if (current) publish(withOpenMessages(current, messages => withCardState(messages, messageId, block, () => next)));
  }, []);
  const setMessageFeedback = useCallback((messageId: string, feedback: "like" | "dislike" | undefined) => {
    const update = (messages: AIMessage[]) => messages.map(m => m.id !== messageId ? m : feedback ? { ...m, feedback } : (({ feedback: _old, ...rest }) => rest)(m));
    if (tempLatest.current.some(m => m.id === messageId)) { tempLatest.current = update(tempLatest.current); setTemporaryMessages(tempLatest.current); return; }
    const current = latest.current;
    if (current) publish(withOpenMessages(current, update));
  }, []);
  /** Saves changes made from a card as the user's own edits, with one undo point and an audit entry each. */
  const commitFromCard = async ({ applyMutation, recordTitle }: typeof import("../services/brainTools"), mutations: Mutation[], extra: (state: BrainState) => BrainState = s => s) => {
    const current = latest.current;
    if (!current) throw new Error("Workspace is loading.");
    const apply = (base: BrainState): BrainState => {
      const next = extra(mutations.reduce(applyMutation, base));
      const audits = mutations.map(mutation => ({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), timeString: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        action: mutation.action, entityType: mutation.type, entityTitle: recordTitle(mutation.record, "Task"), canUndo: true }));
      return { ...next, auditLog: [...audits, ...(next.auditLog || [])].slice(0, 100) };
    };
    await persistBrainState(() => apply(latest.current!), current.userId, (saved) => {
      const before = latest.current;
      if (!before) return;
      onBeforeMutation(before);
      let shown = saved;
      try { shown = apply(before); } catch { /* Saved state is still correct. */ }
      publish(shown);
    });
  };
  const addCardTasks = async (messageId: string, block: number, spec: Extract<IrisUiSpec, { type: "checklist" }>, indexes: number[], path?: string) => {
    const accountGeneration = generation.current;
    const [tools, { prepareChecklistTasks }] = await Promise.all([
      import("../services/brainTools"), import("../services/irisCards"),
    ]);
    const current = latest.current;
    if (!current || accountGeneration !== generation.current) throw new Error("Workspace changed. Try again.");
    const message = [...tempLatest.current, ...current.chatHistory].find(m => m.id === messageId);
    const saved = message?.cardState?.[block], already = (path ? saved?.nested?.[path] : saved)?.added || {};
    const { mutations, added } = prepareChecklistTasks(current, spec, indexes.filter(index => already[index] === undefined));
    if (!mutations.length) return;
    const tick = (card: IrisCardState): IrisCardState => ({ ...card, added: { ...card.added, ...added } });
    const mark = (card: IrisCardState): IrisCardState => path ? { ...card, nested: { ...card.nested, [path]: tick(card.nested?.[path] || {}) } } : tick(card);
    await commitFromCard(tools, mutations, next => withOpenMessages(next, messages => withCardState(messages, messageId, block, mark)));
    if (tempLatest.current.some(m => m.id === messageId)) { tempLatest.current = withCardState(tempLatest.current, messageId, block, mark); setTemporaryMessages(tempLatest.current); }
  };
  const changeFromCard = async (changes: CardChange[]) => {
    const accountGeneration = generation.current;
    const [tools, { prepareCardChanges }] = await Promise.all([
      import("../services/brainTools"), import("../services/irisCards"),
    ]);
    const current = latest.current;
    if (!current || accountGeneration !== generation.current) throw new Error("Workspace changed. Try again.");
    await commitFromCard(tools, prepareCardChanges(current, changes));
  };
  const openId = temporary ? tempId.current : state?.conversationId || "";
  const openRun = openId ? runs[openId] : undefined;
  const runningIds = useMemo(() => Object.keys(runs), [runs]);
  const stop = useCallback(() => stopRun(currentOpenId()), []);
  const answerBrowserConfirm = useCallback((answer: BrowserAnswer) => answerConfirm(currentOpenId(), answer), []);
  const answerUserQuestion = useCallback((answers: UserAnswers | null) => answerQuestion(currentOpenId(), answers), []);
  const startNew = useCallback(() => switchConversation(), [switchConversation]);
  const resume = useCallback((id: string) => { switchConversation(id); }, [switchConversation]);
  return {
    run,
    resubmit,
    decideApproval,
    addCardTasks,
    setCardState,
    setMessageFeedback,
    changeFromCard,
    busy: !!openRun,
    runningIds,
    openId,
    liveReplies,
    followUps,
    stop,
    browserConfirm: openRun?.browserConfirm || null,
    answerBrowserConfirm,
    userQuestion: openRun?.userQuestion || null,
    answerUserQuestion,
    agentToasts: openRun?.agentToasts || [],
    dismissAgentToast,
    startNew,
    resume,
    temporary,
    setTemporary,
    beginVoiceSession,
    endVoiceSession,
    messages: temporary ? temporaryMessages : state?.chatHistory,
    changeMemory,
    memoryStatus,
  };
}
