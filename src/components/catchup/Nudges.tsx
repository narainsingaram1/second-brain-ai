import { useEffect, useRef, useState } from "react";
import { BellRing, Inbox, X } from "lucide-react";
import type { BrainState, Task } from "../../types";
import { helpWith, setUpdateStatus, useAppUpdates } from "../../services/appUpdates";
import { notify } from "../../services/deviceNotifications";
import { openCatchUp } from "../../utils/catchUp";
import { dueNudges, isOpenTask, remindIn, type Nudge } from "../../utils/nudges";
import { navigateToRecord } from "../../utils/recordNavigation";
import { rollRepeats } from "../../utils/repeat";
import { setTaskStatus } from "../../utils/taskState";
import "../../catchup.css";

const EVERY_MS = 20_000, KEEP_MS = 3 * 86_400_000, AT_ONCE = 3;
const storageKey = (user: string) => `synapse_nudged_${user}`;
function readShown(user: string): Record<string, number> {
  try { const kept = JSON.parse(localStorage.getItem(storageKey(user)) || "{}"), cutoff = Date.now() - KEEP_MS; return Object.fromEntries(Object.entries(kept as Record<string, number>).filter(([, at]) => at > cutoff)); } catch { return {}; }
}
function markShown(user: string, keys: string[]) {
  try { localStorage.setItem(storageKey(user), JSON.stringify({ ...readShown(user), ...Object.fromEntries(keys.map((k) => [k, Date.now()])) })); } catch { /* It may show once more. */ }
}

/** Reminders as they come due: a card in the corner that stays until dealt with, and a device notification when the app isn't in front. */
export function Nudges({ state, onChange, onAsk }: { state: BrainState; onChange: (update: (state: BrainState) => BrainState) => void; onAsk: (prompt: string) => void }) {
  const [cards, setCards] = useState<Nudge[]>([]);
  const latest = useRef(state);
  latest.current = state;
  const user = state.userId || "guest";
  useEffect(() => {
    const check = () => {
      const shown = readShown(user), fresh = dueNudges(latest.current).filter((n) => !shown[n.key]);
      if (!fresh.length) return;
      markShown(user, fresh.map((n) => n.key));
      setCards((now) => [...now.filter((c) => !fresh.some((f) => f.key === c.key)), ...fresh]);
      if (document.hidden || !document.hasFocus()) for (const n of fresh.slice(0, AT_ONCE)) void notify(n.title, n.lines.join("\n"), n.key, () => open(n));
    };
    check();
    const timer = window.setInterval(check, EVERY_MS);
    window.addEventListener("focus", check);
    return () => { clearInterval(timer); window.removeEventListener("focus", check); setCards([]); /* Another account's reminders are not this one's. */ };
  }, [user]);

  // News that can't wait gets a card too, until it's opened or dismissed on any device.
  const urgent = useAppUpdates(user).filter((u) => u.importance === "now" && u.status === "new").slice(0, AT_ONCE);
  const urgentKeys = urgent.map((u) => u.id).join();
  useEffect(() => {
    const shown = readShown(user), fresh = urgent.filter((u) => !shown[`update:${u.id}`]);
    if (!fresh.length) return;
    markShown(user, fresh.map((u) => `update:${u.id}`));
    if (document.hidden || !document.hasFocus()) for (const u of fresh) void notify(u.title, u.why || u.detail, `update:${u.id}`, openCatchUp);
  }, [user, urgentKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const seen = (id: string, status: "seen" | "done" = "seen") => { void setUpdateStatus([id], status).catch(() => { /* It stays until it can be saved. */ }); };

  const close = (key: string) => setCards((now) => now.filter((c) => c.key !== key));
  const open = (n: Nudge) => { close(n.key); if (n.kind === "evening") openCatchUp(); else navigateToRecord(n.kind === "event" ? "event" : "task", n.id!, undefined, latest.current); };
  const change = (n: Nudge, patch: (t: Task) => Task) => { close(n.key); onChange((s) => ({ ...s, tasks: rollRepeats(s.tasks.map((t) => (t.id === n.id ? patch(t) : t))) })); };
  // Something finished or deleted elsewhere no longer needs its card.
  const live = cards.filter((c) => (c.kind !== "remind" && c.kind !== "task") || state.tasks.some((t) => t.id === c.id && isOpenTask(t)));
  if (!live.length && !urgent.length) return null;
  return <div className="nudge-stack" role="region" aria-label="Reminders">{urgent.map((u) => { const help = helpWith(u); return <div key={u.id} className="nudge-card" role="status" data-iris-untrusted>
    <Inbox size={16} aria-hidden="true" />
    <div className="nudge-text"><strong>{u.title}</strong><small>{u.why || u.detail}</small>
      <span className="nudge-actions">{help && <button type="button" onClick={() => { seen(u.id, "done"); onAsk(help.prompt); }}>{help.label}</button>}<button type="button" onClick={() => { seen(u.id); openCatchUp(); }}>See what's new</button></span></div>
    <button type="button" className="nudge-close" aria-label={`Dismiss: ${u.title}`} onClick={() => seen(u.id)}><X size={15} aria-hidden="true" /></button>
  </div>; })}{live.slice(0, AT_ONCE).map((n) => <div key={n.key} className="nudge-card" role="status">
    <BellRing size={16} aria-hidden="true" />
    <div className="nudge-text"><strong>{n.title}</strong>{n.lines.map((l) => <small key={l}>{l}</small>)}
      <span className="nudge-actions">
        {(n.kind === "remind" || n.kind === "task") && <><button type="button" onClick={() => change(n, (t) => setTaskStatus(t, "completed"))}>Done</button><button type="button" onClick={() => change(n, (t) => ({ ...t, remindAt: remindIn(n.kind === "task" ? 30 : 60) }))}>{n.kind === "task" ? "In 30 min" : "In an hour"}</button></>}
        <button type="button" onClick={() => open(n)}>{n.kind === "evening" ? "Take a look" : "Open"}</button>
      </span></div>
    <button type="button" className="nudge-close" aria-label={`Dismiss: ${n.title}`} onClick={() => close(n.key)}><X size={15} aria-hidden="true" /></button>
  </div>)}{live.length > AT_ONCE && <button type="button" className="nudge-rest" onClick={() => { setCards([]); openCatchUp(); }}>{live.length - AT_ONCE} more</button>}</div>;
}
