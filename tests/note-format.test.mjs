import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { MarkdownManager } from "@tiptap/markdown";

const server = await createServer({ cacheDir: "/private/tmp/synapse-note-format-tests", configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" });
after(() => server.close());
const { noteExtensions } = await server.ssrLoadModule("/src/components/noteExtensions.ts");
const { separateColors } = await server.ssrLoadModule("/src/components/noteFormats.ts");
const { stripNoteFormatting, normalizeLinkUrl, HIGHLIGHT_COLORS, TEXT_COLORS } = await server.ssrLoadModule("/src/utils/noteFormat.ts");
const manager = new MarkdownManager({ extensions: noteExtensions() });
const write = json => manager.serialize(separateColors(json));
const roundTrip = md => write(manager.parse(md));
const text = (value, ...marks) => ({ type: "text", text: value, marks: marks.map(([type, attrs]) => ({ type, ...(attrs ? { attrs } : {}) })) });
const doc = (...content) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const runs = json => json.content[0].content.map(n => [n.text, (n.marks || []).map(m => m.attrs?.color ? `${m.type}:${m.attrs.color}` : m.type).sort().join("+")]);

test("every highlight and text color, underline, scripts and hidden text survive saving", () => {
  for (const color of HIGHLIGHT_COLORS.filter(c => c !== "yellow")) assert.equal(roundTrip(`a <mark data-color="${color}">b</mark> c`), `a <mark data-color="${color}">b</mark> c`);
  for (const color of TEXT_COLORS) assert.equal(roundTrip(`a <span data-color="${color}">b</span> c`), `a <span data-color="${color}">b</span> c`);
  for (const md of ["==plain== yellow", "<u>under</u>", "H<sub>2</sub>O and x<sup>2</sup>", "Answer: <span data-hide>42</span>", "<u>one **two** three</u>", "`<u>code</u>`"]) assert.equal(roundTrip(md), md);
  assert.deepEqual(runs(manager.parse('<mark data-color="nope">x</mark>')), [["x", "highlight"]]);
});

test("colors that touch stay separate, and highlights may contain =", () => {
  const touching = doc(text("pink", ["highlight", { color: "pink" }]), text("blue", ["highlight", { color: "blue" }]), text("red", ["textColor", { color: "red" }]), text("green", ["textColor", { color: "green" }]));
  assert.deepEqual(runs(manager.parse(write(touching))), [["pink", "highlight:pink"], ["blue", "highlight:blue"], ["red", "textColor:red"], ["green", "textColor:green"]]);
  assert.deepEqual(runs(manager.parse(write(doc(text("x=1", ["highlight"]))))), [["x=1", "highlight"]]);
  const nested = '<span data-color="red">a <span data-hide>b</span> c</span> d';
  assert.deepEqual(runs(manager.parse(roundTrip(nested))), [["a ", "textColor:red"], ["b", "hiddenText+textColor:red"], [" c", "textColor:red"], [" d", ""]]);
});

test("callouts keep their kind, title, fold and contents, and plain quotes stay quotes", () => {
  const md = "Before\n\n> [!tip] Remember **this**\n> First line\n>\n> - one\n> - two\n\nAfter";
  const parsed = manager.parse(md);
  assert.deepEqual(parsed.content.map(n => n.type), ["paragraph", "callout", "paragraph"]);
  assert.deepEqual(parsed.content[1].attrs, { kind: "tip", title: "Remember **this**", folded: false });
  assert.deepEqual(parsed.content[1].content.map(n => n.type), ["paragraph", "bulletList"]);
  assert.equal(roundTrip(md), md);
  assert.equal(roundTrip("> [!toggle]- Answer\n> 42"), "> [!toggle]- Answer\n> 42");
  assert.equal(roundTrip("> [!bug] Odd kind\n> body"), "> [!bug] Odd kind\n> body");
  assert.equal(manager.parse(roundTrip("> [!note]")).content[0].content[0].type, "paragraph");
  assert.equal(roundTrip("> [!note]\n> outer\n>\n> > [!warning] inner\n> > deep"), "> [!note]\n> outer\n>\n> > [!warning] inner\n> > deep");
  assert.equal(manager.parse("> just a quote").content[0].type, "blockquote");
});

test("previews drop formatting markers and links accept what people type", () => {
  assert.equal(stripNoteFormatting('> [!tip]- Title\n> a <mark data-color="pink">b</mark> ==c== <u>d</u> x == y'), "> Title\n> a b c d x == y");
  assert.equal(normalizeLinkUrl("example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(normalizeLinkUrl("me@site.com"), "mailto:me@site.com");
  assert.equal(normalizeLinkUrl("http://x.y"), "http://x.y");
  for (const bad of ["javascript:alert(1)", "hello", "", "a b.com"]) assert.equal(normalizeLinkUrl(bad), null);
});

test("every note shortcut is unique, and the / menu finds blocks by name or meaning", async () => {
  const { NOTE_ACTIONS, findInsertActions, slashQuery } = await server.ssrLoadModule("/src/components/noteActions.ts");
  const { keyCaps } = await server.ssrLoadModule("/src/components/noteKeys.tsx");
  const keys = NOTE_ACTIONS.filter(a => a.keys).map(a => a.keys);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(new Set(NOTE_ACTIONS.map(a => a.id)).size, NOTE_ACTIONS.length);
  assert.equal(findInsertActions("todo")[0].id, "task");
  assert.equal(findInsertActions("head")[0].id, "h1");
  assert.equal(findInsertActions("collapse")[0].id, "callout-toggle");
  assert.equal(findInsertActions("zzz").length, 0);
  assert.equal(slashQuery("hello /tab"), "tab");
  assert.equal(slashQuery("/"), "");
  for (const text of ["and/or", "yes / no", "https://a.b", "1/2"]) assert.equal(slashQuery(text), null, text);
  assert.deepEqual(keyCaps("Mod-Shift-h", true), ["⌘", "⇧", "H"]);
  assert.deepEqual(keyCaps("Mod-Shift-h", false), ["Ctrl", "Shift", "H"]);
});

test("templates keep their sections, lists and callouts when saved", async () => {
  const { TEMPLATES } = await server.ssrLoadModule("/src/components/noteActions.ts");
  for (const blocks of Object.values(TEMPLATES)) {
    const saved = manager.parse(write({ type: "doc", content: blocks }));
    const kinds = content => content.map(n => n.type).filter(t => t !== "paragraph");
    assert.deepEqual(kinds(saved.content), kinds(blocks), write({ type: "doc", content: blocks }));
  }
});

test("empty bullets, numbers and checkboxes are still empty list items after saving", () => {
  const item = (type, ...content) => ({ type, ...(type === "taskItem" ? { attrs: { checked: false } } : {}), content: content.length ? content : [{ type: "paragraph" }] });
  const para = value => ({ type: "paragraph", content: [{ type: "text", text: value }] });
  const shape = n => [n.type, n.text?.trim() || "", (n.content || []).map(shape)];
  for (const [list, kind] of [["bulletList", "listItem"], ["orderedList", "listItem"], ["taskList", "taskItem"]]) {
    for (const items of [[item(kind)], [item(kind, para("a")), item(kind)], [item(kind), item(kind, para("b"))], [item(kind, para("a"), { type: list, content: [item(kind)] })]]) {
      const json = { type: "doc", content: [{ type: list, content: items }] };
      const md = write(json);
      const back = manager.parse(md);
      assert.deepEqual(shape(back.content[0]), shape(json.content[0]), JSON.stringify(md));
      assert.equal(write(back), md);
    }
  }
});

test("code blocks keep their language and exact text when a note is saved", () => {
  const code = 'def f(x):\n    # hi\n    return "a"  ';
  for (const language of ["", "python", "py", "lc3", "text"]) {
    const md = "```" + language + "\n" + code + "\n```";
    assert.equal(manager.parse(md).content[0].attrs.language, language || null);
    assert.equal(roundTrip(md), md);
  }
});
