import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownManager } from '@tiptap/markdown';
import katex from 'katex';

const server = await createServer({
  cacheDir: '/private/tmp/synapse-math-tests',
  configFile: false,
  plugins: [react()],
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
after(() => server.close());

const {
  containsMath,
  convertMathFormat,
  normalizeMathMarkdown,
  formatMathEquation,
  splitInlineMathAndCode,
  extractMarkdownFromClipboardHtml,
  replaceTextareaSelection,
} = await server.ssrLoadModule('/src/utils/math.ts');

const { parseMarkdownBlocks, MarkdownView } = await server.ssrLoadModule('/src/components/MarkdownView.tsx');
const { ConversationMessage } = await server.ssrLoadModule('/src/components/ConversationMessage.tsx');
const { closeMarkdown } = await server.ssrLoadModule('/src/components/AgentActivity.tsx');
const { StudyText } = await server.ssrLoadModule('/src/components/academic/StudyText.tsx');
const { noteExtensions } = await server.ssrLoadModule('/src/components/noteExtensions.ts');

const manager = new MarkdownManager({ extensions: noteExtensions() });
const allNodes = node => [node, ...(node.content || []).flatMap(allNodes)];

test('math delimiter normalization and bidirectional conversion preserve code and currency', () => {
  const mixed = [
    'Price is $5, or $10 to $20.50, and inline \\(a_i * b_j + c[0]\\) plus $E = mc^2$.',
    '',
    '\\[',
    '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}',
    '\\]',
    '',
    '\\begin{align}',
    'a^2 + b^2 &= c^2',
    '\\end{align}',
    '',
    'Keep `$notMath$` and `\\(alsoCode\\)` untouched, plus escaped \\$99 and \\\\(literal\\\\).',
    '',
    '```tex',
    '\\[ \\alpha + \\beta \\]',
    '$$x^2$$',
    '```',
  ].join('\n');

  assert.equal(containsMath(mixed), true);
  assert.equal(containsMath('Just $5 and $10 plus `$x^2$` today.'), false);

  const asDollar = normalizeMathMarkdown(mixed);
  assert.match(asDollar, /inline \$a_i \* b_j \+ c\[0\]\$ plus \$E = mc\^2\$\./);
  assert.match(asDollar, /\$\$\\int_0\^\\infty e\^\{-x\^2\}\\,dx = \\frac\{\\sqrt\{\\pi\}\}\{2\}\$\$/);
  assert.match(asDollar, /\$\$\n\\begin\{align\}\na\^2 \+ b\^2 &= c\^2\n\\end\{align\}\n\$\$/);
  assert.match(asDollar, /Price is \$5, or \$10 to \$20\.50/);
  assert.match(asDollar, /`\$notMath\$` and `\\\(alsoCode\\\)`/);
  assert.match(asDollar, /escaped \\\$99 and \\\\\(literal\\\\\)\./);
  assert.match(asDollar, /```tex\n\\\[ \\alpha \+ \\beta \\\]\n\$\$x\^2\$\$\n```/);

  const asLatex = convertMathFormat(asDollar, 'latex');
  assert.match(asLatex, /inline \\\(a_i \* b_j \+ c\[0\]\\\) plus \\\(E = mc\^2\\\)\./);
  assert.match(asLatex, /\\\[\\int_0\^\\infty e\^\{-x\^2\}\\,dx = \\frac\{\\sqrt\{\\pi\}\}\{2\}\\\]/);
  assert.match(asLatex, /\\\[\n\\begin\{align\}\na\^2 \+ b\^2 &= c\^2\n\\end\{align\}\n\\\]/);
  // Currency, inline code, and fenced code stay untouched after round-trip
  assert.match(asLatex, /Price is \$5, or \$10 to \$20\.50/);
  assert.match(asLatex, /`\$notMath\$`/);
  assert.match(asLatex, /```tex\n\\\[ \\alpha \+ \\beta \\\]\n\$\$x\^2\$\$\n```/);

  assert.equal(convertMathFormat(asLatex, 'dollar'), asDollar);
  assert.equal(formatMathEquation(' x^2 ', false, 'latex'), '\\(x^2\\)');
  assert.equal(formatMathEquation(' x^2 ', true, 'dollar'), '$$x^2$$');
  assert.equal(formatMathEquation('x^2', true, 'raw'), 'x^2');
});

test('extractMarkdownFromClipboardHtml recovers clean LaTeX from ChatGPT/KaTeX, Gemini, and MathJax HTML', () => {
  // ChatGPT / Claude style KaTeX DOM (with noisy visual katex-html duplicate)
  const chatgptHtml = `
    <p>The quadratic formula is
      <span class="katex">
        <span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}</annotation></semantics></math></span>
        <span class="katex-html" aria-hidden="true">x = - b ± b 2 - 4 a c 2 a</span>
      </span>.
    </p>
    <span class="katex-display">
      <span class="katex">
        <span class="katex-mathml"><math display="block"><semantics><mrow></mrow><annotation encoding="application/x-tex">\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}</annotation></semantics></math></span>
        <span class="katex-html" aria-hidden="true">Σ k = n(n+1)/2</span>
      </span>
    </span>
  `;
  const extractedChatgpt = extractMarkdownFromClipboardHtml(chatgptHtml);
  assert.ok(extractedChatgpt);
  assert.match(extractedChatgpt, /The quadratic formula is \$x = \\frac\{-b \\pm \\sqrt\{b\^2 - 4ac\}\}\{2a\}\$\./);
  assert.match(extractedChatgpt, /\$\$\\sum_\{k=1\}\^\{n\} k = \\frac\{n\(n\+1\)\}\{2\}\$\$/);
  assert.doesNotMatch(extractedChatgpt, /GARBAGE|4 a c 2 a|Σ k/);

  // Google Gemini style data-math attributes + structured list & code
  const geminiHtml = `
    <h2>Maxwell Equations</h2>
    <ul>
      <li>Gauss law: <span class="math-inline" data-math="\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}">∇·E</span></li>
    </ul>
    <div class="math-block" data-math="\\nabla \\times \\mathbf{B} = \\mu_0 \\mathbf{J}">∇×B = μ0J</div>
    <pre><code class="language-python">print("$not_math")</code></pre>
  `;
  const extractedGemini = extractMarkdownFromClipboardHtml(geminiHtml);
  assert.ok(extractedGemini);
  assert.match(extractedGemini, /## Maxwell Equations/);
  assert.match(extractedGemini, /- Gauss law: \$\\nabla \\cdot \\mathbf\{E\} = \\frac\{\\rho\}\{\\varepsilon_0\}\$/);
  assert.match(extractedGemini, /\$\$\\nabla \\times \\mathbf\{B\} = \\mu_0 \\mathbf\{J\}\$\$/);
  assert.match(extractedGemini, /```python\nprint\("\$not_math"\)\n```/);

  // MathJax assistive-mml / script[type="math/tex"]
  const mathjaxHtml = `<p>Euler: <mjx-container><script type="math/tex">e^{i\\pi} + 1 = 0</script></mjx-container></p>`;
  assert.equal(extractMarkdownFromClipboardHtml(mathjaxHtml), 'Euler: $e^{i\\pi} + 1 = 0$');

  // Non-math HTML returns null
  assert.equal(extractMarkdownFromClipboardHtml('<p>Hello <strong>world</strong></p>'), null);
});

test('inline splitter protects asterisks and brackets inside math while leaving currency outside', () => {
  const segments = splitInlineMathAndCode('Cost $5 and $a * b + c[0]$ plus `$z$` and \\(x_1 + x_2\\)');
  const mathSegs = segments.filter(s => s.type === 'math');
  const codeSegs = segments.filter(s => s.type === 'code');
  assert.equal(mathSegs.length, 2);
  assert.equal(mathSegs[0].latex, 'a * b + c[0]');
  assert.equal(mathSegs[1].latex, 'x_1 + x_2');
  assert.equal(codeSegs.length, 1);
  assert.equal(codeSegs[0].value, '$z$');
});

test('MarkdownView parses, caches, and renders inline/display math and KaTeX output cleanly', () => {
  const md = [
    '# Calculus',
    '',
    'Inline \\(f(x) = x_i * y_j\\) and $g(x) = \\frac{1}{x}$ for $5.',
    '',
    '\\[',
    '\\int_a^b f\'(x)\\,dx = f(b) - f(a)',
    '\\]',
    '',
    '$$E = mc^2$$',
    '',
    '| Formula | Value |',
    '| --- | --- |',
    '| $\\pi$ | 3.14 |',
    '',
    '```md',
    '$$raw$$',
    '```',
  ].join('\n');

  // Streaming incremental cache must match full parse at every character
  const cache = {};
  for (let i = 1; i <= md.length; i++) {
    const chunk = md.slice(0, i);
    assert.deepEqual(parseMarkdownBlocks(chunk, cache), parseMarkdownBlocks(chunk));
  }

  const html = renderToStaticMarkup(React.createElement(MarkdownView, { content: md }));
  assert.match(html, /data-latex="f\(x\) = x_i \* y_j"/);
  assert.match(html, /data-latex="g\(x\) = \\frac\{1\}\{x\}"/);
  assert.match(html, /data-latex="\\int_a\^b f&#x27;\(x\)\\,dx = f\(b\) - f\(a\)"|data-latex="\\int_a\^b f'?\(x\)\\,dx = f\(b\) - f\(a\)"/);
  assert.match(html, /data-latex="E = mc\^2"/);
  assert.match(html, /data-latex="\\pi"/);
  assert.match(html, /\$5\./);
  assert.doesNotMatch(html, /data-latex="raw"/);

  // Verify KaTeX itself renders sample formulas cleanly without errors
  const katexOut = katex.renderToString('\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', { displayMode: true, throwOnError: false });
  assert.match(katexOut, /application\/x-tex/);
  assert.match(katexOut, /katex-display/);
});

test('closeMarkdown protects streaming LaTeX brackets and blocks', () => {
  assert.equal(closeMarkdown('Answer: \\[x^2 + 1'), 'Answer: \\[x^2 + 1\n\\]');
  assert.equal(closeMarkdown('Let \\(a_i + b_i'), 'Let \\(a_i + b_i\\)');
  assert.equal(closeMarkdown('$$\n\\sum_{i=1}^n i'), '$$\n\\sum_{i=1}^n i\n$$');
  assert.equal(closeMarkdown('Start with [task:ab'), 'Start with ');
});

test('TipTap MarkdownManager round-trips inlineMath and blockMath with both $ and \\(\\) inputs', () => {
  const md = [
    '# Linear Algebra',
    '',
    'Vectors $u_1 * v_1$ and ChatGPT \\(A^T A\\) cost $10 and $20.',
    '',
    '```math',
    '$$insideCodeBlock$$',
    '```',
    '',
    '$$',
    '\\det(A - \\lambda I) = 0',
    '$$',
    '',
    '\\[',
    'x = A^{-1} b',
    '\\]',
    '',
    'Code span `$notMath$` stays literal.',
  ].join('\n');

  const parsed = manager.parse(md);
  const inlineMaths = allNodes(parsed).filter(n => n.type === 'inlineMath');
  const blockMaths = allNodes(parsed).filter(n => n.type === 'blockMath');
  assert.deepEqual(inlineMaths.map(n => n.attrs.latex), ['u_1 * v_1', 'A^T A']);
  assert.deepEqual(blockMaths.map(n => n.attrs.latex), ['\\det(A - \\lambda I) = 0', 'x = A^{-1} b']);

  const serialized = manager.serialize(parsed);
  assert.match(serialized, /\$u_1 \* v_1\$/);
  assert.match(serialized, /\$A\^T A\$/);
  assert.match(serialized, /\$\$\\det\(A - \\lambda I\) = 0\$\$/);
  assert.match(serialized, /\$\$x = A\^\{-1\} b\$\$/);
  assert.match(serialized, /cost \$10 and \$20\./);
  assert.match(serialized, /`\$notMath\$`/);
  assert.deepEqual(manager.parse(serialized), parsed);
});

test('ConversationMessage and StudyText render formulas and expose standard LaTeX copy option', () => {
  const msgHtml = renderToStaticMarkup(React.createElement(ConversationMessage, {
    message: {
      id: 'm1',
      role: 'assistant',
      content: 'Use \\(x^2 + y^2 = r^2\\) cleanly.',
      timestamp: '',
    },
  }));
  assert.match(msgHtml, /data-latex="x\^2 \+ y\^2 = r\^2"/);
  assert.match(msgHtml, /Copy as standard LaTeX/);

  const userHtml = renderToStaticMarkup(React.createElement(ConversationMessage, {
    message: {
      id: 'u1',
      role: 'user',
      content: 'Solve $x^2 = 9$ please.',
      timestamp: '',
    },
  }));
  assert.match(userHtml, /data-latex="x\^2 = 9"/);

  const studyHtml = renderToStaticMarkup(React.createElement(StudyText, {
    text: 'Compute **$\\int_0^1 x\\,dx$** using `u = x`.',
  }));
  assert.match(studyHtml, /data-latex="\\int_0\^1 x\\,dx"/);
  assert.match(studyHtml, /<code class="ac-code">u = x<\/code>/);

  const pasted = replaceTextareaSelection('Solve:  here', 7, 7, '$x^2 = 4$');
  assert.equal(pasted.value, 'Solve: $x^2 = 4$ here');
  assert.equal(pasted.cursor, 16);
});
