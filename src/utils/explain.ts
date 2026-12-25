import type { KnowledgeItem, NoteExplanation } from "../types";

/** Attempts kept per note: enough to see progress. */
const MAX_EXPLANATIONS = 5;
export const VERDICTS: NoteExplanation["verdict"][] = ["solid", "partial", "shaky"];
export const VERDICT_LABELS: Record<NoteExplanation["verdict"], string> = { solid: "You've got it", partial: "Mostly there", shaky: "Worth another read" };

const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
/** A well-formed explanation from anything the model or a sync returned, or null. */
export function normalizeExplanation(value: any, today = new Date()): NoteExplanation | null {
  const text = str(value?.text, 6000);
  if (!text) return null;
  const gaps = (Array.isArray(value.gaps) ? value.gaps : []).map((g: any) => ({ missed: str(g?.missed, 400), correct: str(g?.correct, 800), question: str(g?.question, 400) }))
    .filter((g: NoteExplanation["gaps"][number]) => g.missed && g.correct).slice(0, 6);
  const given = VERDICTS.includes(value.verdict) ? value.verdict as NoteExplanation["verdict"] : gaps.length ? "partial" : "solid";
  return { id: str(value.id, 80) || crypto.randomUUID(), at: str(value.at, 40) || today.toISOString(), text,
    // Something left to learn can't be "solid", whatever the model called it.
    verdict: given === "solid" && gaps.length ? "partial" : given,
    solid: (Array.isArray(value.solid) ? value.solid : []).map((s: unknown) => str(s, 300)).filter(Boolean).slice(0, 6), gaps };
}

export const noteExplanations = (note: Pick<KnowledgeItem, "explanations">): NoteExplanation[] =>
  (Array.isArray(note.explanations) ? note.explanations : []).map((e) => normalizeExplanation(e)).filter((e): e is NoteExplanation => !!e);
export const lastExplanation = (note: Pick<KnowledgeItem, "explanations">): NoteExplanation | undefined => noteExplanations(note).at(-1);

/** The note with one more attempt. Its "last edited" date is left alone: the note itself didn't change. */
export const withExplanation = (note: KnowledgeItem, explanation: NoteExplanation): KnowledgeItem =>
  ({ ...note, explanations: [...noteExplanations(note).filter((e) => e.id !== explanation.id), explanation].slice(-MAX_EXPLANATIONS) });
