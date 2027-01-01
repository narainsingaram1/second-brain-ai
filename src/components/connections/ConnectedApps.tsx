import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Blocks, CheckCircle2, ExternalLink, RefreshCw } from "lucide-react";
import { connectApp, connectedApps, disconnectApp, goToSignIn, takeSignInResult, watchApp, type AppSignIn, type ConnectedApp, type ConnectResult } from "../../services/appUpdates";

const WATCHES: Record<string, string> = {
  google: "New email, replies you're waiting on, and calendar changes. The sender, subject and first line of new email go to your AI provider to sort what needs you.",
  github: "Review requests, things assigned to you, and mentions.",
};
const TIERS: [string, string][] = [["read", "Runs by itself"], ["external_reversible", "Asks you first"], ["external_irreversible", "Asks, then confirms"]];
const field = "w-full px-3 py-2 rounded-lg border border-line bg-transparent text-xs";
const button = "px-3 py-1.5 rounded-lg border border-line text-xs font-semibold disabled:opacity-50";

const EMPTY = { name: "", url: "", token: "", clientId: "", clientSecret: "" };

/** Apps beyond Google, and which connected apps are watched for news. Tokens and sign-ins go straight to the server and are never shown again. */
export function ConnectedApps() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [adding, setAdding] = useState<"github" | "mcp" | null>(null);
  const [form, setForm] = useState(EMPTY);
  /** What the app asked for instead of connecting: a sign-in, or its own registration of Synapse. */
  const [signIn, setSignIn] = useState<AppSignIn | null>(null);
  const [register, setRegister] = useState("");
  const [busy, setBusy] = useState(false);
  const [result] = useState(takeSignInResult);
  const [error, setError] = useState(result?.ok === false ? result.text : "");
  useEffect(() => { connectedApps().then(setApps).catch(e => setError(e.message)); }, []);
  const run = async (work: () => Promise<ConnectedApp[]>) => {
    setBusy(true); setError("");
    try { setApps(await work()); return true; } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again."); return false; } finally { setBusy(false); }
  };
  const open = (kind: "github" | "mcp" | null) => { setAdding(kind); setForm(EMPTY); setSignIn(null); setRegister(""); setError(""); };
  const connect = async (app: Parameters<typeof connectApp>[0]) => {
    setBusy(true); setError("");
    let next: ConnectResult;
    try { next = await connectApp(app); } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again."); return; } finally { setBusy(false); }
    if (next.signIn) { setSignIn(next.signIn); setAdding(null); }
    else if (next.needsClient) { setAdding("mcp"); setRegister(next.needsClient.redirectUri); }
    else if (next.connections) { setApps(next.connections); open(null); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (adding) void connect({ provider: adding, token: form.token, ...(adding === "mcp" ? { name: form.name, url: form.url, clientId: form.clientId, clientSecret: form.clientSecret } : {}) }); };
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));

  return <div className="space-y-2" data-iris-off="Connected apps: the user adds them and enters their tokens.">
    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5"><Blocks className="w-4 h-4 text-muted" />Apps Iris can use</h4>
    {result?.ok && <p role="status" className="p-3 rounded-2xl text-xs bg-raised border border-line flex items-center gap-2"><CheckCircle2 className="w-4 h-4 shrink-0" />{result.text}</p>}
    {!apps && !error && <p className="text-xs text-muted flex items-center gap-2"><RefreshCw className="w-3 h-3 animate-spin" />Checking your apps…</p>}
    {apps?.map(app => <div key={app.provider} className="rounded-2xl border border-line p-3.5 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto"><strong>{app.label}</strong> · {app.account}</span>
        {app.provider !== "google" && <button type="button" disabled={busy} className={button} onClick={() => { if (window.confirm(`Disconnect ${app.label}? Iris loses access and ${app.signIn ? `your sign-in is deleted here. ${app.label} may still list Synapse as allowed; you can remove it there.` : `its token is deleted here. To cancel the token itself, do that in ${app.label}.`}`)) void run(() => disconnectApp(app.provider)); }}>Disconnect</button>}
      </div>
      {app.status !== "active" && <p className="text-amber-700 dark:text-amber-300">{app.lastError || "Access expired."} {app.provider === "google" ? "Reconnect Google above." : app.signIn ? "" : "Connect it again below with a new token."}</p>}
      {app.status !== "active" && app.signIn && <button type="button" disabled={busy} className={button} onClick={() => { open(null); void connect({ provider: app.provider }); }}>Sign in again</button>}
      {WATCHES[app.provider] && <label className="flex items-start gap-2.5 cursor-pointer">
        <input type="checkbox" className="mt-0.5" checked={app.watch} disabled={busy || app.status !== "active"} onChange={e => void run(() => watchApp(app.provider, e.target.checked))} />
        <span><strong>Tell me what's new</strong><br /><span className="text-muted">{WATCHES[app.provider]}</span></span>
      </label>}
      {app.tools.length > 0 && <details><summary className="cursor-pointer text-muted">{app.tools.length} things Iris can do</summary>
        {TIERS.map(([tier, label]) => { const tools = app.tools.filter(t => t.tier === tier); return tools.length > 0 && <p key={tier} className="mt-2"><strong>{label}:</strong> {tools.map(t => t.name).join(", ")}</p>; })}</details>}
    </div>)}
    {signIn ? <div className="rounded-2xl border border-line p-3.5 space-y-3 text-xs">
      <p><strong>{signIn.app}</strong> wants you to sign in at <strong>{signIn.host}</strong>. Continue only if you recognize that address. You'll come back here afterwards.</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={`${button} bg-slate-900 text-white dark:bg-white dark:text-slate-950`} onClick={() => goToSignIn(signIn)}>Continue to {signIn.host}<ExternalLink className="w-3.5 h-3.5 inline ml-1" /></button><button type="button" className={button} onClick={() => open(null)}>Cancel</button></div>
    </div> : adding ? <form onSubmit={submit} className="rounded-2xl border border-line p-3.5 space-y-3 text-xs">
      {adding === "github" ? <p className="text-muted">Create a <a className="underline text-ink" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">fine-grained token</a> for the repositories you choose, with Issues and Pull requests set to read and write, then paste it here.</p>
        : <p className="text-muted">Any app with an MCP server. If it uses a sign-in page, leave the token empty and you'll be sent there. Add only servers you trust.</p>}
      {adding === "mcp" && <><label className="block space-y-1"><span>Name</span><input className={field} required maxLength={40} value={form.name} onChange={set("name")} placeholder="Linear" /></label>
        <label className="block space-y-1"><span>Server address</span><input className={field} required type="url" value={form.url} onChange={set("url")} placeholder="https://…/mcp" /></label></>}
      <label className="block space-y-1"><span>{adding === "github" ? "Token" : "Token (only if it gave you one)"}</span><input className={field} type="password" autoComplete="off" required={adding === "github"} value={form.token} onChange={set("token")} /></label>
      {register && <><p>This app only lets in apps you've registered with it. In its developer settings, add Synapse with the return address <code className="select-all break-all">{register}</code>, then enter what it gives you.</p>
        <label className="block space-y-1"><span>Client ID</span><input className={field} required autoComplete="off" value={form.clientId} onChange={set("clientId")} /></label>
        <label className="block space-y-1"><span>Client secret (if it gave one)</span><input className={field} type="password" autoComplete="off" value={form.clientSecret} onChange={set("clientSecret")} /></label></>}
      <div className="flex gap-2"><button type="submit" disabled={busy} className={`${button} bg-slate-900 text-white dark:bg-white dark:text-slate-950`}>{busy ? "Connecting…" : "Connect"}</button><button type="button" disabled={busy} className={button} onClick={() => open(null)}>Cancel</button></div>
    </form> : apps && <div className="flex flex-wrap gap-2">
      <button type="button" className={button} onClick={() => open("github")}>{apps.some(a => a.provider === "github") ? "Replace GitHub token" : "Connect GitHub"}</button>
      <button type="button" className={button} onClick={() => open("mcp")}>Connect another app</button>
    </div>}
    {error && <p role="alert" className="p-3 rounded-2xl text-xs flex items-center gap-2 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"><AlertTriangle className="w-4 h-4 shrink-0" />{error}</p>}
  </div>;
}
