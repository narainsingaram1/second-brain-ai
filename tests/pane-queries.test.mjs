import assert from "node:assert/strict";
import test from "node:test";
import postcss from "postcss";
import paneQueries, { paneWidth, withGuard } from "../scripts/postcss-pane-queries.mjs";

const run = css => postcss([paneQueries()]).process(css, { from: "/app/src/x.css" }).css.replace(/\s+/g, " ");

test("a window width rule also applies to a split pane of the matching width", () => {
  const css = run("@media (max-width: 960px) { .a { color: red; } } .b { color: blue; }");
  assert.match(css, /@media \(max-width: 960px\) \{ \.a \{ color: red; \} \} @container pane \(max-width: 767px\) \{ \.a \{ color: red; \} \} \.b/);
  assert.match(run("@media (max-width: 560px) { .a { color: red; } }"), /@container pane \(max-width: 560px\)/);
});

test("wide-window rules stop applying inside a pane that isn't wide", () => {
  const css = run("@media (min-width: 961px) { .a, .b::before { color: red; } }");
  assert.ok(css.includes(".a:not(:where(.split-pane-body *)), .b:not(:where(.split-pane-body *))::before"));
  assert.ok(css.includes("@container pane (min-width: 767px) { .a, .b::before { color: red; } }"));
});

test("phone rules stay on phones unless marked, and other queries are left alone", () => {
  assert.ok(!run("@media (max-width: 767px) { .a { color: red; } }").includes("@container"));
  assert.ok(run("@media (max-width: 767px) { /* pane */ .a { color: red; } }").includes("@container pane (max-width: 767px)"));
  assert.ok(!run("@media (hover: hover) { .a { color: red; } } @media print { .a { color: red; } }").includes("@container"));
});

test("pane widths never change order, so narrower rules still come last", () => {
  let previous = 0;
  for (let width = 300; width < 1600; width += 10) { assert.ok(paneWidth(width) >= previous); previous = paneWidth(width); }
  assert.equal(withGuard(".a:hover::after", ".x"), ".a:hover.x::after");
});
