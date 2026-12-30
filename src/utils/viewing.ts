/** What the user has on screen when they talk to Iris from another page, so "this note" or "add one here" makes sense. */
export interface Viewing {
  page: string;
  noteId?: string;
  courseId?: string;
  workspaceId?: string;
  /** The file open beside the chat, or on the Files page. */
  fileId?: string;
}

const PAGES: Record<string, string> = {
  tasks: "Tasks", events: "Events", routines: "Routines", knowledge: "Notes", habits: "Habits", journal: "Journal",
  settings: "Settings", workspace: "Workspaces", files: "Files", patterns: "Patterns",
};
const recordId = (value: unknown) => typeof value === "string" && /^[\w.:-]{1,120}$/.test(value) ? value : undefined;

/** Only known pages and plain record IDs pass, so this can never carry other text into the assistant's context. */
export function cleanViewing(value: unknown): Viewing | undefined {
  const v = value as Partial<Viewing> | null | undefined;
  if (!v || typeof v !== "object" || typeof v.page !== "string" || !Object.hasOwn(PAGES, v.page)) return undefined;
  const noteId = recordId(v.noteId), courseId = recordId(v.courseId), workspaceId = recordId(v.workspaceId), fileId = recordId(v.fileId);
  return { page: v.page, ...(noteId ? { noteId } : {}), ...(courseId ? { courseId } : {}), ...(workspaceId ? { workspaceId } : {}), ...(fileId ? { fileId } : {}) };
}

/** What a page of the app shows, from its tab ("tasks", "workspace:abc") and what is open in it. */
export function viewingOf(tab: string, open: { noteId?: string | null; courseId?: string | null; fileId?: string | null } = {}): Viewing | undefined {
  const [page, id] = tab.startsWith("workspace") ? ["workspace", tab.split(":")[1]] : [tab, undefined];
  return cleanViewing({ page, workspaceId: id, noteId: page === "knowledge" || page === "workspace" ? open.noteId || undefined : undefined,
    courseId: page === "workspace" ? open.courseId || undefined : undefined, fileId: page === "files" ? open.fileId || undefined : undefined });
}

/** The line about it in the assistant's per-turn context. */
export function viewingNote(value: unknown): string {
  const v = cleanViewing(value);
  // An open file comes with its own note and text (openFileContext).
  if (!v || v.fileId) return "";
  const open = [v.workspaceId && `[workspace:${v.workspaceId}]`, v.courseId && `[course:${v.courseId}]`, v.noteId && `[knowledge:${v.noteId}]`].filter(Boolean);
  return `The user is writing from the ${PAGES[v.page]} page${open.length ? `, with ${open.join(" and ")} open` : ""}. Words like "this", "here" or "this note" mean what is open there; read it first if you need its contents. If the message is about something else, ignore this.`;
}
