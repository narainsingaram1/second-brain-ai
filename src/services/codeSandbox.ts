import { MAX_FILE_BYTES } from "../utils/studioFiles";

/**
 * Runs Python the assistant wrote, on the user's own device: Pyodide in a worker, inside a frame with no origin and no
 * network (public/studio-sandbox.html). The code can only see the files handed to it and can only hand files back.
 */
declare global { interface Window { __TAURI_INTERNALS__?: unknown } }
/** The desktop app's own pages can't run other scripts, so it uses the sandbox page of the web app. */
export function sandboxUrl(): string {
  const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window, hosted = import.meta.env.VITE_PUBLIC_APP_URL;
  return `${desktop && hosted ? hosted : ""}/studio-sandbox.html`;
}

export interface InputFile { name: string; bytes: ArrayBuffer }
export interface MadeFile { name: string; size: number; bytes?: ArrayBuffer }
export interface RunResult { printed: string; value: string; error: string; made: MadeFile[] }

/** Loading Python and its packages can be slow the first time; the code itself gets less. */
const START_MS = 120_000, RUN_MS = 60_000, IDLE_MS = 5 * 60_000;
interface Sandbox { frame: HTMLIFrameElement; ready: Promise<void> }
let sandbox: Sandbox | undefined, idle: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function open(): Sandbox {
  if (sandbox?.frame.isConnected) return sandbox;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none";
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { removeEventListener("message", hear); reject(new Error("Code can't run in this version of the app.")); }, 15_000);
    const hear = (event: MessageEvent) => { if (event.source !== frame.contentWindow || event.data?.type !== "ready") return; clearTimeout(timer); removeEventListener("message", hear); resolve(); };
    addEventListener("message", hear);
  });
  ready.catch(close);
  frame.src = sandboxUrl();
  document.body.append(frame);
  return sandbox = { frame, ready };
}
function close() { sandbox?.frame.remove(); sandbox = undefined; }

export interface RunRequest { code: string; files?: InputFile[]; signal?: AbortSignal; onStatus?: (message: string) => void }
/** One run at a time; each starts with a clean folder and no variables from the last. */
export function runPython(request: RunRequest): Promise<RunResult> {
  const next = queue.then(() => runNow(request));
  queue = next.catch(() => {});
  return next;
}
async function runNow({ code, files = [], signal, onStatus }: RunRequest): Promise<RunResult> {
  signal?.throwIfAborted();
  clearTimeout(idle);
  const box = open();
  await box.ready;
  const id = crypto.randomUUID();
  try {
    return await new Promise<RunResult>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const limit = (ms: number, message: string) => { clearTimeout(timer); timer = setTimeout(() => stop(new Error(message)), ms); };
      const finish = () => { clearTimeout(timer); removeEventListener("message", hear); signal?.removeEventListener("abort", abort); };
      /** Python can't be interrupted politely, so the whole sandbox goes; the next run starts a new one. */
      const stop = (error: unknown) => { finish(); close(); reject(error); };
      const abort = () => stop(signal!.reason);
      const hear = (event: MessageEvent) => {
        if (event.source !== box.frame.contentWindow) return;
        const data = event.data || {};
        if (data.type === "status") onStatus?.(String(data.message).slice(0, 120));
        else if (data.type === "started" && data.id === id) { onStatus?.("Running the code"); limit(RUN_MS, `The code was stopped after ${RUN_MS / 1000} seconds. Make it do less work.`); }
        else if (data.type === "crashed") stop(new Error("Python stopped unexpectedly, most likely out of memory. Use less data."));
        else if (data.type === "result" && data.id === id) {
          finish();
          if (data.broken) close();
          resolve({ printed: String(data.printed || ""), value: String(data.value || ""), error: String(data.error || ""), made: Array.isArray(data.made) ? data.made : [] });
        }
      };
      addEventListener("message", hear);
      signal?.addEventListener("abort", abort, { once: true });
      limit(START_MS, "Python took too long to load. Check the internet connection and try again.");
      box.frame.contentWindow!.postMessage({ type: "run", id, code, files }, "*");
    });
  } finally { idle = setTimeout(close, IDLE_MS); }
}

/** The useful end of a Python error: the line that failed and why, without the runtime's own frames. */
export function shortTraceback(error: string): string {
  const lines = error.trim().split("\n"), from = lines.findIndex(l => /File "code\.py"/.test(l));
  return (from < 0 ? lines.slice(-6) : lines.slice(from)).join("\n").slice(-2500);
}
export const isTextOutput = (name: string) => /\.(csv|tsv|txt|md|json|html?|py|js|ts|css|sql|xml|ya?ml|tex)$/i.test(name);
export const fitsAsFile = (bytes: number) => bytes <= MAX_FILE_BYTES;
