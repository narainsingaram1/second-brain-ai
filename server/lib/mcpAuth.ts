import type { Deps } from "./context";
import { openSecret, sealSecret } from "./crypto";
import { HttpError } from "./http";
import { appFetch, mcpClient, mcpUrl, type McpTarget, type McpTool } from "./mcp";
import type { ServerStore } from "./store";

/**
 * Signing in to an MCP app (the MCP authorization spec: OAuth 2.1 with PKCE). The app says which sign-in service it
 * uses; every address it names is checked like the app's own. What an attempt needs is sealed and waits in the browser
 * tab that started it, so nothing is stored until the sign-in has worked.
 */
export interface McpSignIn {
  issuer: string; tokenEndpoint: string; revocationEndpoint?: string; resource: string; scope?: string;
  clientId: string; clientSecret?: string; auth: "none" | "client_secret_post" | "client_secret_basic";
  /** The user registered Synapse with the app themselves, so the same client is used next time. */
  ownClient?: boolean;
  refreshToken?: string; expiresAt?: number;
}
/** What is sealed for one MCP app. Without `signIn`, the token was pasted (or is empty). */
export interface McpCredential { url: string; token: string; signIn?: McpSignIn }
export interface OwnClient { id: string; secret: string; /** The sign-in service it was registered with; it is never shown to another. */ issuer?: string }
interface Attempt { provider: string; label: string; url: string; state: string; verifier: string; redirectUri: string; expires: number; needsIss: boolean; signIn: McpSignIn }

const ATTEMPT = "mcp-sign-in", ATTEMPT_MS = 10 * 60_000, MAX_REPLY = 200_000;
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const challengeOf = async (verifier: string) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
const words = (v: unknown) => (Array.isArray(v) ? v : []).filter((s): s is string => typeof s === "string" && s.length > 0);
const unslashed = (s: string) => s.replace(/\/$/, "");
/** An address the sign-in details named, held to the same rules as the app's own. */
const named = (v: unknown) => { try { return mcpUrl(v); } catch { throw new HttpError(400, "The app's sign-in details point to an address that isn't a public https:// one, so nothing was connected."); } };
const str = (v: unknown, max = 4000) => (typeof v === "string" && v.length <= max ? v : "");

async function readBody(response: Response): Promise<Record<string, any>> {
  const reader = response.body?.getReader(), decoder = new TextDecoder();
  let text = "";
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > MAX_REPLY) { await reader.cancel().catch(() => {}); return {}; }
  }
  try { const body = JSON.parse(text); return body && typeof body === "object" && !Array.isArray(body) ? body : {}; } catch { return {}; }
}
async function metadata(deps: Deps, url: string): Promise<Record<string, any> | null> {
  const response = await appFetch(deps, url, { headers: { Accept: "application/json" } });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); return null; }
  return readBody(response);
}
/** One value from a WWW-Authenticate header. */
export const challengeValue = (header: string, key: string) => header.match(new RegExp(`(?:^|[\\s,])${key}\\s*=\\s*(?:"([^"]*)"|([^\\s,]+))`, "i"))?.slice(1).find(Boolean) || "";

/** Where the app says its users sign in, and the address access must be asked for. */
async function findResource(deps: Deps, url: string, challenge: string) {
  const app = new URL(url), told = challengeValue(challenge, "resource_metadata"), path = unslashed(app.pathname);
  const places = told ? [named(told)] : [...(path ? [`${app.origin}/.well-known/oauth-protected-resource${path}`] : []), `${app.origin}/.well-known/oauth-protected-resource`];
  for (const place of places) {
    const found = await metadata(deps, place);
    if (!found) continue;
    let resource: URL;
    try { resource = new URL(str(found.resource)); } catch { throw new HttpError(502, "The app's sign-in details are incomplete."); }
    // Access asked for in another app's name could be used there, so the app may only name itself.
    const base = unslashed(resource.pathname);
    if (resource.origin !== app.origin || (path !== base && !path.startsWith(`${base}/`))) throw new HttpError(400, "The app's sign-in details are for a different address, so nothing was connected.");
    const issuers = words(found.authorization_servers);
    if (issuers.length) return { resource: str(found.resource), issuers: issuers.slice(0, 3), scopes: words(found.scopes_supported) };
  }
  // Apps built for the first version of the spec are their own sign-in service.
  app.search = app.hash = "";
  return { resource: path ? app.toString() : app.origin, issuers: [app.origin], scopes: [] };
}

async function findIssuer(deps: Deps, issuers: string[]) {
  for (const issuer of issuers) {
    const { origin, pathname } = new URL(named(issuer)), path = unslashed(pathname);
    const places = path ? [`${origin}/.well-known/oauth-authorization-server${path}`, `${origin}/.well-known/openid-configuration${path}`, `${origin}${path}/.well-known/openid-configuration`]
      : [`${origin}/.well-known/oauth-authorization-server`, `${origin}/.well-known/openid-configuration`];
    for (const place of places) {
      const found = await metadata(deps, place);
      // A document that speaks for another service must not be used.
      if (!found || unslashed(str(found.issuer)) !== unslashed(issuer)) continue;
      if (!words(found.code_challenge_methods_supported).includes("S256")) throw new HttpError(400, "The app's sign-in doesn't support the protection Synapse requires (PKCE), so it can't be connected safely.");
      const optional = (v: unknown) => (str(v) ? named(v) : undefined);
      return { issuer: str(found.issuer), authorize: named(found.authorization_endpoint), token: named(found.token_endpoint), register: optional(found.registration_endpoint), revoke: optional(found.revocation_endpoint),
        scopes: words(found.scopes_supported), methods: words(found.token_endpoint_auth_methods_supported), documents: found.client_id_metadata_document_supported === true, needsIss: found.authorization_response_iss_parameter_supported === true };
    }
  }
  throw new HttpError(400, "The app wants you to sign in, but its sign-in page couldn't be found. If it offers a token, paste that instead.");
}

export const CLIENT_PATH = "/connect/client.json", RETURN_PATH = "/connect/app";
const clientDetails = (origin: string) => ({ client_name: "Synapse", client_uri: origin, redirect_uris: [`${origin}${RETURN_PATH}`], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], application_type: "web" });
const publicOrigin = (deps: Deps) => { try { const url = new URL(deps.publicUrl?.() || ""); return url.protocol === "https:" ? url.origin : ""; } catch { return ""; } };
/** The public page that tells a sign-in service who Synapse is. */
export function clientDocument(deps: Deps) {
  const origin = publicOrigin(deps);
  if (!origin) throw new HttpError(404, "Not found.");
  return { client_id: `${origin}${CLIENT_PATH}`, ...clientDetails(origin), token_endpoint_auth_method: "none" };
}

type Client = Pick<McpSignIn, "clientId" | "clientSecret" | "auth" | "ownClient">;
async function clientFor(deps: Deps, origin: string, service: Awaited<ReturnType<typeof findIssuer>>, own?: OwnClient): Promise<Client | null> {
  const withSecret = service.methods.includes("client_secret_post") ? "client_secret_post" as const : "client_secret_basic" as const;
  if (own?.id && (!own.issuer || own.issuer === service.issuer)) return { clientId: own.id, ...(own.secret ? { clientSecret: own.secret } : {}), auth: own.secret ? withSecret : "none", ownClient: true };
  // Only the public address can be looked up by the service; a preview or local copy registers instead.
  if (service.documents && publicOrigin(deps) === origin) return { clientId: `${origin}${CLIENT_PATH}`, auth: "none" };
  if (!service.register) return null;
  const asked = service.methods.includes("none") ? "none" : withSecret;
  const response = await appFetch(deps, service.register, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ ...clientDetails(origin), token_endpoint_auth_method: asked }) });
  const made = await readBody(response), clientId = str(made.client_id), clientSecret = str(made.client_secret), given = str(made.token_endpoint_auth_method);
  if (!response.ok || !clientId) return null;
  const auth = given === "none" || !clientSecret ? "none" : given === "client_secret_post" || given === "client_secret_basic" ? given : withSecret;
  return { clientId, ...(clientSecret ? { clientSecret } : {}), auth };
}

/** Starts a sign-in, or returns `needsClient` when the app only accepts Synapse after the user registers it there. */
export async function startSignIn(deps: Deps, store: ServerStore, request: Request, app: { provider: string; label: string; url: string }, challenge: string, own?: OwnClient) {
  const origin = new URL(request.url).origin, redirectUri = `${origin}${RETURN_PATH}`;
  const { resource, issuers, scopes } = await findResource(deps, app.url, challenge), service = await findIssuer(deps, issuers);
  const client = await clientFor(deps, origin, service, own);
  if (!client) return { needsClient: { redirectUri } };
  const wanted = challengeValue(challenge, "scope").split(/\s+/).filter(Boolean), asked = wanted.length ? wanted : scopes;
  // Lets access be renewed while the user is away. Only with other scopes: alone, it would ask for nothing else.
  if (asked.length && service.scopes.includes("offline_access") && !asked.includes("offline_access")) asked.push("offline_access");
  const scope = asked.join(" "), verifier = random(), state = random();
  const attempt: Attempt = { ...app, state, verifier, redirectUri, expires: Date.now() + ATTEMPT_MS, needsIss: service.needsIss,
    signIn: { issuer: service.issuer, tokenEndpoint: service.token, revocationEndpoint: service.revoke, resource, ...(scope ? { scope } : {}), ...client } };
  const sealed = await sealSecret(deps.secretsKey(), store.userId, ATTEMPT, JSON.stringify(attempt));
  const url = new URL(service.authorize);
  for (const [key, value] of Object.entries({ response_type: "code", client_id: client.clientId, redirect_uri: redirectUri, state, code_challenge: await challengeOf(verifier), code_challenge_method: "S256", resource, ...(scope ? { scope } : {}) })) url.searchParams.set(key, value);
  return { signIn: { url: url.toString(), host: url.hostname, app: app.label, attempt: `${sealed.keyVersion}.${sealed.iv}.${sealed.ciphertext}` } };
}

async function askForTokens(deps: Deps, signIn: McpSignIn, grant: Record<string, string>, endpoint = signIn.tokenEndpoint) {
  const body = new URLSearchParams(grant), headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (signIn.auth === "client_secret_basic") {
    const part = (s: string) => new URLSearchParams({ s }).toString().slice(2);
    headers.Authorization = `Basic ${btoa(`${part(signIn.clientId)}:${part(signIn.clientSecret || "")}`)}`;
  } else {
    body.set("client_id", signIn.clientId);
    if (signIn.auth === "client_secret_post") body.set("client_secret", signIn.clientSecret || "");
  }
  return appFetch(deps, endpoint, { method: "POST", headers, body });
}
const usable = (token: string) => !!token && !/\s/.test(token);
const expiry = (seconds: unknown) => (Number(seconds) > 0 ? { expiresAt: Date.now() + Math.max(30, Number(seconds) - 60) * 1000 } : { expiresAt: undefined });

/** Finishes a sign-in with what the browser came back with. Nothing is stored here. */
export async function finishSignIn(deps: Deps, store: ServerStore, body: Record<string, unknown>): Promise<{ provider: string; label: string; credential: McpCredential; tools: McpTool[] }> {
  const again = "Start again from Settings.";
  let attempt: Attempt;
  try {
    const [version, iv, ciphertext] = str(body.attempt, 60_000).split(".");
    attempt = JSON.parse(await openSecret(deps.secretsKey(), store.userId, ATTEMPT, { keyVersion: Number(version), iv, ciphertext }));
  } catch { throw new HttpError(400, `This sign-in was started in a different tab or account. ${again}`); }
  if (attempt.expires < Date.now()) throw new HttpError(400, `This sign-in took too long. ${again}`);
  if (str(body.state) !== attempt.state) throw new HttpError(400, `This sign-in doesn't match the one you started. ${again}`);
  // Checked before anything else in the reply is believed, so one service can't answer for another.
  const iss = str(body.iss);
  if (iss ? iss !== attempt.signIn.issuer : attempt.needsIss) throw new HttpError(400, `The reply came from a different sign-in service, so nothing was connected. ${again}`);
  if (body.error) throw new HttpError(400, body.error === "access_denied" ? "Sign-in cancelled. Nothing was connected." : `${attempt.label} did not complete the sign-in (${str(body.error, 60).replace(/[^\w .-]/g, "") || "unknown error"}).`);
  const code = str(body.code);
  if (!code) throw new HttpError(400, `The sign-in came back incomplete. ${again}`);
  const response = await askForTokens(deps, attempt.signIn, { grant_type: "authorization_code", code, redirect_uri: attempt.redirectUri, code_verifier: attempt.verifier, resource: attempt.signIn.resource });
  const reply = await readBody(response), token = str(reply.access_token, 20_000), refreshToken = str(reply.refresh_token, 20_000);
  if (!response.ok || !usable(token) || (reply.token_type && String(reply.token_type).toLowerCase() !== "bearer")) throw new HttpError(400, `${attempt.label} did not complete the sign-in. ${again}`);
  const credential: McpCredential = { url: attempt.url, token, signIn: { ...attempt.signIn, ...(refreshToken ? { refreshToken } : {}), ...expiry(reply.expires_in) } };
  return { provider: attempt.provider, label: attempt.label, credential, tools: await mcpClient(deps, { url: attempt.url, token }).tools() };
}

const readCredential = async (deps: Deps, store: ServerStore, provider: string): Promise<McpCredential | null> => {
  const sealed = await store.getSecret(provider);
  return sealed ? JSON.parse(await openSecret(deps.secretsKey(), store.userId, provider, sealed)) : null;
};
export { readCredential as mcpCredential };

/** The app's address and token for a conversation. A signed-in app's token is renewed when it runs out. */
export async function mcpTarget(deps: Deps, store: ServerStore, provider: string, label: string): Promise<McpTarget> {
  let current = await readCredential(deps, store, provider);
  if (!current) throw new HttpError(409, `Connect ${label} again in Settings.`);
  const ended = () => new HttpError(409, `Your ${label} sign-in has ended. Sign in again in Settings.`);
  const renew = async (): Promise<string> => {
    const signIn = current!.signIn!, used = signIn.refreshToken;
    // A refresh token often works once, so another run may have renewed already; its result is used instead.
    const renewedElsewhere = async () => {
      const latest = await readCredential(deps, store, provider);
      if (!latest) throw ended();
      if (latest.token === current!.token) return false;
      current = latest;
      return true;
    };
    if (await renewedElsewhere()) return current!.token;
    if (!used) throw ended();
    const response = await askForTokens(deps, signIn, { grant_type: "refresh_token", refresh_token: used, resource: signIn.resource });
    const reply = await readBody(response), token = str(reply.access_token, 20_000);
    if (response.ok && usable(token)) {
      current = { ...current!, token, signIn: { ...signIn, refreshToken: str(reply.refresh_token, 20_000) || used, ...expiry(reply.expires_in) } };
      // Not written back if the app was disconnected meanwhile.
      if (await store.getSecret(provider)) await store.putSecret(provider, { ...await sealSecret(deps.secretsKey(), store.userId, provider, JSON.stringify(current)), hint: "sign-in" });
      return token;
    }
    if (!["invalid_grant", "invalid_client", "unauthorized_client"].includes(reply.error) && response.status !== 401) throw new HttpError(502, `${label} couldn't renew your sign-in right now. Try again in a moment.`);
    for (const wait of [0, 400, 1200]) {
      if (wait) await new Promise(r => setTimeout(r, wait));
      if (await renewedElsewhere()) return current!.token;
    }
    throw ended();
  };
  if (!current.signIn) return { url: current.url, token: current.token };
  let renewing: Promise<string> | undefined;
  const once = () => renewing ??= renew().finally(() => { renewing = undefined; });
  return {
    url: current.url, token: current.token,
    async access(refused) {
      const { token, signIn } = current!;
      return refused === token || (signIn?.expiresAt && signIn.expiresAt <= Date.now()) ? once() : token;
    },
  };
}

/** Ends the sign-in at the app too, where it offers that. Deleting our copy disconnects either way. */
export async function endSignIn(deps: Deps, credential: McpCredential | null) {
  const signIn = credential?.signIn;
  if (!signIn?.revocationEndpoint) return;
  const token = signIn.refreshToken || credential!.token;
  await askForTokens(deps, signIn, { token, token_type_hint: signIn.refreshToken ? "refresh_token" : "access_token" }, signIn.revocationEndpoint).then(r => r.body?.cancel()).catch(() => {});
}
