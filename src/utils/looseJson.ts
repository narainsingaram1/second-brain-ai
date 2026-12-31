/**
 * Reads JSON the way a model writes it: trailing commas, comments, single quotes, bare keys and line breaks inside
 * strings are fine, and text that stops halfway gives everything written so far. `complete` is false when it was cut off.
 */
export function looseJson(source: string): { value: unknown; complete: boolean } {
  try { return { value: JSON.parse(source), complete: true }; } catch { /* Read it leniently below. */ }
  const start = source.search(/[[{]/);
  if (start < 0) return { value: undefined, complete: false };
  const NONE = Symbol("nothing yet"), s = source;
  let i = start, cut = false, depth = 0;
  const space = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith("//", i)) { const end = s.indexOf("\n", i); i = end < 0 ? s.length : end; }
      else if (s.startsWith("/*", i)) { const end = s.indexOf("*/", i); i = end < 0 ? s.length : end + 2; }
      else return;
    }
  };
  const string = (quote: string): string => {
    let out = "";
    for (i++; i < s.length; i++) {
      const c = s[i];
      if (c === quote) { i++; return out; }
      if (c !== "\\") { out += c; continue; }
      const next = s[++i];
      if (next === undefined) break;
      if (next === "u") {
        const hex = s.slice(i + 1, i + 5);
        if (hex.length < 4) { i = s.length; break; }
        if (/^[0-9a-f]{4}$/i.test(hex)) { out += String.fromCharCode(parseInt(hex, 16)); i += 4; } else out += "u";
      } else out += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[next] ?? next;
    }
    cut = true;
    return out;
  };
  const value = (): unknown => {
    space();
    if (i >= s.length) { cut = true; return NONE; }
    const c = s[i];
    if (c === '"' || c === "'") return string(c);
    if ((c === "{" || c === "[") && depth > 60) { i = s.length; cut = true; return NONE; }
    if (c === "{") {
      const out: Record<string, unknown> = {};
      depth++; i++;
      for (;;) {
        space();
        if (i >= s.length) { cut = true; break; }
        if (s[i] === "}") { i++; break; }
        if (s[i] === ",") { i++; continue; }
        if (s[i] === "]") break; // A brace the model forgot.
        let key: string;
        if (s[i] === '"' || s[i] === "'") { key = string(s[i]); if (cut) break; }
        else { const m = /^[^\s:,{}[\]"']+/.exec(s.slice(i, i + 200)); if (!m) { i++; continue; } key = m[0]; i += key.length; }
        space();
        if (i >= s.length) { cut = true; break; }
        if (s[i] !== ":") continue;
        i++;
        const v = value();
        if (v !== NONE && key !== "__proto__") out[key] = v;
        if (cut) break;
      }
      depth--;
      return out;
    }
    if (c === "[") {
      const out: unknown[] = [];
      depth++; i++;
      for (;;) {
        space();
        if (i >= s.length) { cut = true; break; }
        if (s[i] === "]") { i++; break; }
        if (s[i] === ",") { i++; continue; }
        if (s[i] === "}") break;
        const v = value();
        if (v !== NONE) out.push(v);
        if (cut) break;
      }
      depth--;
      return out;
    }
    const m = /^[^\s,{}[\]"':]+/.exec(s.slice(i, i + 200));
    if (!m) { i++; return NONE; }
    i += m[0].length;
    const word = m[0];
    // A number at the very end may still be growing (1 → 12), so it waits for what follows.
    if (i >= s.length) { cut = true; return NONE; }
    if (word === "true" || word === "True") return true;
    if (word === "false" || word === "False") return false;
    if (/^(null|None|undefined|NaN)$/.test(word)) return null;
    const n = Number(word);
    return Number.isFinite(n) ? n : word;
  };
  const result = value();
  return { value: result === NONE ? undefined : result, complete: !cut };
}
