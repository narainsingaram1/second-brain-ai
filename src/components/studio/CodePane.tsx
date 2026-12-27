import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { runPython, shortTraceback, type RunResult } from "../../services/codeSandbox";
import { saveBlob } from "../../services/exportShared";
import { HighlightedCode } from "../HighlightedCode";
import { useSavedText } from "./useSavedText";

/** Source to read and edit in place, with the colors of the reading view under the caret. */
export function CodeEditor({ value, language, onSave, readOnly, label }: { value: string; language?: string; onSave: (text: string) => void; readOnly?: boolean; label: string }) {
  const { text, change, flush } = useSavedText(value, onSave), shown = readOnly ? value : text;
  const lines = shown.split("\n").length;
  return <div className="studio-code code-surface">
    <div className="studio-code-lines" aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join("\n")}</div>
    <div className="studio-code-body">
      <pre aria-hidden={!readOnly || undefined}><HighlightedCode code={shown} language={language} />{"\n"}</pre>
      {!readOnly && <textarea value={text} onChange={e => change(e.target.value)} onBlur={flush} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={label}
        onKeyDown={e => {
          if (e.key !== "Tab" || e.shiftKey) return;
          e.preventDefault();
          const field = e.currentTarget, from = field.selectionStart;
          change(`${text.slice(0, from)}  ${text.slice(field.selectionEnd)}`);
          requestAnimationFrame(() => field.setSelectionRange(from + 2, from + 2));
        }} />}
    </div>
  </div>;
}

export const isPython = (language?: string) => /^py(thon)?\d?$/i.test(language || "");
/** Runs a Python file and shows what it printed and drew. */
export function RunPanel({ code, onFix }: { code: string; onFix?: (problem: string) => void }) {
  const [status, setStatus] = useState(""), [result, setResult] = useState<RunResult | null>(null), [failed, setFailed] = useState("");
  const [images, setImages] = useState<string[]>([]), stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => () => images.forEach(URL.revokeObjectURL), [images]);
  const run = async () => {
    const controller = stop.current = new AbortController();
    setStatus("Starting Python"); setResult(null); setFailed(""); setImages([]);
    try {
      const made = await runPython({ code, signal: controller.signal, onStatus: setStatus });
      setResult(made);
      setImages(made.made.filter(m => m.bytes && /\.(png|jpe?g|webp|gif)$/i.test(m.name)).map(m => URL.createObjectURL(new Blob([m.bytes!]))));
    } catch (error) { setFailed(controller.signal.aborted ? "Stopped." : error instanceof Error ? error.message : "The code could not run."); }
    finally { setStatus(""); }
  };
  const problem = result?.error ? shortTraceback(result.error) : "", others = result?.made.filter(m => m.bytes && !/\.(png|jpe?g|webp|gif)$/i.test(m.name)) || [];
  return <section className="studio-run" aria-label="Output">
    <div className="studio-run-bar">
      {status ? <button type="button" className="studio-button" onClick={() => stop.current?.abort()}><Square size={12} fill="currentColor" />Stop</button>
        : <button type="button" className="studio-button is-main" onClick={() => void run()}><Play size={13} fill="currentColor" />Run</button>}
      <span role="status">{status || (result && !result.error ? "Finished" : "")}</span>
      {problem && onFix && <button type="button" className="studio-button" onClick={() => onFix(problem)}>Ask Iris to fix it</button>}
    </div>
    {(result || failed) && <div className="studio-run-output">
      {result && (result.printed || result.value) && <pre>{[result.printed.trimEnd(), result.value].filter(Boolean).join("\n")}</pre>}
      {images.map((url, i) => <img key={url} src={url} alt={`Figure ${i + 1}`} />)}
      {others.map(m => <button key={m.name} type="button" className="studio-button" onClick={() => saveBlob(new Blob([m.bytes!]), m.name.split("/").pop()!)}>Download {m.name}</button>)}
      {(problem || failed) && <pre className="is-error">{problem || failed}</pre>}
      {result && !result.error && !result.printed && !result.value && !result.made.length && <p>It ran, and printed nothing.</p>}
    </div>}
  </section>;
}
