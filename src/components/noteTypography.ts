import { Extension, InputRule } from "@tiptap/core";

function typographyRule(find: RegExp, replacement: string) {
  return new InputRule({
    find,
    handler: ({ state, range }) => {
      const { $from } = state.selection;
      if ($from.parent.type.spec.code || $from.marks().some(mark => mark.type.spec.code)) {
        return null;
      }
      const schema = state.schema ?? state.tr.doc.type.schema;
      const marks = state.doc.resolve(range.from).marks();
      state.tr.replaceWith(range.from, range.to, schema.text(replacement, marks));
    },
  });
}

/**
 * Automatically converts common ASCII sequences into typographic symbols while typing
 * (arrows, dashes, ellipsis, math comparisons, symbols), skipping code blocks and inline code.
 */
export const NoteTypography = Extension.create({
  name: "noteTypography",

  addInputRules() {
    return [
      // Arrows (order-safe with em-dash and comparisons)
      typographyRule(/->$/, "→"),
      typographyRule(/—>$/, "→"),
      typographyRule(/<-$/, "←"),
      typographyRule(/←>$/, "↔"),
      typographyRule(/=>$/, "⇒"),
      typographyRule(/≤>$/, "⇔"),

      // Dashes & ellipsis (HorizontalRule still catches ^--- / ^—- first)
      typographyRule(/--$/, "—"),
      typographyRule(/\.\.\.$/, "…"),

      // Comparisons & math shorthand
      typographyRule(/!=$/, "≠"),
      typographyRule(/<=$/, "≤"),
      typographyRule(/>=$/, "≥"),
      typographyRule(/~=$/, "≈"),
      typographyRule(/\+-$/, "±"),

      // Common symbols
      typographyRule(/\(c\)$/i, "©"),
      typographyRule(/\(r\)$/i, "®"),
      typographyRule(/\(tm\)$/i, "™"),
    ];
  },
});
