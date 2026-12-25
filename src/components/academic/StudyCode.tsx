import type { ReactNode } from "react";
import { codeLanguageLabel, detectCodeLanguage, tokenizeCode } from "../../utils/highlightCode";
import "../../code.css";

/** Code in questions, answers and flashcards, with line numbers so a student can trace it. */
export function StudyCode({ code, language = "" }: { code: string; language?: string }) {
  const lang = language.trim().toLowerCase();
  const lines = code.replace(/\s+$/, "").split("\n");
  const numbered = lines.length >= 4;
  const source = lines.join("\n");
  // Tokenize the whole block (block comments span lines), then split the tokens back into lines.
  const rows: ReactNode[][] = [[]];
  tokenizeCode(source, lang || detectCodeLanguage(source)).forEach((token, t) => {
    token.text.split("\n").forEach((piece, i) => {
      if (i > 0) rows.push([]);
      if (piece) rows[rows.length - 1].push(token.kind === "plain" ? piece : <span key={`${t}-${i}`} className={`tok-${token.kind}`}>{piece}</span>);
    });
  });
  const label = codeLanguageLabel(lang);
  return (
    <figure className="ac-codeblock code-surface">
      {label && <figcaption>{label}</figcaption>}
      <pre><code>{rows.map((row, i) => (
        <span key={i} className="ac-code-line">{numbered && <span className="ac-line-no" aria-hidden="true">{i + 1}</span>}<span>{row.length ? row : " "}</span></span>
      ))}</code></pre>
    </figure>
  );
}
