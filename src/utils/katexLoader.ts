export type KatexRenderer = {
  renderToString: (
    tex: string,
    options?: {
      displayMode?: boolean;
      throwOnError?: boolean;
      strict?: boolean | "ignore" | "warn" | "error";
      output?: "html" | "mathml" | "htmlAndMathml";
      trust?: boolean;
    },
  ) => string;
};

let cachedKatex: KatexRenderer | null = null;
let loadPromise: Promise<KatexRenderer> | null = null;

/** Returns the already-loaded KaTeX renderer synchronously after first load, or `null` before first use. */
export function getCachedKatex(): KatexRenderer | null {
  return cachedKatex;
}

/** Lazy-loads KaTeX and its stylesheet on first equation render so startup bundles stay unaffected. */
export function loadKatex(): Promise<KatexRenderer> {
  if (cachedKatex) return Promise.resolve(cachedKatex);
  if (!loadPromise) {
    loadPromise = Promise.all([
      import("katex"),
      import("katex/dist/katex.min.css"),
    ])
      .then(([mod]) => {
        cachedKatex = mod.default;
        return cachedKatex;
      })
      .catch(err => {
        loadPromise = null;
        throw err;
      });
  }
  return loadPromise;
}

/** Safely renders LaTeX with KaTeX without throwing on incomplete/malformed expressions (e.g. during streaming). */
export function renderKatexHtml(katex: KatexRenderer, latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      output: "htmlAndMathml",
    });
  } catch {
    return "";
  }
}
