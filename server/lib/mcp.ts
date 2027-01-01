import type { Deps } from "./context";
import { HttpError, safeProviderBase } from "./http";

/**
 * A small client for remote MCP servers (Streamable HTTP), so any app that offers one can be connected without code
 * here. Requests go only to public https addresses; the address and token stay in the encrypted credential.
 */
export interface McpTarget {
  url: string; token: string;
  /** For a signed-in app: a token that still works. `refused` is one the app just turned down. */
  access?(refused?: string): Promise<string>;
}
/** The app wants a user to sign in. `challenge` is its WWW-Authenticate header, which says where. */
export class SignInNeeded extends HttpError {
  constructor(readonly challenge: string) { super(409, "This app needs you to sign in, or a token."); }
}
export interface McpTool { name: string; description: string; inputSchema: Record<string, unknown>; readOnly: boolean; destructive: boolean }
const PROTOCOL = "2025-06-18";
const TIMEOUT_MS = 30_000, MAX_BYTES = 2_000_000, MAX_TOOLS = 40, MAX_SCHEMA = 6_000;

export function mcpUrl(value: unknown): string {
  let url: URL;
  try { url = new URL(String(value || "").trim()); } catch { throw new HttpError(400, "Enter the MCP server's full address, starting with https://."); }
  if (url.protocol !== "https:" || url.username || url.password || !safeProviderBase(`${url.origin}/`)) throw new HttpError(400, "The MCP server needs a public https:// address.");
  return url.toString();
}

/** One request to an address an app gave: public https only, no redirects, and it can't hang. */
export async function appFetch(deps: Deps, address: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(mcpUrl(address)), limit = AbortSignal.timeout(TIMEOUT_MS);
  try { await deps.web?.().checkHost?.(url.hostname); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "That address can't be used."); }
  try { return await (deps.appFetch ?? fetch)(url.toString(), { ...init, redirect: "manual", signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit }); }
  catch (error) { if (init.signal?.aborted) throw error; throw new HttpError(502, "The connected app couldn't be reached. Try again in a moment."); }
}

/** Reads at most MAX_BYTES, and for an event stream stops as soon as the answer to `id` has arrived. */
async function readReply(response: Response, id: number): Promise<any> {
  const stream = (response.headers.get("content-type") || "").includes("text/event-stream");
  const reader = response.body?.getReader(), decoder = new TextDecoder();
  let text = "", size = 0;
  const answer = (events: string[]) => {
    for (const event of events) {
      const data = event.split("\n").filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      try { const message = JSON.parse(data); if (message?.id === id) return message; } catch { /* Not a message. */ }
    }
  };
  while (reader) {
    const { done, value } = await reader.read();
    if (value) {
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); throw new HttpError(502, "The connected app sent too much at once. Ask for less."); }
      text += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    }
    if (stream) {
      const events = text.split("\n\n");
      // The last piece may still be arriving, unless the stream is over.
      if (!done) text = events.pop() || "";
      const found = answer(events);
      if (found) { await reader.cancel().catch(() => {}); return found; }
      if (!done) continue;
    }
    if (done) break;
  }
  if (stream) throw new HttpError(502, "The connected app did not answer.");
  try { return JSON.parse(text); } catch { throw new HttpError(502, "The connected app did not answer in a way Synapse understands."); }
}

/** One conversation with a server. It connects on the first call, so a turn that never uses the app costs nothing. */
export function mcpClient(deps: Deps, target: McpTarget) {
  let session = "", protocol = PROTOCOL, nextId = 1, ready: Promise<void> | undefined;
  const post = async (body: object, signal?: AbortSignal) => {
    const send = (token: string) => appFetch(deps, target.url, {
      method: "POST", signal, body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": protocol,
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(session ? { "Mcp-Session-Id": session } : {}) },
    });
    let token = target.access ? await target.access() : target.token, response = await send(token);
    if (response.status === 401 && target.access) { await response.body?.cancel().catch(() => {}); token = await target.access(token); response = await send(token); }
    if (response.status === 401 && !token) throw new SignInNeeded(response.headers.get("www-authenticate") || "");
    if (response.status === 401 && target.access) throw new HttpError(409, "The app no longer accepts your sign-in. Sign in again in Settings.");
    // Signed in, but not allowed this one thing: the connection itself still works.
    if (response.status === 403 && target.access) throw new HttpError(403, "Your account in that app, or what you allowed when signing in, doesn't permit this.");
    if (response.status === 401 || response.status === 403) throw new HttpError(409, "The app refused the token. Check it, or connect again with a new one.");
    if (response.status >= 300 && response.status < 400) throw new HttpError(400, "That address redirects somewhere else. Use the MCP server's final address.");
    if (!response.ok) throw new HttpError(502, `The connected app returned an error (HTTP ${response.status}).`);
    return response;
  };
  const call = async (method: string, params: object, signal?: AbortSignal) => {
    const id = nextId++;
    const response = await post({ jsonrpc: "2.0", id, method, params }, signal);
    if (method === "initialize") session = response.headers.get("mcp-session-id") || "";
    const reply = await readReply(response, id);
    if (reply?.error) throw new HttpError(502, `The connected app said: ${String(reply.error.message || "something went wrong").slice(0, 300)}`);
    return reply?.result;
  };
  const connect = () => ready ??= (async () => {
    const hello = await call("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "Synapse", version: "1.0" } });
    if (typeof hello?.protocolVersion === "string") protocol = hello.protocolVersion;
    await post({ jsonrpc: "2.0", method: "notifications/initialized" }).then(r => r.body?.cancel()).catch(() => {});
  })().catch(error => { ready = undefined; throw error; });
  return {
    async tools(): Promise<McpTool[]> {
      await connect();
      const found: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await call("tools/list", cursor ? { cursor } : {});
        for (const t of Array.isArray(page?.tools) ? page.tools : []) {
          if (typeof t?.name !== "string" || !t.name || t.name.length > 200) continue;
          const schema = t.inputSchema && typeof t.inputSchema === "object" && JSON.stringify(t.inputSchema).length <= MAX_SCHEMA ? t.inputSchema : {};
          found.push({ name: t.name, description: String(t.description || t.title || t.name).slice(0, 700), inputSchema: { ...schema, type: "object", properties: schema.properties || {} },
            readOnly: t.annotations?.readOnlyHint === true, destructive: t.annotations?.destructiveHint !== false });
        }
        cursor = typeof page?.nextCursor === "string" && found.length < MAX_TOOLS ? page.nextCursor : undefined;
      } while (cursor);
      return found.slice(0, MAX_TOOLS);
    },
    async run(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
      await connect();
      const result = await call("tools/call", { name, arguments: args }, signal);
      const parts = (Array.isArray(result?.content) ? result.content : []).map((c: any) => typeof c?.text === "string" ? c.text : typeof c?.resource?.text === "string" ? c.resource.text : c?.type ? `[${c.type}]` : "");
      const text = (parts.filter(Boolean).join("\n") || (result?.structuredContent ? JSON.stringify(result.structuredContent) : "")).slice(0, 20_000);
      if (result?.isError) throw new Error(text.slice(0, 500) || "The connected app could not do that.");
      return text;
    },
  };
}
