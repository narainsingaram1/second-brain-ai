import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, HeadingLevel, ImageRun, LevelFormat, Math as WordMath, MathFraction, MathRadical, MathRun, MathSubScript, MathSubSuperScript,
  MathSuperScript, Packer, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType, type MathComponent, type ParagraphChild,
} from "docx";
import type { StudioFile } from "../types";
import { parseDocument, runText, type DocBlock, type DocRun } from "../utils/docBlocks";
import { chartPicture, diagramPicture, storedPicture, type Picture } from "./exportShared";

/** A Word document from a file's Markdown: real headings, lists, tables, links, equations and pictures, all editable. */
const FONT = "Calibri", MONO = "Consolas", INK = "1F1F1F", MUTED = "666666", LINE = "D4D4D4", LINK = "1C5BD9";
const TEXT_WIDTH = 9360; // Letter page less one-inch margins, in twentieths of a point.

const SYMBOLS: Record<string, string> = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼", propto: "∝",
  infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", iint: "∬", oint: "∮", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", cup: "∪", cap: "∩", emptyset: "∅", forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", implies: "⇒", iff: "⇔", Leftrightarrow: "⇔", mapsto: "↦",
  ldots: "…", cdots: "⋯", dots: "…", quad: "  ", qquad: "    ", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", circ: "∘", degree: "°", prime: "′", ell: "ℓ", hbar: "ℏ", angle: "∠", perp: "⊥", parallel: "∥", oplus: "⊕", otimes: "⊗", setminus: "∖", ll: "≪", gg: "≫", cong: "≅", wedge: "∧", vee: "∨", therefore: "∴", vdots: "⋮", bullet: "•", lt: "<", gt: ">", ast: "∗", star: "⋆", mid: "|", vert: "|", "{": "{", "}": "}", "%": "%", "$": "$", "&": "&", "#": "#", _: "_", ",": " ", ";": " ", ":": " ", "!": "", " ": " " };
const ACCENTS: Record<string, string> = { hat: "\u0302", bar: "\u0304", overline: "\u0304", vec: "\u20d7", dot: "\u0307", ddot: "\u0308", tilde: "\u0303" };
const WORDS = /^(?:sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|exp|lim|max|min|sup|inf|det|gcd|deg|dim|ker|Pr|arg|mod)$/;
/** LaTeX as a Word equation. Throws on anything it can't build faithfully (matrices, alignment), so the source is shown instead. */
function equation(latex: string): MathComponent[] {
  let i = 0;
  const group = (): MathComponent[] => {
    while (latex[i] === " ") i++;
    if (latex[i] === "{") { i++; const inner = sequence("}"); i++; return inner; }
    return atom();
  };
  const word = () => { const m = /^\\([a-zA-Z]+|.)/.exec(latex.slice(i)); if (!m) throw new Error("Unfinished command"); i += m[0].length; return m[1]; };
  const plainGroup = () => { while (latex[i] === " ") i++; if (latex[i] !== "{") return latex[i++] || ""; let depth = 0; const from = ++i; for (; i < latex.length; i++) { if (latex[i] === "{") depth++; else if (latex[i] === "}" && !depth--) break; } return latex.slice(from, i++); };
  function atom(): MathComponent[] {
    const c = latex[i];
    if (c === undefined) return [];
    if (c === "\\") {
      const name = word();
      if (name === "frac" || name === "dfrac" || name === "tfrac") return [new MathFraction({ numerator: group(), denominator: group() })];
      if (name === "sqrt") { let degree: MathComponent[] | undefined; if (latex[i] === "[") { i++; degree = sequence("]"); i++; } return [new MathRadical({ children: group(), ...(degree ? { degree } : {}) })]; }
      if (name === "text" || name === "mathrm" || name === "operatorname" || name === "textbf" || name === "mathbf" || name === "mathbb" || name === "mathcal" || name === "textit" || name === "mathit") return [new MathRun(plainGroup())];
      if (name === "left" || name === "right" || name === "big" || name === "Big" || name === "bigg" || name === "displaystyle" || name === "limits") { if (latex[i] === ".") i++; return []; }
      if (name === "bmod") return [new MathRun("\u2005mod\u2005")];
      if (name === "pmod") return [new MathRun("\u2003(mod\u2005"), ...group(), new MathRun(")")];
      if (name === "binom") return [new MathRun("C("), ...group(), new MathRun(", "), ...group(), new MathRun(")")];
      // An accent sits on one letter; over anything longer it has no plain form.
      if (Object.hasOwn(ACCENTS, name)) { const over = plainGroup(); if (over.length !== 1) throw new Error("Accent over a group"); return [new MathRun(over + ACCENTS[name])]; }
      if (WORDS.test(name)) return [new MathRun(`${name}\u2009`)];
      if (Object.hasOwn(SYMBOLS, name)) return SYMBOLS[name] ? [new MathRun(SYMBOLS[name])] : [];
      throw new Error(`No Word form for \\${name}`);
    }
    if (c === "{") return group();
    if (c === "&") throw new Error("Aligned equations are kept as text");
    i++;
    return c === "'" ? [new MathRun("′")] : /\s/.test(c) ? [] : [new MathRun(c === "-" ? "−" : c)];
  }
  function sequence(end?: string): MathComponent[] {
    const out: MathComponent[] = [];
    while (i < latex.length && latex[i] !== end) {
      const base = atom();
      while (latex[i] === " ") i++;
      let sub: MathComponent[] | undefined, sup: MathComponent[] | undefined;
      while (latex[i] === "_" || latex[i] === "^") { const kind = latex[i++]; if (kind === "_") sub = group(); else sup = group(); while (latex[i] === " ") i++; }
      const last = base.length ? base : [new MathRun("")];
      if (sub && sup) out.push(new MathSubSuperScript({ children: last, subScript: sub, superScript: sup }));
      else if (sub) out.push(new MathSubScript({ children: last, subScript: sub }));
      else if (sup) out.push(new MathSuperScript({ children: last, superScript: sup }));
      else out.push(...base);
    }
    if (end && latex[i] !== end) throw new Error("Unbalanced braces");
    return out;
  }
  return sequence();
}
function mathChild(latex: string): ParagraphChild {
  try { return new WordMath({ children: equation(latex) }); } catch { return new TextRun({ text: latex, font: "Cambria Math", italics: true }); }
}
function inline(runs: DocRun[], style: { bold?: boolean; color?: string; size?: number } = {}): ParagraphChild[] {
  return runs.flatMap((r): ParagraphChild[] => {
    if ("math" in r) return [mathChild(r.math)];
    const options = { ...style, bold: r.bold || style.bold, italics: r.italic, strike: r.strike, ...(r.code ? { font: MONO, size: 20 } : {}) };
    const parts = r.text.split("\n").map((text, k) => new TextRun({ ...options, text, ...(k ? { break: 1 } : {}), ...(r.href ? { color: LINK, underline: {} } : {}) }));
    return r.href ? [new ExternalHyperlink({ link: r.href, children: parts })] : parts;
  });
}
const picture = (p: Picture, alt: string) => {
  const width = Math.min(p.width, 600), scale = width / p.width;
  return new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 160, after: 200 }, children: [new ImageRun({ data: p.bytes, type: p.type, transformation: { width: Math.round(width), height: Math.round(p.height * scale) }, altText: { title: alt || "Picture", description: alt || "Picture", name: alt || "Picture" } })] });
};
const HEADINGS = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3, 4: HeadingLevel.HEADING_4 } as const;
const edge = { style: BorderStyle.SINGLE, size: 4, color: LINE }, none = { style: BorderStyle.NONE, size: 0, color: "auto" };

async function blocksToWord(blocks: DocBlock[], lists: { count: number }, quote = false): Promise<Array<Paragraph | Table>> {
  const out: Array<Paragraph | Table> = [], indent = quote ? { left: 360 } : undefined;
  const border = quote ? { left: { style: BorderStyle.SINGLE, size: 18, color: LINE, space: 12 } } : undefined;
  for (const b of blocks) {
    if (b.t === "heading") out.push(new Paragraph({ heading: HEADINGS[b.level], children: inline(b.runs), keepNext: true, indent }));
    else if (b.t === "text") out.push(new Paragraph({ children: inline(b.runs, quote ? { color: MUTED } : {}), indent, border }));
    else if (b.t === "math") out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [mathChild(b.latex)] }));
    else if (b.t === "rule") out.push(new Paragraph({ children: [], border: { bottom: { ...edge, space: 1 } }, spacing: { after: 200 } }));
    else if (b.t === "quote") out.push(...await blocksToWord(b.blocks, lists, true));
    else if (b.t === "list") {
      const instance = ++lists.count;
      for (const item of b.items) {
        const box = item.checked === undefined ? [] : [new TextRun({ text: item.checked ? "☑ " : "☐ ", font: "Segoe UI Symbol" })];
        out.push(new Paragraph({ children: [...box, ...inline(item.runs)], spacing: { after: 60 }, ...(item.checked === undefined ? { numbering: { reference: item.ordered ? "numbers" : "bullets", level: item.level, instance } } : { indent: { left: 360 * (item.level + 1) } }) }));
      }
    } else if (b.t === "code") {
      const lines = b.code.split("\n");
      out.push(new Paragraph({ shading: { type: ShadingType.CLEAR, fill: "F5F5F5" }, spacing: { before: 80, after: 200, line: 260 }, children: lines.map((text, k) => new TextRun({ text, font: MONO, size: 19, ...(k ? { break: 1 } : {}) })) }));
    } else if (b.t === "table") {
      const share = Math.floor(TEXT_WIDTH / b.head.length), row = (cells: DocRun[][], head: boolean) => new TableRow({ tableHeader: head, cantSplit: true, children: cells.map((cell, c) => new TableCell({
        width: { size: share, type: WidthType.DXA }, margins: { top: 70, bottom: 70, left: 100, right: 100 }, ...(head ? { shading: { type: ShadingType.CLEAR, fill: "F3F3F3" } } : {}),
        children: [new Paragraph({ spacing: { after: 0 }, alignment: b.align[c] === "right" ? AlignmentType.RIGHT : b.align[c] === "center" ? AlignmentType.CENTER : AlignmentType.LEFT, children: inline(cell, head ? { bold: true } : {}) })] })) });
      out.push(new Table({ width: { size: share * b.head.length, type: WidthType.DXA }, columnWidths: b.head.map(() => share), borders: { top: edge, bottom: edge, left: none, right: none, insideHorizontal: edge, insideVertical: none }, rows: [row(b.head, true), ...b.rows.map(r => row(r, false))] }),
        new Paragraph({ children: [], spacing: { after: 120 } }));
    } else {
      const shown = await (b.t === "chart" ? chartPicture(b.chart) : b.t === "diagram" ? diagramPicture(b.code) : storedPicture(b.src)).catch(() => null);
      if (shown) out.push(picture(shown, b.t === "chart" ? b.chart.title : b.t === "image" ? b.alt : "Diagram"));
      else out.push(new Paragraph({ children: [new TextRun({ text: b.t === "diagram" ? b.code : b.t === "image" ? `[Picture: ${b.alt}]` : "", color: MUTED, font: b.t === "diagram" ? MONO : FONT })] }));
    }
  }
  return out;
}

export async function wordFile(file: StudioFile): Promise<Blob> {
  const blocks = parseDocument(file.content), children = await blocksToWord(blocks, { count: 0 });
  const heading = (size: number, before: number, after: number) => ({ run: { font: FONT, size, bold: true, color: INK }, paragraph: { spacing: { before, after } } });
  const levels = (ordered: boolean) => Array.from({ length: 6 }, (_, level) => ({ level, format: ordered ? [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3] : LevelFormat.BULLET, text: ordered ? `%${level + 1}.` : ["•", "◦", "▪"][level % 3],
    alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 400 * (level + 1), hanging: 300 } } } }));
  const first = blocks.find(b => b.t === "heading");
  const doc = new Document({
    title: file.title, description: first ? runText((first as Extract<DocBlock, { t: "heading" }>).runs) : file.title,
    styles: { default: { document: { run: { font: FONT, size: 22, color: INK }, paragraph: { spacing: { after: 140, line: 290 } } },
      heading1: heading(36, 120, 160), heading2: heading(28, 320, 120), heading3: heading(24, 240, 100), heading4: heading(22, 200, 80) } },
    numbering: { config: [{ reference: "bullets", levels: levels(false) }, { reference: "numbers", levels: levels(true) }] },
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } }, children,
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], color: MUTED, size: 18 })] })] }) } }],
  });
  return Packer.toBlob(doc);
}
