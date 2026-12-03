// Synapse browser agent: the part that runs inside a web page.
//
// Injected by the extension into tabs the agent opened (isolated world, so the page's own scripts cannot
// see or call it). It turns the page into a compact list of the things a person could click or type into,
// each with a ref that stays the same for the same element across snapshots, and performs actions on those
// refs the way a person's input would arrive. It never reads password values and refuses to type into
// password or payment fields. Plain DOM code with no extension APIs, so it can be tested in any page.
(() => {
  if (globalThis.__synapseAgent?.version === 8) return;

  const MAX_ELEMENTS = 180;
  const MAX_TEXT = 6000;
  const READ_CHUNK = 12000;
  const refs = new Map(); // ref -> WeakRef(element)
  const ids = new WeakMap(); // element -> ref
  const byPrint = new Map(); // fingerprint -> refs, so a re-rendered element keeps its number
  let nextRef = 1;
  // Frames: the extension gives each cross-origin frame its own block of refs (base), so one number names one
  // element across the whole tab. The top frame is 0. Same-origin frames are part of their parent's view.
  const FRAME_SPAN = 100000;
  const isTop = window === window.top;
  let base = isTop ? 0 : null;
  function setBase(next) {
    if (next === undefined || next === null || next === base) return;
    // A new block (the extension forgot this frame): the old numbers mean nothing now.
    refs.clear(); byPrint.clear();
    base = Number(next);
    nextRef = base + 1;
  }
  // Every change to the page since the agent arrived, so the extension can tell whether a step did anything.
  let mutations = 0;
  try {
    new MutationObserver(list => { for (const m of list) if (!(m.target === markHost || markHost?.contains?.(m.target) || [...(m.addedNodes || []), ...(m.removedNodes || [])].some(n => n === markHost))) { mutations++; return; } })
      .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  } catch { /* No document yet. */ }
  /** What the extension compares before and after a step: the page changed, moved, or focus went somewhere. */
  function pulse(ref) {
    const active = focusedElement();
    let state = "", value;
    if (ref !== undefined && ref !== null) {
      const el = refs.get(Number(ref))?.deref();
      if (!el || !el.isConnected) state = "gone";
      else {
        state = [el.checked, el.selected, ...["aria-checked", "aria-expanded", "aria-selected", "aria-pressed", "class"].map(a => el.getAttribute(a))].join("|");
        if (isTextField(el)) value = valueOf(el);
      }
    }
    return { mutations, url: location.href, scroll: Math.round(scrollY), focus: active && isFocusable(active) ? (ids.get(active) || `${tagOf(active)}:${nameOf(active)}`) : "",
      state, ...(value !== undefined ? { value } : {}) };
  }

  /** "top", "covered" (a same-origin frame its parent already shows) or "frame" (a cross-origin frame). */
  function frameKind() {
    if (isTop) return "top";
    let owner = null;
    try { owner = window.frameElement; } catch { /* Cross-origin parent. */ }
    return owner ? "covered" : "frame";
  }

  const INTERACTIVE = "a[href], button, input, textarea, select, summary, [contenteditable=''], [contenteditable='true'], [tabindex]:not([tabindex='-1']), " +
    "[role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], " +
    "[role=switch], [role=combobox], [role=textbox], [role=searchbox], [role=slider], [role=spinbutton], [role=treeitem], [onclick]";

  // Fields the agent must never fill: the user types these themselves.
  const SECRET_AUTOCOMPLETE = /\b(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year)\b/i;
  const SECRET_LABEL = /\b(password|passcode|card ?number|credit card|debit card|cvv|cvc|csc|security code|expir\w* date|ssn|social security|routing number|account number|iban|swift|pin)\b/i;
  // Buttons whose click commits something on the user's behalf: these wait for the user's go-ahead.
  // SECRET_*, CONSEQUENTIAL: keep identical to src/services/riskTiers.ts (a test checks).
  const CONSEQUENTIAL = /\b(buy|purchase|place (?:your )?order|pay(?: now)?|checkout|check out|complete (?:order|purchase|booking)|confirm|submit|send|post|publish|tweet|delete|discard|cancel (?:my |your )?(?:order|subscription|account|membership|booking|reservation)|unsubscribe|transfer|withdraw|deposit|book(?: now)?|reserve|subscribe|sign up|create (?:an )?account|register|donate|accept|agree|authori[sz]e|allow|grant|connect|invite|save changes|update (?:payment|account)|close account|merge|approve|revoke|deploy|release|empty trash|erase|move to (?:the )?trash|shut down|restart|log out|sign out|quit)\b/i;
  const SEARCHY = /\b(search|find|query|look ?up|where|destination|location|city|zip|postal|keyword|filter)\b/i;

  // ---- Elements from any frame ----
  // Elements inside a same-origin frame belong to that frame's own JavaScript realm, so `instanceof
  // HTMLInputElement` (this realm's class) is false for them. Check tag names, and use the element's own
  // document and window.
  const tagOf = el => el?.nodeType === 1 ? el.localName : "";
  const isInput = el => tagOf(el) === "input";
  const isTextarea = el => tagOf(el) === "textarea";
  const isSelect = el => tagOf(el) === "select";
  const docOf = el => el?.ownerDocument || document;
  const winOf = el => docOf(el).defaultView || window;
  /** What has keyboard focus, looking inside same-origin frames and open shadow roots (where keys really go). */
  function focusedElement() {
    let el = document.activeElement;
    for (;;) {
      let inner = null;
      if (tagOf(el) === "iframe" || tagOf(el) === "frame") { try { inner = el.contentDocument?.activeElement; } catch { /* Cross-origin frame. */ } }
      else inner = el?.shadowRoot?.activeElement;
      if (!inner || inner === el || inner === inner.ownerDocument?.body) return el;
      el = inner;
    }
  }
  const isFocusable = el => el?.nodeType === 1 && el !== docOf(el).body && el !== docOf(el).documentElement;

  // ---- Visibility and naming ----
  function visible(el) {
    if (!el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      // A visually hidden native checkbox or radio styled through its label still counts.
      if (!(isInput(el) && /^(checkbox|radio)$/.test(el.type) && el.labels?.length)) return false;
    }
    const style = winOf(el).getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0 && !isInput(el)) return false;
    if (el.closest("[aria-hidden='true'], [inert]")) return false;
    return true;
  }
  const clean = (text, max = 100) => {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };
  function labelText(el) {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const root = el.getRootNode();
      const text = by.split(/\s+/).map(id => (root.getElementById?.(id) || docOf(el).getElementById(id))?.textContent || "").join(" ");
      if (clean(text)) return clean(text);
    }
    const aria = el.getAttribute("aria-label");
    if (clean(aria)) return clean(aria);
    if (el.labels?.length) { const text = [...el.labels].map(l => ownText(l)).join(" "); if (clean(text)) return clean(text); }
    return "";
  }
  /**
   * A label's words without the controls inside it: a label wrapping a <select> would otherwise be named after
   * every option ("Country US CA GB IN"), and one wrapping a text field after what is typed in it.
   */
  function ownText(node) {
    let text = "";
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text += child.data;
      else if (child.nodeType === 1 && !/^(select|textarea|input|button|option|datalist|script|style)$/.test(child.localName)) text += ` ${ownText(child)} `;
    }
    return text;
  }
  function nameOf(el) {
    if (isFileInput(el)) return fileFieldName(el);
    const label = labelText(el);
    if (label) return label;
    if (isInput(el) && /^(submit|button|reset)$/.test(el.type)) return clean(el.value || el.type);
    if (isInput(el) || isTextarea(el)) return clean(el.placeholder || el.title || el.name || "");
    if (isSelect(el)) return clean(el.title || el.name || "");
    if (tagOf(el) === "img") return clean(el.alt);
    const text = clean(el.innerText || el.textContent || "", 100);
    if (text) return text;
    const img = el.querySelector("img[alt], svg[aria-label], [aria-label]");
    return clean(img?.getAttribute("alt") || img?.getAttribute("aria-label") || el.title || el.getAttribute("data-tooltip") || "");
  }
  function roleOf(el) {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return el.multiple ? "listbox" : "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const type = (el.type || "text").toLowerCase();
      if (/^(submit|button|reset|image)$/.test(type)) return "button";
      if (type === "checkbox" || type === "radio") return type;
      if (type === "range") return "slider";
      if (type === "search") return "searchbox";
      if (type === "file") return "file-upload";
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return "clickable";
  }
  const isTextField = el => (isInput(el) && !/^(submit|button|reset|image|checkbox|radio|range|color|file|hidden)$/.test(el.type))
    || isTextarea(el) || el.isContentEditable || /^(textbox|searchbox|combobox)$/.test(el.getAttribute("role") || "");

  /** Why a field must be filled by the user, or "" if the agent may type into it. */
  function secretReason(el) {
    if (isInput(el) && el.type === "password") return "password field";
    const ac = el.getAttribute("autocomplete") || "";
    if (SECRET_AUTOCOMPLETE.test(ac)) return /cc-/.test(ac) ? "payment card field" : "password or one-time code field";
    const hint = [labelText(el), el.getAttribute("name"), el.id, el.getAttribute("placeholder")].filter(Boolean).join(" ");
    if (SECRET_LABEL.test(hint)) return "sensitive field (password, payment or identity number)";
    return "";
  }
  const isToggle = el => (isInput(el) && /^(checkbox|radio)$/.test(el.type)) || /^(checkbox|radio)$/.test(el.getAttribute("role") || "");
  /** True when clicking this commits something for the user (an order, a message, a deletion). */
  function consequential(el) {
    // Ticking a box or picking a radio option changes a form; it doesn't commit it. ("I accept the terms" is a
    // checkbox; the button that then submits the form is what asks.)
    if (isToggle(el)) return false;
    // Nor does filling a field or picking from a list: "Confirm email" or "Do you agree to a background check?"
    // only asks for an answer. Sending text with Enter is checked on its own (submitsText).
    if (isTextField(el) || tagOf(el) === "textarea" || tagOf(el) === "select" || el.isContentEditable
      || /^(textbox|searchbox|combobox|listbox|option|spinbutton|slider)$/.test(el.getAttribute("role") || "")) return false;
    const name = nameOf(el);
    if (CONSEQUENTIAL.test(name)) return true;
    const described = (el.getAttribute("aria-describedby") || "").split(/\s+/).map(id => docOf(el).getElementById(id)?.textContent || "").join(" ");
    if (described && CONSEQUENTIAL.test(clean(described, 200))) return true;
    const form = el.form || el.closest?.("form");
    if (form && (el.type === "submit" || (el.tagName === "BUTTON" && !el.getAttribute("type")))) {
      // Submitting a form that holds a password or card field is consequential whatever the button says.
      if ([...form.elements].some(f => f?.nodeType === 1 && secretReason(f))) return true;
      // So is posting a form to another site.
      const method = (el.getAttribute("formmethod") || form.getAttribute("method") || "get").toLowerCase();
      try {
        const here = docOf(el).location;
        const action = new URL(el.getAttribute("formaction") || form.getAttribute("action") || here.href, here.href);
        if (method === "post" && action.host !== here.host) return true;
      } catch { /* Unparseable action: the browser treats it as this page. */ }
    }
    return false;
  }
  function searchLike(el) {
    if (isInput(el) && el.type === "search") return true;
    if (/^(searchbox|combobox)$/.test(el.getAttribute("role") || "")) return true;
    if (el.closest("[role=search], form[role=search], search")) return true;
    return SEARCHY.test([labelText(el), el.getAttribute("placeholder"), el.getAttribute("name"), el.id].filter(Boolean).join(" "));
  }

  const isFileInput = el => isInput(el) && el.type === "file";
  /**
   * A file field's name. Upload fields are usually hidden behind an "Attach" button, so their label is often the
   * heading of the block around them ("Resume/CV", "Transcript").
   */
  function fileFieldName(el) {
    const own = labelText(el) || clean(el.title || "");
    if (own) return own;
    let node = el.parentElement;
    for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      const first = String(node.innerText || "").split("\n").map(line => clean(line, 60)).find(Boolean);
      if (first && !/^(attach|upload|browse|choose files?|select files?|drop files? here)$/i.test(first)) return first;
    }
    return clean(el.name || el.id || "file");
  }
  /** The file field an element stands for: itself, the control of its label, or the one upload field next to it. */
  function fileInputFor(el) {
    if (isFileInput(el)) return el;
    if (tagOf(el) === "label" && isFileInput(el.control)) return el.control;
    const inside = el.querySelectorAll?.("input[type=file]") || [];
    if (inside.length === 1) return inside[0];
    let node = el.parentElement;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      const near = node.querySelectorAll("input[type=file]");
      if (near.length === 1) return near[0];
      if (near.length > 1) throw new Error("Several upload fields are near that element. Use the ref of the upload field itself (role file-upload).");
    }
    return null;
  }
  /** A dropdown or menu that floats over the page (an open combobox list, a menu), or null. */
  function popupOf(node) {
    return node?.closest?.("[role=listbox], [role=menu], [role=option], [role=menuitem], [class*='select__menu'], [class*='dropdown-menu'], [class*='autocomplete'], [class*='typeahead']") || null;
  }
  /** Closes an open dropdown list the way a person would: Escape in the field that opened it, then move focus away. */
  function dismissPopups() {
    const active = focusedElement();
    if (isFocusable(active)) { keyEvent(active, "keydown", "Escape"); keyEvent(active, "keyup", "Escape"); active.blur?.(); }
    for (const box of document.querySelectorAll("[role=combobox][aria-expanded=true], [aria-haspopup][aria-expanded=true]")) {
      keyEvent(box, "keydown", "Escape"); keyEvent(box, "keyup", "Escape");
    }
    return { dismissed: true };
  }

  /** Role, name and the nearest stable anchor: what makes "the same control" after a framework re-renders it. */
  function fingerprint(el) {
    const anchor = el.closest("[id], [data-testid], form, [role=dialog], main, nav, header, footer");
    const where = anchor ? (anchor.id ? `#${anchor.id}` : anchor.getAttribute("data-testid") ? `@${anchor.getAttribute("data-testid")}` : anchor.tagName) : "";
    return `${roleOf(el)}|${nameOf(el)}|${el.getAttribute("name") || ""}|${where}`;
  }
  function refFor(el) {
    let ref = ids.get(el);
    if (ref) return ref;
    const print = fingerprint(el);
    const same = byPrint.get(print) || [];
    // Reuse the number of a control that was replaced by an identical one (the old element is gone).
    ref = same.find(old => { const prev = refs.get(old)?.deref(); return !prev || !prev.isConnected; });
    if (!ref) {
      if (base > 0 && nextRef >= base + FRAME_SPAN) nextRef = base + 1; // Wrap within this frame's block.
      ref = nextRef++; same.push(ref); byPrint.set(print, same);
    }
    ids.set(el, ref); refs.set(ref, new WeakRef(el));
    return ref;
  }
  function resolve(ref) {
    const el = refs.get(Number(ref))?.deref();
    if (!el || !el.isConnected) throw new Error(`Element ${ref} is no longer on the page. Take a new look at the page and use a current ref.`);
    return el;
  }

  /** Every element in the document, including inside open shadow roots and same-origin frames. */
  function* walk(root) {
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      const children = node.children || [];
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      if (node.shadowRoot) stack.push(node.shadowRoot);
      if (tagOf(node) === "iframe" || tagOf(node) === "frame") { try { if (node.contentDocument?.body) stack.push(node.contentDocument.body); } catch { /* Cross-origin frame. */ } }
      if (node.nodeType === 1) yield node;
    }
  }

  function describe(el) {
    const role = roleOf(el);
    const parts = [`[${refFor(el)}]`, role];
    const name = nameOf(el);
    if (name) parts.push(JSON.stringify(name));
    const flags = [];
    if (isTextField(el)) {
      if (secretReason(el)) flags.push("user-only");
      else if ("value" in el && el.value) flags.push(`value=${JSON.stringify(clean(el.value, 60))}`);
      else if (el.isContentEditable && clean(el.innerText)) flags.push(`value=${JSON.stringify(clean(el.innerText, 60))}`);
    }
    if (isSelect(el)) {
      flags.push(`selected=${JSON.stringify(clean(el.selectedOptions[0]?.text || "", 40))}`);
      const options = [...el.options].slice(0, 12).map(o => clean(o.text, 30)).filter(Boolean);
      if (options.length) flags.push(`options=${JSON.stringify(options)}${el.options.length > 12 ? `+${el.options.length - 12}` : ""}`);
    }
    if (isInput(el) && /^(checkbox|radio)$/.test(el.type)) flags.push(el.checked ? "checked" : "unchecked");
    if (isFileInput(el)) {
      if (el.accept) flags.push(`accepts=${JSON.stringify(clean(el.accept, 60))}`);
      const names = [...(el.files || [])].map(f => clean(f.name, 60));
      if (names.length) flags.push(`attached=${JSON.stringify(names)}`);
    }
    const ariaChecked = el.getAttribute("aria-checked"), expanded = el.getAttribute("aria-expanded"), selected = el.getAttribute("aria-selected");
    if (ariaChecked) flags.push(ariaChecked === "true" ? "checked" : "unchecked");
    if (expanded) flags.push(expanded === "true" ? "expanded" : "collapsed");
    if (selected === "true") flags.push("selected");
    if (el.disabled || el.getAttribute("aria-disabled") === "true") flags.push("disabled");
    if (el.required) flags.push("required");
    if (tagOf(el) === "a" && el.href && !el.href.startsWith("javascript:")) {
      try { const u = new URL(el.href); if (u.host !== docOf(el).location.host) flags.push(`→${u.host}`); } catch { /* Ignore. */ }
    }
    if (consequential(el)) flags.push("needs-confirmation");
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight) flags.push("offscreen");
    return [...parts, ...flags].join(" ");
  }

  /**
   * The dialog the user is looking at, if one is in the way. Sites mark plenty of closed or collapsed panels as
   * dialogs (Amazon keeps a 1px-wide open role=dialog for its cart flyout), so one counts only when it has a real
   * size, a control the user could use, and is on top where it sits. Otherwise the whole page is shown.
   */
  function openDialog() {
    const candidates = [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]")].filter(visible);
    for (let i = candidates.length - 1; i >= 0; i--) {
      const d = candidates[i];
      const rect = d.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 24) continue;
      let usable = false;
      for (const el of walk(d)) { if (el !== d && el.matches?.(INTERACTIVE) && visible(el)) { usable = true; break; } }
      if (!usable) continue;
      // On top: what is under the middle of its visible part belongs to it (a native modal is always on top).
      // (Inside a shadow root the hit is retargeted to an outer host, so that check is skipped there.)
      if (!(tagOf(d) === "dialog" && d.matches(":modal")) && !(d.getRootNode() instanceof ShadowRoot)) {
        const x = Math.min(Math.max((Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2, 0), innerWidth - 1);
        const y = Math.min(Math.max((Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2, 0), innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        if (hit && !d.contains(hit)) continue;
      }
      return d;
    }
    return null;
  }

  /** Everything in scope a person could act on, on screen first, then by distance from the screen. */
  function candidates(scope) {
    const seen = new Set();
    const found = [];
    const pointers = pointerFinder();
    for (const el of walk(scope)) {
      if (seen.has(el) || !(el.matches?.(INTERACTIVE) || pointers(el))) continue;
      if (isInput(el) && el.type === "hidden") continue;
      // Upload fields are usually hidden behind an "Attach" button: list them when the block around them shows.
      if (!visible(el) && !(isFileInput(el) && !el.disabled && el.parentElement && (visible(el.parentElement) || (el.parentElement.parentElement && visible(el.parentElement.parentElement))))) continue;
      // A link wrapping a single button (or the reverse) is one target.
      if (el.parentElement && seen.has(el.parentElement) && el.parentElement.matches("a[href], button") && clean(el.innerText) === clean(el.parentElement.innerText)) continue;
      seen.add(el);
      const rect = el.getBoundingClientRect();
      const onScreen = rect.bottom > 0 && rect.top < innerHeight;
      found.push({ el, order: onScreen ? 0 : Math.abs(rect.top) / innerHeight + 1 });
    }
    found.sort((a, b) => a.order - b.order);
    return found;
  }

  /** The page as the agent sees it: what can be acted on (on screen first) and the main readable text. */
  function snapshot() {
    const dialog = openDialog();
    const scope = dialog || document.body || document.documentElement;
    const found = candidates(scope);
    const elements = found.slice(0, MAX_ELEMENTS).map(f => describe(f.el));
    const main = dialog || document.querySelector("main, [role=main]") || document.body;
    const text = clean(main?.innerText || "", MAX_TEXT * 2).slice(0, MAX_TEXT);
    return {
      url: location.href, title: document.title, dialog: dialog ? clean(nameOf(dialog) || "A dialog is open", 80) : "",
      elements, omitted: Math.max(0, found.length - MAX_ELEMENTS), text, frames: crossFrames(scope),
      scroll: { y: Math.round(scrollY), height: Math.round(document.documentElement.scrollHeight), viewport: innerHeight },
    };
  }

  /**
   * Elements a site made clickable with a script instead of a button or link (a card, a menu row, a day in a
   * calendar): the mouse turns into a pointer over them. Only the outermost such element counts, and only one
   * with something to name it by. Style lookups are capped so a huge page stays fast.
   */
  const POINTER_TAGS = new Set(["div", "span", "li", "img", "svg", "td", "th", "p", "i", "label", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "figure", "dt", "dd"]);
  function pointerFinder(budget = 6000) {
    const cursor = new WeakMap();
    const pointerOf = el => {
      if (!el || el.nodeType !== 1) return false;
      if (cursor.has(el)) return cursor.get(el);
      let on = false;
      if (budget > 0) { budget--; try { on = winOf(el).getComputedStyle(el).cursor === "pointer"; } catch { /* Detached. */ } }
      cursor.set(el, on);
      return on;
    };
    return el => {
      if (!POINTER_TAGS.has(tagOf(el)) || budget <= 0 || !pointerOf(el)) return false;
      const parent = el.parentElement || el.getRootNode()?.host;
      if (parent && pointerOf(parent)) return false; // Part of a bigger clickable thing.
      if (el.closest("a[href], button, [role=button], [role=link], label[for]") && el.closest("a[href], button, [role=button], [role=link], label[for]") !== el) return false;
      if (el.querySelector(INTERACTIVE)) return false; // A wrapper: its real controls are listed instead.
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.width * r.height > innerWidth * innerHeight * 0.5) return false;
      return !!nameOf(el);
    };
  }

  /**
   * Cross-origin frames big enough to hold a form (an embedded job application, a payment or sign-up widget).
   * The page agent can't see into them; the extension reads each one separately and waits for these to answer.
   */
  function crossFrames(scope) {
    const list = [];
    for (const el of walk(scope)) {
      if (tagOf(el) !== "iframe" && tagOf(el) !== "frame") continue;
      let src = "";
      try { src = new URL(el.src, location.href).href; } catch { /* No address. */ }
      let readable = false;
      try { readable = !!el.contentDocument && !(el.contentDocument.location.href === "about:blank" && /^https?:/.test(src) && new URL(src).origin !== location.origin); }
      catch { /* Cross-origin. */ }
      // (A cross-origin frame still loading shows an about:blank document of its own: count it, it will answer soon.)
      if (readable || !visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 100 || r.height < 40) continue; // Tracking pixels and badges.
      list.push({ src: src.slice(0, 300), title: clean(el.title || el.getAttribute("aria-label") || "", 80) });
    }
    return list.slice(0, 8);
  }

  /**
   * What is at a point of this frame's viewport, looking through open shadow roots and same-origin frames.
   * A cross-origin frame there is reported with the point inside it, for the extension to ask that frame.
   */
  function at(x, y) {
    let doc = document, px = x, py = y, el = null;
    for (let depth = 0; depth < 8; depth++) {
      el = doc.elementFromPoint(px, py);
      while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(px, py); if (!inner || inner === el) break; el = inner; }
      if (!el) return { nothing: true };
      if (tagOf(el) === "iframe" || tagOf(el) === "frame") {
        const r = el.getBoundingClientRect();
        let inner = null;
        try { inner = el.contentDocument; } catch { /* Cross-origin. */ }
        const lx = px - r.left - el.clientLeft, ly = py - r.top - el.clientTop;
        if (!inner) {
          let src = "";
          try { src = new URL(el.src, location.href).href; } catch { /* None. */ }
          return { frame: { src, x: lx, y: ly, width: el.clientWidth, height: el.clientHeight } };
        }
        doc = inner; px = lx; py = ly;
        continue;
      }
      break;
    }
    // The control the point belongs to: the nearest interactive or pointer element around it.
    let target = el.closest(INTERACTIVE);
    for (let up = el, i = 0; !target && up && i < 6; up = up.parentElement, i++) {
      try { if (winOf(up).getComputedStyle(up).cursor === "pointer") target = up; } catch { /* Detached. */ }
    }
    target ||= el;
    return { ref: refFor(target), role: roleOf(target), name: nameOf(target), consequential: consequential(target), textField: isTextField(target),
      userOnly: isTextField(target) ? secretReason(target) : "", x: px, y: py };
  }
  /** A click at a point of this frame, the ordinary way (for canvases and widgets with no element per control). */
  function clickAt(x, y) {
    const hit = at(x, y);
    if (hit.frame || hit.nothing) throw new Error("There's nothing this agent can click at that point.");
    const el = resolve(hit.ref);
    const target = el.ownerDocument.elementFromPoint(hit.x, hit.y) || el;
    const extra = { clientX: hit.x, clientY: hit.y };
    for (const t of ["pointerover", "mouseover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"]) pointer(target, t, extra);
    return `Clicked ${hit.role} "${hit.name}" at (${Math.round(x)}, ${Math.round(y)})`;
  }
  /** Cross-origin frames in this document with their content box, to place a frame's points in this viewport. */
  function frameRects() {
    const list = [];
    for (const el of walk(document.body || document.documentElement)) {
      if (tagOf(el) !== "iframe" && tagOf(el) !== "frame") continue;
      try { if (el.contentDocument) continue; } catch { /* Cross-origin: list it. */ }
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      let src = "";
      try { src = new URL(el.src, location.href).href; } catch { /* None. */ }
      list.push({ src, x: r.left + el.clientLeft, y: r.top + el.clientTop, width: el.clientWidth, height: el.clientHeight });
    }
    return list;
  }
  /** A field's current contents, to check typing took. */
  function valueOf(el) {
    if ("value" in el && !el.isContentEditable) return String(el.value ?? "");
    return clean(el.innerText || el.textContent || "", 2000);
  }
  /**
   * The page as a self-contained HTML file for a test fixture: no scripts, nothing typed into fields, and no
   * password values. Cross-origin frames keep their address only.
   */
  function capture() {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll("script, noscript, synapse-marks, link[rel=preload], link[rel=modulepreload]").forEach(n => n.remove());
    clone.querySelectorAll("input, textarea").forEach(n => { n.removeAttribute("value"); if (n.localName === "textarea") n.textContent = ""; });
    clone.querySelectorAll("*").forEach(n => { for (const a of [...n.attributes]) if (/^on/i.test(a.name)) n.removeAttribute(a.name); });
    const html = `<!doctype html>\n<!-- Captured from ${location.href.replace(/--/g, "")} -->\n${clone.outerHTML}`;
    return { url: location.href, title: document.title, html: html.slice(0, 3_000_000) };
  }

  /** This frame's view for the extension, or why it has none. */
  function frameSnapshot(command) {
    const kind = frameKind();
    if (kind === "covered") return { covered: true };
    if (base === null) return { needsBase: true, url: location.href };
    if (innerWidth < 2 || innerHeight < 2) return { hidden: true, url: location.href };
    const page = snapshot();
    // A frame's own "offscreen" is measured against the frame, not the window the user sees: leave it out.
    if (kind === "frame") page.elements = page.elements.map(line => line.replace(/ offscreen$/, ""));
    return { ...page, kind, base, ...(command.textLimit ? { text: page.text.slice(0, command.textLimit) } : {}) };
  }

  // ---- Input that arrives the way a person's would ----
  function point(el) {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  }
  function pointer(el, type, extra = {}) {
    const win = winOf(el);
    const opts = { bubbles: true, cancelable: true, composed: true, view: win, button: 0, ...point(el), ...extra };
    const Ctor = type.startsWith("pointer") ? win.PointerEvent : win.MouseEvent;
    el.dispatchEvent(new Ctor(type, type.startsWith("pointer") ? { pointerId: 1, pointerType: "mouse", isPrimary: true, ...opts } : opts));
  }
  function keyEvent(el, type, key) {
    const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, " ": 32, Space: 32, Home: 36, End: 35, PageDown: 34, PageUp: 33 };
    const k = key === "Space" ? " " : key;
    return el.dispatchEvent(new (winOf(el).KeyboardEvent)(type, { key: k, code: k === " " ? "Space" : k, keyCode: codes[key] || 0, which: codes[key] || 0, bubbles: true, cancelable: true, composed: true }));
  }
  function setNativeValue(el, value) {
    const win = winOf(el);
    const proto = isTextarea(el) ? win.HTMLTextAreaElement.prototype : isSelect(el) ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value); // Bypasses frameworks' cached value so they see the change.
  }
  function reveal(el) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  }
  function coveredBy(el) {
    const { clientX, clientY } = point(el);
    const win = winOf(el);
    if (clientX < 0 || clientY < 0 || clientX > win.innerWidth || clientY > win.innerHeight) return null;
    const top = el.getRootNode().elementFromPoint?.(clientX, clientY) || docOf(el).elementFromPoint(clientX, clientY);
    if (!top || top === el || el.contains(top) || top.contains(el)) return null;
    // A label for this input is not an obstruction.
    if (tagOf(top) === "label" && top.control === el) return null;
    return top;
  }

  /**
   * Makes sure a click would land on `el`. A dropdown list left open by an earlier field is closed first (that is
   * what a person does); anything else on top (a cookie banner, a popup) is reported instead of clicked.
   */
  function uncover(el) {
    let cover = coveredBy(el);
    if (!cover || cover.closest("[role=dialog], dialog, [aria-modal=true]")?.contains(el)) return;
    if (popupOf(cover) && !popupOf(cover).contains(el)) {
      dismissPopups();
      reveal(el);
      cover = coveredBy(el);
      if (!cover || cover.closest("[role=dialog], dialog, [aria-modal=true]")?.contains(el)) return;
      if (popupOf(cover)) throw Object.assign(new Error(`A dropdown list is still open over that element (${clean(nameOf(cover) || "a list", 60)}). Pick an option in it, or press Escape, then try again.`), { code: "popup" });
    }
    throw new Error(`Something is covering that element (${clean(nameOf(cover) || cover.tagName.toLowerCase(), 60)}). Close or dismiss it first, then try again.`);
  }

  function click(el) {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") throw new Error(`"${nameOf(el) || "That element"}" is disabled. Check what the page still needs first.`);
    reveal(el);
    uncover(el);
    el.focus?.({ preventScroll: true });
    pointer(el, "pointerover"); pointer(el, "mouseover");
    pointer(el, "pointerdown"); pointer(el, "mousedown");
    pointer(el, "pointerup"); pointer(el, "mouseup");
    el.click(); // Fires the click event and default actions (follow a link, toggle a checkbox, submit a form).
    return `Clicked ${roleOf(el)} "${nameOf(el)}"`;
  }

  function type(el, text, { submit = false, append = false } = {}) {
    if (!isTextField(el)) throw new Error(`"${nameOf(el) || roleOf(el)}" is not a text field. Pick a textbox, or click it first if it opens one.`);
    const secret = secretReason(el);
    if (secret) throw Object.assign(new Error(`That is a ${secret}. The user has to fill it in themselves.`), { code: "user_only" });
    if (el.disabled || el.readOnly) throw new Error(`"${nameOf(el)}" can't be edited right now.`);
    reveal(el);
    el.focus({ preventScroll: true });
    pointer(el, "mousedown"); pointer(el, "mouseup"); el.dispatchEvent(new (winOf(el).MouseEvent)("click", { bubbles: true, composed: true }));
    if (el.isContentEditable) {
      const doc = docOf(el);
      const range = doc.createRange(); range.selectNodeContents(el);
      if (append) range.collapse(false);
      const sel = doc.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      if (!doc.execCommand("insertText", false, text)) { if (!append) el.textContent = ""; el.append(text); el.dispatchEvent(new (winOf(el).InputEvent)("input", { bubbles: true, data: text, inputType: "insertText" })); }
    } else {
      const next = append ? el.value + text : text;
      keyEvent(el, "keydown", text.slice(-1) || "Unidentified");
      setNativeValue(el, next);
      el.dispatchEvent(new (winOf(el).InputEvent)("input", { bubbles: true, composed: true, data: text, inputType: "insertText" }));
      keyEvent(el, "keyup", text.slice(-1) || "Unidentified");
      el.dispatchEvent(new (winOf(el).Event)("change", { bubbles: true }));
    }
    let note = `Typed into "${nameOf(el)}"`;
    if (submit) {
      const proceed = keyEvent(el, "keydown", "Enter");
      keyEvent(el, "keypress", "Enter");
      keyEvent(el, "keyup", "Enter");
      const form = el.form || el.closest("form");
      if (proceed && form && !isTextarea(el)) {
        // requestSubmit fires the form's submit handlers (which may stop the page reloading); submit() skips them.
        // Only one of them: both would submit twice.
        if (typeof form.requestSubmit === "function") form.requestSubmit(); else form.submit();
        note += " and submitted the form";
      }
      else note += " and pressed Enter";
    }
    return note;
  }

  function select(el, choice) {
    const want = String(choice).trim().toLowerCase();
    if (isSelect(el)) {
      const option = [...el.options].find(o => o.value.toLowerCase() === want || clean(o.text).toLowerCase() === want)
        || [...el.options].find(o => clean(o.text).toLowerCase().includes(want));
      if (!option) throw new Error(`No option matches "${choice}". Options: ${[...el.options].map(o => clean(o.text, 30)).slice(0, 20).join(", ")}`);
      reveal(el); el.focus({ preventScroll: true });
      setNativeValue(el, option.value);
      option.selected = true;
      const Ev = winOf(el).Event;
      el.dispatchEvent(new Ev("input", { bubbles: true })); el.dispatchEvent(new Ev("change", { bubbles: true }));
      return `Selected "${clean(option.text)}" in "${nameOf(el)}"`;
    }
    return chooseOption(el, choice);
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const optionText = o => clean(o.innerText || o.textContent || o.getAttribute("aria-label") || "", 120);
  const NOT_AN_OPTION = /^(no (options|results|matches)( found)?|loading\W*|searching\W*|type to search\W*)$/i;
  /** Options shown for a custom dropdown: in the list it controls, or any open list on the page. */
  function shownOptions(...controls) {
    const lists = controls.flatMap(c => [c?.getAttribute?.("aria-controls"), c?.getAttribute?.("aria-owns")]).filter(Boolean)
      .flatMap(ids => ids.split(/\s+/)).map(id => document.getElementById(id)).filter(Boolean);
    const pool = lists.length ? lists.flatMap(l => [...l.querySelectorAll("[role=option], [class*='select__option']")]) : [];
    const options = pool.length ? pool : [...document.querySelectorAll("[role=option], [class*='select__option']")];
    return [...new Set(options)].filter(o => visible(o) && !o.closest("select") && !NOT_AN_OPTION.test(optionText(o)) && o.getAttribute("aria-disabled") !== "true");
  }
  /** The option a person would pick for `want`: the exact one, else the closest that contains every word. */
  function bestOption(options, want) {
    const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const w = norm(want);
    if (!w) return null;
    const scored = options.map(o => ({ o, t: norm(optionText(o)) })).filter(x => x.t);
    const exact = scored.find(x => x.t === w);
    if (exact) return exact.o;
    const words = w.split(" ");
    const fits = scored.filter(x => x.t.startsWith(w) || x.t.includes(w) || words.every(word => x.t.split(" ").some(tw => tw.startsWith(word))));
    fits.sort((a, b) => (b.t.startsWith(w) - a.t.startsWith(w)) || a.t.length - b.t.length);
    return fits[0]?.o || null;
  }
  /**
   * Custom dropdowns (comboboxes, search-as-you-type lists like a school or country picker): open it, type the
   * choice when it takes text, wait for the list, and click the matching option.
   */
  async function chooseOption(el, choice) {
    const want = clean(choice, 200);
    if (!want) throw new Error("select needs the option's text in value.");
    // Only a real text box takes typing: a button with role=combobox is opened by clicking.
    const writable = node => !!node && ((isInput(node) && isTextField(node)) || isTextarea(node) || node.isContentEditable);
    const field = writable(el) ? el : [...(el.querySelectorAll?.("input:not([type=hidden]):not([type=file]), textarea, [contenteditable=true]") || [])].find(writable) || null;
    const looksLikeDropdown = el.matches?.("[role=combobox], [aria-haspopup], [aria-autocomplete], [aria-expanded]") || field?.matches?.("[role=combobox], [aria-autocomplete], [aria-haspopup]")
      || /select|dropdown|combobox|picker/i.test(String(el.className || ""));
    if (!looksLikeDropdown) throw new Error("That is not a dropdown list. Click it to see what it offers, or pick the dropdown's own ref.");
    const name = nameOf(el) || (field ? nameOf(field) : "") || "the dropdown";
    const typeable = field && !field.readOnly && !field.disabled && !secretReason(field);
    reveal(el);
    if (typeable) {
      uncover(field);
      field.focus({ preventScroll: true });
      pointer(field, "mousedown"); pointer(field, "mouseup");
      if (field.isContentEditable) { field.textContent = ""; docOf(field).execCommand("insertText", false, want); }
      else {
        setNativeValue(field, want);
        field.dispatchEvent(new (winOf(field).InputEvent)("input", { bubbles: true, composed: true, data: want, inputType: "insertText" }));
      }
    } else click(el);
    let seen = [];
    const until = performance.now() + 5000;
    while (performance.now() < until) {
      await sleep(150);
      const options = shownOptions(el, field);
      seen = options.map(o => optionText(o));
      const match = bestOption(options, want);
      // A search box may still be showing results for an earlier query: give it a moment for the right one.
      if (match) {
        const text = optionText(match);
        match.scrollIntoView?.({ block: "nearest", behavior: "instant" });
        for (const t of ["pointerover", "mouseover", "pointerdown", "mousedown", "pointerup", "mouseup"]) pointer(match, t);
        match.click();
        await sleep(80);
        return `Chose "${text}" in "${name}"`;
      }
    }
    const active = typeable ? field : el;
    keyEvent(active, "keydown", "Escape"); keyEvent(active, "keyup", "Escape");
    throw new Error(`No option matching "${want}" showed up in "${name}". ${seen.length ? `Options shown: ${seen.slice(0, 15).map(t => JSON.stringify(t)).join(", ")}. Choose one of these (select again with its exact text).` : "Try a shorter or different spelling (e.g. the official name)."}`);
  }

  /** Puts a file the user chose to share into an upload field, the way picking it in the file dialog would. */
  function attach(el, file) {
    if (!file || typeof file.data !== "string") throw new Error("The file wasn't ready. Try the step again.");
    const win = winOf(el);
    const binary = atob(file.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new win.File([bytes], file.name, { type: file.mime || "application/octet-stream", lastModified: Date.now() });
    const transfer = new win.DataTransfer();
    transfer.items.add(blob);
    const input = fileInputFor(el);
    if (input) {
      if (input.disabled) throw new Error(`"${nameOf(input)}" can't take a file right now.`);
      input.files = transfer.files;
      input.dispatchEvent(new win.Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new win.Event("change", { bubbles: true, composed: true }));
      return `Attached "${file.name}" to "${nameOf(input)}"`;
    }
    // A drop zone with no file field: drop the file on it.
    reveal(el);
    for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new win.DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer, ...point(el) }));
    return `Dropped "${file.name}" on "${nameOf(el)}"`;
  }

  function check(el, on) {
    const current = isInput(el) ? el.checked : el.getAttribute("aria-checked") === "true";
    if (current === on) return `"${nameOf(el)}" was already ${on ? "checked" : "unchecked"}`;
    click(el);
    return `${on ? "Checked" : "Unchecked"} "${nameOf(el)}"`;
  }

  function press(key) {
    const el = focusedElement() || document.body;
    const allowed = /^(Enter|Escape|Tab|Backspace|ArrowDown|ArrowUp|ArrowLeft|ArrowRight|Space|Home|End|PageDown|PageUp)$/;
    if (!allowed.test(key)) throw new Error(`Unsupported key "${key}".`);
    const proceed = keyEvent(el, "keydown", key);
    keyEvent(el, "keyup", key);
    if (proceed && key === "Enter" && /^(a|button)$/.test(tagOf(el))) el.click();
    if (proceed && (key === "PageDown" || key === "PageUp")) scrollBy({ top: (key === "PageDown" ? 1 : -1) * innerHeight * 0.8, behavior: "instant" });
    return `Pressed ${key}`;
  }

  function scroll(direction, el) {
    if (el) { reveal(el); return `Scrolled to "${nameOf(el)}"`; }
    const amount = innerHeight * 0.8;
    if (direction === "top") scrollTo({ top: 0, behavior: "instant" });
    else if (direction === "bottom") scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    else scrollBy({ top: direction === "up" ? -amount : amount, behavior: "instant" });
    return `Scrolled ${direction || "down"}`;
  }

  function hover(el) {
    reveal(el);
    for (const t of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) pointer(el, t);
    return `Hovered over "${nameOf(el)}"`;
  }

  /** What the extension needs to decide whether an action is allowed, without performing it. */
  function inspect(step) {
    // A key press acts on whatever has focus: Enter or Space on a focused "Send" is the same as clicking it.
    if (step.action === "press" && /^(Enter|Space)$/.test(String(step.key))) {
      const active = focusedElement();
      if (!isFocusable(active)) return { exists: true };
      if (isTextField(active)) {
        const form = active.form || active.closest("form");
        return { exists: true, role: roleOf(active), name: nameOf(active), submitsText: step.key === "Enter" && !!form && !isTextarea(active) && !searchLike(active) };
      }
      return { exists: true, role: roleOf(active), name: nameOf(active), consequential: consequential(active) };
    }
    if (step.ref === undefined || step.ref === null) return { exists: true };
    const el = resolve(step.ref);
    // A click that toggles, opens another tab or downloads may have worked without changing this page: never retried.
    const anchor = el.closest("a[href]");
    const once = isToggle(el) || /^(switch|option|tab|menuitemcheckbox|menuitemradio)$/.test(roleOf(el)) || isFileInput(el)
      || !!(anchor && ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")));
    return { exists: true, role: roleOf(el), name: nameOf(el), consequential: step.action === "click" && consequential(el),
      submitsText: step.action === "type" && !!step.submit && !searchLike(el), userOnly: step.action === "type" ? secretReason(el) : "",
      once, pulse: pulse(step.ref) };
  }

  function act(step) {
    const el = step.ref === undefined || step.ref === null ? null : resolve(step.ref);
    switch (step.action) {
      case "click": return click(el ?? fail("click needs a ref"));
      case "type": return type(el ?? fail("type needs a ref"), String(step.text ?? ""), { submit: !!step.submit, append: !!step.append });
      case "select": return select(el ?? fail("select needs a ref"), step.value ?? step.text ?? "");
      case "check": return check(el ?? fail("check needs a ref"), true);
      case "uncheck": return check(el ?? fail("uncheck needs a ref"), false);
      case "press": return press(String(step.key || ""));
      case "scroll": return scroll(step.direction, el);
      case "hover": return hover(el ?? fail("hover needs a ref"));
      case "upload": return attach(el ?? fail("upload needs a ref"), step.payload);
      default: throw new Error(`Unknown action "${step.action}".`);
    }
  }
  function fail(message) { throw new Error(message); }

  // ---- Waiting for the page, trusted input and marks (used by the extension's precise mode) ----

  /** Resolves once the page stops changing (quiet for `quiet` ms), it starts navigating away, or `max` ms pass. */
  function settle({ quiet = 180, max = 2500, min = 60 } = {}) {
    return new Promise(resolve => {
      const start = performance.now();
      let last = start, done = false;
      const finish = value => { if (done) return; done = true; observer.disconnect(); removeEventListener("pagehide", leaving); clearInterval(timer); resolve(value); };
      const leaving = () => finish({ navigating: true });
      const observer = new MutationObserver(() => { last = performance.now(); });
      observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      addEventListener("pagehide", leaving, { once: true });
      const timer = setInterval(() => {
        const t = performance.now();
        if (t - start >= max) finish({ quiet: false, waited: Math.round(t - start) });
        else if (t - start >= min && t - last >= quiet && document.readyState !== "loading") finish({ quiet: true, waited: Math.round(t - start) });
      }, 40);
    });
  }

  /** Where a trusted click on this element should land, in the top-level viewport. Checks it can be clicked. */
  function pointFor(el) {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") throw new Error(`"${nameOf(el) || "That element"}" is disabled. Check what the page still needs first.`);
    reveal(el);
    uncover(el);
    let { clientX: x, clientY: y } = point(el);
    // Same-origin frames: add each frame's offset up to the top document.
    for (let win = el.ownerDocument.defaultView; win && win !== win.top && win.frameElement; win = win.parent) {
      const r = win.frameElement.getBoundingClientRect(); x += r.left; y += r.top;
    }
    return { x: Math.round(x), y: Math.round(y), role: roleOf(el), name: nameOf(el) };
  }

  /** Readies a field for trusted typing: same checks as type(), then focus and select what will be replaced. */
  function focusForTyping(el, append) {
    if (!isTextField(el)) throw new Error(`"${nameOf(el) || roleOf(el)}" is not a text field. Pick a textbox, or click it first if it opens one.`);
    const secret = secretReason(el);
    if (secret) throw Object.assign(new Error(`That is a ${secret}. The user has to fill it in themselves.`), { code: "user_only" });
    if (el.disabled || el.readOnly) throw new Error(`"${nameOf(el)}" can't be edited right now.`);
    reveal(el);
    el.focus({ preventScroll: true });
    if (el.isContentEditable) {
      const doc = docOf(el);
      const range = doc.createRange(); range.selectNodeContents(el); if (append) range.collapse(false);
      const sel = doc.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    } else if (append) { const end = el.value.length; el.setSelectionRange?.(end, end); }
    else el.select?.();
    const focused = docOf(el).activeElement;
    if (focused !== el && !el.contains(focused)) throw new Error(`Couldn't put the cursor in "${nameOf(el)}". Click it first.`);
    return { name: nameOf(el), searchLike: searchLike(el), textarea: isTextarea(el) };
  }

  // Numbered boxes drawn over the page for a screenshot (Set-of-Mark). A closed shadow root the page can't
  // reach, no pointer events, removed right after the capture.
  let markHost = null;
  function mark(refList, { focus } = {}) {
    unmark();
    markHost = document.createElement("synapse-marks");
    markHost.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:strict;";
    const root = markHost.attachShadow({ mode: "closed" });
    const wanted = refList?.length ? refList : [...refs.keys()];
    let shown = 0;
    for (const ref of wanted) {
      if (shown >= 150) break;
      const el = refs.get(Number(ref))?.deref();
      if (!el || !el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || !visible(el)) continue;
      shown++;
      const hot = focus !== undefined && Number(focus) === Number(ref);
      const color = hot ? "#e5484d" : "#6e56cf";
      const box = document.createElement("div");
      box.style.cssText = `position:fixed;left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px;border:${hot ? 3 : 2}px solid ${color};border-radius:4px;box-sizing:border-box;`;
      const tag = document.createElement("span");
      tag.textContent = String(ref);
      tag.style.cssText = `position:absolute;left:-2px;top:-18px;background:${color};color:#fff;font:600 11px/16px system-ui,sans-serif;padding:0 4px;border-radius:3px;`;
      box.append(tag); root.append(box);
    }
    document.documentElement.append(markHost);
    return { marked: root.childElementCount };
  }
  function unmark() { markHost?.remove(); markHost = null; return { marked: 0 }; }

  // ---- Finding things by what they say ----
  const fold = text => clean(text, 100000).toLowerCase();
  /** How well an element's name matches the words asked for: 3 exact, 2 contains them as a phrase, 1 has every word, 0 not at all. */
  function matchScore(name, query) {
    const n = fold(name), q = fold(query);
    if (!q || !n) return 0;
    if (n === q) return 3;
    if (n.includes(q)) return 2;
    const words = q.split(" ").filter(w => w.length > 1);
    return words.length && words.every(w => n.includes(w)) ? 1 : 0;
  }

  /**
   * Elements and text lines anywhere on the page (not only the first screens a look shows) that match a query,
   * best first, with refs that work in the next action. The best element is scrolled into view.
   */
  function find(query, limit = 12) {
    const q = clean(query, 200);
    if (!q) throw new Error("find needs a query: the words to look for.");
    const dialog = openDialog();
    const scope = dialog || document.body || document.documentElement;
    const hits = candidates(scope).map((f, i) => ({ el: f.el, i, score: Math.max(matchScore(nameOf(f.el), q), matchScore(f.el.getAttribute("aria-label") || f.el.title || "", q)) }))
      .filter(h => h.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
    if (hits.length) reveal(hits[0].el);
    const elements = hits.slice(0, limit).map(h => describe(h.el));
    // Text: the lines of the page that mention it, with a little context around the words.
    const text = clean(((dialog || document.body)?.innerText || ""), 2_000_000);
    const lines = String((dialog || document.body)?.innerText || "").split(/\n+/).map(l => clean(l, 100000)).filter(Boolean);
    const lower = fold(q), words = lower.split(" ").filter(w => w.length > 1);
    const textHits = [];
    let textCount = 0;
    for (const line of lines) {
      const l = line.toLowerCase();
      if (!(l.includes(lower) || (words.length > 1 && words.every(w => l.includes(w))))) continue;
      textCount++;
      if (textHits.length >= 6) continue;
      const at = Math.max(0, l.indexOf(words.find(w => l.includes(w)) || lower));
      const start = Math.max(0, at - 120);
      textHits.push(`${start ? "…" : ""}${line.slice(start, start + 300)}${start + 300 < line.length ? "…" : ""}`);
    }
    return { query: q, ...(dialog ? { dialog: clean(nameOf(dialog) || "A dialog is open", 80) } : {}), elements, moreElements: Math.max(0, hits.length - limit),
      text: textHits, moreText: Math.max(0, textCount - textHits.length), pageChars: text.length };
  }

  /**
   * The element a step names instead of giving a ref: { name, role? }. One clear match only: an exact name
   * wins, otherwise the only element whose name contains the words. Ambiguity is an error that lists the
   * candidates, so the model picks a ref rather than the agent guessing.
   */
  function target(spec) {
    const want = clean(spec?.name, 200);
    if (!want) throw new Error("A target needs the element's name (its visible text or label).");
    const role = spec?.role ? String(spec.role).toLowerCase() : "";
    const dialog = openDialog();
    const scope = dialog || document.body || document.documentElement;
    const all = candidates(scope).map(f => f.el).filter(el => !role || roleOf(el) === role || (role === "textbox" && isTextField(el)));
    const scored = all.map(el => ({ el, score: matchScore(nameOf(el), want) })).filter(h => h.score >= 2);
    const exact = scored.filter(h => h.score === 3);
    const pool = exact.length ? exact : scored;
    // The same control listed twice (one on screen, one in a hidden copy) is still one choice: prefer visible on screen.
    const onScreen = pool.filter(h => { const r = h.el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    const choice = pool.length === 1 ? pool : onScreen.length === 1 ? onScreen : null;
    if (choice) return { ref: refFor(choice[0].el), line: describe(choice[0].el) };
    if (!pool.length) throw Object.assign(new Error(`Nothing named "${want}"${role ? ` with role ${role}` : ""} is on the page${dialog ? " (a dialog is open: only it can be used)" : ""}.`), { code: "no_target" });
    throw Object.assign(new Error(`${pool.length} elements match "${want}": ${pool.slice(0, 5).map(h => describe(h.el)).join("; ")}. Use one of these refs.`), { code: "ambiguous" });
  }

  /** Whether the page's text (and its same-origin frames') shows these words now. */
  function hasText(words) {
    const q = fold(words);
    if (!q) return false;
    const docs = [document];
    for (const frame of document.querySelectorAll("iframe, frame")) { try { if (frame.contentDocument?.body) docs.push(frame.contentDocument); } catch { /* Cross-origin. */ } }
    return docs.some(doc => fold(doc.body?.innerText || "").includes(q) || [...doc.querySelectorAll("input, textarea")].some(f => fold(f.value || "").includes(q)));
  }

  function read(offset = 0) {
    const text = clean(document.body?.innerText || "", 2_000_000);
    const start = Math.max(0, Math.min(Number(offset) || 0, text.length));
    const end = Math.min(text.length, start + READ_CHUNK);
    return { url: location.href, title: document.title, text: text.slice(start, end), offset: start, nextOffset: end < text.length ? end : null, total: text.length };
  }

  globalThis.__synapseAgent = {
    version: 8,
    run(command) {
      try {
        setBase(command.base);
        if (command.op === "frame") return { ok: true, value: frameSnapshot(command) };
        if (command.op === "pulse") return { ok: true, value: pulse(command.ref) };
        if (command.op === "at") return { ok: true, value: at(Number(command.x), Number(command.y)) };
        if (command.op === "clickAt") return { ok: true, value: clickAt(Number(command.x), Number(command.y)) };
        if (command.op === "frameRects") return { ok: true, value: frameRects() };
        if (command.op === "frameInfo") return { ok: true, value: { url: location.href, width: innerWidth, height: innerHeight } };
        if (command.op === "value") return { ok: true, value: valueOf(resolve(command.ref)) };
        if (command.op === "capture") return { ok: true, value: capture() };
        if (command.op === "settle") return settle(command.options).then(value => ({ ok: true, value }));
        if (command.op === "point") return { ok: true, value: pointFor(resolve(command.ref)) };
        if (command.op === "focus") return { ok: true, value: focusForTyping(resolve(command.ref), !!command.append) };
        if (command.op === "mark") return { ok: true, value: mark(command.refs, { focus: command.focus }) };
        if (command.op === "unmark") return { ok: true, value: unmark() };
        if (command.op === "snapshot") return { ok: true, value: snapshot() };
        if (command.op === "inspect") return { ok: true, value: inspect(command.step) };
        if (command.op === "act") {
          const value = act(command.step);
          // Custom dropdowns wait for their list to appear, so their step finishes later.
          return value && typeof value.then === "function"
            ? value.then(v => ({ ok: true, value: v }), error => ({ ok: false, error: error instanceof Error ? error.message : String(error), code: error?.code }))
            : { ok: true, value };
        }
        if (command.op === "dismiss") return { ok: true, value: dismissPopups() };
        if (command.op === "read") return { ok: true, value: read(command.offset) };
        if (command.op === "find") return { ok: true, value: find(command.query, command.limit) };
        if (command.op === "target") return { ok: true, value: target(command.target) };
        if (command.op === "hasText") return { ok: true, value: { found: hasText(command.text) } };
        return { ok: false, error: `Unknown operation ${command.op}` };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error), code: error?.code };
      }
    },
  };
})();
