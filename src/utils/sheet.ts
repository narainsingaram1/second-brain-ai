/**
 * Spreadsheets as text. A workbook is CSV, with each sheet under its own `=== Name ===` line, and a cell starting
 * with "=" is a formula. That is compact for a model to write and edit, and everything else here turns it into
 * something to look at: values, formats, and formulas worked out the way Excel does.
 */
export interface Sheet { name: string; rows: string[][] }
export type CellFormat = { kind: "number" | "percent" | "currency" | "date" | "text" | "boolean"; decimals?: number; symbol?: string; grouped?: boolean };
export type CellValue = number | string | boolean | null | SheetError;
export class SheetError { constructor(public code: string) {} toString() { return this.code; } }

const SHEET_LINE = /^===\s*(.+?)\s*===\s*$/;
export const MAX_ROWS = 5000, MAX_COLUMNS = 100;

/** CSV with quoted fields. A quoted field may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, started = false;
  const endCell = () => { row.push(started ? cell : cell.trim()); cell = ""; started = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) { quoted = true; started = true; cell = ""; }
    else if (c === "(" && cell.trimStart().startsWith("=")) {
      // Commas inside a formula's brackets separate its arguments, not cells, so =SUM(A1,B1) needs no quotes.
      let depth = 0, inString = false;
      for (; i < text.length && text[i] !== "\n"; i++) {
        cell += text[i];
        if (text[i] === '"') inString = !inString;
        else if (!inString && text[i] === "(") depth++;
        else if (!inString && text[i] === ")" && --depth === 0) break;
      }
      if (text[i] === "\n") i--;
    }
    else if (c === ",") endCell();
    else if (c === "\n") { endCell(); rows.push(row); row = []; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length || started) { endCell(); rows.push(row); }
  return rows;
}
const csvCell = (value: string) => /[",\n\r]|^\s|\s$/.test(value) || SHEET_LINE.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
export const toCsv = (rows: string[][]) => rows.map(r => r.map(csvCell).join(",")).join("\n");

function trimSheet(rows: string[][]): string[][] {
  let last = rows.length;
  while (last && rows[last - 1].every(c => !c)) last--;
  return rows.slice(0, Math.min(last, MAX_ROWS)).map(r => { let n = Math.min(r.length, MAX_COLUMNS); while (n && !r[n - 1]) n--; return r.slice(0, n); });
}
export function parseSheets(content: string): Sheet[] {
  const sheets: Array<{ name: string; lines: string[] }> = [];
  for (const line of content.split("\n")) {
    const heading = SHEET_LINE.exec(line);
    if (heading) sheets.push({ name: heading[1].slice(0, 31), lines: [] });
    else if (sheets.length) sheets[sheets.length - 1].lines.push(line);
    else if (line.trim()) sheets.push({ name: "Sheet1", lines: [line] });
  }
  if (!sheets.length) return [{ name: "Sheet1", rows: [] }];
  const used = new Set<string>();
  return sheets.map(({ name, lines }) => {
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${name.slice(0, 28)} ${n}`;
    used.add(unique.toLowerCase());
    return { name: unique, rows: trimSheet(parseCsv(lines.join("\n"))) };
  });
}
export const serializeSheets = (sheets: Sheet[]) => sheets.length === 1 && sheets[0].name === "Sheet1" ? toCsv(sheets[0].rows)
  : sheets.map(s => `=== ${s.name} ===\n${toCsv(s.rows)}`).join("\n\n");
export function cellsIn(content: string): { sheets: number; rows: number; columns: number } {
  const sheets = parseSheets(content);
  return { sheets: sheets.length, rows: sheets.reduce((n, s) => n + s.rows.length, 0), columns: Math.max(0, ...sheets.flatMap(s => s.rows.map(r => r.length))) };
}

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
export const columnIndex = (name: string) => [...name.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const CELL = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,5})$/;
export function parseCell(ref: string): { row: number; column: number } | null {
  const m = CELL.exec(ref.trim());
  return m ? { row: Number(m[2]) - 1, column: columnIndex(m[1]) } : null;
}
/** Sets cells by address ("B4" or "Budget!B4"). An empty value clears the cell. */
export function editSheetCells(content: string, cells: Array<{ cell: string; value: string }>): string {
  const sheets = parseSheets(content);
  for (const { cell, value } of cells) {
    const at = cell.lastIndexOf("!"), name = at < 0 ? "" : cell.slice(0, at).replace(/^'|'$/g, "");
    const sheet = name ? sheets.find(s => s.name.toLowerCase() === name.toLowerCase()) : sheets[0];
    if (!sheet) throw new Error(`There is no sheet called "${name}". The sheets are: ${sheets.map(s => s.name).join(", ")}.`);
    const target = parseCell(at < 0 ? cell : cell.slice(at + 1));
    if (!target) throw new Error(`"${cell}" is not a cell. Use an address like B4 or Budget!B4.`);
    if (target.row >= MAX_ROWS || target.column >= MAX_COLUMNS) throw new Error(`"${cell}" is outside the sheet (${MAX_ROWS} rows by ${MAX_COLUMNS} columns).`);
    while (sheet.rows.length <= target.row) sheet.rows.push([]);
    const row = sheet.rows[target.row];
    while (row.length <= target.column) row.push("");
    row[target.column] = value;
  }
  return serializeSheets(sheets.map(s => ({ ...s, rows: trimSheet(s.rows) })));
}

// ---- Values and formats ----
const DAY = 86_400_000, EPOCH = Date.UTC(1899, 11, 30);
export const dateSerial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - EPOCH) / DAY);
export const serialDate = (serial: number) => new Date(EPOCH + Math.floor(serial) * DAY).toISOString().slice(0, 10);
const NUMBER = /^([-+])?\s*([$€£¥₹])?\s*([-+])?(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(?:[eE]([-+]?\d+))?\s*(%)?$/;
/** "$1,200.50" → 1200.5 as currency. Text stays text; codes with a leading zero ("0042") do too. */
export function readCell(raw: string): { value: CellValue; format: CellFormat } {
  const text = raw.trim();
  if (!text) return { value: null, format: { kind: "text" } };
  if (/^(true|false)$/i.test(text)) return { value: /^true$/i.test(text), format: { kind: "boolean" } };
  if (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text)) return { value: dateSerial(text), format: { kind: "date" } };
  const bracketed = /^\((.+)\)$/.exec(text), m = NUMBER.exec(bracketed ? bracketed[1] : text);
  if (!m || (!m[4] && !m[5]) || /^0\d/.test(m[4] || "")) return { value: raw, format: { kind: "text" } };
  let value = Number(`${(m[4] || "0").replace(/,/g, "")}${m[5] || ""}${m[6] ? `e${m[6]}` : ""}`);
  if (m[1] === "-" || m[3] === "-" || bracketed) value = -value;
  const decimals = m[5] ? m[5].length - 1 : 0;
  if (m[7]) return { value: value / 100, format: { kind: "percent", decimals } };
  return { value, format: { kind: m[2] ? "currency" : "number", ...(m[2] ? { symbol: m[2] } : {}), decimals, grouped: (m[4] || "").includes(",") } };
}
export function formatValue(value: CellValue, format: CellFormat): string {
  if (value === null) return "";
  if (value instanceof SheetError) return value.code;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  const show = (n: number, min: number, max: number, grouped = false) => Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: grouped });
  const sign = value < 0 ? "-" : "", d = format.decimals;
  if (format.kind === "date") return serialDate(value);
  if (format.kind === "percent") return `${sign}${show(value * 100, d ?? 0, d ?? 1)}%`;
  if (format.kind === "currency") { const digits = d || (Number.isInteger(Math.round(value * 100) / 100) ? 0 : 2); return `${sign}${format.symbol || "$"}${show(value, digits, digits, true)}`; }
  return Math.abs(value) >= 1e15 ? String(value) : `${sign}${show(value, d ?? 0, Math.max(d ?? 0, 4), format.grouped)}`;
}

// ---- Formulas ----
type Ref = { sheet?: string; row: number; column: number };
type Node =
  | { t: "value"; v: CellValue } | { t: "ref"; ref: Ref } | { t: "range"; from: Ref; to: Ref }
  | { t: "op"; op: string; a: Node; b: Node } | { t: "neg"; a: Node } | { t: "pct"; a: Node } | { t: "call"; name: string; args: Node[] };
const TOKEN = /\s*(?:("(?:[^"]|"")*")|((?:'[^']+'|[A-Za-z_][\w.]*)!)?(\$?[A-Za-z]{1,3}\$?[1-9]\d*(?::\$?[A-Za-z]{1,3}\$?[1-9]\d*)?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3})(?![\w(])|(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|([A-Za-z][\w.]*)|(<>|<=|>=|[-+*/^&=<>(),%;]))/y;
function parseFormula(source: string): Node {
  type Token = { k: "str" | "ref" | "num" | "name" | "op"; v: string; sheet?: string };
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  const text = source.trim();
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(text);
    if (!m || TOKEN.lastIndex === at) throw new SheetError("#ERROR!");
    if (m[1] !== undefined) tokens.push({ k: "str", v: m[1].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) tokens.push({ k: "ref", v: m[3], sheet: m[2]?.slice(0, -1).replace(/^'|'$/g, "") });
    else if (m[4] !== undefined) tokens.push({ k: "num", v: m[4] });
    else if (m[5] !== undefined) tokens.push({ k: "name", v: m[5].toUpperCase() });
    else tokens.push({ k: "op", v: m[6] });
  }
  let i = 0;
  const is = (v: string) => tokens[i]?.k === "op" && tokens[i].v === v;
  const need = (v: string) => { if (!is(v)) throw new SheetError("#ERROR!"); i++; };
  const level = (ops: string[], next: () => Node) => () => {
    let a = next();
    while (tokens[i]?.k === "op" && ops.includes(tokens[i].v)) { const op = tokens[i++].v; a = { t: "op", op, a, b: next() }; }
    return a;
  };
  const primary = (): Node => {
    const token = tokens[i++];
    if (!token) throw new SheetError("#ERROR!");
    if (token.k === "num") return { t: "value", v: Number(token.v) };
    if (token.k === "str") return { t: "value", v: token.v };
    if (token.k === "ref") {
      const [a, b] = token.v.replace(/\$/g, "").split(":"), cell = (s: string, end: boolean): Ref => {
        const at = parseCell(s);
        return at ? { sheet: token.sheet, ...at } : { sheet: token.sheet, column: columnIndex(s), row: end ? MAX_ROWS : 0 };
      };
      return b ? { t: "range", from: cell(a, false), to: cell(b, true) } : { t: "ref", ref: cell(a, false) };
    }
    if (token.k === "name") {
      if (token.v === "TRUE" || token.v === "FALSE") { if (is("(")) { i++; need(")"); } return { t: "value", v: token.v === "TRUE" }; }
      if (!is("(")) throw new SheetError("#NAME?");
      i++;
      const args: Node[] = [];
      while (!is(")")) {
        args.push(is(",") || is(";") ? { t: "value", v: null } : compare());
        if (is(",") || is(";")) i++; else if (!is(")")) throw new SheetError("#ERROR!");
      }
      i++;
      return { t: "call", name: token.v, args };
    }
    if (token.v === "(") { const inner = compare(); need(")"); return inner; }
    throw new SheetError("#ERROR!");
  };
  const percent = (): Node => { let a = primary(); while (is("%")) { i++; a = { t: "pct", a }; } return a; };
  const unary = (): Node => { if (is("-")) { i++; return { t: "neg", a: unary() }; } if (is("+")) { i++; return unary(); } return percent(); };
  const power = level(["^"], unary), times = level(["*", "/"], power), plus = level(["+", "-"], times), join = level(["&"], plus);
  const compare: () => Node = level(["=", "<>", "<", ">", "<=", ">="], join);
  const tree = compare();
  if (i < tokens.length) throw new SheetError("#ERROR!");
  return tree;
}

export interface ComputedCell { raw: string; value: CellValue; format: CellFormat; text: string; formula?: string }
const num = (v: CellValue): number => {
  if (v instanceof SheetError) throw v;
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const read = readCell(v).value;
  if (typeof read !== "number") throw new SheetError("#VALUE!");
  return read;
};
const str = (v: CellValue): string => { if (v instanceof SheetError) throw v; return v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v); };
const truthy = (v: CellValue): boolean => { if (v instanceof SheetError) throw v; return typeof v === "string" ? /^true$/i.test(v) : !!v; };
function compareValues(a: CellValue, b: CellValue): number {
  if (a instanceof SheetError) throw a;
  if (b instanceof SheetError) throw b;
  if (a === null) a = typeof b === "string" ? "" : 0;
  if (b === null) b = typeof a === "string" ? "" : 0;
  if (typeof a === typeof b) return typeof a === "string" ? a.toLowerCase().localeCompare((b as string).toLowerCase()) : Number(a) - Number(b);
  const rank = (v: CellValue) => typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2;
  return rank(a) - rank(b);
}
/** ">=10", "<>done", "a*" or a plain value, as SUMIF and COUNTIF take them. */
function criterion(rule: CellValue): (v: CellValue) => boolean {
  if (typeof rule !== "string") return v => v !== null && !(v instanceof SheetError) && compareValues(v, rule) === 0;
  const m = /^(<>|<=|>=|<|>|=)?([\s\S]*)$/.exec(rule)!, op = m[1] || "=", target = readCell(m[2]).value;
  if (typeof target === "string" && /[*?]/.test(target)) {
    const pattern = new RegExp(`^${target.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
    return v => pattern.test(v instanceof SheetError || v === null ? "" : String(v)) === (op !== "<>");
  }
  return v => {
    if (v instanceof SheetError) return false;
    if (typeof target === "number" && typeof v !== "number") return op === "<>";
    const c = compareValues(v, target);
    return op === "=" ? c === 0 : op === "<>" ? c !== 0 : op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  };
}

/** Every cell of a workbook with formulas worked out. Errors appear in their cell (#DIV/0!), never thrown. */
export function computeSheets(sheets: Sheet[], today = new Date()): ComputedCell[][][] {
  const byName = new Map(sheets.map((s, i) => [s.name.toLowerCase(), i]));
  const done = new Map<string, ComputedCell>(), running = new Set<string>();
  const cellAt = (sheet: number, row: number, column: number): ComputedCell => {
    const key = `${sheet}:${row}:${column}`, known = done.get(key);
    if (known) return known;
    const raw = sheets[sheet].rows[row]?.[column] ?? "";
    let cell: ComputedCell;
    if (!raw.startsWith("=") || raw.length === 1) { const { value, format } = readCell(raw); cell = { raw, value, format, text: typeof value === "string" ? raw : formatValue(value, format) }; }
    else if (running.has(key)) return { raw, value: new SheetError("#CIRC!"), format: { kind: "text" }, text: "#CIRC!" };
    else {
      running.add(key);
      let value: CellValue, format: CellFormat = { kind: "number" };
      try { const tree = parseFormula(raw.slice(1)); value = evaluate(tree, sheet); format = formatOf(tree, sheet) || format; if (format.kind === "number" && typeof value === "number" && !/\*\s*100\b|\b100\s*\*/.test(raw) && /%|\bpercent/i.test(sheets[sheet].rows[0]?.[column] || "") && row > 0) format = { kind: "percent" }; if (typeof value === "number" && !Number.isFinite(value)) value = new SheetError("#NUM!"); }
      catch (error) { value = error instanceof SheetError ? error : new SheetError(error instanceof RangeError ? "#CIRC!" : "#ERROR!"); }
      running.delete(key);
      cell = { raw, value, format, text: formatValue(value, format), formula: raw };
    }
    done.set(key, cell);
    return cell;
  };
  const sheetOf = (ref: Ref, home: number) => { if (!ref.sheet) return home; const i = byName.get(ref.sheet.toLowerCase()); if (i === undefined) throw new SheetError("#REF!"); return i; };
  const grid = (node: Node, home: number): CellValue[][] => {
    if (node.t !== "range") return [[evaluate(node, home)]];
    const sheet = sheetOf(node.from, home), rows = sheets[sheet].rows, out: CellValue[][] = [];
    const [r1, r2] = [node.from.row, node.to.row].sort((a, b) => a - b), [c1, c2] = [node.from.column, node.to.column].sort((a, b) => a - b);
    for (let r = r1; r <= Math.min(r2, Math.max(r1, rows.length - 1)); r++) { const line: CellValue[] = []; for (let c = c1; c <= c2; c++) line.push(cellAt(sheet, r, c).value); out.push(line); }
    return out;
  };
  /** Numbers in the arguments; text and blanks in a range are skipped, as in Excel. */
  const numbers = (args: Node[], home: number) => args.flatMap(a => grid(a, home).flat().flatMap(v => { if (v instanceof SheetError) throw v; return a.t === "range" || a.t === "ref" ? (typeof v === "number" ? [v] : []) : [num(v)]; }));
  const round = (n: number, digits: number, how: (n: number) => number) => { const f = 10 ** digits; return Math.sign(n) * how(Math.abs(n) * f + (how === Math.ceil ? -1e-9 : 1e-9)) / f; };
  const call = (name: string, args: Node[], home: number): CellValue => {
    const arg = (i: number) => { if (!args[i]) throw new SheetError("#N/A"); return evaluate(args[i], home); };
    const maybe = (i: number, fallback: number) => args[i] ? num(evaluate(args[i], home)) : fallback;
    const all = () => numbers(args, home);
    const mean = (list: number[]) => { if (!list.length) throw new SheetError("#DIV/0!"); return list.reduce((a, b) => a + b, 0) / list.length; };
    const spread = (list: number[], sample: boolean) => { const n = list.length - (sample ? 1 : 0); if (n < 1) throw new SheetError("#DIV/0!"); const m = mean(list); return list.reduce((a, b) => a + (b - m) ** 2, 0) / n; };
    const matching = (pairs: Array<[Node, Node]>, size: number) => { const tests = pairs.map(([range, rule]) => ({ cells: grid(range, home).flat(), test: criterion(evaluate(rule, home)) })); return Array.from({ length: size }, (_, i) => tests.every(t => t.test(t.cells[i] ?? null))); };
    const pairsFrom = (from: number) => { const out: Array<[Node, Node]> = []; for (let i = from; i + 1 < args.length; i += 2) out.push([args[i], args[i + 1]]); return out; };
    const picked = (values: CellValue[], keep: boolean[]) => values.filter((v, i): v is number => keep[i] && typeof v === "number");
    switch (name) {
      case "SUM": return all().reduce((a, b) => a + b, 0);
      case "AVERAGE": case "AVG": return mean(all());
      case "MIN": return Math.min(...all(), ...(all().length ? [] : [0]));
      case "MAX": return Math.max(...all(), ...(all().length ? [] : [0]));
      case "PRODUCT": return all().reduce((a, b) => a * b, 1);
      case "COUNT": return args.flatMap(a => grid(a, home).flat()).filter(v => typeof v === "number").length;
      case "COUNTA": return args.flatMap(a => grid(a, home).flat()).filter(v => v !== null && v !== "").length;
      case "COUNTBLANK": return args.flatMap(a => grid(a, home).flat()).filter(v => v === null || v === "").length;
      case "MEDIAN": { const l = all().sort((a, b) => a - b); if (!l.length) throw new SheetError("#NUM!"); const m = l.length >> 1; return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2; }
      case "STDEV": case "STDEV.S": return Math.sqrt(spread(all(), true));
      case "STDEV.P": case "STDEVP": return Math.sqrt(spread(all(), false));
      case "VAR": case "VAR.S": return spread(all(), true);
      case "LARGE": case "SMALL": { const l = numbers([args[0]], home).sort((a, b) => name === "LARGE" ? b - a : a - b), k = num(arg(1)); if (k < 1 || k > l.length) throw new SheetError("#NUM!"); return l[k - 1]; }
      case "RANK": case "RANK.EQ": { const v = num(arg(0)), up = maybe(2, 0) !== 0; return numbers([args[1]], home).filter(n => up ? n < v : n > v).length + 1; }
      case "ABS": return Math.abs(num(arg(0)));
      case "SQRT": { const v = num(arg(0)); if (v < 0) throw new SheetError("#NUM!"); return Math.sqrt(v); }
      case "EXP": return Math.exp(num(arg(0)));
      case "LN": return Math.log(num(arg(0)));
      case "LOG": return Math.log(num(arg(0))) / Math.log(maybe(1, 10));
      case "LOG10": return Math.log10(num(arg(0)));
      case "PI": return Math.PI;
      case "POWER": return num(arg(0)) ** num(arg(1));
      case "INT": return Math.floor(num(arg(0)));
      case "MOD": { const a = num(arg(0)), b = num(arg(1)); if (!b) throw new SheetError("#DIV/0!"); return a - b * Math.floor(a / b); }
      case "ROUND": return round(num(arg(0)), maybe(1, 0), Math.round);
      case "ROUNDUP": return round(num(arg(0)), maybe(1, 0), Math.ceil);
      case "ROUNDDOWN": case "TRUNC": return round(num(arg(0)), maybe(1, 0), Math.floor);
      case "CEILING": { const s = maybe(1, 1); return s ? Math.ceil(num(arg(0)) / s) * s : 0; }
      case "FLOOR": { const s = maybe(1, 1); return s ? Math.floor(num(arg(0)) / s) * s : 0; }
      case "IF": return truthy(arg(0)) ? arg(1) : args[2] ? arg(2) : false;
      case "IFS": for (let i = 0; i + 1 < args.length; i += 2) if (truthy(arg(i))) return arg(i + 1); throw new SheetError("#N/A");
      case "IFERROR": case "IFNA": try { const v = arg(0); return v instanceof SheetError ? arg(1) : v; } catch (error) { if (error instanceof SheetError) return arg(1); throw error; }
      case "ISBLANK": return arg(0) === null;
      case "ISNUMBER": return typeof arg(0) === "number";
      case "AND": return args.flatMap(a => grid(a, home).flat()).filter(v => v !== null).every(truthy);
      case "OR": return args.flatMap(a => grid(a, home).flat()).filter(v => v !== null).some(truthy);
      case "NOT": return !truthy(arg(0));
      case "SUMIF": case "AVERAGEIF": { const values = grid(args[2] || args[0], home).flat(), l = picked(values, matching([[args[0], args[1]]], values.length)); return name === "SUMIF" ? l.reduce((a, b) => a + b, 0) : mean(l); }
      case "SUMIFS": case "AVERAGEIFS": { const values = grid(args[0], home).flat(), l = picked(values, matching(pairsFrom(1), values.length)); return name === "SUMIFS" ? l.reduce((a, b) => a + b, 0) : mean(l); }
      case "COUNTIF": case "COUNTIFS": return matching(pairsFrom(0), grid(args[0], home).flat().length).filter(Boolean).length;
      case "SUMPRODUCT": { const lists = args.map(a => grid(a, home).flat()); return lists[0].reduce<number>((sum, _, i) => sum + lists.reduce((p, l) => p * (typeof l[i] === "number" ? l[i] as number : 0), 1), 0); }
      case "VLOOKUP": case "HLOOKUP": {
        const wanted = arg(0), table = grid(args[1], home), index = num(arg(2)) - 1, near = args[3] ? truthy(arg(3)) : true, lines = name === "VLOOKUP" ? table : table[0].map((_, c) => table.map(r => r[c]));
        const hit = near ? [...lines].reverse().find(l => l[0] !== null && compareValues(l[0], wanted) <= 0) : lines.find(l => l[0] !== null && compareValues(l[0], wanted) === 0);
        if (!hit) throw new SheetError("#N/A"); if (index < 0 || index >= hit.length) throw new SheetError("#REF!"); return hit[index];
      }
      case "XLOOKUP": { const wanted = arg(0), at = grid(args[1], home).flat().findIndex(v => v !== null && compareValues(v, wanted) === 0); if (at < 0) { if (args[3]) return arg(3); throw new SheetError("#N/A"); } return grid(args[2], home).flat()[at] ?? null; }
      case "MATCH": { const wanted = arg(0), list = grid(args[1], home).flat(), type = maybe(2, 1); const at = type === 0 ? list.findIndex(v => v !== null && compareValues(v, wanted) === 0) : list.reduce<number>((best, v, i) => v !== null && (type > 0 ? compareValues(v, wanted) <= 0 : compareValues(v, wanted) >= 0) ? i : best, -1); if (at < 0) throw new SheetError("#N/A"); return at + 1; }
      case "INDEX": { const table = grid(args[0], home), r = maybe(1, 1), c = args[2] ? num(arg(2)) : 0; const v = table.length === 1 && !c ? table[0][r - 1] : table[r - 1]?.[c ? c - 1 : 0]; if (v === undefined) throw new SheetError("#REF!"); return v; }
      case "CONCAT": case "CONCATENATE": return args.flatMap(a => grid(a, home).flat()).map(str).join("");
      case "TEXTJOIN": { const sep = str(arg(0)), skip = truthy(arg(1)); return args.slice(2).flatMap(a => grid(a, home).flat()).map(str).filter(s => !skip || s).join(sep); }
      case "LEN": return str(arg(0)).length;
      case "UPPER": return str(arg(0)).toUpperCase();
      case "LOWER": return str(arg(0)).toLowerCase();
      case "PROPER": return str(arg(0)).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
      case "TRIM": return str(arg(0)).trim().replace(/\s+/g, " ");
      case "LEFT": return str(arg(0)).slice(0, maybe(1, 1));
      case "RIGHT": { const n = maybe(1, 1); return n ? str(arg(0)).slice(-n) : ""; }
      case "MID": return str(arg(0)).substr(num(arg(1)) - 1, num(arg(2)));
      case "VALUE": return num(arg(0));
      case "TODAY": case "NOW": return dateSerial(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`);
      case "DATE": return dateSerial(new Date(Date.UTC(num(arg(0)), num(arg(1)) - 1, num(arg(2)))).toISOString().slice(0, 10));
      case "YEAR": return Number(serialDate(num(arg(0))).slice(0, 4));
      case "MONTH": return Number(serialDate(num(arg(0))).slice(5, 7));
      case "DAY": return Number(serialDate(num(arg(0))).slice(8, 10));
      case "DAYS": return num(arg(0)) - num(arg(1));
      case "WEEKDAY": { const day = ((num(arg(0)) - 1) % 7 + 7) % 7; return maybe(1, 1) === 2 ? (day + 6) % 7 + 1 : day + 1; }
      case "PMT": { const r = num(arg(0)), n = num(arg(1)), pv = num(arg(2)), fv = maybe(3, 0); return r ? -(pv * (1 + r) ** n + fv) * r / ((1 + r) ** n - 1) : -(pv + fv) / n; }
      case "FV": { const r = num(arg(0)), n = num(arg(1)), pmt = num(arg(2)), pv = maybe(3, 0); return r ? -(pv * (1 + r) ** n + pmt * ((1 + r) ** n - 1) / r) : -(pv + pmt * n); }
      default: throw new SheetError("#NAME?");
    }
  };
  function evaluate(node: Node, home: number): CellValue {
    switch (node.t) {
      case "value": return node.v;
      case "ref": return cellAt(sheetOf(node.ref, home), node.ref.row, node.ref.column).value;
      case "range": return grid(node, home)[0]?.[0] ?? null;
      case "neg": return -num(evaluate(node.a, home));
      case "pct": return num(evaluate(node.a, home)) / 100;
      case "call": return call(node.name, node.args, home);
      case "op": {
        const a = evaluate(node.a, home), b = evaluate(node.b, home);
        switch (node.op) {
          case "+": return num(a) + num(b);
          case "-": return num(a) - num(b);
          case "*": return num(a) * num(b);
          case "/": { const d = num(b); if (!d) { num(a); throw new SheetError("#DIV/0!"); } return num(a) / d; }
          case "^": return num(a) ** num(b);
          case "&": return str(a) + str(b);
          case "=": return compareValues(a, b) === 0;
          case "<>": return compareValues(a, b) !== 0;
          case "<": return compareValues(a, b) < 0;
          case ">": return compareValues(a, b) > 0;
          case "<=": return compareValues(a, b) <= 0;
          default: return compareValues(a, b) >= 0;
        }
      }
    }
  }
  /** How a formula's result should look: totals of money are money, a ratio of two amounts is a plain number. */
  function formatOf(node: Node, home: number): CellFormat | undefined {
    const styled = (f?: CellFormat) => f && (f.kind === "currency" || f.kind === "percent" || f.kind === "date" || f.grouped) ? f : undefined;
    const at = (ref: Ref) => { const cell = cellAt(sheetOf(ref, home), ref.row, ref.column); return styled(cell.format); };
    switch (node.t) {
      case "ref": return at(node.ref);
      case "range": { const [s, r2] = [sheetOf(node.from, home), Math.min(node.to.row, node.from.row + 30)]; for (let r = node.from.row; r <= r2; r++) for (let c = node.from.column; c <= node.to.column; c++) { const f = styled(cellAt(s, r, c).format); if (f) return f; } return undefined; }
      case "neg": return formatOf(node.a, home);
      case "op": {
        if (/[=<>&]/.test(node.op)) return undefined;
        const a = formatOf(node.a, home), b = formatOf(node.b, home);
        if (node.op === "/") return a && b ? undefined : a;
        if (node.op === "-" && a?.kind === "date" && b?.kind === "date") return undefined;
        if (node.op === "*") return [a, b].find(f => f?.kind === "currency") || (a && b ? a : [a, b].find(f => f && f.kind !== "percent"));
        return a || b;
      }
      case "call": {
        if (["TODAY", "NOW", "DATE"].includes(node.name)) return { kind: "date" };
        if (/^(COUNT|LEN|MATCH|YEAR|MONTH|DAY|DAYS|WEEKDAY|RANK|IS|AND|OR|NOT|SUMPRODUCT)/.test(node.name)) return node.name === "SUMPRODUCT" ? node.args.map(a => formatOf(a, home)).find(f => f?.kind === "currency") : undefined;
        if (node.name === "PMT" || node.name === "FV") return formatOf(node.args[2], home) || { kind: "currency", symbol: "$", decimals: 2 };
        if (node.name === "SUMIF" || node.name === "AVERAGEIF") return formatOf(node.args[2] || node.args[0], home);
        const from = node.name === "IF" ? node.args.slice(1) : node.name === "XLOOKUP" ? [node.args[2]] : node.args;
        for (const a of from) { const f = a && formatOf(a, home); if (f) return f; }
        return undefined;
      }
      default: return undefined;
    }
  }
  return sheets.map((sheet, s) => sheet.rows.map((row, r) => row.map((_, c) => cellAt(s, r, c))));
}
/** Cells whose formula failed, so the assistant can fix them before saying it is done. */
export function sheetErrors(content: string): Array<{ cell: string; formula: string; error: string }> {
  const sheets = parseSheets(content);
  return computeSheets(sheets).flatMap((rows, s) => rows.flatMap((row, r) => row.flatMap((cell, c) => cell.value instanceof SheetError
    ? [{ cell: `${sheets.length > 1 ? `${sheets[s].name}!` : ""}${columnName(c)}${r + 1}`, formula: cell.raw, error: cell.value.code }] : [])));
}
/** The first row reads as headings: all text, over something that isn't. */
export function hasHeader(rows: ComputedCell[][]): boolean {
  const first = rows[0] || [];
  return rows.length > 1 && first.length > 0 && first.every(c => c.value === null || typeof c.value === "string" && !c.formula) && first.some(c => c.value !== null);
}
