import { DialogBackdrop } from "./workspace/DialogBackdrop";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { Task, JournalEntry, KnowledgeItem, Habit, BrainState } from "../types";
import { normalizeTask } from "../utils/taskState";
import { autoClassifyWithAI } from "../services/openrouter";
import { getLocalDateString } from "../utils/habitStreaks";
import { parseWhen } from "../utils/whenText";
import { dayLabel, remindLabel } from "../utils/nudges";
import { formatTime } from "../utils/events";
import { readFile, readLink } from "../services/capture";
import { ACCEPTED_CHAT_FILES } from "../utils/chatFiles";
import { captureNote, linkIn, noteFromSource, type Captured } from "../utils/captureText";
import { navigateToRecord } from "../utils/recordNavigation";
import "../capture.css";
import {
  PenLine,
  Mic,
  MicOff,
  CheckCircle2,
  BookOpen,
  FileText,
  Flame,
  ArrowRight,
  X,
  Calendar,
  Zap,
  Paperclip,
  Loader2,
} from "lucide-react";

interface UniversalQuickCaptureProps {
  isOpen: boolean;
  onClose: () => void;
  brainState: BrainState;
  onAddTask: (task: Task) => void;
  onAddJournal: (entry: JournalEntry) => void;
  onAddKnowledge: (item: KnowledgeItem) => void;
  onAddHabit: (habit: Habit) => void;
  openRouterKey: string;
}

type ClassifiedType = "task" | "knowledge" | "journal" | "habit";

export const UniversalQuickCapture: React.FC<UniversalQuickCaptureProps> = ({
  isOpen,
  onClose,
  brainState,
  onAddTask,
  onAddJournal,
  onAddKnowledge,
  onAddHabit,
  openRouterKey,
}) => {
  const [input, setInput] = useState("");
  const [activeType, setActiveType] = useState<ClassifiedType>("task");
  const [isManualOverride, setIsManualOverride] = useState(false);
  const [confidence, setConfidence] = useState<number>(85);

  // Field attributes for fast tuning
  const [priority, setPriority] = useState<"urgent" | "high" | "medium" | "low">("medium");
  // The date, time and reminder are read from the words, until the user (or AI Refine) picks a date.
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const when = useMemo(() => parseWhen(input), [input]);
  const dueDate = pickedDate ?? when.dueDate ?? "";
  // Picking another day moves the time and the reminder to it.
  const dueTime = dueDate ? when.dueTime : undefined, remindAt = when.remindAt && dueDate ? `${dueDate}${when.remindAt.slice(10)}` : undefined;
  const [section, setSection] = useState<string>("Academic");
  const [mood, setMood] = useState<"ecstatic" | "great" | "neutral" | "tired" | "stressed">("great");
  const [frequency, setFrequency] = useState<"daily" | "weekdays" | "weekends">("daily");

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const recognitionRef = useRef<any>(null);

  // AI Classification loading state
  const [isAiClassifying, setIsAiClassifying] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Links and files: what they say is read and saved, not just their address.
  const [files, setFiles] = useState<File[]>([]);
  const [readPage, setReadPage] = useState(true);
  const [reading, setReading] = useState<string | null>(null);
  const [readError, setReadError] = useState<{ message: string; canKeepLink: boolean } | null>(null);
  const [saved, setSaved] = useState<{ id: string; title: string; detail: string }[]>([]);
  const [duplicate, setDuplicate] = useState<KnowledgeItem | null>(null);
  const [dragging, setDragging] = useState(false);
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const link = linkIn(input);
  const capturing = files.length > 0 || (activeType === "knowledge" && !!link && readPage);
  useEffect(() => () => request.current?.abort(), []);

  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Auto-focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
      setSection(brainState.sections[0] || "Academic");
    } else {
      // Reset state
      setInput("");
      setIsManualOverride(false);
      setPickedDate(null);
      setPriority("medium");
      if (isRecording) {
        stopVoiceRecognition();
      }
    }
  }, [isOpen, brainState.sections]);

  // Real-time heuristic classifier
  useEffect(() => {
    if (!input.trim() || isManualOverride) return;

    const lower = input.toLowerCase();
    const hasUrl = /https?:\/\//i.test(input);
    const hasHabitWords = /\b(daily|every day|streak|habit|routine|drink water|workout daily|meditate daily|pages a day)\b/i.test(lower);
    const hasJournalWords = /\b(felt|feeling|today was|grateful|mood|tired|stressed|proud|wins|reflection|anxious|overwhelmed)\b/i.test(lower);
    const reminding = /^\s*(please\s+)?(remind me|reminder|don'?t (let me )?forget)\b/i.test(input);
    const hasTaskWords = /\b(todo|finish|submit|due|call|email|send|buy|review|prepare|schedule|assignment|lab|homework|asap|urgent)\b/i.test(lower);

    let detected: ClassifiedType = "task";
    let conf = 75;

    if (reminding) {
      conf = 96;
    } else if (hasUrl) {
      detected = "knowledge";
      conf = 95;
    } else if (hasHabitWords) {
      detected = "habit";
      conf = 90;
    } else if (hasJournalWords) {
      detected = "journal";
      conf = 88;
    } else if (hasTaskWords) {
      detected = "task";
      conf = 92;
    }

    setActiveType(detected);
    setConfidence(conf);

    // Auto-extract priority hints
    if (/\b(urgent|asap|critical|emergency)\b/i.test(lower)) {
      setPriority("urgent");
    } else if (/\b(high priority|important)\b/i.test(lower)) {
      setPriority("high");
    }
  }, [input, isManualOverride]);

  // Setup Web Speech Recognition
  const startVoiceRecognition = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert("Speech recognition is not supported in this browser/environment.");
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";

      recognition.onstart = () => {
        setIsRecording(true);
      };

      recognition.onresult = (event: any) => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          transcript += event.results[i][0].transcript;
        }
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript.trim()}` : transcript.trim()));
        }
      };

      recognition.onerror = (event: any) => {
        console.error("Speech recognition error:", event.error);
        setIsRecording(false);
      };

      recognition.onend = () => {
        setIsRecording(false);
      };

      recognition.start();
      recognitionRef.current = recognition;
    } catch (e) {
      console.error("Failed to start voice recognition:", e);
      setIsRecording(false);
    }
  };

  const stopVoiceRecognition = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }
    setIsRecording(false);
  };

  const toggleVoice = () => {
    if (isRecording) {
      stopVoiceRecognition();
    } else {
      startVoiceRecognition();
    }
  };

  // Optional AI Auto-Refine
  const handleAiRefine = async () => {
    if (!input.trim()) return;
    if (!openRouterKey) {
      alert("Please add an OpenRouter API key in Settings to use Neural Auto-Classification.");
      return;
    }

    setIsAiClassifying(true);
    try {
      const result = await autoClassifyWithAI(input, openRouterKey);
      if (result) {
        setActiveType(result.type);
        setIsManualOverride(true);
        if (result.priority) setPriority(result.priority);
        if (result.dueDate) setPickedDate(result.dueDate);
        if (result.section) setSection(result.section);
        if (result.mood) setMood(result.mood);
        if (result.frequency) setFrequency(result.frequency);
        if (result.title) setInput(result.title);
      }
    } catch (err) {
      console.error("AI refine error:", err);
    } finally {
      setIsAiClassifying(false);
    }
  };

  const folderFor = () => brainState.noteFolders?.find((f) => f.name.toLowerCase() === section.toLowerCase())?.id || null;
  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    setFiles((prev) => [...prev, ...Array.from(list)].slice(0, 5));
    setActiveType("knowledge"); setIsManualOverride(true); setReadError(null);
  };
  /** Reads the link or files and saves each as a note. Nothing is saved for one that can't be read. */
  const saveCaptured = async (again = false) => {
    if (reading) return;
    const comment = link && !files.length ? link.comment : input.trim();
    if (!files.length && link && !again) {
      const existing = noteFromSource(brainState.knowledgeItems, link.url);
      if (existing) { setDuplicate(existing); return; }
    }
    const controller = request.current = new AbortController();
    setReadError(null); setDuplicate(null); setReading(files.length ? `Reading ${files[0].name}…` : "Reading the page…");
    const progress = (message: string) => { if (!controller.signal.aborted) setReading(message); };
    const keep = (captured: Captured) => {
      const note = captureNote(captured, { id: `note-${crypto.randomUUID()}`, comment, folderId: folderFor(), domain: section });
      onAddKnowledge(note);
      const words = captured.text.split(/\s+/).filter(Boolean).length;
      setSaved((prev) => [...prev, { id: note.id, title: note.title || note.subject,
        detail: note.source?.truncated ? "It's very long, so only the first part was saved" : words < 60 ? `Only ${words} words could be read from it` : `${words.toLocaleString()} words saved` }]);
    };
    let left = files;
    try {
      if (!files.length) { const page = await readLink(link!.url, controller.signal, progress, openRouterKey); if (!controller.signal.aborted) keep(page); }
      for (const file of files) {
        progress(`Reading ${file.name}…`);
        const read = await readFile(file, progress, { apiKey: openRouterKey, signal: controller.signal });
        if (controller.signal.aborted) return;
        keep(read);
        left = left.filter((f) => f !== file);
      }
      if (!controller.signal.aborted) { setInput(""); setFiles([]); }
    } catch (error) {
      if (controller.signal.aborted) return;
      setFiles(left);
      setReadError({ message: error instanceof Error ? error.message : "It couldn't be read.", canKeepLink: !files.length });
    } finally { if (request.current === controller) setReading(null); }
  };

  // Instant Save Handler
  const handleSave = async (linkOnly = false) => {
    if (reading) return;
    if (capturing && !linkOnly) return saveCaptured();
    if (!input.trim()) return;

    const rawText = input.trim();
    const todayStr = getLocalDateString(new Date());

    if (activeType === "task") {
      const newTask: Task = normalizeTask({
        id: `task-${Date.now()}`,
        title: when.title || rawText,
        dueDate: dueDate || todayStr,
        dueTime,
        remindAt,
        priority: priority,
        section: section || brainState.sections[0] || "Academic",
        status: "not_started",
        tags: ["quick-capture"],
      });
      onAddTask(newTask);
      // Index immediately into Semantic Memory Vault
      setToastMessage(remindAt ? `Reminder set for ${remindLabel(remindAt).replace(/^To/, "to")}` : `Captured Task: "${newTask.title.slice(0, 30)}${newTask.title.length > 30 ? "…" : ""}"`);
    } else if (activeType === "journal") {
      const newEntry: JournalEntry = {
        id: `journal-${Date.now()}`,
        // A day named in the entry is what it is about, not when it was written.
        date: pickedDate || todayStr,
        title: rawText.slice(0, 45) + (rawText.length > 45 ? "..." : ""),
        content: rawText,
        mood: mood,
        wins: [],
        challenges: [],
        tags: ["quick-capture"],
      };
      onAddJournal(newEntry);
      setToastMessage(`Captured Journal Reflection`);
    } else if (activeType === "knowledge") {
      const isUrl = /https?:\/\//i.test(rawText);
      const title = isUrl
        ? rawText.replace(/^https?:\/\/(www\.)?/, "").split("/")[0]
        : rawText.split("\n")[0].slice(0, 60);

      // Smart match folder from section
      const matchingFolder = brainState.noteFolders?.find(
        (f) => f.name.toLowerCase() === section.toLowerCase()
      );

      const newKnowledge: KnowledgeItem = isUrl && link ? captureNote({ title, text: "", kind: "web", url: link.url }, { id: `note-${Date.now()}`, comment: link.comment, folderId: matchingFolder?.id, domain: section }) : {
        id: `note-${Date.now()}`,
        title,
        subject: title,
        content: rawText,
        summary: rawText.length > 180 ? rawText.slice(0, 177) + "..." : rawText,
        folderId: matchingFolder?.id || null,
        status: "Draft",
        startDate: todayStr,
        endDate: todayStr,
        domain: section,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      onAddKnowledge(newKnowledge);
      setToastMessage(`Captured Note: "${title}"`);
    } else if (activeType === "habit") {
      const newHabit: Habit = {
        id: `habit-${Date.now()}`,
        name: rawText.slice(0, 50),
        frequency: frequency,
        streak: 0,
        bestStreak: 0,
        history: {},
        domain: "mindset",
        timeOfDay: "morning",
      };
      onAddHabit(newHabit);
      setToastMessage(`Captured Habit: "${rawText.slice(0, 30)}"`);
    }

    setTimeout(() => {
      setToastMessage(null);
      onClose();
    }, 600);
  };

  // Keyboard navigation inside modal
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSave();
    }
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <DialogBackdrop onClose={onClose} label="Quick create" className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-md animate-fade-in">
      {/* Floating HUD Card */}
      <div
        onKeyDown={handleKeyDown}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
        className={`${dragging ? "capture-drop " : ""}workspace-dialog bg-panel backdrop-blur-2xl rounded-3xl border border-line shadow-2xl w-full max-w-xl max-h-[calc(100dvh-24px)] overflow-hidden flex flex-col transition-all duration-200 ring-1 ring-slate-900/5 dark:ring-white/10`}
      >
        {/* Top Header Row with Classification Badges */}
        <div className="px-4 sm:px-5 pt-4 pb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/60 shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-raised0/10 dark:bg-amber-400/10 text-muted flex items-center justify-center">
              <Zap className="w-4 h-4 " />
            </div>
            <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
              [quick capture]
            </span>
            <span className="hidden sm:inline-block text-[11px] text-slate-400 font-mono px-1.5 py-0.5 rounded-md bg-raised">
              ⌘⌥N
            </span>
          </div>

          {/* Type Selector Pills */}
          <div className="order-3 w-full sm:order-none sm:w-auto flex items-center justify-between sm:justify-start gap-1 bg-raised p-0.5 rounded-full border border-slate-200/50 dark:border-slate-700/50 overflow-x-auto">
            {[
              { id: "task", label: "Task", icon: CheckCircle2 },
              { id: "knowledge", label: "Note", icon: FileText },
              { id: "journal", label: "Journal", icon: BookOpen },
              { id: "habit", label: "Habit", icon: Flame },
            ].map((t) => {
              const Icon = t.icon;
              const isSelected = activeType === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => {
                    setActiveType(t.id as ClassifiedType);
                    setIsManualOverride(true);
                  }}
                  className={`flex items-center justify-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all flex-1 sm:flex-initial shrink-0 ${
                    isSelected
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-xs"
                      : "text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <button aria-label="Close dialog" onClick={onClose}
            className="order-2 sm:order-none p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Input Area */}
        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1 min-h-0">
          <div className="relative">
            <textarea
              ref={inputRef}
              rows={3}
              value={input}
              onChange={(e) => { setInput(e.target.value); setReadError(null); setDuplicate(null); }}
              readOnly={!!reading}
              placeholder="Capture anything... 'CS 1332 lab due Friday', 'Felt energized after morning run', 'Read article on transformers', paste a link or drop a PDF to save what it says"
              className="w-full bg-transparent text-sm font-medium text-ink placeholder-slate-400 focus:outline-none resize-none leading-relaxed"
            />

            {/* Voice Wave Animation if Recording */}
            {isRecording && (
              <div className="flex items-center gap-1.5 py-1 text-xs text-red-500 font-semibold animate-pulse">
                <span className="w-2 h-2 rounded-full bg-red-500"></span>
                <span>Listening... speak your thought clearly</span>
              </div>
            )}
          </div>

          {files.length > 0 && <div className="capture-files">{files.map((f, i) => (
            <div key={`${f.name}-${i}`} className="capture-file"><FileText size={14} aria-hidden="true" /><span>{f.name}</span>
              {!reading && <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}><X size={14} /></button>}</div>
          ))}</div>}
          {activeType === "knowledge" && link && !files.length && !reading && (
            <label className="capture-option"><input type="checkbox" checked={readPage} onChange={(e) => setReadPage(e.target.checked)} />Save what the page says, not just the link</label>
          )}
          {reading && <p className="capture-status" role="status"><Loader2 size={15} className="animate-spin" />{reading}</p>}
          {duplicate && <div className="capture-result" role="status"><span>You already saved this page<small>{duplicate.title || duplicate.subject}</small></span>
            <button type="button" onClick={() => { onClose(); navigateToRecord("knowledge", duplicate.id, duplicate.title); }}>Open it</button>
            <button type="button" onClick={() => void saveCaptured(true)}>Save again</button></div>}
          {readError && <p className="capture-error" role="alert">{readError.message}{" "}
            {readError.canKeepLink && <button type="button" className="capture-link-button" onClick={() => void handleSave(true)}>Save just the link</button>}</p>}
          {saved.map((s) => <div key={s.id} className="capture-result" role="status"><CheckCircle2 size={16} aria-hidden="true" /><span>{s.title}<small>{s.detail}</small></span>
            <button type="button" onClick={() => { onClose(); navigateToRecord("knowledge", s.id, s.title); }}>Open note</button></div>)}

          {/* Auto-detected confidence badge & AI Refine button */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-slate-400">Classified as:</span>
              <span className="font-extrabold capitalize text-muted dark:text-slate-400 flex items-center gap-1">
                {activeType}
                {!isManualOverride && (
                  <span className="text-[11px] font-mono text-slate-400 font-normal">
                    ({confidence}% match)
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input ref={fileInput} type="file" multiple hidden accept={ACCEPTED_CHAT_FILES} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                disabled={!!reading}
                title="Save what a PDF or document says as a note"
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all bg-raised text-slate-600 dark:text-slate-300 hover:bg-slate-200"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span>File</span>
              </button>
              {/* Voice Input Button */}
              <button
                onClick={toggleVoice}
                title={isRecording ? "Stop voice recording" : "Record voice input"}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all ${
                  isRecording
                    ? "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-300 ring-1 ring-red-400"
                    : "bg-raised text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                }`}
              >
                {isRecording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{isRecording ? "Listening" : "Voice"}</span>
              </button>

              {/* AI Refine Button */}
              {openRouterKey && (
                <button
                  onClick={handleAiRefine}
                  disabled={isAiClassifying || !input.trim()}
                  title="Refine classification with OpenRouter LLM"
                  className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-raised text-muted dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all disabled:opacity-50"
                >
                  <PenLine className={`w-3.5 h-3.5 ${isAiClassifying ? "animate-spin" : ""}`} />
                  <span>{isAiClassifying ? "Analyzing..." : "AI Auto-Fill"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Contextual Quick Attributes Bar */}
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-line flex flex-wrap items-center gap-2.5 text-xs">
            {activeType === "task" && (
              <>
                {/* Priority Selector */}
                <div className="flex items-center gap-1">
                  {(["urgent", "high", "medium", "low"] as const).map((p) => (
                    <button
                      key={p}
                      onClick={() => setPriority(p)}
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold capitalize transition-all ${
                        priority === p
                          ? p === "urgent"
                            ? "bg-red-600 text-white"
                            : p === "high"
                            ? "bg-blue-600 text-white"
                            : "bg-slate-800 text-white dark:bg-white dark:text-slate-900"
                          : "text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>

                {/* Due Date Shortcut */}
                <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200 dark:border-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setPickedDate(e.target.value)}
                    className="bg-transparent text-[11px] font-semibold text-slate-700 dark:text-slate-300 focus:outline-none"
                  />
                </div>

                {(remindAt || dueTime) && <span className="capture-when" role="status">
                  {remindAt ? `Reminder ${remindLabel(remindAt).replace(/^To/, "to")}` : `Due ${dayLabel(dueDate)} at ${formatTime(dueTime)}`}</span>}

                {/* Section Selector */}
                <select
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  className="ml-auto bg-transparent text-[11px] font-bold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                >
                  {brainState.sections.map((s) => (
                    <option key={s} value={s} className="dark:bg-slate-900">
                      {s}
                    </option>
                  ))}
                </select>
              </>
            )}

            {activeType === "journal" && (
              <div className="flex flex-wrap items-center gap-2 w-full justify-between">
                <span className="text-[11px] font-bold text-slate-400">Mood:</span>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: "ecstatic", label: "🤩 Ecstatic" },
                    { id: "great", label: "😄 Great" },
                    { id: "neutral", label: "😐 Neutral" },
                    { id: "tired", label: "😴 Tired" },
                    { id: "stressed", label: "😰 Stressed" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setMood(m.id as any)}
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-all ${
                        mood === m.id
                          ? "bg-purple-600 text-white shadow-2xs"
                          : "text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeType === "habit" && (
              <div className="flex flex-wrap items-center gap-2 w-full justify-between">
                <span className="text-[11px] font-bold text-slate-400">Frequency:</span>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: "daily", label: "Every Day" },
                    { id: "weekdays", label: "Weekdays" },
                    { id: "weekends", label: "Weekends" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setFrequency(f.id as any)}
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-all ${
                        frequency === f.id
                          ? "bg-blue-600 text-white shadow-2xs"
                          : "text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeType === "knowledge" && (
              <div className="flex flex-wrap items-center gap-2 w-full justify-between">
                <span className="text-[11px] font-bold text-slate-400">Domain / Category:</span>
                <select
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  className="bg-transparent text-[11px] font-bold text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                >
                  <option value="Academic" className="dark:bg-slate-900">Academic / CS</option>
                  <option value="Career" className="dark:bg-slate-900">Career & Projects</option>
                  <option value="AI" className="dark:bg-slate-900">AI & Engineering</option>
                  <option value="Health" className="dark:bg-slate-900">Health & Wellness</option>
                  <option value="Mindset" className="dark:bg-slate-900">Mindset & Philosophy</option>
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 dark:bg-slate-900/60 border-t border-slate-100 dark:border-slate-800/60 flex items-center justify-between gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-3 text-[11px] text-slate-400 font-mono">
            <span>
              <kbd className="px-1.5 py-0.5 bg-slate-200 dark:bg-slate-800 rounded text-[11px] font-bold">
                ⌘↵
              </kbd>{" "}
              Save
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 bg-slate-200 dark:bg-slate-800 rounded text-[11px] font-bold">
                esc
              </kbd>{" "}
              Close
            </span>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {toastMessage && (
              <span className="text-xs font-bold text-[var(--workspace-success)] animate-fade-in flex items-center gap-1 mr-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {toastMessage}
              </span>
            )}

            <button
              onClick={() => void handleSave()}
              disabled={!!reading || (!input.trim() && !files.length)}
              className="flex items-center gap-1.5 px-5 py-2 rounded-2xl bg-slate-950 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-950 text-xs font-bold shadow-md active:scale-98 transition-all disabled:opacity-40"
            >
              <span>Capture</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </DialogBackdrop>
  );
};
