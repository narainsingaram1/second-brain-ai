// Runs in a page only when the user saves it (Save to Synapse). Returns the page's main content, or the selected
// text, as Markdown. Reads only: it never changes the page.
globalThis.__synapseCapture = what => {
  const MAX = 200_000;
  const url = document.querySelector('link[rel="canonical"]')?.href;
  // A canonical link that only names the home page is a mistake some sites make: keep the address shown.
  const sameSite = (() => { try { const c = new URL(url); return c.host === location.host && (c.pathname !== "/" || location.pathname === "/"); } catch { return false; } })();
  const base = { url: (sameSite ? url : location.href).split("#")[0], title: (document.querySelector('meta[property="og:title"]')?.content || document.title || "").replace(/\s+/g, " ").trim().slice(0, 300) };
  if (document.contentType === "application/pdf") return { ...base, pdf: true };

  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "VIDEO", "AUDIO", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "NAV", "ASIDE", "FOOTER", "DIALOG", "MENU"]);
  const SKIP_ROLE = new Set(["navigation", "banner", "contentinfo", "complementary", "search", "dialog", "alertdialog", "menu", "menubar", "toolbar", "tablist"]);
  const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "FIGURE", "FIGCAPTION", "ADDRESS", "DL", "DT", "DD", "DETAILS", "SUMMARY", "FORM", "FIELDSET", "HGROUP"]);
  const clean = text => text.replace(/[ \t\r\n\f\u00a0]+/g, " ");
  const escape = text => text.replace(/<(?=[a-z/!?])/gi, "\\<");
  const attached = node => node.isConnected;
  const hidden = el => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true" && !/katex|mathjax|mjx/i.test(el.className?.baseVal ?? el.className ?? "")) return true;
    if (!attached(el)) return false; // A copied selection has no layout.
    const style = getComputedStyle(el);
    return style.display === "none" || style.visibility === "hidden" && !el.querySelector("*");
  };
  /** Math keeps its LaTeX source, which KaTeX and MathJax carry beside what they draw. */
  const latex = el => {
    if (!(el.matches?.(".katex, .katex-display, mjx-container, math"))) return null;
    const source = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || (el.tagName === "MATH" || el.tagName === "math" ? el.getAttribute("alttext") : "");
    if (!source) return null;
    return el.matches('.katex-display, mjx-container[display="true"], math[display="block"]') ? `\n\n$$${source}$$\n\n` : `$${source}$`;
  };

  const inline = node => [...node.childNodes].map(child => walk(child)).join("");
  function table(el) {
    const rows = [...el.rows].map(row => [...row.cells].map(cell => clean(inline(cell)).replace(/\|/g, "\\|").trim())).filter(r => r.some(Boolean));
    if (!rows.length) return "";
    // Tables used for layout: one column, or cells holding whole sections.
    const width = Math.max(...rows.map(r => r.length));
    if (width < 2 || el.querySelector("table, h1, h2, h3")) return `\n\n${[...el.rows].flatMap(r => [...r.cells]).map(c => inline(c)).join("\n\n")}\n\n`;
    const line = cells => `| ${Array.from({ length: width }, (_, i) => cells[i] || "").join(" | ")} |`;
    return `\n\n${[line(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n")}\n\n`;
  }
  function list(el, depth) {
    let n = Number(el.getAttribute("start")) || 1;
    return [...el.children].map(item => {
      if (item.tagName === "UL" || item.tagName === "OL") return list(item, depth + 1);
      if (item.tagName !== "LI" || hidden(item)) return "";
      const nested = [...item.children].filter(c => c.tagName === "UL" || c.tagName === "OL");
      const own = [...item.childNodes].filter(c => !nested.includes(c)).map(c => walk(c)).join("").replace(/\s+/g, " ").trim();
      const inner = nested.map(c => list(c, depth + 1)).join("");
      if (!own) return inner;
      return `\n${"  ".repeat(depth)}${el.tagName === "OL" ? `${n++}.` : "-"} ${own}${inner}`;
    }).join("");
  }
  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) return escape(clean(node.data));
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toUpperCase();
    const math = latex(node);
    if (math) return math;
    if (SKIP.has(tag) || SKIP_ROLE.has(node.getAttribute("role")) || hidden(node)) return "";
    if (tag === "HEADER" && attached(node) && !node.closest("article, main")) return ""; // The site's own header.
    if (/^H[1-6]$/.test(tag)) { const text = clean(inline(node)).trim(); return text ? `\n\n${"#".repeat(Math.min(Number(tag[1]), 4))} ${text}\n\n` : ""; }
    if (tag === "BR") return "\n";
    if (tag === "HR") return "\n\n---\n\n";
    if (tag === "PRE") {
      const code = (node.innerText || node.textContent || "").replace(/\s+$/, "").replace(/^\n+/, "");
      const lang = `${node.className} ${node.querySelector("code")?.className || ""} ${node.parentElement?.className || ""}`.match(/\b(?:language|lang|highlight-source)-([\w+#]+)/)?.[1] || "";
      const fence = code.includes("```") ? "````" : "```";
      return code.trim() ? `\n\n${fence}${lang}\n${code}\n${fence}\n\n` : "";
    }
    if (tag === "CODE" || tag === "KBD") { const code = clean(node.textContent).trim(); return code ? (code.includes("`") ? `\`\` ${code} \`\`` : `\`${code}\``) : ""; }
    if (tag === "UL" || tag === "OL") return `\n\n${list(node, 0).trim()}\n\n`;
    if (tag === "TABLE") return table(node);
    if (tag === "BLOCKQUOTE") return `\n\n${tidy(inline(node)).split("\n").map(l => `> ${l}`.trimEnd()).join("\n")}\n\n`;
    if (tag === "A") {
      const text = inline(node), href = node.href;
      // Links inside the text are kept; ones that hold whole blocks, jump within the page or run code are not.
      if (!text.trim() || !/^https?:/.test(href || "") || node.getAttribute("href").startsWith("#") || /\n/.test(text.trim())) return text;
      return `${/^\s/.test(text) ? " " : ""}[${text.trim().replace(/[[\]]/g, "\\$&")}](${href.replace(/\(/g, "%28").replace(/\)/g, "%29")})${/\s$/.test(text) ? " " : ""}`;
    }
    const mark = tag === "STRONG" || tag === "B" ? "**" : tag === "EM" || tag === "I" ? "*" : "";
    if (mark) { const text = inline(node); return !text.trim() || /\n/.test(text.trim()) ? text : text.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${mark}$2${mark}$3`); }
    const text = inline(node);
    return BLOCK.has(tag) || (attached(node) && /^(block|flex|grid|list-item)$/.test(getComputedStyle(node).display)) ? `\n\n${text}\n\n` : text;
  }
  /** Trims line ends and extra blank lines, leaving code blocks as they are. */
  function tidy(text) {
    let fence = "";
    const out = [];
    for (const raw of text.split("\n")) {
      const mark = raw.match(/^(`{3,4})/)?.[1];
      if (mark && (!fence || mark === fence)) { fence = fence ? "" : mark; out.push(raw); continue; }
      if (fence) { out.push(raw); continue; }
      const line = /^\s*([-*]|\d+\.) /.test(raw) ? raw.trimEnd() : raw.trim();
      if (line || (out.length && out[out.length - 1])) out.push(line);
    }
    return out.join("\n").trim();
  }
  const finish = text => ({ ...base, text: text.slice(0, MAX), ...(text.length > MAX ? { truncated: true } : {}) });

  // A video: its description, and the transcript when the person has it open on the page.
  if (what === "page" && /(^|\.)youtube\.com$/.test(location.hostname) && location.pathname === "/watch") {
    const said = [...document.querySelectorAll("ytd-transcript-segment-renderer .segment-text, transcript-segment-view-model .yt-core-attributed-string")].map(el => clean(el.textContent || "").trim()).filter(Boolean);
    const about = clean(document.querySelector("#description-inline-expander, #description")?.innerText || "").trim(), by = clean(document.querySelector("#owner #channel-name, ytd-channel-name")?.innerText || "").trim();
    // Captions come as fragments a few words long: join them into paragraphs that can be read.
    const paragraphs = [];
    for (const line of said) { const last = paragraphs.length - 1; if (last >= 0 && (paragraphs[last].length < 400 || !/[.!?]["']?$/.test(paragraphs[last]) && paragraphs[last].length < 900)) paragraphs[last] += ` ${line}`; else paragraphs.push(line); }
    const text = [by && `By ${escape(by)}`, about && `## About\n\n${escape(about)}`, paragraphs.length && `## Transcript\n\n${paragraphs.map(escape).join("\n\n")}`].filter(Boolean).join("\n\n");
    return { ...finish(text), url: `https://www.youtube.com/watch?v=${new URLSearchParams(location.search).get("v") || ""}`, title: base.title.replace(/ - YouTube$/, ""), ...(said.length ? {} : { noTranscript: true }) };
  }
  if (what === "selection") {
    const picked = getSelection();
    if (!picked?.rangeCount || !picked.toString().trim()) return { ...base, text: "" };
    const box = document.createElement("div");
    for (let i = 0; i < picked.rangeCount; i++) {
      const range = picked.getRangeAt(i), around = range.commonAncestorContainer;
      const parent = around.nodeType === Node.ELEMENT_NODE ? around : around.parentElement;
      // Copied list items and code lose the element that made them a list or code: put it back.
      const wrapper = parent?.closest("pre") || (/^(UL|OL|TABLE|TBODY)$/.test(parent?.tagName) ? parent : null);
      const holder = wrapper ? box.appendChild(document.createElement(wrapper.tagName === "TBODY" ? "table" : wrapper.tagName)) : box;
      if (wrapper) holder.className = wrapper.className;
      holder.append(range.cloneContents());
    }
    return finish(tidy(walk(box)) || picked.toString().trim());
  }

  // The main content: what the page marks as such, else the element holding most of its paragraphs.
  const size = el => (el.innerText || "").trim().length;
  const all = size(document.body);
  const longest = selector => [...document.querySelectorAll(selector)].filter(el => !hidden(el)).sort((a, b) => size(b) - size(a))[0];
  const marked = longest("article, [itemprop=articleBody]"), main = longest("main, [role=main]");
  let root = marked && size(marked) > 400 && size(marked) > (main ? size(main) : all) * 0.4 ? marked : main && size(main) > 200 ? main : null;
  if (!root) {
    const scores = new Map();
    for (const p of document.querySelectorAll("p, pre, blockquote, li")) {
      const length = clean(p.textContent || "").trim().length;
      if (length < 40 || hidden(p)) continue;
      for (let el = p.parentElement, share = 1; el && el !== document.documentElement && share > 0.2; el = el.parentElement, share *= 0.7) scores.set(el, (scores.get(el) || 0) + length * share);
    }
    const best = [...scores].sort((a, b) => b[1] - a[1])[0]?.[0];
    root = best && size(best) > all * 0.3 ? best : document.body;
  }
  let text = tidy(inline(root));
  // The title is the note's name: don't repeat it as the first heading.
  const first = text.match(/^#+ (.+)\n/);
  if (first && base.title.toLowerCase().startsWith(first[1].toLowerCase().trim())) text = text.slice(first[0].length).trim();
  return finish(text);
};
