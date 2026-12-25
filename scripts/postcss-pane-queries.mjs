import path from "node:path";

/**
 * Makes every page fit a split-screen pane the way it fits a window.
 *
 * `@media (max-width: …)` measures the window, so in split screen a 500px pane still got the wide layout. Each width
 * query in src/ is repeated here as a `@container pane` query, right after the original so it wins in the same places.
 * `min-width` rules are also switched off inside panes, where only the pane's own width counts.
 *
 * Phone rules (767px / 768px) are left out: they carry touch sizes and the tab bar's room. Put a `pane` comment first
 * in such a rule when its layout suits a narrow pane too.
 */
const PHONE = new Set([767, 768]);
const IN_PANE = ":not(:where(.split-pane-body *))";

/** Above phone size the window also holds the sidebar, so its page area is about 220px narrower than the window. */
export const paneWidth = width => (width <= 767 ? width : Math.max(767, width - 220));

/** Selector with `extra` added to the element it matches, before any ::pseudo-element. */
export const withGuard = (selector, extra) => {
  const at = selector.search(/::[\w-]+(?:\([^)]*\))?(?::[\w-]+)*$/);
  return at < 0 ? selector + extra : selector.slice(0, at) + extra + selector.slice(at);
};

const plugin = () => ({
  postcssPlugin: "pane-queries",
  // Runs on the finished stylesheet, so Tailwind's sm:/md: classes are included.
  OnceExit(root, { AtRule }) {
    const file = root.source?.input.file ?? "";
    if (file.includes("node_modules") || path.basename(file) === "split-screen.css") return;
    const queries = [];
    root.walkAtRules("media", rule => {
      if (/^(?:\(m(?:ax|in)-width: ?\d+px\))(?: and \(m(?:ax|in)-width: ?\d+px\))*$/.test(rule.params.trim())) queries.push(rule);
    });
    for (const rule of queries) {
      const widths = [...rule.params.matchAll(/(max|min)-width: ?(\d+)px/g)].map(([, side, px]) => ({ side, px: Number(px) }));
      const optedIn = rule.first?.type === "comment" && rule.first.text.trim() === "pane";
      if (widths.length === 1 && PHONE.has(widths[0].px) && !optedIn && !/^\.[\w\\-]*md\\:/.test(rule.first?.selector ?? "")) continue;
      const params = widths.map(({ side, px }) => `(${side}-width: ${paneWidth(px)}px)`).join(" and ");
      const pane = new AtRule({ name: "container", params: `pane ${params}`, source: rule.source });
      for (const node of rule.nodes) pane.append(node.clone());
      rule.after(pane);
      if (widths.some(w => w.side === "min")) rule.walkRules(r => { r.selectors = r.selectors.map(s => withGuard(s, IN_PANE)); });
    }
  },
});
plugin.postcss = true;
export default plugin;
