import { studyFence } from "./StudyDiagram";
import { splitInlineMathAndCode } from "../../utils/math";
import { MathFormula } from "../MathFormula";

function renderInlineBold(text: string, keyPrefix: string) {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) => {
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={`${keyPrefix}-${i}`}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

/** Inline study text: `code` stays monospaced, **bold** stays bold, and math equations render via KaTeX. */
export function StudyText({ text }: { text: string }) {
  return <>{splitInlineMathAndCode(text).map((seg, i) => {
    if (seg.type === "code") return <code key={i} className="ac-code">{seg.value}</code>;
    if (seg.type === "math") return <MathFormula key={i} latex={seg.latex} display={seg.display} />;
    return <span key={i}>{renderInlineBold(seg.value, `b-${i}`)}</span>;
  })}</>;
}

/**
 * Prompts, answers, explanations and flashcards: fenced blocks become code (or diagrams), the rest is text with
 * inline code. Uses only spans and figures, so it can sit inside a flashcard button.
 */
export function StudyRich({ text }: { text: string }) {
  return <>{text.split(/(```[^\n]*\n[\s\S]*?```)/g).map((part, i) => {
    const fence = part.match(/^```([^\n]*)\n([\s\S]*?)```$/);
    if (fence) return <span key={i} className="ac-rich-block">{studyFence(fence[1], fence[2].replace(/\n$/, ""), true)}</span>;
    const trimmed = part.replace(/^\n+|\n+$/g, "");
    return trimmed ? <span key={i} className="ac-rich-text"><StudyText text={trimmed} /></span> : null;
  })}</>;
}
