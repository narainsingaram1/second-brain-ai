/**
 * Risk tiers for anything the assistant does outside Synapse (websites now, native apps next).
 *
 *   T0 read  — observes only (look, read, list tabs). Runs.
 *   T1 soft  — reversible or local (type in a normal field, select, attach a file, open a tab, open a form). Runs, with a toast the user can stop.
 *   T2 hard  — the final action that commits something for the user (send, submit, pay, delete, post, merge). Waits for the user's live go-ahead.
 *              In-between buttons (Apply, Reply, Upload, Remove a file…) are soft: only the final commit asks.
 *   T3 never — the user does it themselves (passwords, card numbers, one-time codes, CAPTCHAs, browser settings).
 *
 * The tier of a step on a page is decided by the extension from the element it resolves, not from the model's
 * words; these lists are the shared vocabulary. Policy can only raise a tier, never lower it.
 */
export type RiskTier = 0 | 1 | 2 | 3;
export const TIER_NAMES: Record<RiskTier, string> = { 0: "read", 1: "soft", 2: "hard", 3: "user-only" };

// These sources are copied verbatim into extension/page-agent.js (which runs inside pages and can't import);
// tests/agent-router.test.mjs fails if the two drift apart.
export const SECRET_AUTOCOMPLETE_SOURCE = String.raw`\b(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year)\b`;
export const SECRET_LABEL_SOURCE = String.raw`\b(password|passcode|card ?number|credit card|debit card|cvv|cvc|csc|security code|expir\w* date|ssn|social security|routing number|account number|iban|swift|pin)\b`;
export const CONSEQUENTIAL_SOURCE = String.raw`\b(buy|purchase|place (?:your )?order|pay(?: now)?|checkout|check out|complete (?:order|purchase|booking)|confirm|submit|send|post|publish|tweet|delete|discard|cancel (?:my |your )?(?:order|subscription|account|membership|booking|reservation)|unsubscribe|transfer|withdraw|deposit|book(?: now)?|reserve|subscribe|sign up|create (?:an )?account|register|donate|accept|agree|authori[sz]e|allow|grant|connect|invite|save changes|update (?:payment|account)|close account|merge|approve|revoke|deploy|release|empty trash|erase|move to (?:the )?trash|shut down|restart|log out|sign out|quit)\b`;

export const SECRET_AUTOCOMPLETE = new RegExp(SECRET_AUTOCOMPLETE_SOURCE, "i");
export const SECRET_LABEL = new RegExp(SECRET_LABEL_SOURCE, "i");
export const CONSEQUENTIAL = new RegExp(CONSEQUENTIAL_SOURCE, "i");

export interface BrowserStep { action: string; ref?: number; text?: string; submit?: boolean; value?: string; key?: string; direction?: string }
/** What the extension learned about a step's element (its `inspect` result). */
export interface StepInspection { consequential?: boolean; submitsText?: boolean; userOnly?: string }

const READ_ONLY_STEPS = new Set(["scroll", "hover", "wait"]);

/** The tier of one step, once the element it targets is known. */
export function classifyBrowserStep(step: BrowserStep, info: StepInspection = {}): RiskTier {
  if (info.userOnly) return 3;
  if (info.consequential || info.submitsText) return 2;
  if (READ_ONLY_STEPS.has(step.action)) return 0;
  // Attaching one of the user's own files (from browser_files) is a step in filling a form, like typing; the
  // form's final Submit is what asks the user.
  // Enter on whatever has focus can submit a form the model never named: the extension re-checks it, but
  // the floor here is soft, never read.
  return 1;
}

/** The least a browser tool call can be, before the extension looks at the page. */
export function browserCallFloor(name: string, args: Record<string, unknown> = {}): RiskTier {
  if (name === "browser_look" || name === "browser_find" || name === "browser_screenshot" || name === "browser_read" || name === "browser_tabs" || name === "browser_user_tabs" || name === "browser_files" || name === "browser_file_text") return 0;
  // The extension pauses for the user's go-ahead before lending a tab; this floor is for the router.
  if (name === "browser_borrow") return 1;
  if (name === "browser_close") return 1;
  // Opening a page is soft; steps run right after loading count like the same steps in browser_act.
  if (name === "browser_open") return raise(1, browserCallFloor("browser_act", args));
  if (name === "browser_act") {
    const steps = Array.isArray(args.steps) ? args.steps as BrowserStep[] : [];
    return steps.reduce<RiskTier>((tier, s) => Math.max(tier, classifyBrowserStep(s)) as RiskTier, 0);
  }
  return 2; // Unknown browser tool: treat as committing until it is classified.
}

export const raise = (...tiers: RiskTier[]): RiskTier => Math.max(0, ...tiers) as RiskTier;
