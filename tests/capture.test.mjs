// Capture: links and PDFs become readable notes, pages saved with the extension reach the app exactly once, and
// the assistant can save a link without retyping the page.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createAgent } from '../extension/agent-core.js';
import { chromeAvailable, launch } from '../scripts/agent-bench.mjs';
import { readFile } from 'node:fs/promises';

const server = await createServer({ cacheDir: '/tmp/synapse-capture-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { captureNote, linkIn, noteFromSource, pageMarkdown, pdfMarkdown, pdfTitle, withoutMenus, MAX_CAPTURE } = await load('/src/utils/captureText.ts');
const web = await load('/src/services/webTools.ts');
const signal = () => new AbortController().signal;

test('the link is found in what was typed, and the words around it are kept', () => {
  assert.deepEqual(linkIn('good read on scaling (https://example.com/a?b=1).'), { url: 'https://example.com/a?b=1', comment: 'good read on scaling.' });
  assert.equal(linkIn('https://en.wikipedia.org/wiki/Attention_(machine_learning)').url, 'https://en.wikipedia.org/wiki/Attention_(machine_learning)');
  assert.equal(linkIn('no link here'), null);
});

test('page text becomes paragraphs, lists and code, and "<" in it stays text', () => {
  assert.equal(pageMarkdown('# Title\nFirst line.\nSecond line.\n- a\n- b\nAfter vector<int> x.\n```\nif (a<b)\n\n\nend\n```\nDone'),
    '# Title\n\nFirst line.\n\nSecond line.\n\n- a\n- b\n\nAfter vector\\<int> x.\n\n```\nif (a<b)\n\n\nend\n```\n\nDone');
  assert.equal(pageMarkdown('Use `Map<K, V>` or Map<K>'), 'Use `Map<K, V>` or Map\\<K>');
});

test('PDF lines are joined back into paragraphs across pages, without page numbers', () => {
  const md = pdfMarkdown('## Page 1\n\nAttention Is All You Need\n\nThe dominant sequence transduction models are based on complex recur-\nrent networks that include an encoder and a decoder. The best models\nalso connect them.\nWe propose a new simple network architecture, the Transformer, which\n1\n\n## Page 2\n\nis based solely on attention.\n• First point\n• Second point');
  assert.equal(md, 'Attention Is All You Need\n\nThe dominant sequence transduction models are based on complex recurrent networks that include an encoder and a decoder. The best models also connect them.\n\nWe propose a new simple network architecture, the Transformer, which is based solely on attention.\n\n- First point\n- Second point');
});

test('menus around a downloaded page are left out, but short lines that belong to it stay', () => {
  const para = 'Spaced repetition is a learning technique performed with flashcards, reviewed at growing intervals.';
  const menu = Array.from({ length: 12 }, (_, i) => `- Item ${i}`).join('\n\n');
  assert.equal(withoutMenus(`${menu}\n\n# Title\n\n${para}\n\n[edit]\n\n## Part\n\n${para}\n\n${menu}`), `# Title\n\n${para}\n\n## Part\n\n${para}`);
  const short = `# Title\n\nBy Ann\n\n- Key point\n\n${para}\n\n\`\`\`\na\n\n\nb\n\`\`\`\n\nThanks`;
  assert.equal(withoutMenus(short), short);
  assert.equal(withoutMenus('- a\n- b'), '- a\n- b', 'a page of only short lines is kept whole');
  assert.equal(pdfTitle(`${'Permission is granted to reproduce this. '.repeat(5)}\n\nAttention Is All You Need\n\nAshish a@b.c`), 'Attention Is All You Need');
});

test('a captured note keeps the comment, the source and the text, and is recognized when saved again', () => {
  const note = captureNote({ title: 'On Scaling', text: 'Body text.', kind: 'web', url: 'https://www.example.com/a/?utm_source=x' }, { id: 'n1', comment: 'For my essay' });
  assert.equal(note.content, 'For my essay\n\nSaved from [example.com](https://www.example.com/a/?utm_source=x)\n\nBody text.');
  assert.equal(note.source.url, 'https://www.example.com/a/?utm_source=x');
  assert.equal(noteFromSource([note], 'https://example.com/a#part')?.id, 'n1');
  assert.equal(noteFromSource([{ ...note, source: { ...note.source, kind: 'selection' } }], 'https://example.com/a'), undefined);
  const long = captureNote({ title: 'Long', text: 'word '.repeat(MAX_CAPTURE / 4), kind: 'file', file: 'a.txt' }, { id: 'n2' });
  assert.ok(long.source.truncated && long.content.length <= MAX_CAPTURE + 100);
});

test('whole pages are read in pieces, and PDF bytes only from real PDFs of an allowed size', async () => {
  const pages = { 'https://a.example/long': () => new Response(`<title>Long</title><p>${'word '.repeat(50_000)}</p>`, { headers: { 'content-type': 'text/html' } }),
    'https://a.example/x.pdf': () => new Response('%PDF-1.7 hello', { headers: { 'content-type': 'application/pdf' } }),
    'https://a.example/fake.pdf': () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }),
    'https://a.example/hop.pdf': () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret.pdf' } }) };
  const access = { manualRedirects: true, fetch: async url => pages[url]() };
  const all = await web.readWholePage('https://a.example/long', access, signal(), 200_000);
  assert.equal(all.text.length, 200_000); assert.equal(all.truncated, true); assert.equal(all.title, 'Long');
  assert.equal(new TextDecoder().decode(await web.readPdfBytes('https://a.example/x.pdf', access, signal(), 100)), '%PDF-1.7 hello');
  await assert.rejects(web.readPdfBytes('https://a.example/x.pdf', access, signal(), 5), /too large/);
  await assert.rejects(web.readPdfBytes('https://a.example/fake.pdf', access, signal(), 100), /isn't a PDF/);
  await assert.rejects(web.readPdfBytes('https://a.example/hop.pdf', access, signal(), 100), /private|this computer/i);
});

test('the server route sends a PDF as a file, and still needs a sign-in when hosted', async () => {
  const { readHandlers } = await load('/server/routes/read.ts');
  const { HttpError } = await load('/server/lib/http.ts');
  const { POST } = readHandlers({ caller: async r => { if (!r.headers.get('authorization')) throw new HttpError(401, 'Sign in'); return {}; },
    web: () => ({ manualRedirects: true, fetch: async () => new Response('%PDF-1.7') }) });
  const call = (host, headers = {}) => POST(new Request(`http://${host}/api/read`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ url: 'https://a.example/x.pdf', pdf: true }) }));
  const ok = await call('localhost:1420');
  assert.equal(ok.headers.get('content-type'), 'application/pdf'); assert.equal(await ok.text(), '%PDF-1.7');
  assert.equal((await call('synapse.example.com')).status, 401);
});

// ---- The extension ----
const APP = 'http://localhost:5173';
function setup({ page, url = 'https://news.example/story', paired = [APP], pdf } = {}) {
  const local = { pairedOrigins: paired }, sent = [];
  let clock = 1_000_000, n = 0;
  const area = store => ({ get: async k => ({ [k]: structuredClone(store[k]) }), set: async v => { Object.assign(store, structuredClone(v)); } });
  const chrome = { storage: { local: area(local), session: area({}) },
    tabs: { get: async id => ({ id, url, title: 'Tab title' }), query: async () => [{ id: 9, url: `${APP}/` }, { id: 5, url }], sendMessage: async (id, m) => { sent.push([id, m.type]); } },
    scripting: { executeScript: async ({ files }) => { if (page === null) throw new Error('no scripts'); return [{ result: files ? undefined : page }]; } } };
  const agent = createAgent(chrome, { now: () => clock, random: () => `c${++n}`, cdp: { enabled: async () => false, detach: async () => {} }, fetchFile: async () => new Response(pdf) });
  return { agent, local, sent, tick: ms => { clock += ms; } };
}

test('a saved page waits for the app, is handed over once, and is forgotten only when the app has it', async () => {
  const { agent, local, sent, tick } = setup({ page: { url: 'https://news.example/story', title: 'Story', text: 'Hello' } });
  const saved = await agent.fromExtension({ type: 'save-page', tabId: 5 });
  assert.equal(saved.open, true); assert.deepEqual(sent, [[9, 'captures-waiting']], 'only the paired Synapse tab is told');
  const first = await agent.fromApp({ type: 'captures' }, APP);
  assert.deepEqual(first.items, [{ kind: 'page', url: 'https://news.example/story', title: 'Story', text: 'Hello', id: 'c1' }]);
  assert.deepEqual((await agent.fromApp({ type: 'captures' }, APP)).items, [], 'another window does not take it too');
  tick(61_000);
  assert.equal((await agent.fromApp({ type: 'captures' }, APP)).items.length, 1, 'offered again when the first window never finished');
  await agent.fromApp({ type: 'captures_done', ids: ['c1'] }, APP);
  assert.deepEqual(local.captures, []);
});

test('two saves at the same moment are both kept', async () => {
  const { agent, local } = setup({ page: { url: 'https://news.example/story', title: 'Story', text: 'Hello' } });
  await Promise.all([agent.fromExtension({ type: 'save-page', tabId: 5 }), agent.fromExtension({ type: 'save-page', tabId: 5, what: 'link', linkUrl: 'https://b.example/x' })]);
  assert.equal(local.captures.length, 2);
});

test('saving needs a connected Synapse, refuses Synapse itself, and other sites never see what is saved', async () => {
  await assert.rejects(setup({ paired: [] }).agent.fromExtension({ type: 'save-page', tabId: 5 }), /Connect Synapse first/);
  await assert.rejects(setup({ url: `${APP}/notes` }).agent.fromExtension({ type: 'save-page', tabId: 5 }), /Synapse itself/);
  await assert.rejects(setup({ page: { text: '' } }).agent.fromExtension({ type: 'save-page', tabId: 5, what: 'selection' }), /Select some text/);
  const { agent } = setup();
  await assert.rejects(agent.fromApp({ type: 'captures' }, 'https://evil.example'), /not a Synapse app/);
  await assert.rejects(agent.fromApp({ type: 'captures' }, 'http://localhost:9999'), /Connect Synapse/);
  await assert.rejects(agent.fromApp({ type: 'save-page', tabId: 5 }, APP), /Unknown request/, 'only the user can save a page');
});

test('a PDF is handed over in pieces that join back exactly', async () => {
  const pdf = new Uint8Array(1_200_000).map((_, i) => i % 251); pdf.set(new TextEncoder().encode('%PDF-1.7'));
  const { agent } = setup({ page: { pdf: true }, url: 'https://uni.example/slides', pdf });
  await agent.fromExtension({ type: 'save-page', tabId: 5 });
  const [item] = (await agent.fromApp({ type: 'captures' }, APP)).items;
  assert.equal(item.kind, 'pdf');
  const parts = [];
  for (let part = 0, total = 1; part < total; part++) { const r = await agent.fromApp({ type: 'capture_file', id: item.id, part }, APP); total = r.parts; parts.push(Buffer.from(r.data, 'base64')); }
  assert.equal(parts.length, 3); assert.ok(Buffer.concat(parts).equals(Buffer.from(pdf)));
});

test('the page reader keeps the article and leaves out the site around it', { skip: !chromeAvailable() && 'Chrome not installed', timeout: 60_000 }, async () => {
  const source = await readFile(new URL('../extension/capture-page.js', import.meta.url), 'utf8');
  const cdp = await launch();
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const run = async expression => { const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
    const body = `<header>Site name</header><nav><a href="https://x.example/">Home</a></nav>
      <main><h1>Why sleep matters</h1><p>${'Sleep consolidates memory. '.repeat(20)}</p>
      <p>Read <a href="https://x.example/s_(1)">the study</a> by <b>Walker</b>, where a&lt;b and vector&lt;int&gt;.</p>
      <ul><li>One<ul><li>Nested</li></ul></li><li>Two</li></ul><ol><li>First</li><li>Second</li></ol>
      <pre class="language-c"><code>int a;\n\n\nint b;</code></pre><blockquote><p>Quoted</p><p>Again</p></blockquote>
      <table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table>
      <span class="katex"><annotation encoding="application/x-tex">x^2</annotation></span>
      <p style="display:none">Hidden text</p><aside>Subscribe now</aside><script>var secret</script></main><footer>Copyright</footer>`;
    await run(`document.title = 'Why sleep matters | Site'; document.body.innerHTML = ${JSON.stringify(body)}; ${source}; 1`);
    const { text, title } = await run(`__synapseCapture('page')`);
    assert.equal(title, 'Why sleep matters | Site');
    assert.match(text, /^Sleep consolidates memory/, 'the title is not repeated');
    assert.doesNotMatch(text, /Site name|Home|Hidden|Subscribe|secret|Copyright/);
    assert.ok(text.includes('[the study](https://x.example/s_%281%29) by **Walker**, where a\\<b and vector\\<int>.'), text);
    assert.ok(text.includes('- One\n  - Nested\n- Two') && text.includes('1. First\n2. Second'), text);
    assert.ok(text.includes('```c\nint a;\n\n\nint b;\n```') && text.includes('> Quoted\n>\n> Again'), text);
    assert.ok(text.includes('| A | B |\n| --- | --- |\n| 1 | x\\|y |') && text.includes('$x^2$'), text);
    const selected = await run(`getSelection().selectAllChildren(document.querySelector('ul')); __synapseCapture('selection').text`);
    assert.equal(selected.trim(), '- One\n  - Nested\n- Two');
    assert.equal(await run(`document.querySelectorAll('main p').length`), 5, 'the page is unchanged');
    // YouTube, on a stand-in address: the script only runs the video branch on youtube.com.
    const video = source.replaceAll('location.hostname', '"www.youtube.com"').replaceAll('location.pathname', '"/watch"').replaceAll('location.search', '"?v=abc"');
    const seg = t => `<ytd-transcript-segment-renderer><span class="segment-text">${t}</span></ytd-transcript-segment-renderer>`;
    const clip = await run(`document.title = 'Neural nets - YouTube'; document.body.innerHTML = ${JSON.stringify(`<div id="owner"><span id="channel-name">3B1B</span></div><div id="description">About it</div>${seg('so what is')}${seg('a neuron?')}`)}; ${video}; __synapseCapture('page')`);
    assert.equal(clip.title, 'Neural nets'); assert.equal(clip.url, 'https://www.youtube.com/watch?v=abc'); assert.match(clip.text, /By 3B1B[^]*## About[^]*## Transcript\n\nso what is a neuron\?/); assert.ok(!clip.noTranscript);
    assert.equal((await run(`document.querySelectorAll('ytd-transcript-segment-renderer').forEach(e => e.remove()); __synapseCapture('page')`)).noTranscript, true);
  } finally { cdp.close(); }
});

test('the assistant saves a link with the page\'s own text, and never twice', async () => {
  const { AutonomousBrainAgent } = await load('/src/services/agentDispatcher.ts');
  const { BRAIN_TOOLS, prepareMutation, applyMutation } = await load('/src/services/brainTools.ts');
  const { prepareBatch } = await load('/src/services/batchChanges.ts');
  assert.ok(BRAIN_TOOLS.some(t => t.function.name === 'create_note_from_link'));
  let state = { userId: 'u', tasks: [], habits: [], journalEntries: [], knowledgeItems: [], events: [], trackerItems: [], workspaces: [], chatHistory: [], sections: ['Academic'], subsections: { Academic: ['General'] }, noteFolders: [], openRouterKey: '', selectedModel: 'm', theme: 'light' };
  const real = globalThis.fetch, requests = [];
  const call = { role: 'assistant', content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'create_note_from_link', arguments: JSON.stringify({ url: 'https://a.example/post' }) } }] };
  const replies = [call, { role: 'assistant', content: 'Saved.' }];
  globalThis.fetch = async (_url, init) => { requests.push(JSON.parse(init?.body || '{}')); return Response.json({ choices: [{ message: replies.shift() || { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' }] }); };
  try {
    const toolset = web.webToolset({ manualRedirects: true, fetch: async () => new Response(`<title>A Post</title><article><p>${'Useful words. '.repeat(3000)}</p></article>`, { headers: { 'content-type': 'text/html' } }) }, 'k', 'm');
    await AutonomousBrainAgent.execute('save https://a.example/post to my notes', state, 'k', 'm', { externalTools: toolset, commit: async m => { state = applyMutation(state, m); } });
  } finally { globalThis.fetch = real; }
  assert.equal(state.knowledgeItems.length, 1);
  const note = state.knowledgeItems[0];
  assert.equal(note.title, 'A Post'); assert.ok(note.content.length > 40_000); assert.equal(note.source.url, 'https://a.example/post');
  const result = requests.flatMap(r => r.messages || []).find(m => m.role === 'tool');
  assert.ok(result && result.content.length < 14_000, 'the model sees only the start of the page');
  assert.throws(() => prepareMutation('create_note_from_link', { url: 'https://a.example/post' }, state), /hasn't been read/);
  assert.throws(() => prepareBatch([{ tool: 'create_note_from_link', args: { url: 'https://a.example/post' } }], state), /not a change tool that can run in a batch/);
});
