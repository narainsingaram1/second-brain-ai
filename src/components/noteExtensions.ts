import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import { NoteImage } from "./noteImage";
import { NoteWhiteboard } from "./noteWhiteboard";
import { NoteRecordLink } from "./noteRecordLink";
import { NoteBlockMath, NoteInlineMath } from "./noteMath";
import { NoteBulletList, NoteHeading, NoteIndent, NoteOrderedList, NoteParagraph, NoteTaskItem, NoteTaskList } from "./noteIndent";
import { NoteTypography } from "./noteTypography";
import { NoteCodeBlock } from "./noteCode";
import { NoteCallout, NoteHidden, NoteHighlight, NoteSubscript, NoteSuperscript, NoteTextColor } from "./noteFormats";
// Keep the same schema in edit/read modes so switching views never drops formatting.
export const noteExtensions = () => [
  StarterKit.configure({
    link: { openOnClick: false, autolink: true },
    paragraph: false,
    heading: false,
    bulletList: false,
    orderedList: false,
    codeBlock: false,
  }),
  NoteParagraph, NoteHeading, NoteBulletList, NoteOrderedList, NoteIndent, NoteTypography,
  Markdown, NoteHighlight, NoteTextColor, NoteHidden, NoteSubscript, NoteSuperscript, NoteCallout, NoteCodeBlock, NoteTaskList, NoteTaskItem.configure({ nested: true }),
  TableKit, NoteImage, NoteWhiteboard, NoteRecordLink, NoteBlockMath, NoteInlineMath,
  Placeholder.configure({ placeholder: "Start writing, or type / for headings, lists, callouts and more" }),
];
