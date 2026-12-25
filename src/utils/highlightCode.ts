/**
 * Syntax colors for code in notes, chat and study material, in VS Code's default light and dark colors.
 * A small tokenizer instead of a grammar library: it runs on every keystroke in a note, and in the chat while an answer streams.
 */
export type CodeTokenKind =
  | "comment" | "string" | "number" | "keyword" | "control" | "function" | "type" | "variable" | "constant"
  | "meta" | "tag" | "attr" | "regex" | "register" | "b0" | "b1" | "b2" | "plain";
export interface CodeToken { kind: CodeTokenKind; text: string }

interface Grammar {
  /** Declarations and built-in values, shown in blue. */
  keyword: string;
  /** Flow control and imports, shown in purple. */
  control?: string;
  type?: string;
  comment?: string;
  string?: string;
  number?: string;
  /** Decorators, preprocessor lines, shell variables. */
  meta?: string;
  /** Identifier characters, when they differ from the usual ones. */
  word?: string;
  ignoreCase?: boolean;
  regex?: boolean;
}

const SLASH = "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|(?![\\s\\S]))";
const HASH = "#[^\\n]*";
const QUOTES = `"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?`;
const TEMPLATE = "`(?:\\\\[\\s\\S]|[^`\\\\])*`?";
const NUMBER = "\\b0[xXbBoO][0-9a-fA-F_]+\\b|\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?[a-zA-Z]{0,3}\\b";
const FLOW = "if else for while do break continue return switch case default";
const C_TYPES = "int char void float double long short signed unsigned bool size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t FILE";

const GRAMMARS = {
  python: {
    keyword: "def class lambda and or not is in None True False global nonlocal self cls",
    control: "if elif else for while return yield try except finally raise with as import from pass break continue assert del async await match case",
    type: "int str float bool list dict set tuple object bytes frozenset type complex Exception",
    comment: HASH,
    string: `\\b(?:[rRbBuUfF]{1,2})?(?:"""[\\s\\S]*?(?:"""|(?![\\s\\S]))|'''[\\s\\S]*?(?:'''|(?![\\s\\S])))|\\b[rRbBuUfF]{1,2}(?:"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?)|"""[\\s\\S]*?(?:"""|(?![\\s\\S]))|'''[\\s\\S]*?(?:'''|(?![\\s\\S]))|${QUOTES}`,
    meta: "^[ \\t]*@[\\w.]+",
  },
  js: {
    keyword: "const let var function class extends new this super typeof instanceof void delete in of true false null undefined NaN static get set async interface type enum namespace declare readonly public private protected abstract implements keyof infer satisfies is",
    control: `${FLOW} try catch finally throw import export from as await yield`,
    type: "string number boolean any unknown never object symbol bigint",
    comment: SLASH, string: `${QUOTES}|${TEMPLATE}`, meta: "@[A-Za-z_]\\w*", word: "[A-Za-z_$][\\w$]*", regex: true,
  },
  java: {
    keyword: "class interface enum extends implements public private protected static final abstract new this super instanceof null true false var val fun void synchronized volatile transient native package record sealed override internal readonly namespace using out ref params const object companion data get set virtual async is in",
    control: `${FLOW} try catch finally throw throws import when yield foreach await assert`,
    type: "int long short byte char float double boolean bool string decimal",
    comment: SLASH, string: `"""[\\s\\S]*?(?:"""|(?![\\s\\S]))|${QUOTES}`, meta: "@[A-Za-z_]\\w*",
  },
  c: {
    keyword: "struct union enum typedef static const extern volatile register sizeof inline NULL true false nullptr class public private protected virtual template typename namespace new delete this auto constexpr operator friend override explicit mutable noexcept",
    control: `${FLOW} goto try catch throw using co_await co_return co_yield`,
    type: C_TYPES, comment: SLASH, string: QUOTES, meta: "^[ \\t]*#[ \\t]*[a-z]+",
  },
  go: {
    keyword: "func var const type struct interface map chan package nil true false iota",
    control: `${FLOW} range go defer select fallthrough goto import`,
    type: "int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 string bool byte rune error any",
    comment: SLASH, string: `${QUOTES}|\`[^\`]*\`?`,
  },
  rust: {
    keyword: "fn let mut const static struct enum trait impl type pub mod crate self Self super where dyn ref move unsafe extern true false as",
    control: "if else for while loop match return break continue use in async await",
    type: "i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str",
    comment: SLASH, string: `"(?:\\\\[\\s\\S]|[^"\\\\])*"?|'(?:\\\\.|[^'\\\\\\n])'`, meta: "#!?\\[[^\\]\\n]*\\]|\\b[a-z_]\\w*!",
  },
  swift: {
    keyword: "func let var class struct enum protocol extension init deinit self Self super nil true false static final private public internal fileprivate open override mutating weak lazy inout associatedtype typealias some any is as",
    control: "if else for while repeat return break continue switch case default guard defer do try catch throw throws rethrows import in where await async",
    comment: SLASH, string: `"""[\\s\\S]*?(?:"""|(?![\\s\\S]))|${QUOTES}`, meta: "[@#][A-Za-z_]\\w*",
  },
  php: {
    keyword: "function class interface trait extends implements public private protected static final abstract new const var echo null true false array fn global",
    control: `${FLOW} foreach elseif endif endforeach try catch finally throw use namespace require require_once include include_once as yield match`,
    type: "int float string bool mixed void object self",
    comment: `${SLASH}|${HASH}`, string: QUOTES, meta: "<\\?php|<\\?=|\\?>", word: "\\$?[A-Za-z_]\\w*",
  },
  ruby: {
    keyword: "def class module self nil true false and or not attr_accessor attr_reader attr_writer lambda proc super",
    control: "if elsif else unless end for while until do return break next redo retry begin rescue ensure raise yield case when then in require require_relative include extend",
    comment: HASH, string: `${QUOTES}|:[A-Za-z_]\\w*`, meta: "@@?[A-Za-z_]\\w*",
  },
  shell: {
    keyword: "function local export readonly declare unset alias source set true false",
    control: "if then else elif fi for while until do done case esac in return break continue exit",
    comment: "(?<![^\\s;])#[^\\n]*", string: `"(?:\\\\[\\s\\S]|[^"\\\\])*"?|'[^']*'?`, meta: "\\$\\{[^}\\n]*\\}|\\$[\\w@#?*!$-]", word: "[A-Za-z_][\\w-]*",
  },
  sql: {
    keyword: "select from where insert into values update set delete create alter drop table view index join inner left right full outer cross on as and or not null is in like between exists distinct group by order having limit offset union all asc desc primary key foreign references default constraint unique if case when then else end with returning begin commit rollback true false cascade add column over partition",
    type: "int integer bigint smallint serial text varchar char boolean date timestamp timestamptz time numeric decimal real float json jsonb uuid",
    comment: "--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|(?![\\s\\S]))", string: `'(?:''|[^'])*'?|"[^"\\n]*"?`, ignoreCase: true,
  },
  asm: {
    keyword: "ADD AND NOT BR BRN BRZ BRP BRNZ BRNP BRZP BRNZP JMP JSR JSRR LD LDI LDR LEA ST STI STR TRAP RET RTI HALT PUTS GETC OUT IN PUTSP .ORIG .FILL .BLKW .STRINGZ .END MOV PUSH POP CALL CMP JE JNE SUB MUL",
    comment: ";[^\\n]*", string: QUOTES, number: "#-?\\d+|\\b[xX][0-9a-fA-F]+\\b|\\b\\d+\\b", word: "\\.?[A-Za-z_]\\w*", ignoreCase: true,
  },
} satisfies Record<string, Grammar>;

type Family = keyof typeof GRAMMARS | "json" | "yaml" | "html" | "css";

/** Languages offered in the note's code block menu: fence name, label, and the other names people write for it. */
const LANGUAGES: { id: string; label: string; family: Family; also?: string }[] = [
  { id: "python", label: "Python", family: "python", also: "py python3" },
  { id: "javascript", label: "JavaScript", family: "js", also: "js jsx mjs node" },
  { id: "typescript", label: "TypeScript", family: "js", also: "ts tsx" },
  { id: "java", label: "Java", family: "java" },
  { id: "c", label: "C", family: "c", also: "h" },
  { id: "cpp", label: "C++", family: "c", also: "c++ cc hpp cxx" },
  { id: "csharp", label: "C#", family: "java", also: "cs c#" },
  { id: "go", label: "Go", family: "go", also: "golang" },
  { id: "rust", label: "Rust", family: "rust", also: "rs" },
  { id: "swift", label: "Swift", family: "swift" },
  { id: "kotlin", label: "Kotlin", family: "java", also: "kt" },
  { id: "ruby", label: "Ruby", family: "ruby", also: "rb" },
  { id: "php", label: "PHP", family: "php" },
  { id: "html", label: "HTML", family: "html", also: "xml svg vue" },
  { id: "css", label: "CSS", family: "css", also: "scss less" },
  { id: "sql", label: "SQL", family: "sql", also: "postgres postgresql mysql sqlite" },
  { id: "bash", label: "Shell", family: "shell", also: "sh zsh shell console" },
  { id: "json", label: "JSON", family: "json", also: "jsonc json5" },
  { id: "yaml", label: "YAML", family: "yaml", also: "yml toml" },
  { id: "asm", label: "Assembly", family: "asm", also: "assembly s nasm lc3 lc-3" },
];
const BY_NAME = new Map(LANGUAGES.flatMap(l => [l.id, ...(l.also?.split(" ") ?? [])].map(name => [name, l] as const)));

export const CODE_LANGUAGES = LANGUAGES.map(({ id, label }) => ({ id, label }));
export const PLAIN_CODE = "text";

/** ```` ```python title="x" ```` names its language in the first word. */
const languageName = (language: string | null | undefined) => (language ?? "").trim().toLowerCase().split(/[\s{,]/)[0];

/** The menu entry for a fence name ("py" is Python), or null when it isn't one we color. */
export const codeLanguage = (language: string | null | undefined) => BY_NAME.get(languageName(language)) ?? null;

export function codeLanguageLabel(language: string | null | undefined): string {
  const name = languageName(language);
  if (name === "lc3" || name === "lc-3") return "LC-3";
  return BY_NAME.get(name)?.label ?? (name && name !== PLAIN_CODE ? name.charAt(0).toUpperCase() + name.slice(1) : "");
}

/** Tell-tale lines per language, with how much each one says. Plain text and output should score nothing. */
const SIGNS: [string, RegExp, number][] = [
  ["python", /^[ \t]*(?:async )?def \w+\s*\(.*(?:\)\s*(?:->.*)?:)?[ \t]*$/m, 3],
  ["python", /^[ \t]*class \w+(?:\([\w., ]*\))?:/m, 3],
  ["python", /^[ \t]*(?:if|elif|for|while|with|try|except|else)\b[^{;\n]*:[ \t]*(?:#.*)?$/m, 2],
  ["python", /^[ \t]*(?:from [\w.]+ import |import \w+(?:\.\w+)*(?: as \w+)?[ \t]*$)/m, 2],
  ["python", /\bself\.\w|\bprint\(|\bNone\b|\belif\b|\blen\(\w|"""/, 1],
  ["typescript", /^[ \t]*(?:export )?(?:interface \w+[^{\n]*\{|type \w+(?:<[^>]*>)? =)/m, 4],
  ["typescript", /\b(?:const|let|var) \w+: ?\w|\(\w+\??: ?(?:string|number|boolean|any|unknown)\b/, 4],
  ["javascript", /\b(?:const|let|var) (?:\w+|\{[^}\n]*\}|\[[^\]\n]*\]) ?=/, 2],
  ["javascript", /=> ?[\w({[]|\bconsole\.log\(|===|\bfunction\b ?\w*\(|\brequire\(['"]/, 2],
  ["javascript", /^[ \t]*(?:import .+ from ['"]|export (?:default|const|function|class) )/m, 3],
  ["java", /\bpublic (?:static |final |abstract )*(?:class|interface|void|int|String|boolean)\b|\bSystem\.out\./, 4],
  ["java", /\bnew (?:ArrayList|HashMap|HashSet|Scanner|StringBuilder|LinkedList)\b|\bimport java\./, 4],
  ["cpp", /\bstd::|\bcout\b|#include <(?:iostream|vector|string|map|algorithm|bits\/stdc\+\+\.h)>|\bvector</, 5],
  ["c", /^[ \t]*#[ \t]*(?:include|define|ifndef|ifdef)\b/m, 4],
  ["c", /\b(?:printf|malloc|scanf)\(|\bint main\(|^[ \t]*(?:int|char|void|double|float|struct \w+)\*? \*?\w+(?:\(|\[| ?=|;)/m, 2],
  ["csharp", /\busing System\b|\bConsole\.Write/, 5],
  ["go", /^package \w+|\bfunc (?:\(\w+ \*?\w+\) )?\w+\(|\bfmt\.\w|\w ?:= /m, 3],
  ["rust", /\bfn \w+(?:<[^>]*>)?\(|\blet mut \w|\bprintln!\(|\bimpl(?:<[^>]*>)? \w/, 4],
  ["swift", /\bfunc \w+\([^)]*\) ?(?:->|\{)|\bguard let\b|\bif let\b|^import (?:SwiftUI|UIKit|Foundation)/m, 3],
  ["php", /<\?php|^[ \t]*\$\w+ ?= .*;/m, 4],
  ["ruby", /^[ \t]*def \w+[^:\n]*\n[\s\S]*^[ \t]*end\b|\bputs /m, 3],
  ["html", /^\s*<(?:!DOCTYPE|html|div|span|head|body|svg|p|a|ul|section|button|\?xml)\b[^\n]*>/im, 5],
  ["css", /^[ \t]*[.#@:]?[\w-][\w-:.#>* ,()]*\{[^{}]*[\w-]+ ?: ?[^;{}]+;/m, 3],
  ["sql", /^\s*(?:SELECT\s[\s\S]+\sFROM|INSERT INTO|CREATE (?:TABLE|INDEX|VIEW)|UPDATE \w+ SET|DELETE FROM|ALTER TABLE)\b/im, 5],
  ["bash", /^#!.*\b(?:ba|z)?sh\b/, 6],
  ["bash", /^[ \t]*(?:\$ )?(?:sudo|npm|npx|git|cd|curl|brew|pip3?|docker|mkdir|echo|chmod|export \w+=) ?\S/m, 3],
  ["asm", /^[ \t]*(?:\w+[ \t]+)?(?:\.ORIG|\.FILL|\.BLKW|\.STRINGZ)\b|\b(?:LDR|STR|BR[nzp]*|JSR|TRAP|LEA)[ \t]+\w/m, 4],
];

/** Best guess for a block with no language set. Null when it doesn't look like code. */
export function detectCodeLanguage(code: string): string | null {
  const text = code.slice(0, 4000);
  if (text.trim().length < 6) return null;
  if (/^\s*[[{]/.test(text) && /[\]}]\s*$/.test(code)) {
    try { JSON.parse(code); return "json"; } catch { /* Not JSON; keep looking. */ }
  }
  const scores = new Map<string, number>();
  for (const [language, sign, points] of SIGNS) if (sign.test(text)) scores.set(language, (scores.get(language) ?? 0) + points);
  let best: string | null = null;
  let top = 1;
  for (const [language, score] of scores) if (score > top) { best = language; top = score; }
  // TypeScript is JavaScript plus annotations, and C++ is C plus std; their shared signs count for both.
  if (best === "javascript" && scores.has("typescript")) return "typescript";
  if (best === "c" && scores.has("cpp")) return "cpp";
  return best;
}

const compiled = new Map<string, { pattern: RegExp; keyword: Set<string>; control: Set<string>; type: Set<string> }>();
function compile(family: keyof typeof GRAMMARS) {
  const cached = compiled.get(family);
  if (cached) return cached;
  const g: Grammar = GRAMMARS[family];
  const words = (list = "") => new Set(list.split(" ").filter(Boolean).map(w => (g.ignoreCase ? w.toUpperCase() : w)));
  const none = "(?!)";
  const entry = {
    // A regex literal can only start where a value can, so "a / b" stays a division.
    pattern: new RegExp([
      g.comment ?? none, g.string ?? none, g.meta ?? none,
      g.regex ? "(?<=(?:^|[=(,:;!&|?{}[\\n]|return)[ \\t]*)\\/(?![/*])(?:\\\\.|\\[(?:\\\\.|[^\\]\\\\\\n])*\\]|[^/\\\\\\n[])+\\/[a-z]*" : none,
      g.number ?? NUMBER, g.word ?? "[A-Za-z_]\\w*", "[()[\\]{}]",
    ].map(part => `(${part})`).join("|"), "gm"),
    keyword: words(g.keyword), control: words(g.control), type: words(g.type),
  };
  compiled.set(family, entry);
  return entry;
}

function tokenizeWords(code: string, family: keyof typeof GRAMMARS): CodeToken[] {
  const g: Grammar = GRAMMARS[family];
  const { pattern, keyword, control, type } = compile(family);
  const out: CodeToken[] = [];
  let last = 0;
  let depth = 0;
  let previous = "";
  for (const m of code.matchAll(pattern)) {
    const at = m.index;
    const [text, comment, string, meta, regex, number, word] = m;
    if (at > last) out.push({ kind: "plain", text: code.slice(last, at) });
    last = at + text.length;
    let kind: CodeTokenKind = "plain";
    if (comment !== undefined) kind = "comment";
    else if (string !== undefined) kind = "string";
    else if (meta !== undefined) kind = "meta";
    else if (regex !== undefined) kind = "regex";
    else if (number !== undefined) kind = "number";
    else if (word !== undefined) {
      const key = g.ignoreCase ? word.toUpperCase() : word;
      const member = code[at - 1] === "." && family !== "asm";
      const call = /^\s*\(/.test(code.slice(last, last + 4));
      if (family === "asm" && /^R[0-7]$/i.test(word)) kind = "register";
      else if (!member && control.has(key)) kind = "control";
      else if (!member && keyword.has(key)) kind = "keyword";
      else if (!member && type.has(key) && !(call && family === "sql")) kind = "type";
      else if (/^(?:class|interface|struct|enum|trait|extends|implements|impl|new|protocol|namespace)$/.test(previous)) kind = "type";
      else if (/^(?:def|function|func|fn|fun)$/.test(previous) || call) kind = /^[A-Z][a-z]/.test(word) && !member && !/^(?:def|function|func|fn|fun)$/.test(previous) ? "type" : "function";
      else if (/^[A-Z][A-Z0-9_]+$/.test(word)) kind = family === "asm" || family === "sql" ? "variable" : "constant";
      else if (/^[A-Z]/.test(word) && !member) kind = "type";
      else kind = "variable";
      previous = word;
    } else if ("([{".includes(text)) kind = (["b0", "b1", "b2"] as const)[depth++ % 3];
    else kind = (["b0", "b1", "b2"] as const)[(depth = Math.max(0, depth - 1)) % 3];
    if (word === undefined) previous = "";
    out.push({ kind, text });
  }
  if (last < code.length) out.push({ kind: "plain", text: code.slice(last) });
  return out;
}

/** Runs one pattern whose capture groups each stand for a kind of token. */
function tokenizeGroups(code: string, pattern: RegExp, kinds: CodeTokenKind[]): CodeToken[] {
  const out: CodeToken[] = [];
  let last = 0;
  for (const m of code.matchAll(pattern)) {
    if (m.index > last) out.push({ kind: "plain", text: code.slice(last, m.index) });
    out.push({ kind: kinds[m.slice(1).findIndex(group => group !== undefined)] ?? "plain", text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push({ kind: "plain", text: code.slice(last) });
  return out;
}

function tokenizeHtml(code: string): CodeToken[] {
  const out: CodeToken[] = [];
  let last = 0;
  // Whole tags first, so words between them stay plain; <script> and <style> get their own language.
  for (const m of code.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z!?][^\s>/]*(?:"[^"]*"|'[^']*'|[^>"'])*>?/g)) {
    if (m.index < last) continue;
    if (m.index > last) out.push({ kind: "plain", text: code.slice(last, m.index) });
    last = m.index + m[0].length;
    if (m[0].startsWith("<!--")) { out.push({ kind: "comment", text: m[0] }); continue; }
    out.push(...tokenizeGroups(m[0], /((?<=^<\/?)[^\s>/]+)|("[^"]*"|'[^']*')|([A-Za-z_:@#][\w:.@-]*)/g, ["tag", "string", "attr"]));
    const inner = /^<(script|style)\b/i.exec(m[0]);
    if (!inner || m[0].endsWith("/>")) continue;
    const end = code.slice(last).search(new RegExp(`</${inner[1]}`, "i"));
    const body = end < 0 ? code.slice(last) : code.slice(last, last + end);
    if (body) out.push(...tokenizeCode(body, inner[1].toLowerCase() === "style" ? "css" : "js"));
    last += body.length;
  }
  if (last < code.length) out.push({ kind: "plain", text: code.slice(last) });
  return out;
}

/** Splits code into colored pieces. Joining every piece's text gives back exactly the code. */
export function tokenizeCode(code: string, language?: string | null): CodeToken[] {
  const family = codeLanguage(language)?.family;
  if (!code) return [];
  switch (family) {
    case undefined: return [{ kind: "plain", text: code }];
    case "html": return tokenizeHtml(code);
    case "json": return tokenizeGroups(code, /("(?:\\.|[^"\\\n])*"(?=\s*:))|("(?:\\.|[^"\\\n])*"?)|(-?\b\d[\d.eE+-]*\b)|(\b(?:true|false|null)\b)|(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g,
      ["variable", "string", "number", "keyword", "comment"]);
    case "yaml": return tokenizeGroups(code, /((?<=^|\s)#[^\n]*)|("(?:\\.|[^"\\\n])*"|'[^'\n]*')|((?<=^[ \t]*(?:- )?)[\w.$/-]+(?=[ \t]*(?::(?:\s|$)|=)))|(^[ \t]*\[{1,2}[^\]\n]+\]{1,2}(?=[ \t]*$))|(\b(?:true|false|null|yes|no)\b)|(\b\d[\d.]*\b)/gm,
      ["comment", "string", "variable", "type", "keyword", "number"]);
    case "css": return tokenizeGroups(code, /(\/\*[\s\S]*?(?:\*\/|(?![\s\S]))|(?<=^|\s)\/\/[^\n]*)|("[^"\n]*"?|'[^'\n]*'?)|(@[\w-]+)|(--[\w-]+|[\w-]+(?=[ \t]*:[^;{}]*(?:;|\}|$)))|(#[0-9a-fA-F]{3,8}\b(?![^{};]*\{)|-?\b\d[\d.]*(?:[a-z]+\b|%)?)|([\w-]+(?=\())|([.#&]?[A-Za-z][\w-]*(?=[^{};]*\{)|\*(?=[^{};]*\{))/gm,
      ["comment", "string", "control", "variable", "number", "function", "tag"]);
    default: return tokenizeWords(code, family);
  }
}
