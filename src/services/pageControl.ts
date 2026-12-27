import { isRisky, mentions, outline, pickControl, pressReason, sameRisk, saysMore, SECRET_FIELD, type ControlKind, type OutlineItem, type PageControl, type PageGate } from "../utils/pageMatch";
import type { PageRequest, PageResult, PageStep } from "./appControl";

/**
 * Iris's hands on the page in front of the user. It reads the controls that are really there, so every button works the
 * day it is added and nothing has to be registered. Loaded the first time she uses a page.
 *
 * The app's own code does the work: a press here is the same click a person makes, saved and undone the same way. What
 * she may press is decided here and in utils/pageMatch.ts, from the control itself and never from the model's words.
 */
const CONTROLS = "button, a[href], input:not([type=hidden]):not([type=file]), textarea, select, summary, [tabindex='0'], "
  + ["button", "link", "tab", "checkbox", "radio", "switch", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "slider"].map(role => `[role=${role}]`).join(", ");
const HEADINGS = "h1, h2, h3, h4, legend, [role=heading], [data-pane-id]";
/** Iris herself, and the ways around the app that open_in_app already covers. */
const NOT_THE_PAGE = ".iris-dock, .iris-voice-backdrop, .chat-composer, .chat-transcript, .chat-starters, .approval-card, .synapse-sidebar, .mobile-tabbar, .skip-link";
/** Settings that decide what the assistant may do, and keys. The attribute's value says so in words. */
const USER_ONLY = "[data-iris-off]";
/** Groups of buttons that change what is shown, not what is saved ("Task view", "Filter tasks"). */
const VIEW_GROUP = /\b(view|filter|sort|layout|range|period|show)\b/i;
const LOADING = ".workspace-loading-skeleton";
const FLOATS = "[role=menu], [role=listbox], [role=dialog]";

const clean = (text: string | null | undefined, max = 90) => { const t = (text || "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/** Text as read: a space between separate pieces ("Due today" "5"), and nothing from parts hidden from readers. `words`: without the buttons. */
function textOf(node: Node, max = 400, words = false): string {
  let out = "";
  const walk = (n: Node) => {
    if (out.length > max) return;
    if (n.nodeType === 3) { const t = (n as Text).data.trim(); if (t) out += `${out ? " " : ""}${t}`; return; }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    if (/^(script|style|select|textarea)$/.test(el.localName) || el.getAttribute("aria-hidden") === "true" || words && el !== node && /^(button|summary)$/.test(el.localName)) return;
    for (const child of el.childNodes) walk(child);
  };
  walk(node);
  return out;
}

const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement => el.localName === "textarea" || el.localName === "input" && !/^(checkbox|radio|button|submit|reset|range|color|image)$/.test((el as HTMLInputElement).type);
const roleOf = (el: Element) => el.getAttribute("role") || "";
function kindOf(el: Element): ControlKind {
  const role = roleOf(el), type = el.localName === "input" ? (el as HTMLInputElement).type : "";
  if (isField(el)) return "field";
  if (el.localName === "select") return "list";
  if (type === "range" || role === "slider") return "slider";
  if (type === "checkbox" || role === "checkbox" || role === "switch" || role === "menuitemcheckbox") return "checkbox";
  if (type === "radio" || role === "radio" || role === "option" || role === "menuitemradio") return "option";
  if (role === "tab") return "tab";
  return el.localName === "a" || role === "link" ? "link" : "button";
}
function namesOf(el: HTMLElement): string[] {
  const by = el.getAttribute("aria-labelledby")?.split(/\s+/).map(id => { const label = document.getElementById(id); return label ? textOf(label) : ""; }).join(" ");
  const labels = "labels" in el && (el as HTMLInputElement).labels ? [...(el as HTMLInputElement).labels!].map(l => textOf(l)).join(" ") : "";
  const own = isField(el) || el.localName === "select" ? "" : textOf(el, 160);
  const button = el.localName === "input" && /^(button|submit|reset)$/.test((el as HTMLInputElement).type) ? (el as HTMLInputElement).value : "";
  return [...new Set([by, el.getAttribute("aria-label"), labels, own, button, el.getAttribute("placeholder"), el.title, el.getAttribute("name")].map(t => clean(t)).filter(Boolean))];
}
function stateOf(el: HTMLElement, kind: ControlKind): string | undefined {
  const said = (name: string) => el.getAttribute(`aria-${name}`);
  if (kind === "field") return SECRET_FIELD.test(namesOf(el).join(" ")) || (el as HTMLInputElement).type === "password" ? undefined : clean((el as HTMLInputElement).value, 60) || "empty";
  if (kind === "list") return clean((el as HTMLSelectElement).selectedOptions[0]?.label, 60);
  if (kind === "slider") return el.localName === "input" ? (el as HTMLInputElement).value : said("valuenow") || undefined;
  const on = el.localName === "input" ? (el as HTMLInputElement).checked : said("checked") ?? said("pressed") ?? undefined;
  if (on !== undefined) return on === true || on === "true" ? "on" : on === "mixed" ? "partly on" : "off";
  if (said("selected") === "true" || said("current") && said("current") !== "false" || /(?:^|\s)(?:is-)?(?:active|selected|current)(?:\s|$)/.test(el.getAttribute("class") || "")) return "selected";
  return said("expanded") === "true" ? "open" : undefined;
}

const numbers = new WeakMap<Element, number>();
let lastNumber = 0;
const numberOf = (el: Element) => { let n = numbers.get(el); if (!n) numbers.set(el, n = ++lastNumber); return n; };

/** React keeps an element's props on it: the one way to tell a focusable row that does something from a scroll area. */
const clickable = (el: Element) => { const key = Object.keys(el).find(k => k.startsWith("__reactProps$")); return !!key && typeof (el as unknown as Record<string, { onClick?: unknown }>)[key]?.onClick === "function"; };
function shown(el: HTMLElement): boolean {
  if (!el.checkVisibility({ visibilityProperty: true }) || el.closest("[aria-hidden=true]")) return false;
  // Voice mode makes the whole app inert behind it; Iris still works it. A dialog on its way out is inert too, and gone.
  const inert = el.closest("[inert]");
  return !inert || inert.classList.contains("synapse-app");
}

/** What is in front: the top dialog with its menus, or the whole app. */
function front(): { dialog: HTMLElement | null; allows: (el: Element) => boolean } {
  const outside = (el: Element) => !el.closest(NOT_THE_PAGE);
  const dialog = [...document.querySelectorAll<HTMLElement>("[aria-modal=true]")].filter(d => outside(d) && shown(d)).pop() || null;
  if (!dialog) return { dialog, allows: outside };
  // Menus and date pickers opened from the dialog are drawn after it, outside it.
  return { dialog, allows: el => outside(el) && (dialog.contains(el) || !!(dialog.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && !!el.closest(FLOATS)) };
}

interface Look { items: OutlineItem[]; controls: PageControl[]; elements: Map<number, HTMLElement>; off: Array<{ control: PageControl; reason: string }>; dialog: HTMLElement | null }
function look(): Look {
  const { dialog, allows } = front();
  const items: OutlineItem[] = [], controls: PageControl[] = [], elements = new Map<number, HTMLElement>(), off: Look["off"] = [];
  const split = document.querySelector(".split-stage");
  for (const el of document.body.querySelectorAll<HTMLElement>(`${CONTROLS}, ${HEADINGS}`)) {
    if (!allows(el)) continue;
    if (!el.matches(CONTROLS)) {
      if (el.hasAttribute("data-pane-id")) { if (split) items.push({ heading: `${el.dataset.paneId === "pane-0" ? "First" : "Second"} side of the split view` }); continue; }
      const heading = shown(el) ? clean(textOf(el)) : "";
      if (heading) items.push({ heading });
      continue;
    }
    if (el.isContentEditable || !shown(el)) continue;
    const role = roleOf(el);
    if (!/^(button|a|input|textarea|select|summary)$/.test(el.localName) && (!role || role === "listitem") && !clickable(el)) continue;
    if (role === "separator") continue;
    const kind = kindOf(el), names = namesOf(el);
    if (!names.length) continue;
    const href = el.localName === "a" ? (el as HTMLAnchorElement).href : "";
    const state = stateOf(el, kind);
    const control: PageControl = {
      ref: numberOf(el), kind, name: names[0], ...(names.length > 1 ? { also: names.slice(1, 4) } : {}), ...(state ? { state } : {}),
      ...((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" ? { disabled: true } : {}),
      ...(/danger|destructive/.test(el.getAttribute("class") || "") ? { danger: true } : {}),
      ...(el.hasAttribute("aria-expanded") || el.hasAttribute("aria-haspopup") || href.startsWith(`${location.origin}/`) || VIEW_GROUP.test(el.closest("[role=group], [role=tablist], [role=radiogroup]")?.getAttribute("aria-label") || "") ? { view: true } : {}),
      ...(href && !href.startsWith(location.origin) && !/^(blob|data):/.test(href) ? { leaves: true } : {}),
      ...(el.closest("[class*=empty]") ? { spare: true } : {}),
      group: `${el.localName}.${el.getAttribute("class") || ""}.${el.parentElement?.getAttribute("class") || ""}`,
    };
    const only = el.closest<HTMLElement>(USER_ONLY);
    if (only) { off.push({ control, reason: only.dataset.irisOff || "Only the user can change this." }); continue; }
    controls.push(control);
    items.push(control);
    elements.set(control.ref, el);
  }
  return { items, controls, elements, off, dialog };
}

/** How closely a control sits to some words: the size of the smallest part of the page that holds both. */
function distanceTo(words: string, elements: Map<number, HTMLElement>) {
  const seen = new Map<Element, number | null>();
  const sizeIf = (part: Element): number | null => {
    if (!seen.has(part)) { const text = part.textContent || ""; seen.set(part, text.length <= 8000 && mentions(`${part.getAttribute("aria-label") || ""} ${textOf(part, 8000)}`, words) ? text.length : null); }
    return seen.get(part)!;
  };
  return (control: PageControl): number | null => {
    let part: Element | null | undefined = elements.get(control.ref)?.parentElement;
    for (let up = 0; part && part !== document.body && up < 12; part = part.parentElement, up++) { const size = sizeIf(part); if (size !== null) return size; }
    return null;
  };
}
/** The words around a control, to tell it from others with the same name. */
function placeOf(el: HTMLElement, name: string, words = false): string {
  for (let part = el.parentElement, up = 0; part && up < 8; part = part.parentElement, up++) {
    const text = textOf(part, 240, words).replace(name, "").replace(/\s+/g, " ").trim();
    if (text.length > 240) return "";
    if (text.replace(/\W/g, "").length >= 3) return clean(text, 70);
  }
  return "";
}

/** What a button acts on, for the question the user answers: the row whose menu it is in, the record open in its window, or the row it is on. */
function subjectOf(el: HTMLElement, name: string): string {
  const menu = el.closest("[role=menu]"), opener = menu && (menu.parentElement?.querySelector("[aria-expanded=true]") || document.querySelector("[aria-haspopup=menu][aria-expanded=true]"));
  if (opener) return clean((opener.getAttribute("aria-label") || textOf(opener)).replace(/^(?:more )?(?:options|actions|menu)(?: for)?\s*/i, "")) || placeOf(opener as HTMLElement, "");
  const dialog = el.closest<HTMLElement>("[role=dialog]");
  if (dialog) {
    const title = dialog.getAttribute("aria-label") || textOf(dialog.querySelector("h1, h2, h3") || dialog, 60);
    const field = [...dialog.querySelectorAll<HTMLInputElement>("input, textarea")].find(f => isField(f) && f.type !== "password" && f.value.trim() && shown(f));
    return [clean(title, 50), clean(field?.value, 60)].filter(Boolean).join(": ");
  }
  return name.length < 25 ? placeOf(el, name, true) : "";
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/**
 * Resolves once the page has stopped changing, and says whether it changed at all. Iris's own panel doesn't count.
 * What was pressed changing, or something new being drawn, is an answer. Anything less may be the start of a window
 * that is still loading, so it gets a little longer.
 */
function settled(target?: HTMLElement, { quiet = 60, first = 400, most = 1500 } = {}): { done: Promise<boolean> } {
  let changed = false, answered = false, timer: ReturnType<typeof setTimeout>;
  const began = performance.now(), stateNow = () => target?.isConnected ? stateOf(target, kindOf(target)) : undefined, was = stateNow();
  const done = new Promise<boolean>(resolve => {
    const end = () => { clearTimeout(timer); clearTimeout(limit); observer.disconnect(); resolve(changed); };
    const observer = new MutationObserver(list => {
      const real = list.filter(m => { const el = m.target.nodeType === 1 ? m.target as Element : m.target.parentElement; return el && !el.closest(NOT_THE_PAGE); });
      if (!real.length) return;
      changed = true;
      answered ||= !target || !target.isConnected || real.some(m => m.type === "childList" || m.target === target || target.contains(m.target));
      clearTimeout(timer);
      timer = setTimeout(end, answered ? quiet : Math.max(quiet, first - (performance.now() - began)));
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const limit = setTimeout(end, most);
    timer = setTimeout(end, first);
    // A ticked box changes without the page being redrawn.
    if (target) setTimeout(() => { if (!answered && stateNow() !== was) { changed = answered = true; clearTimeout(timer); timer = setTimeout(end, quiet); } }, 30);
  });
  return { done };
}

/** Brings a control into view inside its own scroller only: scrollIntoView would also push the fixed app frame. */
function bringIntoView(el: HTMLElement) {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const style = getComputedStyle(box), down = box.scrollHeight > box.clientHeight && /auto|scroll/.test(style.overflowY), across = box.scrollWidth > box.clientWidth && /auto|scroll/.test(style.overflowX);
    if (!down && !across) continue;
    const at = el.getBoundingClientRect(), frame = box.getBoundingClientRect();
    if (down && (at.top < frame.top || at.bottom > frame.bottom)) box.scrollTop += at.top - frame.top - Math.max(0, (box.clientHeight - at.height) / 2);
    if (across && (at.left < frame.left || at.right > frame.right)) box.scrollLeft += at.left - frame.left - Math.max(0, (box.clientWidth - at.width) / 2);
  }
}
/** A ring on what Iris touches, so the user can follow her. It never delays the step. */
const mark = (el: HTMLElement) => { el.animate?.([{ outline: "2px solid var(--iris-touch, #7c6cf5)", outlineOffset: "2px" }, { outline: "2px solid transparent", outlineOffset: "6px" }], { duration: 900, easing: "ease-out" }); };

/** Sets a field the way typing does, so React sees it. */
function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const type = el.localName === "textarea" ? HTMLTextAreaElement : el.localName === "select" ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(type.prototype, "value")!.set!.call(el, value);
  if (el.localName !== "select") el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
const KEYS: Record<string, string> = { Enter: "Enter", Escape: "Escape", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", Space: " " };

/** What the page's own pop-ups asked or said during a step, instead of freezing the app behind them. */
interface Said { questions: string[]; notices: string[]; asksForText?: string }
function duringStep(work: () => void, agreed: (question: string) => boolean): Said {
  const said: Said = { questions: [], notices: [] }, own = { confirm: window.confirm, alert: window.alert, prompt: window.prompt };
  window.confirm = question => { const text = String(question ?? ""); if (agreed(text)) return true; said.questions.push(text); return false; };
  window.alert = text => { said.notices.push(String(text ?? "")); };
  window.prompt = question => { said.asksForText = String(question ?? ""); return null; };
  try { work(); } finally { Object.assign(window, own); }
  return said;
}

export interface PageHost {
  signal: AbortSignal;
  /** Asks the user, on Iris's card, whether to go on with one step. */
  confirm: (label: string, reason: string) => Promise<boolean>;
  /** The user's records now, compared by identity to see whether a step changed any. */
  records: () => readonly unknown[];
  /** The app was just moved: the new page may still be on its way. */
  moved?: boolean;
}
const PRESSABLE: ControlKind[] = ["button", "link", "tab", "field", "checkbox", "option", "slider"];
class StepFailed extends Error { constructor(message: string, readonly near: string[] = [], readonly declined = false) { super(message); } }

const PAGE_TEXT = 3000, DIALOG_TEXT = 1200;
/** Runs the steps in order and stops at the first that can't be done, saying what was done and what is on the page now. */
export async function operatePage(request: PageRequest, gate: PageGate, host: PageHost): Promise<PageResult> {
  const { signal } = host, did: string[] = [], notices: string[] = [];
  let changes = 0, failed: string | undefined, near: string[] = [], declined = false, quiet: string | undefined;
  if (host.moved) {
    await settled(undefined, { quiet: 80, first: 350, most: 2500 }).done;
    for (let i = 0; i < 60 && document.querySelector(LOADING); i++) await wait(50);
  }

  /** The control a step names, waiting a moment for one that is still being drawn. */
  const find = async (step: PageStep, kinds?: ControlKind[]): Promise<{ control: PageControl; el: HTMLElement }> => {
    const target = step.target?.trim();
    if (!target) throw new StepFailed(`Say what to ${step.action}, in "target".`);
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const now = look(), pool = kinds ? now.controls.filter(c => kinds.includes(c.kind)) : now.controls;
      const picked = pickControl(pool, target, step.in ? distanceTo(step.in, now.elements) : undefined);
      if (picked.match) return { control: picked.match, el: now.elements.get(picked.match.ref)! };
      if (!picked.candidates.length || !picked.candidates.some(c => c.name)) {
        const barred = pickControl(now.off.map(o => o.control), target);
        if (barred.match) throw new StepFailed(`"${barred.match.name}" is for the user to change. ${now.off.find(o => o.control === barred.match)!.reason}`);
      }
      // Close to nothing on the page: it may still be on its way. Several that fit: waiting won't settle it.
      if (attempt < (host.moved ? 12 : did.length ? 7 : 3) && picked.candidates.length < 2) { await wait(attempt < 4 ? 60 : 200); continue; }
      const list = picked.candidates.map(c => { const place = placeOf(now.elements.get(c.ref)!, c.name); return `#${c.ref} ${c.kind} "${c.name}"${place ? ` by "${place}"` : ""}`; });
      throw new StepFailed(list.length ? `Several things could be "${target}", or none is an exact match. Use a #number, or say which with "in".` : `There is no "${target}"${step.in ? ` near "${step.in}"` : ""} on this page right now.`, list);
    }
  };
  /**
   * Some buttons only ask "Confirm delete" when pressed, in their own place or in a small window. The user already said
   * yes to that, unless the window tells them something new: then they are asked with its words. Left unpressed, it
   * would look done when it isn't.
   */
  const confirmOnPage = async (first: PageControl, before: Map<number, string>): Promise<void> => {
    await page?.done;
    const now = look(), next = now.controls.filter(c => before.get(c.ref) !== c.name && isRisky(c) && sameRisk(first.name, c.name) && !c.disabled);
    if (next.length !== 1) return;
    const el = now.elements.get(next[0].ref)!, part = el.closest("[role=alertdialog], [role=dialog], [role=alert]") || el.parentElement!.parentElement!;
    const words = before.has(next[0].ref) || part.querySelector("form, input, textarea") ? "" : clean(textOf(part, 300, true), 220);
    if (words && saysMore(words) && !await host.confirm(words, `Pressing “${first.name}” asks this.`)) throw new StepFailed(`The user said no to "${next[0].name}". Nothing was removed. Don't try again.`, [], true);
    mark(el);
    page = settled(el);
    el.click();
  };
  /** Presses, asking the user first when the control calls for it, and again only if the page asks about something else. */
  const press = async (control: PageControl, el: HTMLElement, step: PageStep, act: (el: HTMLElement) => void = target => target.click()): Promise<Said> => {
    if (control.disabled) throw new StepFailed(`"${control.name}" is unavailable right now.`);
    const reason = pressReason(control, { ...gate, changes: gate.changes + changes }), subject = reason ? subjectOf(el, control.name) : "";
    const agreed = new Set<string>(), before = reason && isRisky(control) ? new Map(look().controls.map(c => [c.ref, c.name])) : new Map<number, string>();
    if (reason && !await host.confirm(`Press “${control.name}”${subject ? ` for “${subject}”` : ""}`, reason)) throw new StepFailed(`The user said no to pressing "${control.name}". Don't try again.`, [], true);
    for (;;) {
      signal.throwIfAborted();
      let target = el;
      if (!target.isConnected) target = (await find(step)).el;
      page = settled(step.action === "choose" ? undefined : target);
      const said = duringStep(() => act(target), question => agreed.has(question) || !!reason && sameRisk(control.name, question) && !saysMore(question));
      const question = said.questions[0];
      if (!question || agreed.has(question)) { if (reason && isRisky(control)) await confirmOnPage(control, before); return said; }
      if (!await host.confirm(question, `Pressing “${control.name}” asks this.`)) throw new StepFailed(`The user said no: "${question}". Don't try again.`, [], true);
      agreed.add(question);
    }
  };
  /** Watches the page from the moment a step touches it (not while it waits for the user's answer). */
  let page: ReturnType<typeof settled> | undefined;
  let typedIn: HTMLElement | null = null;
  /** Clicking away from a field is what saves many of them. */
  const leaveField = () => { if (typedIn?.isConnected && document.activeElement === typedIn) typedIn.blur(); typedIn = null; };

  const run = async (step: PageStep): Promise<string> => {
    if (step.action === "scroll") {
      const to = step.target?.trim().toLowerCase() || "down", now = look();
      const scroller = [...(now.dialog || document.querySelector("#main-content") || document.body).querySelectorAll<HTMLElement>("*"), now.dialog || document.querySelector<HTMLElement>("#main-content")!]
        .filter(el => el && !el.closest(NOT_THE_PAGE) && el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY)).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0];
      if (/^(top|bottom|up|down)$/.test(to)) {
        if (!scroller) throw new StepFailed("The whole page is already in view.");
        scroller.scrollTop = to === "top" ? 0 : to === "bottom" ? scroller.scrollHeight : scroller.scrollTop + (to === "up" ? -0.85 : 0.85) * scroller.clientHeight;
        return `Scrolled ${to === "top" || to === "bottom" ? `to the ${to}` : to}`;
      }
      const { allows } = front();
      const heading = [...document.querySelectorAll<HTMLElement>(HEADINGS)].find(h => allows(h) && shown(h) && mentions(textOf(h), to));
      const el = heading || (await find(step)).el;
      bringIntoView(el); mark(el);
      return `Scrolled to “${clean(textOf(el)) || step.target}”`;
    }
    if (step.action === "key") {
      const key = KEYS[step.value || ""];
      if (!key) throw new StepFailed(`"value" must be one of ${Object.keys(KEYS).join(", ")}.`);
      const el = step.target ? (await find(step)).el : typedIn?.isConnected ? typedIn : front().dialog || document.querySelector<HTMLElement>("#main-content") || document.body;
      const event = (type: string) => new KeyboardEvent(type, { key, code: step.value, bubbles: true, cancelable: true });
      const form = key === "Enter" && isField(el) && el.localName === "input" ? el.form : null;
      const submits = form && look().controls.find(c => { const b = now(c.ref); return b instanceof HTMLButtonElement && b.form === form && b.type === "submit"; });
      const go = (target: HTMLElement) => { const plain = target.dispatchEvent(event("keydown")); target.dispatchEvent(event("keyup")); if (plain && form) form.requestSubmit(); };
      if (submits) await press(submits, el, step, () => go(el)); else { page = settled(undefined, { first: 150 }); duringStep(() => go(el), () => false); }
      return `Pressed ${step.value}`;
    }
    if (step.action === "type") {
      if (step.value === undefined) throw new StepFailed('Say what to type, in "value".');
      const { control, el } = await find(step, ["field"]);
      if (control.disabled) throw new StepFailed(`"${control.name}" is unavailable right now.`);
      if ((el as HTMLInputElement).type === "password" || SECRET_FIELD.test([control.name, ...(control.also || [])].join(" "))) throw new StepFailed("Passwords and keys are typed by the user only.");
      if (typedIn !== el) leaveField();
      bringIntoView(el); mark(el);
      page = settled(undefined, { first: 80 });
      el.focus({ preventScroll: true });
      setValue(el as HTMLInputElement, step.value);
      typedIn = el;
      return `Typed “${clean(step.value, 60)}” in “${control.name}”`;
    }
    if (step.action === "choose") {
      if (!step.value) throw new StepFailed('Say what to choose, in "value".');
      const { control, el } = await find(step, ["list"]).catch(async error => {
        // Not a drop-down list: pressing the option by its own name does the same.
        if (!(error instanceof StepFailed) || error.near.length) throw error;
        return find({ action: "press", target: step.value, in: step.target }).catch(() => { throw error; });
      });
      leaveField();
      if (el.localName !== "select") { bringIntoView(el); mark(el); notices.push(...(await press(control, el, step)).notices); return `Chose “${control.name}”`; }
      const options = [...(el as HTMLSelectElement).options].filter(o => !o.disabled);
      const option = pickControl(options.map((o, i) => ({ ref: i + 1, kind: "option", name: o.label || o.value, also: [o.value] })), step.value);
      if (!option.match) throw new StepFailed(`"${control.name}" has no "${step.value}". It has: ${options.slice(0, 25).map(o => o.label).join(", ")}.`);
      const chosen = options[option.match.ref - 1];
      bringIntoView(el); mark(el);
      await press({ ...control, view: /filter|sort|view|show|group|range|period/i.test(control.name) }, el, step, target => setValue(target as HTMLSelectElement, chosen.value));
      return `Chose “${chosen.label}” in “${control.name}”`;
    }
    const want = step.action === "turn_on" ? "on" : step.action === "turn_off" ? "off" : undefined;
    // "Turn on completed" means the switch, not a button that happens to be called that.
    const window = front().dialog;
    // Not every window has a button called Close, but Escape closes them all.
    if (!want && window && /^(close|dismiss|exit)\b/i.test(step.target || "") && !pickControl(look().controls, step.target!).match) return run({ action: "key", value: "Escape" });
    const { control, el } = await (want && !/^#\d/.test(step.target || "") ? find(step, ["checkbox"]).catch(() => find(step, PRESSABLE)) : find(step, PRESSABLE));
    if (want && control.state !== "on" && control.state !== "off" && control.state !== "selected") throw new StepFailed(`"${control.name}" isn't something that is on or off. Use press.`);
    if (want && (control.state === "on" || control.state === "selected") === (want === "on")) return `“${control.name}” was already ${want}`;
    leaveField();
    bringIntoView(el); mark(el);
    const said = await press(control, el, step, target => {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) target.dispatchEvent(new (type.startsWith("p") ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, button: 0 }));
      if (isField(target)) { target.focus({ preventScroll: true }); typedIn = target; } else target.click();
    });
    notices.push(...said.notices);
    if (said.asksForText) throw new StepFailed(`Pressing "${control.name}" asks the user to type something in a pop-up: "${said.asksForText}". Make this change with your own tools instead.`);
    return want ? `Turned ${want} “${control.name}”` : `Pressed “${control.name}”`;
  };
  const now = (ref: number) => look().elements.get(ref);

  const steps = request.steps || [];
  // How the page was, so only what the steps changed has to be sent back.
  const start = steps.length && !request.done ? new Map(look().controls.map(c => [c.ref, JSON.stringify(c)])) : undefined;
  for (const [index, step] of steps.entries()) {
    signal.throwIfAborted();
    const before = host.records();
    page = undefined;
    try {
      did.push(await run(step));
      // A press that shows nothing is worth telling her about; one that goes on to show something isn't.
      const watched = page as ReturnType<typeof settled> | undefined, moved = watched ? await watched.done : true;
      quiet = moved ? undefined : step.action === "press" ? step.target : quiet;
      const after = host.records();
      if (after.some((list, i) => list !== before[i])) changes++;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof StepFailed)) throw error;
      failed = `${steps.length > 1 ? `Step ${index + 1}: ` : ""}${error.message}`;
      near = error.near;
      declined = error.declined;
      break;
    }
  }
  leaveField();
  if (!failed && quiet) failed = `Pressing "${quiet}" changed nothing that can be seen. Look before saying it worked.`;

  const base = { did, ...(changes ? { changedRecords: changes } : {}), ...(notices.length ? { theAppSaid: notices } : {}), ...(failed ? { failed } : {}), ...(near.length ? { candidates: near } : {}) };
  // Everything asked for is done, the user said no, or the likely controls are listed: nothing on the page is worth reading.
  if (steps.length && (request.done && !failed || declined || near.length)) return base;
  const view = look(), dialog = view.dialog;
  const fresh = start && !failed && !dialog ? view.items.filter(item => !("ref" in item) || start.get(item.ref) !== JSON.stringify(item)) : undefined;
  const title = dialog?.getAttribute("aria-label") || (dialog && clean(textOf(dialog.querySelector("h1, h2, h3") || dialog), 60));
  const body = dialog || document.querySelector<HTMLElement>("#main-content");
  const text = body && (!steps.length || dialog) ? visibleText(body, steps.length ? DIALOG_TEXT : PAGE_TEXT) : "";
  return { ...base, page: { ...(title ? { dialog: title } : {}), controls: fresh ? outline(fresh) ? `What is new or different (call with no steps for the whole page):\n${outline(fresh)}` : "Nothing else changed. Call with no steps for the whole page." : outline(view.items) || "Nothing to press here.", ...(text ? { text } : {}),
    ...(view.off.length ? { userOnly: [...new Set(view.off.map(o => o.reason))] } : {}) },
    ...(body?.querySelector("[data-iris-untrusted]") || dialog?.closest("[data-iris-untrusted]") ? { untrusted: true } : {}) };
}

/** The words on the page, without its controls (the outline has those) or Iris's own conversation. */
function visibleText(root: HTMLElement, max: number): string {
  const parts: string[] = [];
  let size = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: node => {
    if (node.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
    const el = node as HTMLElement;
    return el.matches(`script, style, select, textarea, svg, button, ${NOT_THE_PAGE}, ${USER_ONLY}, [aria-hidden=true]`) || !el.checkVisibility() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  } });
  while (size < max && walker.nextNode()) { const text = (walker.currentNode as Text).data.replace(/\s+/g, " ").trim(); if (text) { parts.push(text); size += text.length + 3; } }
  return clean(parts.join(" · "), max);
}
