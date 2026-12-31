/**
 * The small formula language of interactive cards: "price * qty", "round(rate / 12, 2)", "if(done > 3, 'On track', 'Behind')".
 * Formulas come from the model, so they are parsed into closures here and never run as code: only the names and
 * functions below exist, with no way to reach anything else.
 */
export type Scalar = number | string | boolean | null;
export type Scope = Readonly<Record<string, Scalar | undefined>>;
type Fn = (scope: Scope) => Scalar;

const num = (v: Scalar | undefined): number => typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : v === null || v === undefined || v === "" ? 0 : Number(String(v).replace(/[$€£¥₹,%\s]/g, ""));
const truthy = (v: Scalar) => typeof v === "string" ? v !== "" && v !== "false" : !!v;
const to = (v: number, digits = 0) => { const m = 10 ** Math.max(0, Math.min(10, Math.round(digits))); return Math.round((v + Number.EPSILON * Math.sign(v)) * m) / m; };
const FUNCTIONS: Record<string, (...a: Scalar[]) => Scalar> = {
  round: (v, d) => to(num(v), num(d)), floor: v => Math.floor(num(v)), ceil: v => Math.ceil(num(v)), abs: v => Math.abs(num(v)), sign: v => Math.sign(num(v)),
  min: (...v) => Math.min(...v.map(num)), max: (...v) => Math.max(...v.map(num)), sum: (...v) => v.reduce<number>((a, b) => a + num(b), 0),
  avg: (...v) => v.length ? v.reduce<number>((a, b) => a + num(b), 0) / v.length : 0,
  sqrt: v => Math.sqrt(num(v)), pow: (a, b) => num(a) ** num(b), exp: v => Math.exp(num(v)), ln: v => Math.log(num(v)),
  log: (v, b) => b === undefined ? Math.log10(num(v)) : Math.log(num(v)) / Math.log(num(b)), log2: v => Math.log2(num(v)), log10: v => Math.log10(num(v)),
  sin: v => Math.sin(num(v)), cos: v => Math.cos(num(v)), tan: v => Math.tan(num(v)), asin: v => Math.asin(num(v)), acos: v => Math.acos(num(v)), atan: v => Math.atan(num(v)), tanh: v => Math.tanh(num(v)),
  mod: (a, b) => num(a) % num(b), clamp: (v, a, b) => Math.min(num(b), Math.max(num(a), num(v))),
  fixed: (v, d) => num(v).toFixed(Math.max(0, Math.min(10, num(d)))),
  money: (v, symbol) => `${num(v) < 0 ? "-" : ""}${typeof symbol === "string" ? symbol : "$"}${Math.abs(num(v)).toLocaleString("en-US", { minimumFractionDigits: Math.abs(num(v)) < 1000 && num(v) % 1 ? 2 : 0, maximumFractionDigits: Math.abs(num(v)) < 1000 ? 2 : 0 })}`,
  percent: (v, d) => `${to(num(v), num(d))}%`,
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([A-Za-z_][\w]*)|"([^"]*)"|'([^']*)'|(\*\*|<=|>=|===?|!==?|<>|&&|\|\||[-+*/%^()<>=!?:,]))/iy;

function compile(source: string): Fn {
  const tokens: Array<{ t: "n" | "id" | "s" | "op"; v: string }> = [];
  TOKEN.lastIndex = 0;
  const text = source.trim();
  if (text.length > 600) throw new Error("too long");
  while (TOKEN.lastIndex < text.length) {
    const m = TOKEN.exec(text);
    if (!m) throw new Error("unexpected text");
    tokens.push(m[1] !== undefined ? { t: "n", v: m[1] } : m[2] !== undefined ? { t: "id", v: m[2] } : m[5] !== undefined ? { t: "op", v: m[5] } : { t: "s", v: m[3] ?? m[4] ?? "" });
  }
  let i = 0, depth = 0;
  const is = (...ops: string[]) => tokens[i]?.t === "op" && ops.includes(tokens[i].v);
  const word = (w: string) => tokens[i]?.t === "id" && tokens[i].v.toLowerCase() === w;
  const need = (op: string) => { if (!is(op)) throw new Error(`expected ${op}`); i++; };
  const ternary = (): Fn => {
    if (++depth > 60) throw new Error("too deep");
    const test = or();
    let out = test;
    if (is("?")) { i++; const yes = ternary(); need(":"); const no = ternary(); out = s => truthy(test(s)) ? yes(s) : no(s); }
    depth--;
    return out;
  };
  const or = (): Fn => { let a = and(); while (is("||") || word("or")) { i++; const l = a, r = and(); a = s => truthy(l(s)) || truthy(r(s)); } return a; };
  const and = (): Fn => { let a = compare(); while (is("&&") || word("and")) { i++; const l = a, r = compare(); a = s => truthy(l(s)) && truthy(r(s)); } return a; };
  const compare = (): Fn => {
    const a = add();
    if (!is("<", ">", "<=", ">=", "=", "==", "===", "!=", "!==", "<>")) return a;
    const op = tokens[i++].v, b = add();
    return s => {
      const x = a(s), y = b(s), text = typeof x === "string" && typeof y === "string" && !(x.trim() && y.trim() && Number.isFinite(Number(x)) && Number.isFinite(Number(y)));
      const equal = typeof x === "string" || typeof y === "string" ? String(x) === String(y) || !text && num(x) === num(y) : num(x) === num(y);
      const p = text ? x : num(x), q = text ? y : num(y);
      return op === "<" ? p < q : op === ">" ? p > q : op === "<=" ? p <= q : op === ">=" ? p >= q : op[0] === "!" || op === "<>" ? !equal : equal;
    };
  };
  const add = (): Fn => { let a = times(); while (is("+", "-")) { const op = tokens[i++].v, l = a, r = times(); a = op === "-" ? s => num(l(s)) - num(r(s)) : s => { const x = l(s), y = r(s); return typeof x === "string" && !Number.isFinite(num(x)) || typeof y === "string" && !Number.isFinite(num(y)) ? `${x ?? ""}${y ?? ""}` : num(x) + num(y); }; } return a; };
  const times = (): Fn => { let a = unary(); while (is("*", "/", "%")) { const op = tokens[i++].v, l = a, r = unary(); a = op === "*" ? s => num(l(s)) * num(r(s)) : op === "/" ? s => num(l(s)) / num(r(s)) : s => num(l(s)) % num(r(s)); } return a; };
  const unary = (): Fn => { if (++depth > 60) throw new Error("too deep"); let out: Fn; if (is("-")) { i++; const a = unary(); out = s => -num(a(s)); } else if (is("+")) { i++; out = unary(); } else if (is("!") || word("not")) { i++; const a = unary(); out = s => !truthy(a(s)); } else out = power(); depth--; return out; };
  const power = (): Fn => { const a = atom(); if (!is("^", "**")) return a; i++; const b = unary(); return s => num(a(s)) ** num(b(s)); };
  const atom = (): Fn => {
    const t = tokens[i++];
    if (!t) throw new Error("ends early");
    if (t.t === "n") { const v = Number(t.v); return () => v; }
    if (t.t === "s") return () => t.v;
    if (t.t === "op") { if (t.v !== "(") throw new Error(`unexpected ${t.v}`); const a = ternary(); need(")"); return a; }
    const name = t.v, lower = name.toLowerCase();
    if (is("(")) {
      i++;
      const args: Fn[] = [];
      while (!is(")")) { args.push(ternary()); if (is(",")) i++; else if (!is(")")) throw new Error("expected )"); }
      i++;
      if (lower === "if") { const [test, yes, no] = args; if (!test || !yes) throw new Error("if needs a test and a value"); return s => truthy(test(s)) ? yes(s) : no ? no(s) : null; }
      const fn = lower.replace(/^math_?/, "");
      if (!own(FUNCTIONS, fn)) throw new Error(`no function ${name}`);
      return s => FUNCTIONS[fn](...args.map(a => a(s)));
    }
    if (lower === "true") return () => true;
    if (lower === "false") return () => false;
    return s => own(s, name) ? s[name] ?? null : own(CONSTANTS, lower) ? CONSTANTS[lower] : null;
  };
  const out = ternary();
  if (i < tokens.length) throw new Error("unexpected text at the end");
  return out;
}

const cache = new Map<string, Fn | null>();
function compiled(source: string): Fn | null {
  let fn = cache.get(source);
  if (fn === undefined) {
    try { fn = compile(source.replace(/\bMath\./g, "").replace(/^\s*=/, "")); } catch { fn = null; }
    if (cache.size > 500) cache.clear();
    cache.set(source, fn);
  }
  return fn;
}
export const isFormula = (source: string): boolean => compiled(source) !== null;
/** A formula's value, or null when it can't be worked out (a typo, or a division by zero). */
export function evaluate(source: string, scope: Scope): Scalar {
  try { const v = compiled(source)?.(scope) ?? null; return typeof v === "number" && !Number.isFinite(v) ? null : v; } catch { return null; }
}
export const isTrue = (source: string, scope: Scope) => truthy(evaluate(source, scope));

export function showValue(v: Scalar): string {
  if (v === null) return "–";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v !== "number") return v;
  const a = Math.abs(v);
  return a !== 0 && a < 0.001 ? v.toPrecision(3) : v.toLocaleString("en-US", { maximumFractionDigits: a < 1 ? 3 : a < 1000 ? 2 : 0 });
}
/** Text with {{formulas}} filled in. A value that is only a formula may also be written "=formula". */
export function fill(text: string, scope: Scope): string {
  if (/^\s*=[^=]/.test(text) && isFormula(text)) return showValue(evaluate(text, scope));
  return text.includes("{{") ? text.replace(/\{\{([^{}]+)\}\}/g, (_, f: string) => showValue(evaluate(f, scope))) : text;
}
