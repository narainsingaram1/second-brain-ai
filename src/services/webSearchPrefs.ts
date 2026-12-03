import { jinaReader, type WebAccess } from "./webTools";

/**
 * How the assistant reaches the web from this device. Keys are the user's own, kept on this device only, and sent
 * only to the service they belong to.
 */
const EXA_KEY = "synapse.web.exaKey";
const JINA_KEY = "synapse.web.jinaKey";
const READER = "synapse.web.reader";

const read = (key: string) => { try { return localStorage.getItem(key)?.trim() || ""; } catch { return ""; } };
const write = (key: string, value: string) => {
  try { if (value.trim()) localStorage.setItem(key, value.trim()); else localStorage.removeItem(key); } catch { /* Preference only. */ }
};

export const getExaKey = () => read(EXA_KEY);
export const setExaKey = (value: string) => write(EXA_KEY, value);
export const getJinaKey = () => read(JINA_KEY);
export const setJinaKey = (value: string) => write(JINA_KEY, value);
/** Whether pages a plain download can't read go to Jina Reader (on unless turned off). */
export const readerEnabled = () => read(READER) !== "off";
export const setReaderEnabled = (on: boolean) => write(READER, on ? "" : "off");

/** This device's search and reader settings, as the web tools take them. */
export function webSearchAccess(): Pick<WebAccess, "exaKey" | "reader"> {
  const exaKey = getExaKey();
  return { ...(exaKey ? { exaKey } : {}), ...(readerEnabled() ? { reader: jinaReader(getJinaKey()) } : {}) };
}

/** Checks an Exa key with the smallest search. Throws a readable error when Exa refuses it. */
export async function checkExaKey(key: string, signal?: AbortSignal): Promise<void> {
  const res = await fetch("https://api.exa.ai/search", { method: "POST", signal,
    headers: { "content-type": "application/json", "x-api-key": key.trim() }, body: JSON.stringify({ query: "test", numResults: 1 }) });
  if (res.status === 401 || res.status === 403) throw new Error("Exa didn't accept this key. Copy it again from dashboard.exa.ai.");
  if (res.status === 402) throw new Error("This Exa key has no credit left.");
  if (!res.ok) throw new Error(`Exa didn't respond (${res.status}). Try again in a moment.`);
}
