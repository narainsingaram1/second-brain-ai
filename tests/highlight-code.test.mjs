import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
after(() => server.close());
const { tokenizeCode, detectCodeLanguage, codeLanguage, codeLanguageLabel, CODE_LANGUAGES } = await server.ssrLoadModule("/src/utils/highlightCode.ts");

const PYTHON = `class Solution(object):
    def groupAnagrams(self, strs):
        """
        :type strs: List[str]
        """
        a_dict = {}
        for s in strs:
            sorted_s = "".join(sorted(s))
            if sorted_s not in a_dict:
                a_dict[sorted_s] = [s]
        # or use: list(a_dict.values())
        return res`;
const SAMPLES = {
  python: PYTHON,
  javascript: "const a = `x ${1}`; // hi\nconst r = /a[/]b/gi;\nconsole.log(a / 2 / 3);",
  typescript: "interface A { x: number }\nconst f = (a: string) => a;",
  java: "public class Main {\n  public static void main(String[] args) { System.out.println(1); }\n}",
  c: "#include <stdio.h>\nint main(void) { printf(\"hi\\n\"); return 0; }",
  cpp: "#include <vector>\nstd::vector<int> v;\nint main() { std::cout << 1; }",
  go: "package main\nfunc main() { x := 1; fmt.Println(x) }",
  rust: "fn main() { let mut x = 1; println!(\"{}\", x); }",
  html: "<div class=\"a\">if for <b>x</b></div>\n<script>const a = 1;</script>",
  css: ".a:hover { color: #fff; margin: 0 4px; }",
  sql: "SELECT id FROM users WHERE name = 'x';",
  bash: "#!/bin/bash\nnpm install # deps\necho \"$HOME\"",
  json: "{\"a\": [1, true, null, \"b\"]}",
  asm: ".ORIG x3000\nLDR R1, R2, #0 ; load\n.END",
};
const kindOf = (code, language, text) => tokenizeCode(code, language).find(t => t.text === text)?.kind;

test("coloring never changes the code itself, even half typed", () => {
  for (const code of Object.values(SAMPLES)) {
    for (const { id } of CODE_LANGUAGES) {
      for (let cut = 0; cut <= code.length; cut += 7) assert.equal(tokenizeCode(code.slice(0, cut), id).map(t => t.text).join(""), code.slice(0, cut), id);
    }
  }
  assert.equal(tokenizeCode("a\n\n  b", "nonsense").map(t => t.text).join(""), "a\n\n  b");
});

test("Python reads like it does in VS Code", () => {
  const kind = text => kindOf(PYTHON, "python", text);
  assert.equal(kind("class"), "keyword");
  assert.equal(kind("Solution"), "type");
  assert.equal(kind("groupAnagrams"), "function");
  assert.equal(kind("for"), "control");
  assert.equal(kind("sorted"), "function");
  assert.equal(kind("a_dict"), "variable");
  assert.equal(kind("# or use: list(a_dict.values())"), "comment");
  assert.ok(tokenizeCode(PYTHON, "python").some(t => t.kind === "string" && t.text.includes(":type strs")));
});

test("division is not mistaken for a regex, and page text is not mistaken for code", () => {
  assert.equal(kindOf(SAMPLES.javascript, "js", "/a[/]b/gi"), "regex");
  assert.equal(tokenizeCode("a / 2 / 3", "js").some(t => t.kind === "regex"), false);
  assert.equal(tokenizeCode(SAMPLES.html, "html").some(t => t.text === "if" || t.text === "for"), false);
  assert.equal(kindOf(SAMPLES.html, "html", "const"), "keyword");
});

test("blocks without a language are recognized, and plain text is left alone", () => {
  for (const [language, code] of Object.entries(SAMPLES)) assert.equal(detectCodeLanguage(code), language, language);
  for (const text of ["", "Buy milk and eggs for the week", "Total: 14\nDone in 3 days", "a -> b -> c\n|    |\nv    v", "if you want this, ask for it\nwhile it lasts"]) assert.equal(detectCodeLanguage(text), null, text);
});

test("other names for a language find the same colors", () => {
  assert.equal(codeLanguage("py").id, "python");
  assert.equal(codeLanguage("Python title=\"x\"").id, "python");
  assert.equal(codeLanguage("mermaid"), null);
  assert.equal(codeLanguageLabel("lc3"), "LC-3");
  assert.equal(codeLanguageLabel("text"), "");
});

test("a large block is colored quickly", () => {
  const big = PYTHON.repeat(80);
  const start = performance.now();
  tokenizeCode(big, "python");
  detectCodeLanguage(big);
  assert.ok(performance.now() - start < 200);
});
