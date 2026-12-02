import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { DialogBackdrop } from "./workspace/DialogBackdrop";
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

const RECENT_COUNT = 8;
/** The All chats list renders this many rows, then the next batch as the end scrolls into view. */
export const ARCHIVE_PAGE = 20;

interface HistoryItem {
  id: string;
  title: string;
  updatedAt?: string;
  current: boolean;
}

/** Keep the sidebar short. The full archive stays searchable in a dialog. */
export const ChatHistoryRail = React.memo(function ChatHistoryRail({ openId, openMessages, archives, runningIds, temporary, onOpen }: ChatHistoryRailProps) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(ARCHIVE_PAGE);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const running = useMemo(() => new Set(runningIds), [runningIds]);
  const items = useMemo<HistoryItem[]>(() => {
    const hasOpenUserMessage = !temporary && !!openId && openMessages.some(message => message.role === "user");
    const sorted = [...archives].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    let seenOpen = false;
    const mapped = sorted.map(thread => {
      const current = !temporary && thread.id === openId;
      if (current) seenOpen = true;
      return {
        id: thread.id,
        title: thread.aiTitle || (current && hasOpenUserMessage ? conversationTitle(openMessages) : thread.title),
        updatedAt: thread.updatedAt,
        current,
      };
    });
    if (!hasOpenUserMessage || seenOpen) return mapped;
    return [{ id: openId, title: conversationTitle(openMessages), current: true }, ...mapped];
  }, [archives, openId, openMessages, temporary]);
  const day = new Date().toDateString();
  const dates = useMemo(() => {
    const now = new Date();
    // The time is only needed for tooltip labels. Cache the common format for identical timestamps.
    const labels = new Map<string, string>();
    for (const item of items) {
      if (item.updatedAt && !labels.has(item.updatedAt)) labels.set(item.updatedAt, threadDate(item.updatedAt, now));
    }
    return labels;
  }, [items, day]);
  const term = query.trim().toLocaleLowerCase();
  const matches = archiveOpen ? items.filter(item => item.title.toLocaleLowerCase().includes(term)) : [];
  const busyElsewhere = runningIds.filter(id => id !== openId).length;
  const more = matches.length > shown;
  // Each search starts again from the top of the list.
  useEffect(() => { setShown(ARCHIVE_PAGE); list.current?.scrollTo({ top: 0 }); }, [term, archiveOpen]);
  // Load the next batch shortly before the last row comes into view.
  useEffect(() => {
    const root = list.current, target = end.current;
    if (!archiveOpen || !more || !root || !target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setShown(count => count + ARCHIVE_PAGE);
    }, { root, rootMargin: "0px 0px 240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [archiveOpen, more, shown]);
  if (!items.length) return null;

  const select = (id: string) => {
    setArchiveOpen(false);
    onOpen(id);
  };
  const row = (item: HistoryItem, showDate = false) => {
    const date = item.updatedAt ? dates.get(item.updatedAt) : undefined;
    return <button type="button" key={item.id} className={`chat-history-item ${item.current ? "is-current" : ""}`}
      aria-current={item.current ? "page" : undefined} title={date ? `${item.title} · ${date}` : item.title} onClick={() => select(item.id)}>
      <span className="chat-history-title">{item.title}</span>
      {running.has(item.id) ? <ChatRunningDot /> : showDate && date ? <span className="chat-history-date">{date}</span> : null}
    </button>;
  };

  return <section className="sidebar-history" aria-label="Chat history">
    <div className="sidebar-history-header">
      <h2>Recent chats{busyElsewhere > 0 && <span className="chat-history-busy">{busyElsewhere} answering</span>}</h2>
      {items.length > RECENT_COUNT && <button type="button" className="sidebar-all-chats" aria-haspopup="dialog"
        onClick={() => { setQuery(""); setArchiveOpen(true); }}>All chats</button>}
    </div>
    <nav className="chat-history-list" aria-label="Recent chats">
      {items.slice(0, RECENT_COUNT).map(item => row(item))}
    </nav>
    {archiveOpen && <DialogBackdrop label="All chats" className="page-browser-overlay" initialFocusRef={search} onClose={() => setArchiveOpen(false)}>
      <div className="page-browser chat-archive">
        <header className="page-browser-header">
          <h2>All chats</h2>
          <label className="page-browser-search">
            <Search size={16} aria-hidden="true" />
            <input ref={search} type="search" aria-label="Search chats" placeholder="Search chats" value={query}
              onChange={event => setQuery(event.target.value)} onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && matches[0]) {
                  event.preventDefault();
                  select(matches[0].id);
                }
              }} />
          </label>
          <button type="button" className="icon-control page-browser-close" onClick={() => setArchiveOpen(false)} aria-label="Close chat history">
            <X size={17} />
          </button>
        </header>
        <nav ref={list} className="page-browser-content chat-archive-list" aria-label="Saved chats">
          {matches.length ? matches.slice(0, shown).map(item => row(item, true)) : <p className="page-browser-empty" role="status">No matching chats.</p>}
          {more && <div ref={end} className="chat-archive-more" aria-hidden="true" />}
        </nav>
      </div>
    </DialogBackdrop>}
  </section>;
});
