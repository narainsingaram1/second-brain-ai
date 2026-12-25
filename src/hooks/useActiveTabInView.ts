import { useEffect, useRef } from "react";

/** Keeps the open tab visible in a tab row that scrolls sideways on narrow screens and split panes. */
export function useActiveTabInView<T extends HTMLElement>(active: string) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const show = () => {
      const tab = row.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab || row.scrollWidth <= row.clientWidth) return;
      const by = tab.getBoundingClientRect().left - row.getBoundingClientRect().left;
      if (by < 0 || by + tab.offsetWidth > row.clientWidth) row.scrollLeft += by - (row.clientWidth - tab.offsetWidth) / 2;
    };
    // Also runs once at the start, and again when the divider is dragged.
    const observer = new ResizeObserver(show);
    observer.observe(row);
    show();
    return () => observer.disconnect();
  }, [active]);
  return ref;
}
