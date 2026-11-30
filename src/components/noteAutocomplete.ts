import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { detectMentionTrigger } from "../utils/noteLinks";
import type { NoteCompletionContext } from "../services/noteAutocomplete";

interface AutocompleteState { text: string | null }
export const noteAutocompleteKey = new PluginKey<AutocompleteState>("noteAutocomplete");
const PAUSE_MS = 400;

function textAtCursor(state: EditorState) {
  const { selection, storedMarks } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  if ((storedMarks ?? $from.marks()).some(mark => mark.type.spec.code || mark.type.name === "link")) return null;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 160), $from.parentOffset, "\n", "\0");
  const next = $from.nodeAfter;
  if (before.trim().length < 3 || !/\p{L}/u.test(before) || detectMentionTrigger(before)) return null;
  if (next && (!next.isText || (/\S$/.test(before) && /^[\p{L}\p{M}\p{N}]/u.test(next.text || "")))) return null;
  return $from;
}

function leafText(node: ProseMirrorNode) {
  if (node.type.name === "recordLink") return `[[${node.attrs.label}]]`;
  if (node.type.name === "hardBreak") return "\n";
  return " ";
}

function completionContext(state: EditorState, cursor: ResolvedPos): NoteCompletionContext {
  const { doc } = state;
  const { pos, depth } = cursor;
  const from = Math.max(0, pos - 1000);
  const to = Math.min(doc.content.size, pos + 240);
  const blockEnd = Math.min(cursor.end(), to);
  const nextBlock = cursor.after();
  const afterBlock = to > nextBlock ? doc.textBetween(nextBlock, to, "\n", leafText) : "";
  return {
    before: doc.textBetween(from, pos, "\n", leafText),
    after: doc.textBetween(pos, blockEnd, "\n", leafText) + (afterBlock ? "\n" + afterBlock : ""),
    opening: from ? doc.textBetween(0, Math.min(from, 160), "\n", leafText) : "",
    blockType: [depth > 1 ? cursor.node(depth - 1).type.name : "", cursor.parent.type.name].filter(Boolean).join("/"),
  };
}

export function noteAutocomplete(
  enabled: () => boolean,
  complete: (context: NoteCompletionContext, signal: AbortSignal) => Promise<string>,
  onSuggestionChange: (visible: boolean) => void,
) {
  return Extension.create({
    name: "noteAutocomplete",
    priority: 110,
    addProseMirrorPlugins() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let request: AbortController | undefined;
      let typing = false;
      const cancel = () => {
        clearTimeout(timer);
        timer = undefined;
        request?.abort();
        request = undefined;
      };
      const schedule = (view: EditorView) => {
        cancel();
        timer = setTimeout(async () => {
          timer = undefined;
          typing = false;
          if (view.isDestroyed || !enabled() || !view.editable || !view.hasFocus() || view.composing) return;
          const cursor = textAtCursor(view.state);
          if (!cursor) return;
          const controller = new AbortController();
          request = controller;
          try {
            const text = await complete(completionContext(view.state, cursor), controller.signal);
            // Toolbar focus can change while the request is running. Document and cursor
            // changes already cancel it in update().
            if (text && !controller.signal.aborted && enabled() && view.editable && !view.composing) {
              view.dispatch(view.state.tr.setMeta(noteAutocompleteKey, text));
            }
          } catch {
            // Keep editor input independent of the autocomplete request.
          } finally {
            if (request === controller) request = undefined;
          }
        }, PAUSE_MS);
      };
      const registerTyping = (view: EditorView) => {
        if (!enabled()) return;
        typing = true;
        schedule(view);
      };
      const dismiss = (view: EditorView) => {
        typing = false;
        if (timer || request || noteAutocompleteKey.getState(view.state)?.text) {
          view.dispatch(view.state.tr.setMeta(noteAutocompleteKey, null));
        }
      };

      return [new Plugin<AutocompleteState>({
        key: noteAutocompleteKey,
        state: {
          init: () => ({ text: null }),
          apply(tr, current, previous, next) {
            const text = tr.getMeta(noteAutocompleteKey);
            if (text !== undefined) return { text };
            if (tr.docChanged || !next.selection.eq(previous.selection) || next.storedMarks !== previous.storedMarks) return { text: null };
            return current;
          },
        },
        props: {
          decorations(state) {
            const text = noteAutocompleteKey.getState(state)?.text;
            if (!text) return null;
            return DecorationSet.create(state.doc, [Decoration.widget(state.selection.head, view => {
              const ghost = view.dom.ownerDocument.createElement("span");
              ghost.className = "note-autocomplete";
              ghost.setAttribute("aria-hidden", "true");
              ghost.textContent = text;
              const key = ghost.ownerDocument.createElement("kbd");
              key.textContent = "Tab";
              ghost.append(key);
              return ghost;
            }, { side: 1, key: text, ignoreSelection: true })]);
          },
          handleTextInput(view) {
            if (!enabled() || view.composing) return false;
            registerTyping(view);
            return false;
          },
          handleKeyDown(view, event) {
            if (event.defaultPrevented || event.isComposing || view.composing) return false;
            const text = noteAutocompleteKey.getState(view.state)?.text;
            if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
              && text && enabled() && view.editable && textAtCursor(view.state)) {
              const tr = closeHistory(view.state.tr.insertText(text));
              view.dispatch(tr.scrollIntoView());
              return true;
            }
            if (event.key === "Escape" && (text || timer || request)) {
              dismiss(view);
              event.stopPropagation();
              return true;
            }
            if (/^(?:Tab|Enter|Arrow\w+|Home|End|PageUp|PageDown|Backspace|Delete)$/.test(event.key)) dismiss(view);
            return false;
          },
          handleDOMEvents: {
            mousedown: dismiss,
            compositionstart: dismiss,
            // Some browsers apply native text changes without calling handleTextInput.
            input(view, event) {
              const input = event as InputEvent;
              if (!input.isComposing && (input.inputType === "insertText" || input.inputType === "insertReplacementText")) registerTyping(view);
            },
            compositionend(view, event) {
              if (event.data) registerTyping(view);
            },
          },
        },
        view() {
          let visible = false;
          return {
            update(view, previous) {
              const next = noteAutocompleteKey.getState(view.state);
              const active = enabled() && view.editable;
              const hasSuggestion = active && Boolean(next?.text);
              if (hasSuggestion !== visible) {
                visible = hasSuggestion;
                onSuggestionChange(visible);
              }
              if (active && (hasSuggestion || next === noteAutocompleteKey.getState(previous))) return;
              const typed = typing && view.state.doc !== previous.doc;
              typing = false;
              if (typed && active) schedule(view);
              else cancel();
            },
            destroy() {
              cancel();
              if (visible) onSuggestionChange(false);
            },
          };
        },
      })];
    },
  });
}
