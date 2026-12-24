const APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const holdKey = APPLE ? "Meta" : "Control";
/** "Mod-Shift-h" as key caps: ⌘ ⇧ H, or Ctrl Shift H. */
export function keyCaps(keys: string, apple = APPLE): string[] {
  const names: Record<string, string> = apple
    ? { Mod: "⌘", Shift: "⇧", Alt: "⌥", ArrowUp: "↑", ArrowDown: "↓" }
    : { Mod: "Ctrl", ArrowUp: "↑", ArrowDown: "↓" };
  return keys.split("-").map(k => names[k] || (k.length === 1 ? k.toUpperCase() : k));
}
export const keyText = (keys?: string) => (keys ? keyCaps(keys).join(APPLE ? "" : "+") : "");

/** A shortcut drawn as key caps. */
export function Keys({ keys }: { keys?: string }) {
  if (!keys) return null;
  return <span className="note-keys">{keyCaps(keys).map(k => <kbd key={k}>{k}</kbd>)}</span>;
}
