import { useEffect, useRef, useState } from "react";
import { sandboxUrl } from "../../services/codeSandbox";
import { useDark } from "../studio/DocumentView";

const NAMES: Record<string, string> = { ink: "--workspace-ink", muted: "--workspace-muted", line: "--workspace-line", surface: "--workspace-panel", raised: "--workspace-raised", good: "--workspace-success", bad: "--workspace-danger", "chart-1": "--viz-1", "chart-2": "--viz-2", "chart-3": "--viz-3", "chart-4": "--viz-4", "chart-5": "--viz-5", "chart-6": "--viz-6", "chart-7": "--viz-7", "chart-8": "--viz-8" };
// The figure reports its height so the card can fit it; nothing else comes back.
const SIZER = `<script>(function(){var had=0,n=0,t=function(){var b=document.body;if(!b)return;var h=Math.ceil(b.offsetHeight||b.scrollHeight);if(Math.abs(h-had)<2||n>40)return;had=h;n++;parent.postMessage({type:"page-size",height:h},"*")};addEventListener("load",t);if(window.ResizeObserver)new ResizeObserver(t).observe(document.body);t()})()</script>`;
/** The figure's HTML with the app's colors and type as variables, so it looks at home in either theme. */
export function framePage(html: string, color: (name: string) => string): string {
  const style = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{${Object.entries(NAMES).map(([k, v]) => `--${k}:${color(v).replace(/[;{}<]/g, "")}`).join(";")}}*{box-sizing:border-box}html,body{margin:0;background:transparent}body{color:var(--ink);font:14px/1.5 Geist,-apple-system,"Segoe UI",sans-serif;overflow-x:hidden}svg,canvas,img{display:block;max-width:100%}button,input,select{font:inherit;color:inherit}button,select,input:not([type]),input[type=text],input[type=number]{padding:5px 10px;border:1px solid var(--line);border-radius:8px;background:var(--raised)}input[type=range]{accent-color:var(--chart-1)}</style>`;
  if (!/<html|<!doctype|<body/i.test(html)) return `<!doctype html><html><head>${style}</head><body>${html}${SIZER}</body></html>`;
  const head = /<head[^>]*>/i.exec(html), styled = head ? html.slice(0, head.index + head[0].length) + style + html.slice(head.index + head[0].length) : html.replace(/^(\s*<!doctype[^>]*>)?/i, m => (m || "<!doctype html>") + style), end = styled.search(/<\/body\s*>/i);
  return end < 0 ? styled + SIZER : styled.slice(0, end) + SIZER + styled.slice(end);
}

/** A figure the assistant wrote itself, for anything the blocks don't cover. It runs with no network and no way to see the app. */
export function CustomFigure({ html, title, height }: { html: string; title: string; height?: number }) {
  const frame = useRef<HTMLIFrameElement>(null), ready = useRef(false), dark = useDark(), latest = useRef<() => void>(() => {});
  const [size, setSize] = useState(height || 280), [problem, setProblem] = useState("");
  latest.current = () => {
    const style = getComputedStyle(frame.current!);
    frame.current!.contentWindow?.postMessage({ type: "page", html: framePage(html, name => style.getPropertyValue(name).trim()) }, "*");
  };
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      if (event.data?.type === "ready") { ready.current = true; latest.current(); }
      else if (event.data?.type === "page-size" && !height) { const h = Number(event.data.height); if (h > 0) setSize(Math.min(1200, Math.max(60, h))); }
      else if (event.data?.type === "page-error") setProblem(String(event.data.message).slice(0, 200));
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, [height]);
  useEffect(() => { if (ready.current) { setProblem(""); latest.current(); } }, [html, dark]);
  return <div className="view-custom">
    <iframe ref={frame} src={sandboxUrl()} sandbox="allow-scripts allow-pointer-lock" title={title} style={{ height: size }} />
    {problem && <p className="viz-note" role="status">Part of this figure didn’t run: {problem}</p>}
  </div>;
}
