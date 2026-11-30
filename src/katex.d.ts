declare module "katex" {
  export interface KatexOptions {
    displayMode?: boolean;
    throwOnError?: boolean;
    strict?: boolean | "ignore" | "warn" | "error";
    output?: "html" | "mathml" | "htmlAndMathml";
    trust?: boolean;
    macros?: Record<string, string>;
  }

  const katex: {
    renderToString: (tex: string, options?: KatexOptions) => string;
  };

  export default katex;
}

declare module "katex/dist/katex.min.css" {}
