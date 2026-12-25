import { memo, useMemo } from "react";
import { detectCodeLanguage, tokenizeCode } from "../utils/highlightCode";
import "../code.css";

/** Code with VS Code colors, for anywhere React renders it. The `code-surface` class on a parent sets the palette. */
export const HighlightedCode = memo(function HighlightedCode({ code, language }: { code: string; language?: string | null }) {
  const tokens = useMemo(() => tokenizeCode(code, language || detectCodeLanguage(code)), [code, language]);
  return <code>{tokens.map((token, i) => (token.kind === "plain" ? token.text : <span key={i} className={`tok-${token.kind}`}>{token.text}</span>))}</code>;
});
