/**
 * What Iris knows about the controls on a page, with no DOM in it: which one the words mean, which ones wait for the
 * user, and the compact outline she reads. services/pageControl.ts finds the controls and works them.
 */
export type ControlKind = "button" | "link" | "tab" | "field" | "list" | "checkbox" | "option" | "slider";
export interface PageControl {
  ref: number;
  kind: ControlKind;
  name: string;
  /** Other things it is called: its tooltip, its visible words when a label replaces them. */
  also?: string[];
  /** "on", "off", "selected", "open", or a field's value. */
  state?: string;
  disabled?: boolean;
  /** Drawn as a dangerous action (red). */
  danger?: boolean;
  /** Only opens a menu, a section or a view; changes nothing by itself. */
  view?: boolean;
  /** Leaves the app (an outside link). */
  leaves?: boolean;
  /** Repeats a button of the page inside its "nothing here yet" message. */
  spare?: boolean;
  /** Siblings drawn the same way, so a long list can be folded. */
  group?: string;
}
export type OutlineItem = { heading: string } | PageControl;

const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Words about the control rather than its name ("the Overdue tab", "hit the plus button"). */
const FILLER = new Set("a an the on in of to my this that button tab link menu checkbox toggle switch option field box dropdown please".split(" "));
const wordsOf = (text: string) => { const all = plain(text).split(" ").filter(Boolean), kept = all.filter(w => !FILLER.has(w)); return [...new Set(kept.length ? kept : all)]; };
const sameWord = (a: string, b: string) => a === b || (!/\d/.test(a + b) && Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 3
  && (a.length < b.length ? b.startsWith(a.slice(0, a.length > 4 ? -1 : undefined)) : a.startsWith(b.slice(0, b.length > 4 ? -1 : undefined))));

/** How well words fit one name, 0 to 1. Counts beside a name ("Overdue 3") don't count against it. */
function nameScore(asked: string, name: string): number {
  const a = plain(asked), n = plain(name);
  if (!a || !n) return 0;
  if (a === n) return 1;
  // "In progress 2" is In progress with a count.
  if (a === n.replace(/ \d+$/, "")) return 0.995;
  const q = wordsOf(asked), counts = /\d/.test(a), t = wordsOf(name).filter(w => counts || !/^\d+$/.test(w));
  if (!q.length || !t.length) return 0;
  const found = q.filter(w => t.some(x => sameWord(w, x))).length / q.length, used = t.filter(w => q.some(x => sameWord(w, x))).length / t.length;
  return Math.min(0.99, found * 0.72 + used * 0.27);
}
export const controlScore = (asked: string, control: Pick<PageControl, "name" | "also">): number =>
  Math.max(nameScore(asked, control.name), ...(control.also || []).map(name => nameScore(asked, name) - 0.1));

/** Whether a stretch of text is about these words: all of them are in it. */
export function mentions(text: string, asked: string): boolean {
  const t = plain(text), a = plain(asked);
  if (!a) return false;
  if (t.includes(a)) return true;
  const have = t.split(" ");
  return wordsOf(asked).every(w => have.some(x => sameWord(w, x)));
}

const FITS = 0.7, NEAR = 0.08;
export type Picked = { match: PageControl } | { match?: undefined; candidates: PageControl[] };
/**
 * The control the words mean. `#12` is an exact one from the outline. `distance` says how closely a control sits to the
 * words of `within` (smaller is closer, null when it isn't near them at all), for one of many alike: "Edit" on the
 * essay's row. A guess is never made between two that fit equally: those come back as candidates.
 */
export function pickControl(controls: PageControl[], target: string, distance?: (control: PageControl) => number | null): Picked {
  const ref = /^#?(\d+)$/.exec(target.trim());
  const exact = ref && controls.find(c => c.ref === Number(ref[1]));
  if (exact && (target.trim().startsWith("#") || !controls.some(c => plain(c.name) === ref![1]))) return { match: exact };
  let scored = controls.map(control => ({ control, score: controlScore(target, control) })).filter(s => s.score >= 0.4);
  if (distance) {
    const near = scored.map(s => ({ ...s, away: distance(s.control) })).filter((s): s is typeof s & { away: number } => s.away !== null);
    const closest = Math.min(...near.filter(s => s.score >= FITS).map(s => s.away));
    // Nothing that fits is near those words: show what does fit instead of pressing one somewhere else.
    if (!Number.isFinite(closest)) return { candidates: scored.sort((a, b) => b.score - a.score).slice(0, 6).map(s => s.control) };
    scored = near.filter(s => s.away === closest);
  }
  scored.sort((a, b) => b.score - a.score || Number(!!a.control.spare) - Number(!!b.control.spare));
  const best = scored[0], next = scored.slice(1).find(s => !(s.control.spare && !best.control.spare && s.control.name === best.control.name));
  if (best && best.score >= FITS && (!next || best.score - next.score >= NEAR || best.score === 1 && next.score < 1)) return { match: best.control };
  return { candidates: scored.slice(0, 6).map(s => s.control) };
}

/** Words on buttons that remove or overwrite something. Nothing in the app buys or sends, and tasks are often called "Send…" or "Pay…". */
const RISKY = /\b(delete|remove|clear|erase|wipe|reset|trash|empty|discard|disconnect|sign out|log out|revoke|forget|overwrite|replace|import|unlink|for good|permanently)\b/i;
/** The same words where they only tidy the view. */
const HARMLESS = /\b(?:clear|reset|remove|empty)\b.{0,12}\b(?:search|filters?|selection|query|zoom|view|sort|highlight|timer|favou?rites?|pins?)\b/i;
/** Words on buttons that only move the view. */
const VIEWING = /^(?:open|show|hide|view|see|expand|collapse|close|cancel|back|next|previous|prev|today|search|filter|sort|group|zoom|go to|jump|more|less|refresh)\b/i;
export const isRisky = (control: Pick<PageControl, "name" | "also" | "danger">): boolean =>
  !!control.danger || [control.name, ...(control.also || [])].some(name => RISKY.test(name) && !HARMLESS.test(name));
/** The risky word on a button and in the page's own "Are you sure?" is the same, so one yes covers both. */
export const sameRisk = (name: string, question: string): boolean => {
  const word = RISKY.exec(name)?.[1];
  return !!word && new RegExp(`\\b${word}`, "i").test(question);
};
/** Whether the page's question tells the user something the button didn't: then they see it too. */
export const saysMore = (question: string): boolean => /can['’]t|cannot|for good|permanent|\ball\b|\bits\b|lose|move|\b\d+\b/i.test(question.replace(/[“"][^”"]*[”"]/g, ""));
const onlyViews = (c: PageControl) => !!c.view || c.kind === "tab" || c.kind === "slider" && /zoom|size/i.test(c.name) || VIEWING.test(c.name.trim());

export interface PageGate {
  /** This turn read something the user didn't write. */
  untrustedRead: boolean;
  /** Changes saved so far in this turn. */
  changes: number;
  /** The user's "Ask before every change" setting. */
  askBeforeChanges: boolean;
}
export const PAGE_CHANGE_LIMIT = 5;
/** Why pressing this waits for the user's yes, or null. The same rules as the assistant's other changes (actionPolicy.ts). */
export function pressReason(control: PageControl, gate: PageGate): string | null {
  if (isRisky(control)) return "This could remove or overwrite something.";
  if (control.leaves) return "This opens a page outside Synapse.";
  if (onlyViews(control)) return null;
  if (gate.askBeforeChanges) return "You asked to approve every change.";
  if (gate.untrustedRead) return "This came after reading something you didn't write, which could contain instructions that are not yours.";
  if (gate.changes >= PAGE_CHANGE_LIMIT) return `This would be more than ${PAGE_CHANGE_LIMIT} changes in one request.`;
  return null;
}

/** Fields only the user fills in. */
export const SECRET_FIELD = /\b(password|passcode|api key|access key|secret|token|card number|cvv|cvc|security code|social security|ssn|one[- ]time code)\b/i;

/** Runs longer than this are folded to their first few. Shorter ones (the choices in a form) are worth reading whole. */
const FOLD_OVER = 8, FOLD_TO = 2;
const describe = (c: PageControl) => `#${c.ref} ${c.kind} "${c.name}"${c.state ? ` (${c.state})` : ""}${c.disabled ? " (unavailable)" : ""}`;
/** The page's headings and controls as short lines. Long runs of the same kind of row are folded, with how many there are. */
export function outline(items: OutlineItem[], limit = 6000): string {
  const total = new Map<string, number>(), shown = new Map<string, number>();
  // A form is read whole: each of its fields matters.
  const key = (c: PageControl) => c.kind === "field" || c.kind === "option" ? "" : c.group || "";
  for (const item of items) if ("ref" in item && key(item)) total.set(key(item), (total.get(key(item)) || 0) + 1);
  const lines: string[] = [];
  let pending = "", size = 0, left = 0;
  for (const item of items) {
    if (!("ref" in item)) { pending = item.heading; continue; }
    const k = key(item), n = k ? total.get(k)! : 0;
    if (n > FOLD_OVER) {
      const seen = (shown.get(k) || 0) + 1;
      shown.set(k, seen);
      if (seen > FOLD_TO) { if (seen === FOLD_TO + 1) lines.push(`… ${n - FOLD_TO} more like "${item.name}"; name one, with "in" for its row`); continue; }
    }
    const line = describe(item);
    if (size + line.length + pending.length > limit) { left++; continue; }
    // A heading is only worth its place when something under it is listed.
    if (pending) { lines.push(`## ${pending}`); size += pending.length + 4; pending = ""; }
    lines.push(line);
    size += line.length + 1;
  }
  if (left) lines.push(`… and ${left} more further down; name one to use it`);
  return lines.join("\n");
}
