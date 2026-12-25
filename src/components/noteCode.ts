import { CodeBlock } from "@tiptap/extension-code-block";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { CODE_LANGUAGES, codeLanguage, codeLanguageLabel, detectCodeLanguage, PLAIN_CODE, tokenizeCode } from "../utils/highlightCode";
import "../code.css";

/** Past this a block stays uncolored so typing in it never lags. */
const MAX_COLORED = 40_000;

// Editor nodes never change in place, so work done for one can be kept for as long as it exists.
const guesses = new WeakMap<ProseNode, string | null>();
function guess(node: ProseNode): string | null {
  if (!guesses.has(node)) guesses.set(node, detectCodeLanguage(node.textContent));
  return guesses.get(node) ?? null;
}

function colors(node: ProseNode, pos: number): Decoration[] {
  if (node.content.size > MAX_COLORED) return [];
  const out: Decoration[] = [];
  let at = pos + 1;
  for (const token of tokenizeCode(node.textContent, node.attrs.language || guess(node))) {
    if (token.kind !== "plain") out.push(Decoration.inline(at, at + token.text.length, { class: `tok-${token.kind}` }));
    at += token.text.length;
  }
  return out;
}

function codeBlocks(doc: ProseNode): Map<ProseNode, number> {
  const found = new Map<ProseNode, number>();
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") found.set(node, pos);
    return !node.isTextblock;
  });
  return found;
}

/** Code block with VS Code colors, a language menu and a copy button. Saved as an ordinary Markdown fence. */
export const NoteCodeBlock = CodeBlock.extend({
  addProseMirrorPlugins() {
    const key = new PluginKey<{ set: DecorationSet; blocks: Map<ProseNode, number> }>("noteCodeColors");
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key,
        state: {
          init: (_, { doc }) => {
            const blocks = codeBlocks(doc);
            return { blocks, set: DecorationSet.create(doc, [...blocks].flatMap(([node, pos]) => colors(node, pos))) };
          },
          apply: (tr, old) => {
            if (!tr.docChanged) return old;
            const blocks = codeBlocks(tr.doc);
            let set = old.set.map(tr.mapping, tr.doc);
            // Only the block being typed in is colored again; the rest just move.
            for (const [node, pos] of blocks) {
              if (old.blocks.has(node)) continue;
              set = set.remove(set.find(pos, pos + node.nodeSize)).add(tr.doc, colors(node, pos));
            }
            return { set, blocks };
          },
        },
        props: { decorations: state => key.getState(state)?.set },
      }),
    ];
  },

  addNodeView() {
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const dom = document.createElement("div");
      dom.className = "note-code code-surface";
      const head = document.createElement("div");
      head.className = "note-code-head";
      head.contentEditable = "false";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Code language");
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "Copy";
      head.append(select, copy);
      const pre = document.createElement("pre");
      pre.spellcheck = false;
      const contentDOM = document.createElement("code");
      pre.append(contentDOM);
      dom.append(head, pre);

      const auto = new Option("", "");
      select.append(auto, new Option("Plain text", PLAIN_CODE), ...CODE_LANGUAGES.map(l => new Option(l.label, l.id)));
      let shown: string | undefined;
      const sync = () => {
        const language: string = node.attrs.language || "";
        const detected = codeLanguageLabel(guess(node));
        // The closed menu shows this text, so it reads as the language it found.
        const label = detected ? `${detected} (auto)` : "Detect language";
        if (auto.text !== label) auto.text = label;
        select.disabled = !editor.isEditable;
        if (shown === language) return;
        shown = language;
        select.querySelector("[data-own]")?.remove();
        const known = codeLanguage(language);
        // "py", "lc3" and languages without colors keep the exact name the note was written with.
        if (language && language !== PLAIN_CODE && known?.id !== language) {
          const own = new Option(codeLanguageLabel(language), language);
          own.dataset.own = "";
          select.insertBefore(own, select.options[1]);
        }
        select.value = language;
      };
      sync();

      select.addEventListener("change", () => {
        const pos = getPos();
        if (typeof pos !== "number") return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: select.value || null }));
        editor.view.focus();
      });
      let reset: ReturnType<typeof setTimeout> | undefined;
      copy.addEventListener("click", async () => {
        let done = "Copied";
        try { await navigator.clipboard.writeText(node.textContent); } catch { done = "Couldn't copy"; }
        copy.textContent = done;
        clearTimeout(reset);
        reset = setTimeout(() => { copy.textContent = "Copy"; }, 1600);
      });
      // Preview mode flips the editor to read-only without touching the node.
      const onUpdate = () => { select.disabled = !editor.isEditable; };
      editor.on("update", onUpdate);

      return {
        dom,
        contentDOM,
        update: next => {
          if (next.type !== node.type) return false;
          node = next;
          sync();
          return true;
        },
        stopEvent: event => head.contains(event.target as Node),
        ignoreMutation: mutation => mutation.type !== "selection" && !contentDOM.contains(mutation.target),
        destroy: () => { clearTimeout(reset); editor.off("update", onUpdate); },
      };
    };
  },
});
