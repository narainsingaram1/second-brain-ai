import { useSyncExternalStore } from "react";

/** Which file is open beside the chat. Kept outside React state so the assistant's turn, the chat and the app shell all see it. */
let fileId: string | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach(l => l());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const openStudioFile = (id: string) => { if (fileId !== id) { fileId = id; tell(); } };
export const closeStudioFile = () => { if (fileId !== null) { fileId = null; tell(); } };
/** The user closed a file while it was being written, so saving it must not bring it back. */
let closedWhileWriting = false;
export const setClosedWhileWriting = (closed: boolean) => { closedWhileWriting = closed; };
export const openSavedFile = (id: string) => { if (closedWhileWriting) closedWhileWriting = false; else openStudioFile(id); };
export const currentStudioFile = () => fileId;
export const useStudioFile = () => useSyncExternalStore(subscribe, currentStudioFile, () => null);
