import type { ReactNode } from "react";
import { REFERENCE_PATTERN, referenceTitle } from "../../utils/chatPresentation";
import type { BrainState } from "../../types";

/** "[task:abc]" in a file reads as the record's title. */
export function splitWithReferences(text: string, state?: BrainState | null): ReactNode {
  if (!text.includes(":") || !text.includes("[")) return text;
  return text.replace(new RegExp(REFERENCE_PATTERN.source, "g"), (_, type: string, id: string) => referenceTitle(type, id, undefined, state));
}
