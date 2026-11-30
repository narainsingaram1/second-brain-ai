import { InputRule, mergeAttributes, Node, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  formatMathEquation,
  matchBlockMathAtStart,
  matchDoubleDollarAt,
  matchParenMathAt,
  matchSingleDollarAt,
} from "../utils/math";
import { getCachedKatex, loadKatex, renderKatexHtml } from "../utils/katexLoader";

function extractHtmlLatex(el: HTMLElement, displayFallback: boolean): string {
  return (
    el.getAttribute("data-latex") ||
    el.getAttribute("data-math") ||
    el.getAttribute("data-tex") ||
    el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
    (el.textContent || "").replace(displayFallback ? /^\$\$|\$\$$/g : /^\$|\$$/g, "")
  ).trim();
}

async function copyFormulaToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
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

function createActionChip(label: string, title: string, onClick: (btn: HTMLButtonElement) => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "nx-math-chip";
  btn.textContent = label;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.addEventListener("mousedown", e => e.preventDefault());
  btn.addEventListener("click", e => {
    e.preventDefault();
    e.stopPropagation();
    onClick(btn);
  });
  return btn;
}

/** Shared interactive KaTeX NodeView for both inline and block math in `NoteRichText`. */
function createMathNodeView(options: {
  initialNode: PMNode;
  getPos: () => number | undefined;
  editor: Editor;
  display: boolean;
}) {
  let node = options.initialNode;
  const { getPos, editor, display } = options;

  const dom = document.createElement(display ? "div" : "span");
  dom.className = display ? "nx-math-node nx-math-block" : "nx-math-node nx-math-inline";
  dom.contentEditable = "false";

  const preview = document.createElement(display ? "div" : "span");
  preview.className = "nx-math-render";
  dom.appendChild(preview);

  let popover: HTMLDivElement | null = null;
  let editing = false;

  const syncDomAttrs = (latex: string) => {
    dom.setAttribute("data-type", display ? "block-math" : "inline-math");
    dom.setAttribute("data-latex", latex);
    dom.setAttribute("data-display", display ? "true" : "false");
  };

  const renderLatexInto = (target: HTMLElement, latex: string, isDisplay: boolean) => {
    const tex = latex.trim();
    if (!tex) {
      target.textContent = isDisplay ? "$$ equation $$" : "$equation$";
      target.classList.add("is-empty");
      return;
    }
    target.classList.remove("is-empty");
    const katex = getCachedKatex();
    if (katex) {
      const html = renderKatexHtml(katex, tex, isDisplay);
      if (html) {
        target.innerHTML = html;
        return;
      }
    }
    target.innerHTML = "";
    const code = document.createElement("code");
    code.className = "synapse-math-fallback";
    code.textContent = tex;
    target.appendChild(code);
    void loadKatex().then(loaded => {
      if (!target.isConnected) return;
      const current = String(node.attrs.latex || "").trim();
      const html = renderKatexHtml(loaded, target === preview ? current : tex, isDisplay);
      if (html) target.innerHTML = html;
    }).catch(() => {});
  };

  const renderMain = () => {
    const latex = String(node.attrs.latex || "");
    syncDomAttrs(latex);
    renderLatexInto(preview, latex, display);
  };

  // Hover toolbar for block equations
  if (display) {
    const hoverBar = document.createElement("div");
    hoverBar.className = "nx-math-hover-bar";
    hoverBar.append(
      createActionChip("$$", "Copy Markdown LaTeX ($$...$$)", btn => {
        void copyFormulaToClipboard(formatMathEquation(String(node.attrs.latex || ""), true, "dollar"));
        const prev = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = prev; }, 1200);
      }),
      createActionChip("\\[\\]", "Copy Standard LaTeX (\\[...\\])", btn => {
        void copyFormulaToClipboard(formatMathEquation(String(node.attrs.latex || ""), true, "latex"));
        const prev = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = prev; }, 1200);
      }),
      createActionChip("TeX", "Copy raw LaTeX", btn => {
        void copyFormulaToClipboard(formatMathEquation(String(node.attrs.latex || ""), true, "raw"));
        const prev = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = prev; }, 1200);
      }),
    );
    dom.appendChild(hoverBar);
  }

  const commitValue = (nextLatex: string) => {
    const pos = getPos();
    if (pos == null || editor.isDestroyed) return;
    const trimmed = nextLatex.trim();
    if (!trimmed) {
      editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
      return;
    }
    if (trimmed !== node.attrs.latex) {
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, latex: trimmed }));
    }
  };

  const closeEditor = (save: boolean, draftValue?: string) => {
    if (!editing) return;
    editing = false;
    document.removeEventListener("pointerdown", onDocPointerDown, true);
    if (popover) {
      popover.remove();
      popover = null;
    }
    dom.classList.remove("is-editing");
    if (save && draftValue !== undefined) commitValue(draftValue);
  };

  const onDocPointerDown = (event: PointerEvent) => {
    if (!popover || popover.contains(event.target as globalThis.Node) || dom.contains(event.target as globalThis.Node)) return;
    const field = popover.querySelector<HTMLInputElement | HTMLTextAreaElement>(".nx-math-input");
    closeEditor(true, field?.value);
  };

  const openEditor = () => {
    if (!editor.isEditable || editing) return;
    editing = true;
    dom.classList.add("is-editing");

    const pop = document.createElement("div");
    pop.className = "nx-math-popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Edit LaTeX equation");
    pop.addEventListener("mousedown", e => e.stopPropagation());
    pop.addEventListener("click", e => e.stopPropagation());

    const input = document.createElement(display ? "textarea" : "input") as HTMLInputElement | HTMLTextAreaElement;
    input.className = "nx-math-input";
    input.value = String(node.attrs.latex || "");
    input.placeholder = "e.g. \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}";
    input.setAttribute("aria-label", "LaTeX formula");
    if (input instanceof HTMLTextAreaElement) input.rows = Math.min(6, Math.max(2, input.value.split("\n").length));

    const live = document.createElement("div");
    live.className = "nx-math-live-preview";
    renderLatexInto(live, input.value, display);

    input.addEventListener("input", () => {
      renderLatexInto(live, input.value, display);
    });
    input.addEventListener("keydown", (event: Event) => {
      const e = event as KeyboardEvent;
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        closeEditor(false);
        editor.commands.focus();
      } else if (e.key === "Enter" && (!display || e.metaKey || e.ctrlKey || !e.shiftKey)) {
        if (!display || e.metaKey || e.ctrlKey) {
          e.preventDefault();
          closeEditor(true, input.value);
          editor.commands.focus();
        }
      }
    });

    const footer = document.createElement("div");
    footer.className = "nx-math-popover-footer";

    const copyGroup = document.createElement("div");
    copyGroup.className = "nx-math-popover-actions";
    copyGroup.append(
      createActionChip(display ? "$$" : "$", "Copy Markdown LaTeX", btn => {
        void copyFormulaToClipboard(formatMathEquation(input.value, display, "dollar"));
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = display ? "$$" : "$"; }, 1100);
      }),
      createActionChip(display ? "\\[\\]" : "\\(\\)", "Copy Standard LaTeX", btn => {
        void copyFormulaToClipboard(formatMathEquation(input.value, display, "latex"));
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = display ? "\\[\\]" : "\\(\\)"; }, 1100);
      }),
      createActionChip(display ? "Inline" : "Block", display ? "Convert to inline formula" : "Convert to block equation", () => {
        const tex = input.value.trim();
        const pos = getPos();
        closeEditor(false);
        if (pos == null || editor.isDestroyed) return;
        const nextType = display ? "inlineMath" : "blockMath";
        editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).insertContentAt(pos, {
          type: nextType,
          attrs: { latex: tex },
        }).run();
      }),
    );

    const saveBtn = createActionChip("Done", "Apply formula", () => {
      closeEditor(true, input.value);
      editor.commands.focus();
    });
    saveBtn.className = "nx-math-done-btn";

    footer.append(copyGroup, saveBtn);
    pop.append(input, live, footer);
    dom.appendChild(pop);
    popover = pop;

    document.addEventListener("pointerdown", onDocPointerDown, true);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  };

  preview.addEventListener("click", e => {
    if (!editor.isEditable) return;
    e.preventDefault();
    e.stopPropagation();
    openEditor();
  });

  renderMain();

  return {
    dom,
    stopEvent: (event: Event) => Boolean(popover && popover.contains(event.target as globalThis.Node)),
    ignoreMutation: () => true,
    update(updated: PMNode) {
      if (updated.type.name !== node.type.name) return false;
      node = updated;
      renderMain();
      return true;
    },
    destroy() {
      closeEditor(false);
    },
  };
}

/** Inline math atom (`$...$` / `\(...\)`) that renders via lazy KaTeX and round-trips cleanly in Markdown. */
export const NoteInlineMath = Node.create({
  name: "inlineMath",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: el => extractHtmlLatex(el, false),
        renderHTML: attrs => ({
          "data-type": "inline-math",
          "data-latex": String(attrs.latex || ""),
          "data-display": "false",
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'span[data-type="inline-math"]' },
      { tag: 'span.math-inline[data-math]' },
      {
        tag: "span.katex",
        getAttrs: el => (el instanceof HTMLElement && !el.closest(".katex-display") ? {} : false),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const latex = String(node.attrs.latex || "");
    return ["span", mergeAttributes({ class: "nx-math-inline" }, HTMLAttributes), `$${latex}$`];
  },

  renderText({ node }) {
    const latex = String(node.attrs?.latex || "").trim();
    return latex ? `$${latex}$` : "";
  },

  renderMarkdown: node => `$${String(node.attrs?.latex || "").trim()}$`,

  parseMarkdown: (token, helpers) => {
    const rawToken = token as unknown as { latex?: string };
    return helpers.createNode("inlineMath", { latex: String(rawToken.latex || "").trim() });
  },

  markdownTokenizer: {
    name: "inlineMath",
    level: "inline",
    start(src: string) {
      const candidates = [src.indexOf("$"), src.indexOf("\\(")].filter(i => i >= 0);
      return candidates.length ? Math.min(...candidates) : -1;
    },
    tokenize(src: string) {
      const match =
        matchDoubleDollarAt(src, 0) ||
        matchParenMathAt(src, 0) ||
        matchSingleDollarAt(src, 0);
      if (!match) return undefined;
      return {
        type: "inlineMath",
        raw: match.raw,
        latex: match.latex,
        tokens: [],
      };
    },
  },

  addInputRules() {
    return [
      new InputRule({
        find: /\\\(\s*([^\n]+?)\s*\\\)$/,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim();
          if (!latex) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex }));
        },
      }),
      new InputRule({
        find: /(?:^|[^$\\])\$([^$\n]+?)\$$/,
        handler: ({ state, range, match }) => {
          const full = match[0];
          const dollarOffset = full.indexOf("$");
          const candidate = full.slice(dollarOffset);
          const valid = matchSingleDollarAt(candidate, 0);
          if (!valid) return null;
          state.tr.replaceWith(range.from + dollarOffset, range.to, this.type.create({ latex: valid.latex }));
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => createMathNodeView({ initialNode: node, getPos, editor, display: false });
  },
});

/** Block display math atom (`$$...$$` / `\[...\]` / `\begin{align}...\end{align}`). */
export const NoteBlockMath = Node.create({
  name: "blockMath",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: el => extractHtmlLatex(el, true),
        renderHTML: attrs => ({
          "data-type": "block-math",
          "data-latex": String(attrs.latex || ""),
          "data-display": "true",
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'div[data-type="block-math"]' },
      { tag: 'div.math-block[data-math]' },
      { tag: 'span.math-block[data-math]' },
      { tag: "span.katex-display" },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const latex = String(node.attrs.latex || "").trim();
    return ["div", mergeAttributes({ class: "nx-math-block" }, HTMLAttributes), `$$\n${latex}\n$$`];
  },

  renderText({ node }) {
    const latex = String(node.attrs?.latex || "").trim();
    return latex ? `$$\n${latex}\n$$` : "";
  },

  renderMarkdown: node => {
    const latex = String(node.attrs?.latex || "").trim();
    return latex.includes("\n") ? `$$\n${latex}\n$$` : `$$${latex}$$`;
  },

  parseMarkdown: (token, helpers) => {
    const rawToken = token as unknown as { latex?: string };
    return helpers.createNode("blockMath", { latex: String(rawToken.latex || "").trim() });
  },

  markdownTokenizer: {
    name: "blockMath",
    level: "block",
    start(src: string) {
      const m = /(?:^|\n)[ \t]*(?:\$\$|\\\[|\\begin\{)/.exec(src);
      if (!m) return -1;
      return src[m.index] === "\n" ? m.index + 1 : m.index;
    },
    tokenize(src: string) {
      const match = matchBlockMathAtStart(src);
      if (!match) return undefined;
      return {
        type: "blockMath",
        raw: match.raw,
        latex: match.latex,
      };
    },
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^(?:\$\$([^$\n]+)\$\$|\\\[(.+)\\\])$/,
        handler: ({ state, range, match }) => {
          const latex = (match[1] ?? match[2] ?? "").trim();
          if (!latex) return null;
          state.tr.replaceWith(range.from - 1, range.to, this.type.create({ latex }));
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => createMathNodeView({ initialNode: node, getPos, editor, display: true });
  },
});
