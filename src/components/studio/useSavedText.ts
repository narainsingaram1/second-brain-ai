import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Text being edited, saved shortly after typing stops and at once when the field is left. A change from elsewhere (Iris,
 * another device) replaces it unless the user has typed something that isn't saved yet.
 */
export function useSavedText(value: string, save: (text: string) => void, delay = 700) {
  const [text, setText] = useState(value);
  const pending = useRef<string | null>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), saving = useRef(save);
  saving.current = save;
  const flush = useCallback(() => { clearTimeout(timer.current); if (pending.current !== null) { const next = pending.current; pending.current = null; saving.current(next); } }, []);
  useEffect(() => { if (pending.current === null) setText(value); }, [value]);
  useEffect(() => flush, [flush]);
  const change = useCallback((next: string) => { setText(next); pending.current = next; clearTimeout(timer.current); timer.current = setTimeout(flush, delay); }, [flush, delay]);
  return { text, change, flush };
}
