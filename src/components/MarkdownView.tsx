import React, { useCallback, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { REFERENCE_TYPES } from "../utils/chatPresentation";
import { LINKABLE_TYPES, resolveWikiTarget, type LinkTargetType } from "../utils/noteLinks";
import { extractSelectionTextWithMath, isEscaped, matchBlockMathAtStart, splitInlineMathAndCode } from "../utils/math";
import { HighlightedCode } from "./HighlightedCode";
import { MathFormula } from "./MathFormula";
import { StudioImage } from "./studio/DocumentView";
import type { BrainState } from "../types";

interface MarkdownViewProps {
  content: string;
  incremental?: boolean;
  renderReference?: (type: string, id: string, before: string) => React.ReactNode;
  brainState?: BrainState | null;
  onNavigateRecord?: (type: LinkTargetType, id: string | null, label: string) => void;
  className?: string;
  onToggleCheckbox?: (lineIndex: number, newChecked: boolean) => void;
  /** Custom rendering for a fenced block. Return undefined to show it as code. `block` is its order among all fences. */
  renderFence?: (language: string, code: string, complete: boolean, block: number) => React.ReactNode | undefined;
}

type InlineToken =
  | { kind: "text"; value: string; index: number }
  | { kind: "bold"; value: string; index: number }
  | { kind: "italic"; value: string; index: number }
  | { kind: "strike"; value: string; index: number }
  | { kind: "code"; value: string; index: number }
  | { kind: "math"; latex: string; display: boolean; index: number }
  | { kind: "link"; label: string; href: string | undefined; index: number }
  | { kind: "recordLink"; targetType: LinkTargetType; targetId: string | null; label: string; syntax: "wiki" | "mention"; index: number }
  | { kind: "ref"; type: string; id: string; before: string; raw: string; index: number };

type MarkdownBlock =
  | { kind: "code"; key: string; blockId: number; language: string; code: string; complete: boolean; fenceIndex: number }
  | { kind: "math"; key: string; latex: string; complete: boolean }
  | { kind: "table"; key: string; headers: InlineToken[][]; rows: InlineToken[][][]; alignments: Array<"left" | "center" | "right"> }
  | { kind: "empty"; key: string }
  | { kind: "hr"; key: string }
  | { kind: "heading"; key: string; level: 1 | 2 | 3 | 4; tokens: InlineToken[] }
  | { kind: "quote"; key: string; lines: InlineToken[][] }
  | { kind: "task"; key: string; lineNum: number; checked: boolean; tokens: InlineToken[] }
  | { kind: "bullet"; key: string; tokens: InlineToken[] }
  | { kind: "numbered"; key: string; number: string; tokens: InlineToken[] }
  | { kind: "image"; key: string; src: string; alt: string }
  | { kind: "paragraph"; key: string; tokens: InlineToken[] };

const INLINE_REGEX = new RegExp(
  `(\\*\\*([^*]+)\\*\\*|\\*([^*]+)\\*|~~([^~]+)~~|\`([^\`]+)\`|@\\[([^\\]\\n]+)\\]\\(synapse:\\/\\/(${LINKABLE_TYPES.join("|")})\\/([^\\s)]+)\\)|\\[\\[([^\\[\\]\\n]+?)\\]\\]|\\[([^\\]]+)\\]\\(([^)]+)\\)|\\[(${REFERENCE_TYPES.join("|")}):([^\\]\\n]+)\\])`,
  "g",
);

function tokenizeInline(text: string): InlineToken[] {
  const segments = splitInlineMathAndCode(text);
  const tokens: InlineToken[] = [];
  let offset = 0;

  for (const seg of segments) {
    if (seg.type === "code") {
      tokens.push({ kind: "code", value: seg.value, index: offset });
      offset += seg.raw.length;
      continue;
    }
    if (seg.type === "math") {
      tokens.push({ kind: "math", latex: seg.latex, display: seg.display, index: offset });
      offset += seg.raw.length;
      continue;
    }

    const chunk = seg.value;
    INLINE_REGEX.lastIndex = 0;
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = INLINE_REGEX.exec(chunk)) !== null) {
      if (match.index > lastIdx) {
        tokens.push({ kind: "text", value: chunk.slice(lastIdx, match.index), index: offset + lastIdx });
      }
      const absIndex = offset + match.index;
      if (match[2]) {
        tokens.push({ kind: "bold", value: match[2], index: absIndex });
      } else if (match[3]) {
        tokens.push({ kind: "italic", value: match[3], index: absIndex });
      } else if (match[4]) {
        tokens.push({ kind: "strike", value: match[4], index: absIndex });
      } else if (match[5]) {
        tokens.push({ kind: "code", value: match[5], index: absIndex });
      } else if (match[6] && match[7] && match[8]) {
        tokens.push({
          kind: "recordLink",
          targetType: match[7] as LinkTargetType,
          targetId: match[8].trim(),
          label: match[6].trim(),
          syntax: "mention",
          index: absIndex,
        });
      } else if (match[9]) {
        const inner = match[9].trim();
        const typed = /^([a-z]+):([^|\s]+)\|(.+)$/.exec(inner);
        if (typed && (LINKABLE_TYPES as readonly string[]).includes(typed[1])) {
          tokens.push({
            kind: "recordLink",
            targetType: typed[1] as LinkTargetType,
            targetId: typed[2].trim(),
            label: typed[3].trim(),
            syntax: "wiki",
            index: absIndex,
          });
        } else {
          tokens.push({
            kind: "recordLink",
            targetType: "knowledge",
            targetId: null,
            label: inner,
            syntax: "wiki",
            index: absIndex,
          });
        }
      } else if (match[10] && match[11]) {
        const trimmed = match[11].trim();
        tokens.push({
          kind: "link",
          label: match[10],
          href: /^(https?:|mailto:|\/(?!\/)|#)/i.test(trimmed) ? trimmed : undefined,
          index: absIndex,
        });
      }
      if (match[12] && match[13]) {
        tokens.push({
          kind: "ref",
          type: match[12],
          id: match[13],
          before: text.slice(0, absIndex),
          raw: match[0],
          index: absIndex,
        });
      }
      lastIdx = INLINE_REGEX.lastIndex;
    }

    if (lastIdx < chunk.length) {
      tokens.push({ kind: "text", value: chunk.slice(lastIdx), index: offset + lastIdx });
    }
    offset += chunk.length;
  }
  return tokens;
}

interface MarkdownPrefix {
  text: string;
  lineCount: number;
  fenceCount: number;
  blocks: MarkdownBlock[];
}

export function parseMarkdownBlocks(content: string, cache?: { prefix?: MarkdownPrefix }): MarkdownBlock[] {
  const prefix = cache?.prefix && content.startsWith(cache.prefix.text) ? cache.prefix : undefined;
  const start = prefix?.text.length ?? 0;
  const lines = content.slice(start).split("\n");
  const blocks = prefix ? [...prefix.blocks] : [];
  const lineOffsets = [start];
  if (cache) {
    for (let i = 0; i < lines.length; i++) lineOffsets.push(lineOffsets[i] + lines[i].length + 1);
  }
  let stable = { offset: start, lineCount: prefix?.lineCount ?? 0, fenceCount: prefix?.fenceCount ?? 0, blockCount: blocks.length };

  let inCodeBlock = false;
  let codeBlockLanguage = "";
  let codeBlockLines: string[] = [];
  let codeBlockStartIdx = 0;
  let fenceCount = prefix?.fenceCount ?? 0;

  let inMathBlock: "" | "$$" | "\\[" | string = "";
  let mathLines: string[] = [];
  let mathStartIdx = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineIndex = (prefix?.lineCount ?? 0) + i;
    // Leave the last two lines open for incomplete text and table-header lookahead.
    // The loop skips whole tables, so a snapshot never starts in a table or an open fence/math block.
    if (cache && !inCodeBlock && !inMathBlock && i <= lines.length - 2) {
      stable = { offset: lineOffsets[i], lineCount: lineIndex, fenceCount, blockCount: blocks.length };
    }

    if (!inMathBlock && line.trim().startsWith("```")) {
      if (inCodeBlock) {
        blocks.push({
          kind: "code",
          key: `code-${codeBlockStartIdx}`,
          blockId: codeBlockStartIdx,
          language: codeBlockLanguage,
          code: codeBlockLines.join("\n"),
          complete: true,
          fenceIndex: fenceCount++,
        });
        inCodeBlock = false;
        codeBlockLanguage = "";
        codeBlockLines = [];
      } else {
        inCodeBlock = true;
        codeBlockLanguage = line.trim().slice(3).trim();
        codeBlockLines = [];
        codeBlockStartIdx = lineIndex;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockLines.push(line);
      continue;
    }

    const trimmed = line.trim();

    if (inMathBlock) {
      if (inMathBlock === "$$" && trimmed.endsWith("$$") && !isEscaped(trimmed, trimmed.length - 2)) {
        const tail = trimmed.slice(0, -2).trim();
        if (tail) mathLines.push(tail);
        const latex = mathLines.join("\n").trim();
        if (latex) blocks.push({ kind: "math", key: `math-${mathStartIdx}`, latex, complete: true });
        inMathBlock = "";
        mathLines = [];
        continue;
      }
      if (inMathBlock === "\\[" && trimmed.endsWith("\\]") && !isEscaped(trimmed, trimmed.length - 2)) {
        const tail = trimmed.slice(0, -2).trim();
        if (tail) mathLines.push(tail);
        const latex = mathLines.join("\n").trim();
        if (latex) blocks.push({ kind: "math", key: `math-${mathStartIdx}`, latex, complete: true });
        inMathBlock = "";
        mathLines = [];
        continue;
      }
      if (inMathBlock.startsWith("\\end{") && trimmed.endsWith(inMathBlock)) {
        mathLines.push(trimmed);
        blocks.push({ kind: "math", key: `math-${mathStartIdx}`, latex: mathLines.join("\n").trim(), complete: true });
        inMathBlock = "";
        mathLines = [];
        continue;
      }
      mathLines.push(line);
      continue;
    }

    // Single-line display math blocks (`$$...$$`, `\[...\]`, `\begin{...}...\end{...}`)
    const singleLineBlock = matchBlockMathAtStart(trimmed);
    if (singleLineBlock) {
      blocks.push({ kind: "math", key: `math-${lineIndex}`, latex: singleLineBlock.latex, complete: true });
      continue;
    }

    // Multi-line display math openers
    if (trimmed.startsWith("$$")) {
      inMathBlock = "$$";
      mathStartIdx = lineIndex;
      const first = trimmed.slice(2).trim();
      mathLines = first ? [first] : [];
      continue;
    }
    if (trimmed.startsWith("\\[")) {
      inMathBlock = "\\[";
      mathStartIdx = lineIndex;
      const first = trimmed.slice(2).trim();
      mathLines = first ? [first] : [];
      continue;
    }
    const envOpen = /^\\begin\{(align\*?|equation\*?|gather\*?|multline\*?|flalign\*?|alignat\*?|split|cases|dcases|rcases|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|smallmatrix)\}/.exec(trimmed);
    if (envOpen) {
      inMathBlock = `\\end{${envOpen[1]}}`;
      mathStartIdx = lineIndex;
      mathLines = [trimmed];
      continue;
    }

    if (line.includes("|") && lines[i + 1]?.includes("|")) {
      const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
      const headers = cells(line);
      const separators = cells(lines[i + 1]);
      if (headers.length === separators.length && separators.every(cell => /^:?-{3,}:?$/.test(cell))) {
        const rows: string[][] = [];
        let end = i + 2;
        while (end < lines.length && lines[end].trim() && lines[end].includes("|")) { rows.push(cells(lines[end])); end++; }
        const alignments = separators.map(sep => (sep.startsWith(":") && sep.endsWith(":") ? "center" : sep.endsWith(":") ? "right" : "left") as "left" | "center" | "right");
        blocks.push({
          kind: "table",
          key: `table-${lineIndex}`,
          headers: headers.map(tokenizeInline),
          rows: rows.map(row => headers.map((_, index) => tokenizeInline(row[index] || ""))),
          alignments,
        });
        i = end - 1;
        continue;
      }
    }

    // Only images the app stored itself: a picture from the web would tell its server that it was looked at.
    const image = /^!\[([^\]]*)\]\((synapse-img:[a-f0-9]{32}\.\w+)\)$/.exec(trimmed);
    if (image) { blocks.push({ kind: "image", key: `image-${lineIndex}`, alt: image[1], src: image[2] }); continue; }
    if (!trimmed) { blocks.push({ kind: "empty", key: `empty-${lineIndex}` }); continue; }
    if (trimmed === "---" || trimmed === "***" || trimmed === "___") { blocks.push({ kind: "hr", key: `hr-${lineIndex}` }); continue; }
    if (line.startsWith("# ")) { blocks.push({ kind: "heading", key: `h1-${lineIndex}`, level: 1, tokens: tokenizeInline(line.slice(2)) }); continue; }
    if (line.startsWith("## ")) { blocks.push({ kind: "heading", key: `h2-${lineIndex}`, level: 2, tokens: tokenizeInline(line.slice(3)) }); continue; }
    if (line.startsWith("### ")) { blocks.push({ kind: "heading", key: `h3-${lineIndex}`, level: 3, tokens: tokenizeInline(line.slice(4)) }); continue; }
    if (line.startsWith("#### ")) { blocks.push({ kind: "heading", key: `h4-${lineIndex}`, level: 4, tokens: tokenizeInline(line.slice(5)) }); continue; }
    if (/^\s*>/.test(line)) {
      // Consecutive `>` lines (including bare `>` spacers) form one blockquote.
      const quoteLines: InlineToken[][] = [];
      let end = i;
      while (end < lines.length && /^\s*>/.test(lines[end])) {
        const text = lines[end].replace(/^\s*> ?/, "");
        quoteLines.push(text.trim() ? tokenizeInline(text) : []);
        end++;
      }
      blocks.push({ kind: "quote", key: `quote-${lineIndex}`, lines: quoteLines });
      i = end - 1;
      continue;
    }

    const taskMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      blocks.push({ kind: "task", key: `task-${lineIndex}`, lineNum: lineIndex, checked: taskMatch[2].toLowerCase() === "x", tokens: tokenizeInline(taskMatch[3]) });
      continue;
    }

    const listMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
    if (listMatch) {
      blocks.push({ kind: "bullet", key: `bullet-${lineIndex}`, tokens: tokenizeInline(listMatch[2]) });
      continue;
    }

    const numMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (numMatch) {
      blocks.push({ kind: "numbered", key: `num-${lineIndex}`, number: numMatch[2], tokens: tokenizeInline(numMatch[3]) });
      continue;
    }

    blocks.push({ kind: "paragraph", key: `p-${lineIndex}`, tokens: tokenizeInline(line) });
  }

  if (inCodeBlock) {
    blocks.push({
      kind: "code",
      key: `code-${codeBlockStartIdx}`,
      blockId: codeBlockStartIdx,
      language: codeBlockLanguage,
      code: codeBlockLines.join("\n"),
      complete: false,
      fenceIndex: fenceCount,
    });
  }

  if (inMathBlock) {
    const latex = mathLines.join("\n").trim();
    if (latex) {
      blocks.push({
        kind: "math",
        key: `math-${mathStartIdx}`,
        latex,
        complete: false,
      });
    }
  }

  if (cache) {
    cache.prefix = {
      text: content.slice(0, stable.offset),
      lineCount: stable.lineCount,
      fenceCount: stable.fenceCount,
      blocks: blocks.slice(0, stable.blockCount),
    };
  }
  return blocks;
}

const MarkdownViewInner: React.FC<MarkdownViewProps> = ({
  content,
  incremental = false,
  className = "",
  onToggleCheckbox,
  renderReference,
  brainState,
  onNavigateRecord,
  renderFence,
}) => {
  const [copiedBlock, setCopiedBlock] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const cache = useRef<{ prefix?: MarkdownPrefix }>({});
  const blocks = useMemo(() => {
    if (!incremental) cache.current.prefix = undefined;
    return parseMarkdownBlocks(content, incremental ? cache.current : undefined);
  }, [content, incremental]);

  const handleCopyCode = useCallback((code: string, idx: number) => {
    navigator.clipboard.writeText(code);
    setCopiedBlock(idx);
    setTimeout(() => setCopiedBlock(null), 2000);
  }, []);

  const handleCopySelection = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const selection = typeof window === "undefined" ? null : window.getSelection();
    if (!selection || selection.isCollapsed || !rootRef.current) return;
    const range = selection.getRangeAt(0);
    if (!rootRef.current.contains(range.commonAncestorContainer)) return;
    const host = document.createElement("div");
    host.appendChild(range.cloneContents());
    const commonEl = range.commonAncestorContainer.nodeType === 1
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
    if (!host.querySelector("[data-latex], .katex") && !commonEl?.closest?.("[data-latex], .katex")) return;
    const text = extractSelectionTextWithMath(rootRef.current, selection);
    if (!text) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
  };

  const renderInline = useCallback((tokens: InlineToken[]): React.ReactNode[] =>
    tokens.map((tok, i) => {
      switch (tok.kind) {
        case "text": return tok.value;
        case "bold": return <strong key={tok.index} className="font-extrabold text-ink">{tok.value}</strong>;
        case "italic": return <em key={tok.index} className="italic text-slate-800 dark:text-slate-200">{tok.value}</em>;
        case "strike": return <del key={tok.index} className="line-through text-slate-400 dark:text-slate-500">{tok.value}</del>;
        case "code": return (
          <code key={tok.index} className="px-1.5 py-0.5 rounded-md bg-raised text-rose-600 dark:text-rose-400 font-mono text-[11px] font-semibold [overflow-wrap:anywhere] break-words">
            {tok.value}
          </code>
        );
        case "math": return <MathFormula key={`${tok.index}-${i}`} latex={tok.latex} display={tok.display} />;
        case "link": return (
          <a key={tok.index} href={tok.href} target="_blank" rel="noopener noreferrer" className="text-muted dark:text-slate-400 underline underline-offset-2 hover:opacity-80 transition-opacity">
            {tok.label}
          </a>
        );
        case "recordLink": {
          const resolved = tok.targetId
            ? { type: tok.targetType, id: tok.targetId, label: tok.label }
            : resolveWikiTarget(tok.label, brainState);
          return (
            <button
              key={`${tok.index}-${i}`}
              type="button"
              onClick={() => onNavigateRecord?.(resolved.type, resolved.id, resolved.label)}
              className={`nx-record-pill nx-pill-${resolved.type}`}
              title={`Open ${resolved.type === "knowledge" ? "note" : resolved.type}: ${resolved.label}`}
            >
              {resolved.label}
            </button>
          );
        }
        case "ref": return (
          <React.Fragment key={`${tok.index}-${i}`}>
            {renderReference ? renderReference(tok.type, tok.id, tok.before) : tok.raw}
          </React.Fragment>
        );
      }
    }), [brainState, onNavigateRecord, renderReference]);

  const renderBlock = useCallback((block: MarkdownBlock): React.ReactNode => {
    switch (block.kind) {
      case "code": {
        if (!block.complete && !block.code) return null;
        const custom = renderFence?.(block.language, block.code, block.complete, block.fenceIndex);
        if (custom !== undefined) return <React.Fragment key={block.key}>{custom}</React.Fragment>;
        return (
          <div key={block.key} className="markdown-code-block code-surface relative my-4 rounded-2xl bg-slate-900 border border-slate-800 dark:border-slate-800 shadow-md overflow-hidden text-xs">
            <div className="markdown-code-header flex items-center justify-between px-4 py-2 bg-slate-950/80 border-b border-slate-800/80 text-[11px] text-slate-400 font-mono">
              <span>{block.language || "code"}</span>
              {block.complete && <button type="button" onClick={() => handleCopyCode(block.code, block.blockId)} className="flex items-center gap-1 hover:text-white transition-colors">
                {copiedBlock === block.blockId ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>}
            </div>
            <pre className="p-4 text-slate-200 overflow-x-auto font-mono text-[11px] leading-relaxed">
              <HighlightedCode code={block.code} language={block.language} />
            </pre>
          </div>
        );
      }
      case "math":
        return (<MathFormula key={block.key} latex={block.latex} display />);
      case "table":
        return (
          <div key={block.key} className="chat-table-container">
            <table className="chat-table">
              <thead>
                <tr>{block.headers.map((header, index) => <th key={index} style={{ textAlign: block.alignments[index] }}>{renderInline(header)}</th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>{row.map((cell, index) => <td key={index} style={{ textAlign: block.alignments[index] }}>{renderInline(cell)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "image":
        return <figure key={block.key} className="markdown-image"><StudioImage src={block.src} alt={block.alt} />{block.alt && <figcaption>{block.alt}</figcaption>}</figure>;
      case "empty":
        return (<div key={block.key} className="h-2.5" />);
      case "hr":
        return (<hr key={block.key} className="my-6 border-line" />);
      case "heading":
        if (block.level === 1) return (<h1 key={block.key} className="text-2xl font-black text-ink mt-6 mb-3 tracking-tight">{renderInline(block.tokens)}</h1>);
        if (block.level === 2) return (<h2 key={block.key} className="text-xl font-extrabold text-ink mt-5 mb-2.5 tracking-tight">{renderInline(block.tokens)}</h2>);
        if (block.level === 3) return (<h3 key={block.key} className="text-base font-bold text-slate-800 dark:text-slate-100 mt-4 mb-2 tracking-tight">{renderInline(block.tokens)}</h3>);
        return (<h4 key={block.key} className="text-sm font-bold text-slate-800 dark:text-slate-200 mt-3 mb-1.5">{renderInline(block.tokens)}</h4>);
      case "quote":
        return (
          <blockquote key={block.key} className="border-l-4 border-line pl-4 py-2 my-3 text-slate-700 dark:text-slate-300 italic bg-raised rounded-r-2xl font-medium">
            {block.lines.map((tokens, index) => tokens.length
              ? <div key={index}>{renderInline(tokens)}</div>
              : <div key={index} className="h-3" aria-hidden="true" />)}
          </blockquote>
        );
      case "task":
        return (
          <div key={block.key} className="markdown-task-line flex items-start gap-2.5 my-1.5 group select-none cursor-pointer" onClick={() => onToggleCheckbox?.(block.lineNum, !block.checked)}>
            <div className={`mt-0.5 w-4 h-4 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
              block.checked ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 group-hover:border-line"
            }`}>
              {block.checked && <Check className="w-3 h-3 stroke-[3]" />}
            </div>
            <span className={`text-xs leading-relaxed transition-all ${block.checked ? "line-through text-slate-400 dark:text-slate-500" : "text-slate-800 dark:text-slate-200"}`}>
              {renderInline(block.tokens)}
            </span>
          </div>
        );
      case "bullet":
        return (
          <div key={block.key} className="markdown-list-line flex items-start gap-2 my-1 text-xs">
            <span className="text-muted font-bold select-none">•</span>
            <span className="text-slate-800 dark:text-slate-200 leading-relaxed">{renderInline(block.tokens)}</span>
          </div>
        );
      case "numbered":
        return (
          <div key={block.key} className="markdown-list-line flex items-start gap-2 my-1 text-xs">
            <span className="text-slate-400 dark:text-slate-500 font-mono font-bold select-none min-w-[1.2rem]">{block.number}.</span>
            <span className="text-slate-800 dark:text-slate-200 leading-relaxed">{renderInline(block.tokens)}</span>
          </div>
        );
      case "paragraph":
        return (
          <p key={block.key} className="my-2 text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">
            {renderInline(block.tokens)}
          </p>
        );
    }
  }, [renderFence, renderInline, copiedBlock, handleCopyCode, onToggleCheckbox]);

  // The parser reuses completed blocks while streaming. Reuse their React elements too.
  const renderedBlocks = useMemo(() => new WeakMap<MarkdownBlock, React.ReactNode>(), [renderBlock]);
  const renderedElements = blocks.map(block => {
    if (!incremental) return renderBlock(block);
    if (renderedBlocks.has(block)) return renderedBlocks.get(block);
    const element = renderBlock(block);
    renderedBlocks.set(block, element);
    return element;
  });

  return <div ref={rootRef} onCopy={handleCopySelection} className={`prose-container min-w-0 max-w-full space-y-1 ${className}`}>{renderedElements}</div>;
};

export const MarkdownView = React.memo(MarkdownViewInner);
