import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import Highlight from "@tiptap/extension-highlight";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import { NoteImage } from "./noteImage";
import { NoteWhiteboard } from "./noteWhiteboard";
import { NoteRecordLink } from "./noteRecordLink";
import { NoteBlockMath, NoteInlineMath } from "./noteMath";
import { NoteHeading, NoteIndent, NoteParagraph } from "./noteIndent";
import { NoteTypography } from "./noteTypography";
// Keep the same schema in edit/read modes so switching views never drops formatting.
export const noteExtensions = () => [
  StarterKit.configure({ link: { openOnClick: false, autolink: true }, underline: false, paragraph: false, heading: false }),
  NoteParagraph, NoteHeading, NoteIndent, NoteTypography,
  Markdown, Highlight, TaskList, TaskItem.configure({ nested: true }),
  TableKit, NoteImage, NoteWhiteboard, NoteRecordLink, NoteBlockMath, NoteInlineMath,
  Placeholder.configure({ placeholder: "Start writing… Try # for headings, $ for math, -> for arrows, [[ to link, or @ to mention." }),
];
