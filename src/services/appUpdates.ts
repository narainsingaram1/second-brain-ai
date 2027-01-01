import { useEffect, useSyncExternalStore } from "react";
import type { AppUpdate } from "../types";
import { apiJson, serverFeatures } from "./serverApi";

/** News from connected apps, kept on the server. The app asks for a look while it's open; the server limits how often it really looks. */
const EVERY_MS = 5 * 60_000, AT_LEAST_MS = 60_000;
let updates: AppUpdate[] = [], lastCheck = 0, users = 0, generation = 0;
const listeners = new Set<() => void>();
const publish = (next: AppUpdate[]) => { updates = next; listeners.forEach(l => l()); };
const post = <T,>(action: string, body: object) => apiJson<T>(`/api/google?action=${action}`, { method: "POST", body: JSON.stringify(body) });

export async function checkForUpdates(): Promise<void> {
  const mine = generation;
  if (Date.now() - lastCheck < AT_LEAST_MS || !(await serverFeatures()).connectors) return;
  lastCheck = Date.now();
  const found = await post<{ updates: AppUpdate[] }>("check", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (mine === generation) publish(found.updates || []);
}
/** Hides or reads updates at once, and puts them back if the server couldn't save that. */
export async function setUpdateStatus(ids: string[], status: AppUpdate["status"]): Promise<void> {
  const before = updates, mine = generation;
  publish(updates.flatMap(u => !ids.includes(u.id) ? [u] : status === "done" ? [] : [{ ...u, status }]));
  try { const saved = await post<{ updates: AppUpdate[] }>("updates", { ids, status }); if (mine === generation) publish(saved.updates || []); }
  catch (error) { if (mine === generation) publish(before); throw error; }
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const visible = () => { if (!document.hidden) void checkForUpdates().catch(() => { /* Tried again on the next round. */ }); };
let timer = 0;

/** Waiting updates, newest first. Looking starts with the first component that asks and stops with the last. `user` clears them between accounts. */
export function useAppUpdates(user = ""): AppUpdate[] {
  const list = useSyncExternalStore(subscribe, () => updates);
  useEffect(() => {
    if (!user) return;
    if (!users++) { visible(); timer = window.setInterval(visible, EVERY_MS); document.addEventListener("visibilitychange", visible); window.addEventListener("focus", visible); }
    return () => {
      if (--users) return;
      clearInterval(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", visible);
      generation++; lastCheck = 0; publish([]);
    };
  }, [user]);
  return list;
}
export const needsYou = (u: AppUpdate) => u.importance !== "fyi";

/** What to ask Iris about an update, or null when opening it is all there is to do. Built here, never from the text someone else wrote. */
export function helpWith(u: AppUpdate): { label: string; prompt: string } | null {
  if (!u.ref || !/^[\w#/.-]{1,300}$/.test(u.ref)) return null;
  if (u.kind === "github") return { label: "Look into it", prompt: `Read ${u.ref} on GitHub and tell me briefly what it needs from me and what you'd suggest.` };
  if (u.kind === "event") return null;
  if (u.next === "task") return { label: "Add task", prompt: `Read the email with message ID ${u.ref} and add what it asks of me as a task, with its deadline if it gives one.` };
  if (u.next === "event") return { label: "Add to calendar", prompt: `Read the email with message ID ${u.ref}. If it gives a date and time, check my calendar for clashes and propose the event.` };
  if (u.next === "reply") return { label: "Draft reply", prompt: `Read the email with message ID ${u.ref}. Tell me in a sentence what it needs, then save a reply draft for me to check.` };
  return { label: "Sum it up", prompt: `Read the email with message ID ${u.ref} and tell me briefly what it says and whether I need to do anything.` };
}

export interface ConnectedApp { provider: string; label: string; account: string; status: "active" | "needs_reconnect"; watch: boolean; lastError: string | null; signIn?: boolean; tools: { name: string; tier: string }[] }
type Apps = { connections: ConnectedApp[] };
export const connectedApps = () => apiJson<Apps>("/api/google?action=connections").then(r => r.connections);
export interface AppSignIn { url: string; host: string; app: string; attempt: string }
/** Connected, or what the app still needs: a sign-in, or for the user to register Synapse there first. */
export type ConnectResult = { connections?: ConnectedApp[]; signIn?: AppSignIn; needsClient?: { redirectUri: string } };
export const connectApp = (app: { provider: string; token?: string; name?: string; url?: string; clientId?: string; clientSecret?: string }) => post<ConnectResult>("connect", app);

const ATTEMPT_KEY = "synapse_app_sign_in", RESULT_KEY = "synapse_app_sign_in_result";
/** Sends the browser to the app's sign-in page. The sealed attempt waits in this tab until the app sends the user back. */
export function goToSignIn(signIn: AppSignIn) {
  sessionStorage.setItem(ATTEMPT_KEY, signIn.attempt);
  window.location.assign(signIn.url);
}
/** Finishes a sign-in when an app sends the user back to /connect/app. False when this page load is something else. */
export async function finishAppSignIn(): Promise<boolean> {
  if (window.location.pathname !== "/connect/app") return false;
  const params = new URLSearchParams(window.location.search), attempt = sessionStorage.getItem(ATTEMPT_KEY) || "";
  sessionStorage.removeItem(ATTEMPT_KEY);
  window.history.replaceState(null, "", "/");
  let result: { ok: boolean; text: string };
  try {
    const reply = Object.fromEntries(["code", "state", "iss", "error"].flatMap(k => params.get(k) ? [[k, params.get(k)]] : []));
    const { connected } = await post<Apps & { connected: string }>("finish", { attempt, ...reply });
    result = { ok: true, text: `Connected ${connected}. Iris can use it now.` };
  } catch (error) { result = { ok: false, text: error instanceof Error ? error.message : "Could not finish the sign-in." }; }
  sessionStorage.setItem(RESULT_KEY, JSON.stringify(result));
  return true;
}
/** How the last sign-in went, told once. */
export function takeSignInResult(): { ok: boolean; text: string } | null {
  try { const saved = sessionStorage.getItem(RESULT_KEY); sessionStorage.removeItem(RESULT_KEY); return saved ? JSON.parse(saved) : null; } catch { return null; }
}
export const disconnectApp = (provider: string) => apiJson<Apps>(`/api/google?provider=${encodeURIComponent(provider)}`, { method: "DELETE" }).then(r => r.connections);
export const watchApp = (provider: string, on: boolean) => post<Apps>("watch", { provider, on }).then(r => r.connections);
