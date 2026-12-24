/** Formatting a note can hold beyond plain Markdown. Stored as small HTML tags and `> [!kind]` callouts, which other Markdown apps read too. */

export const HIGHLIGHT_COLORS = ["yellow", "orange", "red", "pink", "purple", "blue", "teal", "green", "gray"] as const;
export const TEXT_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"] as const;
export type NoteColor = (typeof HIGHLIGHT_COLORS)[number];

export const CALLOUTS = [
  { kind: "note", label: "Note", color: "blue" },
  { kind: "tip", label: "Tip", color: "green" },
  { kind: "key", label: "Key idea", color: "purple" },
  { kind: "definition", label: "Definition", color: "teal" },
  { kind: "example", label: "Example", color: "pink" },
  { kind: "question", label: "Question", color: "orange" },
  { kind: "warning", label: "Warning", color: "red" },
  { kind: "toggle", label: "Toggle", color: "gray" },
] as const;
/** Kinds from other apps keep their name in the note and look like the closest one here. */
const LOOKS_LIKE: Record<string, string> = {
  info: "note", abstract: "note", summary: "note", hint: "tip", success: "tip", check: "tip", important: "key",
  faq: "question", help: "question", caution: "warning", danger: "warning", error: "warning", bug: "warning",
};
export const calloutOf = (kind: string) => CALLOUTS.find(c => c.kind === (LOOKS_LIKE[kind] || kind)) || CALLOUTS[0];

/** Told to the assistant, so it can use the same formatting from chat. */
export const NOTE_FORMAT_HINT = `Besides Markdown, notes support ==highlight==, <mark data-color="C">highlight</mark> (C: ${HIGHLIGHT_COLORS.join(", ")}), <span data-color="C">colored text</span>, <u>, <sub>, <sup>, <span data-hide>hidden until hovered, for self-testing</span>, and callouts: "> [!kind] Optional title" then "> body" lines (kind: ${CALLOUTS.map(c => c.kind).join(", ")}; "[!kind]-" starts collapsed).`;

/** Removes the markers above, leaving the words, for previews, counts and search. */
export const stripNoteFormatting = (text: string) => text
  .replace(/<\/?(?:mark|span|u|sub|sup)(?:\s[^>]*)?>/gi, "")
  .replace(/==(?=\S)([^=\n]*[^=\s])==/g, "$1")
  .replace(/^((?:\s*>)+\s?)\[!\w+\][-+]? ?/gm, "$1");

/** Accepts what people type ("example.com", "me@site.com") and returns a safe link, or null. */
export function normalizeLinkUrl(value: string): string | null {
  const url = value.trim();
  if (!url || /\s/.test(url)) return null;
  if (/^(https?:\/\/|mailto:)\S+/i.test(url)) return url;
  if (/^[^@/:]+@[^@/:]+\.[a-z]{2,}$/i.test(url)) return `mailto:${url}`;
  if (/^(localhost|([a-z0-9-]+\.)+[a-z]{2,})(:\d+)?([/?#]\S*)?$/i.test(url)) return `https://${url}`;
  return null;
}
