import { useCallback, useSyncExternalStore } from "react";
import type { AgentStep } from "../types";
import type { FileDraft } from "../utils/fileDraft";

export interface LiveReply {
  draft: { id: string; content: string } | null;
  activity: AgentStep[];
  progress: string;
  /** A file the assistant is writing right now. */
  file?: FileDraft | null;
}

const EMPTY_REPLY: LiveReply = { draft: null, activity: [], progress: "" };
const emptySnapshot = () => EMPTY_REPLY;

export function createLiveReplies() {
  const replies = new Map<string, LiveReply>();
  const listeners = new Map<string, Set<() => void>>();
  const notify = (id: string) => listeners.get(id)?.forEach(listener => listener());
  return {
    get: (id: string) => replies.get(id) ?? EMPTY_REPLY,
    subscribe(id: string, listener: () => void) {
      const group = listeners.get(id) ?? new Set<() => void>();
      listeners.set(id, group);
      group.add(listener);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(id);
      };
    },
    update(id: string, patch: Partial<LiveReply>) {
      replies.set(id, { ...(replies.get(id) ?? EMPTY_REPLY), ...patch });
      notify(id);
    },
    remove(id: string) {
      if (replies.delete(id)) notify(id);
    },
    clear() {
      const ids = [...replies.keys()];
      replies.clear();
      ids.forEach(notify);
    },
  };
}

export type LiveReplies = ReturnType<typeof createLiveReplies>;

export function useLiveReply(replies: LiveReplies | undefined, id: string | undefined, enabled = true): LiveReply {
  const subscribe = useCallback((listener: () => void) => {
    if (enabled && replies && id) return replies.subscribe(id, listener);
    return () => {};
  }, [enabled, replies, id]);
  const snapshot = useCallback(() => enabled && replies && id ? replies.get(id) : EMPTY_REPLY, [enabled, replies, id]);
  return useSyncExternalStore(subscribe, snapshot, emptySnapshot);
}
