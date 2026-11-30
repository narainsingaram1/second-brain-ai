import React, { useEffect, useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { formatMathEquation } from "../utils/math";
import { getCachedKatex, loadKatex, renderKatexHtml, type KatexRenderer } from "../utils/katexLoader";

interface MathFormulaProps {
  latex: string;
  display?: boolean;
  className?: string;
}

async function writeClipboardText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

/**
 * Renders inline or display LaTeX via lazy-loaded KaTeX.
 * Always preserves the source LaTeX in `data-latex` / `data-display` so text selection,
 * Ctrl/Cmd+C, Quote, and equation copy buttons always output clean LaTeX.
 */
export const MathFormula: React.FC<MathFormulaProps> = React.memo(({ latex, display = false, className = "" }) => {
  const [katex, setKatex] = useState<KatexRenderer | null>(() => getCachedKatex());
  const [copiedMode, setCopiedMode] = useState<"dollar" | "latex" | null>(null);

  useEffect(() => {
    if (katex) return;
    let cancelled = false;
    void loadKatex()
      .then(loaded => { if (!cancelled) setKatex(loaded); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [katex]);

  const html = useMemo(() => (katex ? renderKatexHtml(katex, latex, display) : ""), [katex, latex, display]);

  const copyEquation = async (style: "dollar" | "latex") => {
    try {
      await writeClipboardText(formatMathEquation(latex, display, style));
      setCopiedMode(style);
      setTimeout(() => setCopiedMode(null), 1500);
    } catch { /* Clipboard unavailable. */ }
  };

  if (!display) {
    return (
      <span
        data-latex={latex}
        data-display="false"
        className={`synapse-math-inline ${className}`.trim()}
      >
        {html ? (
          <span dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code className="synapse-math-fallback">{latex}</code>
        )}
      </span>
    );
  }

  return (
    <div
      data-latex={latex}
      data-display="true"
      className={`synapse-math-block group ${className}`.trim()}
    >
      <div className="synapse-math-actions" aria-label="Copy equation">
        <button
          type="button"
          onClick={() => void copyEquation("dollar")}
          title="Copy Markdown LaTeX ($$...$$)"
          aria-label="Copy Markdown LaTeX"
          className="synapse-math-copy-btn"
        >
          {copiedMode === "dollar" ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
          <span>{copiedMode === "dollar" ? "Copied" : "$$"}</span>
        </button>
        <button
          type="button"
          onClick={() => void copyEquation("latex")}
          title="Copy Standard LaTeX (\\[...\\])"
          aria-label="Copy Standard LaTeX"
          className="synapse-math-copy-btn"
        >
          {copiedMode === "latex" ? <Check className="w-3 h-3 text-emerald-500" /> : <span>{"\\[\\]"}</span>}
        </button>
      </div>
      <div className="synapse-math-scroll">
        {html ? (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="synapse-math-fallback"><code>{latex}</code></pre>
        )}
      </div>
    </div>
  );
});
