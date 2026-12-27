import { useEffect, useRef, useState } from "react";
import { sandboxUrl } from "../../services/codeSandbox";

export interface PageProblem { message: string; line: number }
/** An interactive page, running in the sandbox: it can't see the app, the account or the internet. */
export function PagePane({ html, title, onProblems }: { html: string; title: string; onProblems: (problems: PageProblem[]) => void }) {
  const frame = useRef<HTMLIFrameElement>(null), latest = useRef(html), ready = useRef(false), report = useRef(onProblems);
  latest.current = html; report.current = onProblems;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let problems: PageProblem[] = [];
    const timer = setTimeout(() => { if (!ready.current) setFailed(true); }, 12_000);
    const hear = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === "ready") { ready.current = true; setFailed(false); frame.current!.contentWindow!.postMessage({ type: "page", html: latest.current }, "*"); }
      else if (event.data?.type === "page-error" && problems.length < 5) report.current(problems = [...problems, { message: String(event.data.message).slice(0, 500), line: Number(event.data.line) || 0 }]);
    };
    addEventListener("message", hear);
    return () => { clearTimeout(timer); removeEventListener("message", hear); };
  }, []);
  return <div className="studio-page">
    {failed && <p className="studio-note" role="alert">This page can't run here. Download it to open it in your browser.</p>}
    <iframe ref={frame} src={sandboxUrl()} sandbox="allow-scripts allow-pointer-lock" title={title} />
  </div>;
}
