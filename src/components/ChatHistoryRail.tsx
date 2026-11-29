import type { AIMessage, ConversationThread } from "../types";
import { conversationTitle } from "../utils/chatPresentation";

interface ChatHistoryRailProps {
  openId?: string;
  openMessages: AIMessage[];
  archives: ConversationThread[];
  runningIds: string[];
  temporary?: boolean;
  onOpen: (id: string) => void;
}

/** A short date for a thread: the time today, the weekday this week, otherwise the date. */
export function threadDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const days = (now.getTime() - date.getTime()) / 86_400_000;
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days < 6) return date.toLocaleDateString("en-US", { weekday: "short" });
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** A small spinner shown on a conversation that is still answering. */
export function ChatRunningDot({ label = "Answering" }: { label?: string }) {
  return <span className="chat-running-dot" role="status" aria-label={label} title={label} />;
}

/** Saved conversations, with a live indicator for threads that are still answering. */
export function ChatHistoryRail({ openId, openMessages, archives, runningIds, temporary, onOpen }: ChatHistoryRailProps) {
  const running = new Set(runningIds);
  const items = [
    ...(openId && !temporary && openMessages.some(m => m.role === "user") ? [{ id: openId, title: conversationTitle(openMessages), date: "", current: true }] : []),
    ...archives.filter(thread => thread.id !== openId).map(thread => ({ id: thread.id, title: thread.title, date: threadDate(thread.updatedAt), current: false })),
  ];
  const busyElsewhere = runningIds.filter(id => id !== openId).length;
  if (!items.length) return null;
  return <section className="sidebar-history" aria-label="Chat history">
    <h2>Recent chats{busyElsewhere > 0 && <span className="chat-history-busy">{busyElsewhere} answering</span>}</h2>
    <nav className="chat-history-list" aria-label="Recent chats">
      {items.map(item => <button type="button" key={item.id} className={`chat-history-item ${item.current ? "is-current" : ""}`} aria-current={item.current ? "page" : undefined}
        title={item.date ? `${item.title} · ${item.date}` : item.title} onClick={() => onOpen(item.id)}>
        <span className="chat-history-title">{item.title}</span>
        {running.has(item.id) && <ChatRunningDot />}
      </button>)}
    </nav>
  </section>;
}
