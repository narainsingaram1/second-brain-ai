/**
 * Scrolls to a passage inside an open note and tints it for a moment. The tint is a CSS highlight over a range, so
 * the editor's own document is never touched.
 */
const HIGHLIGHT = "synapse-passage";
/** Markdown marks and spacing differ between the saved note and what the editor draws, so neither counts. */
const skip = /[\s*_`#>~[\]]/;

/** Where `passage` is in `text`, ignoring spacing, case and markdown marks. Tries a shorter start when the whole isn't there. */
export function findPassage(text: string, passage: string): { start: number; end: number } | null {
  const at: number[] = [];
  let squeezed = "";
  for (let i = 0; i < text.length; i++) if (!skip.test(text[i])) { squeezed += text[i].toLowerCase().slice(0, 1); at.push(i); }
  const wanted = [...passage].filter(c => !skip.test(c)).map(c => c.toLowerCase()).join("");
  for (const needle of [wanted, wanted.slice(0, 40), wanted.slice(0, 20)]) {
    if (needle.length < 4) return null;
    const index = squeezed.indexOf(needle);
    if (index >= 0) return { start: at[index], end: at[index + needle.length - 1] + 1 };
  }
  return null;
}

function rangeOf(root: Element, passage: string): Range | null {
  const nodes: Array<{ node: Text; start: number }> = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) { const node = walker.currentNode as Text; nodes.push({ node, start: text.length }); text += node.data; }
  const found = findPassage(text, passage);
  if (!found) return null;
  const locate = (offset: number) => { const item = [...nodes].reverse().find(n => n.start <= offset)!; return { node: item.node, offset: offset - item.start }; };
  const from = locate(found.start), to = locate(found.end - 1), range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset + 1);
  return range;
}

let clear: ReturnType<typeof setTimeout> | undefined;
/** Waits for the note to be drawn (it loads on demand), then shows the passage. Gives up quietly if it isn't there. */
export function revealPassage(passage: string, scope = "", tries = 25): void {
  const editor = document.querySelector(`${scope} .ProseMirror`.trim());
  const range = editor && rangeOf(editor, passage);
  if (!range) { if (tries > 0) setTimeout(() => revealPassage(passage, scope, tries - 1), 120); return; }
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Only the page scrolls. scrollIntoView would also push the fixed app frame around it out of place.
  let scroller = editor!.parentElement;
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
  if (scroller) {
    const passageBox = range.getBoundingClientRect(), box = scroller.getBoundingClientRect();
    scroller.scrollTo({ top: scroller.scrollTop + passageBox.top - box.top - box.height / 2, behavior: calm ? "auto" : "smooth" });
  }
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  CSS.highlights.set(HIGHLIGHT, new Highlight(range));
  clearTimeout(clear);
  clear = setTimeout(() => CSS.highlights.delete(HIGHLIGHT), 4000);
}
