import { useEffect, useState, type RefObject } from "react";

const WRITES = 'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="button"]):not([type="file"])';

/** Phone notes: which part of the open note has the keyboard, if any. Also keeps the line being typed in view. */
export function useNoteTyping(root: RefObject<HTMLElement | null>, enabled: boolean) {
  const [typing, setTyping] = useState<"body" | "other" | null>(null);

  useEffect(() => {
    if (!enabled) { setTyping(null); return; }
    let timer = 0;
    const read = () => {
      const at = document.activeElement;
      // Menus and the link form are drawn at the end of the page but still belong to the note.
      if (at?.closest(".note-pop, .note-sheet, .note-typing-bar")) return;
      const writing = !!at && !!root.current?.contains(at) && at.matches(WRITES);
      setTyping(!writing ? null : at.closest(".note-prose") ? "body" : "other");
    };
    // Focus moves in two steps (out, then in); read it once both have happened.
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(read); };
    // Ticking a checkbox focuses the text, which would pop the keyboard up while reading.
    const ticked = (event: Event) => {
      const box = event.target as HTMLInputElement;
      if (box.type !== "checkbox" || !root.current?.contains(box) || document.documentElement.classList.contains("note-typing")) return;
      const blur = () => (document.activeElement as HTMLElement | null)?.closest(".note-prose") && (document.activeElement as HTMLElement).blur();
      blur();
      requestAnimationFrame(blur);
    };
    read();
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    document.addEventListener("change", ticked);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
      document.removeEventListener("change", ticked);
    };
  }, [enabled, root]);

  // The tab bar steps aside for the typing bar, also when a hardware keyboard means no on-screen one opens.
  useEffect(() => {
    document.documentElement.classList.toggle("note-typing", !!typing);
    return () => document.documentElement.classList.remove("note-typing");
  }, [typing]);

  useEffect(() => {
    if (typing !== "body") return;
    const view = window.visualViewport;
    let frame = 0;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const selection = window.getSelection();
        const scroller = root.current?.closest<HTMLElement>(".workspace-main");
        if (!selection?.rangeCount || !scroller) return;
        const range = selection.getRangeAt(0);
        const box = range.getClientRects()[0] || (range.startContainer as Element).getBoundingClientRect?.();
        const bar = document.querySelector(".note-typing-bar")?.getBoundingClientRect();
        if (box && bar && box.bottom > bar.top - 16) scroller.scrollBy({ top: box.bottom - bar.top + 40 });
      });
    };
    reveal();
    view?.addEventListener("resize", reveal);
    return () => { cancelAnimationFrame(frame); view?.removeEventListener("resize", reveal); };
  }, [typing, root]);

  return typing;
}
