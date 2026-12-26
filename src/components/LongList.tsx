import { useEffect, useRef, useState, type ReactNode } from "react";

const FIRST = 40, MORE = 80;
/**
 * Draws the start of a long list and adds to it as the user scrolls near the end. Years of finished tasks used to be
 * drawn all at once, which froze the page for over a second. `revealId` is an item that has to be there.
 */
export function LongList<T extends { id: string }>({ items, revealId, children }: { items: T[]; revealId?: string; children: (item: T) => ReactNode }) {
  const [limit, setLimit] = useState(FIRST);
  const end = useRef<HTMLLIElement>(null);
  const wanted = revealId && items.length > limit ? items.findIndex((i) => i.id === revealId) + 1 : 0;
  const count = Math.min(items.length, Math.max(limit, wanted)), left = items.length - count;
  useEffect(() => {
    if (!left || !end.current || typeof IntersectionObserver === "undefined") return;
    // Starts well before the end is on screen, so scrolling never runs out of rows.
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setLimit(count + MORE); }, { rootMargin: "800px 0px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [left, count]);
  return <>
    {items.slice(0, count).map(children)}
    {left > 0 && <li ref={end} className="tl-more"><button type="button" onClick={() => setLimit(count + MORE)}>Show {Math.min(left, MORE)} more of {left}</button></li>}
  </>;
}
