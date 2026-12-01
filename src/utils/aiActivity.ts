import { useEffect, useSyncExternalStore } from "react";
import type { OrbState } from "thinking-orbs/engine";

/**
 * What the assistant is doing right now, app-wide, so the brand mark can mirror the live run.
 * Each live source reports under its own key; the most recent report wins and clears when its source stops.
 */
const reports = new Map<symbol, OrbState>();
const listeners = new Set<() => void>();
let current: OrbState | null = null;

function publish() {
  const next = reports.size ? [...reports.values()].pop()! : null;
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => current;
const serverSnapshot = () => null;

/** The live assistant state, or null when idle. */
export function useAiActivity(): OrbState | null {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

/** Report this component's live state while it is non-null. */
export function useReportAiActivity(state: OrbState | null) {
  useEffect(() => {
    if (!state) return;
    const key = Symbol("ai-activity");
    reports.set(key, state);
    publish();
    return () => { reports.delete(key); publish(); };
  }, [state]);
}
