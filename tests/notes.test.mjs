import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { MarkdownManager } from '@tiptap/markdown';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { owner, other } from './helpers/supabaseDb.mjs';
const server = await createServer({ cacheDir: '/private/tmp/synapse-notes-tests', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const { noteExtensions } = await server.ssrLoadModule('/src/components/noteExtensions.ts');
const { completeNote, parseNoteCompletion, NOTE_AUTOCOMPLETE_MODEL } = await server.ssrLoadModule('/src/services/noteAutocomplete.ts');
const manager = new MarkdownManager({ extensions: noteExtensions() });
const allNodes = node => [node, ...(node.content || []).flatMap(allNodes)];

test('autocomplete preserves cursor spacing and skips invalid and repeated output', () => {
  const completion = (text, before, after = '') => parseNoteCompletion(JSON.stringify({ text }), { before, after });
  assert.equal(completion(' review the draft.', 'We should'), ' review the draft.');
  assert.equal(completion('iew the draft.', 'We should rev'), 'iew the draft.');
  assert.equal(completion(' review', 'We should ', 'the draft'), 'review ');
  assert.equal(completion(' review the draft.', 'We should', '.'), ' review the draft');
  assert.equal(completion(' review the draft', 'We should', ' review the draft before launch'), '');
  assert.equal(completion('We should', 'We should'), '');
  assert.equal(completion(' first line\nsecond line', 'We should'), '');
  assert.equal(parseNoteCompletion('No response received.', { before: 'We should', after: '' }), '');
  assert.equal(parseNoteCompletion('review the draft.', { before: 'We should', after: '' }), ' review the draft.');
  assert.equal(parseNoteCompletion("Here is a continuation: review the draft.", { before: 'We should', after: '' }), '');
  assert.equal(parseNoteCompletion('{"text":', { before: 'We should', after: '' }), '');
});

test('autocomplete sends bounded context to the dedicated free model with reasoning disabled', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, ...JSON.parse(init.body) });
    return Response.json({ choices: [{ message: { content: '{"text":" compare the FIFO baseline."}' } }] });
  };
  const date = '2026-11-01T00:00:00.000Z';
  const note = { id: 'draft', title: 'Intersection MPC', tags: ['MPC'] };
  const cursor = { before: 'For the intersection MPC experiment, we should', after: '\nThen review the results.', opening: '', blockType: 'paragraph' };
  const memory = (id, topic, content) => ({ id, topic, content, category: 'preference', sources: [], pinned: false, createdAt: date, updatedAt: date });
  const agentMemory = { version: 1, enabled: true, automaticLearning: false, suppressed: [], entries: [
    memory('relevant', 'MPC baseline', 'Use FIFO as the baseline for the intersection MPC experiment.'),
    memory('unrelated', 'Dinner', 'Prefers pizza on Fridays.'),
    memory('sensitive', 'MPC meeting', 'Discussed a medical diagnosis after the MPC meeting.'),
  ] };
  const state = { userId: 'autocomplete-test', agentMemory, tasks: [], journalEntries: [], knowledgeItems: [
    { id: 'draft', title: 'Intersection MPC', content: 'Old draft of the current note.', tags: ['MPC'] },
    { id: 'baseline', title: 'MPC baselines', content: 'Use the same arrival traces in each trial.', tags: ['MPC'] },
  ] };
  const signal = new AbortController().signal;
  try {
    assert.equal(await completeNote(cursor, note, state, 'fixture-key', signal), ' compare the FIFO baseline.');
    const request = requests[0];
    const context = JSON.parse(request.messages.at(-1).content);
    assert.equal(request.url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(request.model, NOTE_AUTOCOMPLETE_MODEL);
    assert.match(request.model, /:free$/);
    assert.equal(request.max_tokens, 48);
    assert.deepEqual(request.reasoning, { enabled: false });
    assert.equal(context.before, cursor.before);
    assert.equal(context.after, cursor.after);
    assert.deepEqual(context.related.map(item => item.title), ['MPC baselines']);
    assert.deepEqual(context.memories, [agentMemory.entries[0].content]);
    await completeNote(cursor, note, { ...state, agentMemory: { ...agentMemory, enabled: false } }, 'fixture-key', signal);
    assert.deepEqual(JSON.parse(requests[1].messages.at(-1).content).memories, []);
    const credential = { ...cursor, before: 'api_key=fixture-secret-value' };
    assert.equal(await completeNote(credential, note, state, 'fixture-key', signal), '');
    assert.equal(requests.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('autocomplete distinguishes provider failures and backs off on free-tier rate limits', async () => {
  const originalFetch = globalThis.fetch;
  const note = { id: 'gpu', title: 'GPUs', tags: [] };
  const cursor = { before: 'A GPU is a device that', after: '', opening: '', blockType: 'paragraph' };
  const signal = new AbortController().signal;
  try {
    for (const [status, reason] of [[401, 'auth'], [402, 'account-limit'], [404, 'unavailable'], [503, 'busy'], [504, 'timeout']]) {
      globalThis.fetch = async () => Response.json({ error: { code: status } }, { status });
      await assert.rejects(completeNote(cursor, note, null, 'fixture-key', signal), { reason });
    }
    globalThis.fetch = async () => Response.json({ choices: [{ error: { code: 503 } }] });
    await assert.rejects(completeNote(cursor, note, null, 'fixture-key', signal), { reason: 'busy' });
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      return Response.json({ error: { code: 429 } }, { status: 429, headers: { 'Retry-After': '60' } });
    };
    await assert.rejects(completeNote(cursor, note, null, 'fixture-key', signal), { reason: 'rate-limited' });
    await assert.rejects(completeNote(cursor, note, null, 'fixture-key', signal), { reason: 'rate-limited' });
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rich notes round-trip formatting, links, nested lists, checkboxes, code, tables and images', () => {
  const markdown = '# Heading\n\n**bold** *italic* ~~strike~~ ==highlight== `inline` [link](https://example.com)\n\n- first\n  - nested\n\n1. ordered\n2. second\n\n- [ ] unchecked\n- [x] checked\n\n> quote\n\n```js\nconst value = 1;\n```\n\n---\n\n| A | B |\n| --- | --- |\n| one | two |\n\n![picture](https://example.com/image.png)';
  const parsed = manager.parse(markdown);
  const nodes = allNodes(parsed);
  for (const type of ['heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule', 'table', 'image']) assert.ok(nodes.some(n => n.type === type), type);
  for (const mark of ['bold', 'italic', 'strike', 'highlight', 'code', 'link']) assert.ok(nodes.some(n => n.marks?.some(m => m.type === mark)), mark);
  assert.ok(nodes.some(n => n.type === 'taskItem' && n.attrs.checked));
  assert.deepEqual(manager.parse(manager.serialize(parsed)), parsed);
});

test('nested formatting inside highlighting survives reload and Markdown export', () => {
  const parsed = manager.parse('==a **bold** idea== and **==another==**');
  assert.deepEqual(manager.parse(manager.serialize(parsed)), parsed);
  assert.match(manager.serialize(parsed), /==/);
});

test('opening and reading blank or literal text does not require a content mutation', () => {
  assert.equal(manager.serialize(manager.parse('')), '');
  const literal = 'Keep <script>alert(1)</script> as text, and [knowledge:abc] references.';
  const result = manager.serialize(manager.parse(literal));
  assert.match(result, /alert\(1\)/);
  assert.match(result, /knowledge:abc/);
});

test('pasted image width survives Markdown and image data stays out of AI text', async () => {
  const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const markdown = `Before\n\n![diagram|320](${src})\n\n![](https://example.com/b.png)`;
  const parsed = manager.parse(markdown);
  const images = allNodes(parsed).filter(n => n.type === 'image');
  assert.equal(images[0].attrs.width, 320);
  assert.equal(images[0].attrs.alt, 'diagram');
  assert.equal(images[1].attrs.width, null);
  assert.deepEqual(manager.parse(manager.serialize(parsed)), parsed);
  assert.match(manager.serialize(parsed), /!\[diagram\|320\]\(data:image\/png/);

  const { hideNoteImages, restoreNoteImages, stripNoteImages } = await server.ssrLoadModule('/src/utils/noteImages.ts');
  const hidden = hideNoteImages(markdown);
  assert.doesNotMatch(hidden, /base64/);
  assert.match(hidden, /note-image:1/);
  assert.equal(restoreNoteImages(hidden, markdown), markdown);
  assert.equal(restoreNoteImages(`Rewritten\n\n${hidden.split('\n\n')[1]}`, markdown), `Rewritten\n\n![diagram|320](${src})`);
  assert.doesNotMatch(stripNoteImages(markdown), /data:|example\.com/);
});

test('notes keep short image references that round-trip and are found for export', async () => {
  const ref = 'synapse-img:0123456789abcdef0123456789abcdef.webp';
  const parsed = manager.parse(`Text\n\n![chart|300](${ref})`);
  const image = allNodes(parsed).find(n => n.type === 'image');
  assert.equal(image.attrs.src, ref);
  assert.equal(image.attrs.width, 300);
  assert.match(manager.serialize(parsed), /!\[chart\|300\]\(synapse-img:0123456789abcdef0123456789abcdef\.webp\)/);
  const { imageRefsIn, isImageRef } = await server.ssrLoadModule('/src/services/noteImageStore.ts');
  assert.deepEqual(imageRefsIn(`![](${ref}) and again ![](${ref}) ![](https://x.test/a.png)`), ['0123456789abcdef0123456789abcdef.webp']);
  assert.ok(isImageRef(ref));
  assert.ok(!isImageRef('data:image/png;base64,AAAA'));
});

test('note image bucket is private and only the owner can add or read images', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;
     create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
     create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
     create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
     alter table storage.objects enable row level security;
     grant usage on schema auth,storage to authenticated,anon;
     grant select,insert on storage.objects to authenticated;`);
    const migration = await readFile(new URL('../supabase/migrations/202611190001_note_images.sql', import.meta.url), 'utf8');
    await db.exec(migration); await db.exec(migration);
    const bucket = (await db.query("select * from storage.buckets where id='note-images'")).rows[0];
    assert.equal(bucket.public, false);
    assert.deepEqual(bucket.allowed_mime_types, ['image/webp', 'image/png', 'image/jpeg', 'image/gif']);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]); await db.exec('set role authenticated');
    await db.query("insert into storage.objects values('note-images',$1)", [`${owner}/abc.webp`]);
    await assert.rejects(db.query("insert into storage.objects values('note-images',$1)", [`${other}/abc.webp`]), e => e.code === '42501');
    await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]); await db.exec('set role authenticated');
    assert.equal((await db.query('select * from storage.objects')).rows.length, 0);
  } finally { await db.close(); }
});

test('older notes with inline images are moved to the image store one at a time, and stop when cancelled', async () => {
  const { migrateInlineNoteImages } = await server.ssrLoadModule('/src/services/noteImageStore.ts');
  const inline = 'data:image/png;base64,AAAA';
  const notes = [
    { id: 'plain', content: 'No images here' },
    { id: 'old-1', content: `Before ![chart](${inline}) after` },
    { id: 'empty' },
    { id: 'old-2', content: `![a](${inline})` },
  ];
  const applied = [], seen = [];
  let idles = 0;
  const run = {
    externalize: async content => { seen.push(content); return content.split(inline).join('synapse-img:0123456789abcdef0123456789abcdef.png'); },
    apply: (id, from, to) => applied.push({ id, from, to }),
    idle: async () => { idles++; },
    cancelled: () => false,
  };
  assert.equal(await migrateInlineNoteImages(notes, run), 2);
  assert.equal(idles, 2, 'one idle wait per note that needs work; notes without images cost nothing');
  assert.deepEqual(applied.map(a => a.id), ['old-1', 'old-2']);
  assert.equal(applied[0].from, notes[1].content, 'the original text is passed so a note edited meanwhile is left alone');
  assert.match(applied[0].to, /^Before !\[chart\]\(synapse-img:[a-f0-9]{32}\.png\) after$/);

  // An image that could not be stored stays inline, and the note is not rewritten.
  applied.length = 0;
  assert.equal(await migrateInlineNoteImages(notes, { ...run, externalize: async content => content }), 0);
  assert.deepEqual(applied, []);

  // Closing or switching accounts stops the pass before the next note.
  let stop = false;
  assert.equal(await migrateInlineNoteImages(notes, { ...run, apply: (...args) => { run.apply(...args); stop = true; }, cancelled: () => stop }), 1);
});

test('wiki-links and @record mentions round-trip cleanly in Tiptap Markdown without touching literal [knowledge:id] refs', () => {
  const md = 'Review [[Dynamic Programming]] before @[Submit HW 3](synapse://task/t-3) and keep [knowledge:abc] literal.';
  const parsed = manager.parse(md);
  const nodes = allNodes(parsed).filter(n => n.type === 'recordLink');
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].attrs.syntax, 'wiki');
  assert.equal(nodes[0].attrs.label, 'Dynamic Programming');
  assert.equal(nodes[1].attrs.syntax, 'mention');
  assert.equal(nodes[1].attrs.targetType, 'task');
  assert.equal(nodes[1].attrs.targetId, 't-3');
  assert.equal(nodes[1].attrs.label, 'Submit HW 3');
  const serialized = manager.serialize(parsed);
  assert.match(serialized, /\[\[Dynamic Programming\]\]/);
  assert.match(serialized, /@\[Submit HW 3\]\(synapse:\/\/task\/t-3\)/);
  assert.match(serialized, /knowledge:abc/);
  assert.deepEqual(manager.parse(serialized), parsed);
});

test('backlinks, unlinked mentions, trigger detection, related context and knowledge graph connect records', async () => {
  const {
    extractLinksFromText,
    detectMentionTrigger,
    searchLinkCandidates,
    findBacklinksAndMentions,
    linkMentionRange,
  } = await server.ssrLoadModule('/src/utils/noteLinks.ts');
  const { computeInstantRelatedContext } = await server.ssrLoadModule('/src/utils/relatedContext.ts');
  const { buildKnowledgeGraph } = await server.ssrLoadModule('/src/utils/knowledgeGraph.ts');

  const state = {
    tasks: [
      { id: 't-1', title: 'Implement Dijkstra', description: 'See Graph Algorithms note for edge weights', dueDate: '2026-11-30', priority: 'high', section: 'Academic', subsection: 'CS 1332', status: 'not_started', completed: false, tags: ['algorithms'] },
    ],
    habits: [],
    journalEntries: [
      { id: 'j-1', date: '2026-11-25', title: 'Exam prep', content: 'Reviewed [[Graph Algorithms]] and @[Implement Dijkstra](synapse://task/t-1).', mood: 'great', wins: [], challenges: [], tags: ['Reflection', 'algorithms'] },
    ],
    knowledgeItems: [
      { id: 'n-1', title: 'Graph Algorithms', subject: 'Graph Algorithms', content: 'Shortest paths with BFS and Dijkstra.\n\n```js\nconst x = [[1]];\n```', summary: '', tags: ['algorithms', 'cs1332'], status: 'Synthesized', startDate: '2026-11-20', endDate: '2026-11-20' },
      { id: 'n-2', title: 'Shortest Path Proof', subject: 'Shortest Path Proof', content: 'Builds on [[Graph Algorithms]] and mentions Dynamic Programming directly in prose.', summary: '', tags: ['algorithms'], status: 'Synthesized', startDate: '2026-11-22', endDate: '2026-11-22' },
      { id: 'n-3', title: 'Dynamic Programming', subject: 'Dynamic Programming', content: 'Memoization and tabulation patterns for CS 1332.', summary: '', tags: ['cs1332'], status: 'Synthesized', startDate: '2026-11-23', endDate: '2026-11-23' },
    ],
    trackerItems: [
      { id: 'tr-1', kind: 'job_application', title: 'SWE Intern', subject: 'Stripe', status: 'screening', fields: {}, history: {}, streak: 0, bestStreak: 0, notes: 'Prep Graph Algorithms', createdAt: '2026-11-01', updatedAt: '2026-11-20' },
    ],
    events: [],
    study: {
      courses: [{ id: 'c-1', workspaceId: 'ws-1', code: 'CS 1332', name: 'Data Structures & Algorithms', createdAt: '2026-09-01', updatedAt: '2026-09-01' }],
      folders: [],
      documents: [],
      decks: [],
      quizzes: [],
    },
    sections: ['Academic'],
    subsections: { Academic: ['General', 'CS 1332'] },
    workspaces: [{ id: 'ws-1', name: 'School', description: '', template: 'academic', color: 'purple', notes: '', createdAt: '2026-09-01' }],
    noteFolders: [],
    chatHistory: [],
    openRouterKey: '',
    selectedModel: '',
    theme: 'light',
  };

  assert.deepEqual(detectMentionTrigger('Working on [[Dyn'), { trigger: '[[', query: 'Dyn', offsetFromEnd: 5 });
  assert.deepEqual(detectMentionTrigger('Ping @Dijk'), { trigger: '@', query: 'Dijk', offsetFromEnd: 5 });
  assert.equal(detectMentionTrigger('email@example.com'), null);

  const candidates = searchLinkCandidates(state, 'Dijk', '@');
  assert.ok(candidates.some(c => c.type === 'task' && c.id === 't-1'));

  const links = extractLinksFromText(state.journalEntries[0].content, state);
  assert.equal(links.length, 2);
  assert.equal(links[0].id, 'n-1');
  assert.equal(links[1].id, 't-1');

  const n1Backlinks = findBacklinksAndMentions({ type: 'knowledge', id: 'n-1', title: 'Graph Algorithms' }, state);
  assert.equal(n1Backlinks.backlinks.length, 2); // n-2 and j-1
  assert.equal(n1Backlinks.unlinkedMentions.length, 2); // t-1 description and tr-1 notes

  const dpBacklinks = findBacklinksAndMentions({ type: 'knowledge', id: 'n-3', title: 'Dynamic Programming' }, state);
  assert.equal(dpBacklinks.unlinkedMentions.length, 1);
  const linked = linkMentionRange(state.knowledgeItems[1].content, dpBacklinks.unlinkedMentions[0].start, dpBacklinks.unlinkedMentions[0].end, { type: 'knowledge', id: 'n-3', label: 'Dynamic Programming' });
  assert.match(linked, /\[\[Dynamic Programming\]\]/);

  const related = computeInstantRelatedContext(state, { type: 'knowledge', id: 'n-1', title: 'Graph Algorithms', content: state.knowledgeItems[0].content, tags: state.knowledgeItems[0].tags });
  assert.ok(related.items.length >= 2);
  assert.ok(related.items.some(item => item.id === 'n-2'));

  const graph = buildKnowledgeGraph(state);
  assert.ok(graph.nodes.some(n => n.id === 'knowledge:n-1'));
  assert.ok(graph.nodes.some(n => n.id === 'tag:algorithms'));
  assert.ok(graph.edges.some(e => e.kind === 'explicit' && e.source === 'knowledge:n-2' && e.target === 'knowledge:n-1'));
  assert.ok(graph.edges.some(e => e.kind === 'structure' && e.source === 'course:c-1' && e.target === 'task:t-1'));
});

test('cached note links resolve against the latest titles and IDs after rename or deletion', async () => {
  const { extractNoteLinks } = await server.ssrLoadModule('/src/utils/noteLinks.ts');
  const source = { id: 'source', title: 'Source', content: '[[Target|Alias]] and @[Saved](synapse://knowledge/destination) and `[[ignored]]`.' };
  const target = { id: 'destination', title: 'Target' };
  const state = { knowledgeItems: [source, target] };
  assert.deepEqual(extractNoteLinks(source, state).map(link => link.id), ['destination', 'destination']);

  const renamed = { knowledgeItems: [source, { ...target, title: 'Renamed' }] };
  const [wiki, mention] = extractNoteLinks(source, renamed);
  assert.equal(wiki.id, null);
  assert.equal(wiki.label, 'Alias');
  assert.equal(mention.label, 'Renamed');
  assert.equal(extractNoteLinks(source, { knowledgeItems: [source] })[1].unresolved, true);
});
test('embedded whiteboards round-trip in Markdown, compact strokes, hit-test cleanly, and stay out of AI payloads', async () => {
  const {
    parseWhiteboardAlt,
    formatWhiteboardAlt,
    extractWhiteboardIds,
    compactStrokePoints,
    hitTestWhiteboardElement,
    computeWhiteboardBounds,
    WHITEBOARD_BLANK_SRC,
  } = await server.ssrLoadModule('/src/utils/whiteboard.ts');
  const { stripNoteImages } = await server.ssrLoadModule('/src/utils/noteImages.ts');
  const { records } = await server.ssrLoadModule('/src/services/brainRetrieval.ts');

  const previewRef = 'synapse-img:abcdef0123456789abcdef0123456789.png';
  const markdown = `Intro\n\n![${formatWhiteboardAlt('wb-abc', 'System Architecture', 520)}](${previewRef})\n\n![${formatWhiteboardAlt('wb-empty', 'Scratchpad')}](${WHITEBOARD_BLANK_SRC})`;
  const parsed = manager.parse(markdown);
  const boards = allNodes(parsed).filter(n => n.type === 'whiteboard');
  assert.equal(boards.length, 2);
  assert.equal(boards[0].attrs.boardId, 'wb-abc');
  assert.equal(boards[0].attrs.title, 'System Architecture');
  assert.equal(boards[0].attrs.width, 520);
  assert.equal(boards[0].attrs.src, previewRef);
  assert.equal(boards[1].attrs.boardId, 'wb-empty');
  assert.equal(boards[1].attrs.src, WHITEBOARD_BLANK_SRC);
  assert.deepEqual(manager.parse(manager.serialize(parsed)), parsed);
  assert.deepEqual(extractWhiteboardIds(manager.serialize(parsed)), ['wb-abc', 'wb-empty']);
  assert.equal(stripNoteImages(markdown).trim(), 'Intro');

  assert.deepEqual(parseWhiteboardAlt('wb:wb-1|Diagram|320'), { boardId: 'wb-1', title: 'Diagram', width: 320 });
  assert.equal(parseWhiteboardAlt('plain-image'), null);

  const compacted = compactStrokePoints([[0, 0, 0.5], [0.2, 0.2, 0.51], [10.44, 20.66, 0.723]]);
  assert.deepEqual(compacted, [[0, 0, 0.5], [10.4, 20.7, 0.72]]);

  const stroke = { id: 's1', kind: 'pen', color: '#0f172a', size: 4, points: [[0, 0, 0.5], [100, 0, 0.6]] };
  assert.equal(hitTestWhiteboardElement(null, stroke, [50, 3], 6), true);
  assert.equal(hitTestWhiteboardElement(null, stroke, [50, 30], 6), false);

  const bounds = computeWhiteboardBounds([stroke, { id: 'r1', kind: 'rect', color: '#2563eb', size: 4, a: [20, 10], b: [140, 80] }]);
  assert.ok(bounds && bounds.width >= 140 && bounds.height >= 80);

  const retrieved = records({
    tasks: [], habits: [], journalEntries: [], trackerItems: [], events: [], workspaces: [], noteFolders: [], chatHistory: [],
    openRouterKey: '', selectedModel: '', theme: 'light', sections: [], subsections: {},
    knowledgeItems: [{
      id: 'n-wb',
      subject: 'Arch Notes',
      title: 'Arch Notes',
      content: markdown,
      summary: 'Intro',
      status: 'Synthesized',
      startDate: '2026-11-27',
      endDate: '2026-11-27',
      whiteboards: { 'wb-abc': { version: 1, theme: 'light', background: 'dots', elements: [stroke], updatedAt: '2026-11-27T00:00:00.000Z' } },
    }],
  }, 'knowledge');
  assert.equal(retrieved.length, 1);
  assert.equal(retrieved[0].data.whiteboards, undefined);
});

test('paragraph and heading indentation round-trips in Tiptap Markdown and source textarea helper', async () => {
  const { indentTextareaLines } = await server.ssrLoadModule('/src/components/noteIndent.ts');

  const md = [
    '\u2003\u2003Indented **paragraph**',
    '',
    '## \u200B\u2003Indented heading',
    '',
    '\u2003&nbsp;',
    '',
    'Normal paragraph',
  ].join('\n');
  const parsed = manager.parse(md);
  const blocks = parsed.content;
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[0].attrs.indent, 2);
  assert.equal(blocks[0].content[1].marks[0].type, 'bold');
  assert.equal(blocks[1].type, 'heading');
  assert.equal(blocks[1].attrs.level, 2);
  assert.equal(blocks[1].attrs.indent, 1);
  assert.equal(blocks[2].type, 'paragraph');
  assert.equal(blocks[2].attrs.indent, 1);
  assert.deepEqual(blocks[2].content, []);
  assert.equal(blocks[3].type, 'paragraph');
  assert.equal(blocks[3].attrs?.indent ?? 0, 0);

  const serialized = manager.serialize(parsed);
  assert.deepEqual(manager.parse(serialized), parsed);

  // Source mode textarea Tab / Shift+Tab helper
  const single = indentTextareaLines('hello world', 5, 5, false);
  assert.equal(single.value, 'hello   world');
  assert.equal(single.selectionStart, 7);
  assert.equal(single.selectionEnd, 7);

  const multi = indentTextareaLines('line 1\nline 2\nline 3', 2, 11, false);
  assert.equal(multi.value, '  line 1\n  line 2\nline 3');
  assert.equal(multi.selectionStart, 4);
  assert.equal(multi.selectionEnd, 15);

  const outdented = indentTextareaLines(multi.value, multi.selectionStart, multi.selectionEnd, true);
  assert.equal(outdented.value, 'line 1\nline 2\nline 3');
  assert.equal(outdented.selectionStart, 2);
  assert.equal(outdented.selectionEnd, 11);

  const tabOutdent = indentTextareaLines('\tline 1', 1, 1, true);
  assert.equal(tabOutdent.value, 'line 1');
  assert.equal(tabOutdent.selectionStart, 0);
});

test('bullet, ordered, and task lists follow indentation in Markdown and editor commands', async () => {
  const {
    CommandManager,
    extensions: coreExts,
    getExtensionField,
    getSchema,
    resolveExtensions,
    sortExtensions,
  } = await import('@tiptap/core');
  const { EditorState, TextSelection } = await import('@tiptap/pm/state');

  // 1. Markdown round-trip with indented bullet, ordered, and task lists (plus nested items).
  const md = [
    'Discreteness',
    '',
    '\u2003Discrete: description',
    '',
    '\u2003\u2003Examples:',
    '',
    '\u2003\u2003- Chess',
    '\u2003\u2003  - 8x8 board',
    '\u2003\u2003- Go',
    '',
    '\u2003\u20031. First',
    '\u2003\u20032. Second',
    '',
    '\u2003- [ ] Todo',
    '\u2003  - [x] Done',
    '',
    '- Unindented bullet',
  ].join('\n');

  const parsed = manager.parse(md);
  assert.equal(parsed.content[3].type, 'bulletList');
  assert.equal(parsed.content[3].attrs.indent, 2);
  assert.equal(parsed.content[3].content[0].content[0].attrs?.indent ?? 0, 0);
  assert.equal(parsed.content[3].content[0].content[1].type, 'bulletList');
  assert.equal(parsed.content[3].content[0].content[1].attrs?.indent ?? 0, 0);
  assert.equal(parsed.content[4].type, 'orderedList');
  assert.equal(parsed.content[4].attrs.indent, 2);
  assert.equal(parsed.content[5].type, 'taskList');
  assert.equal(parsed.content[5].attrs.indent, 1);
  assert.equal(parsed.content[6].type, 'bulletList');
  assert.equal(parsed.content[6].attrs?.indent ?? 0, 0);

  const serialized = manager.serialize(parsed);
  assert.deepEqual(manager.parse(serialized), parsed);

  // 2. Input rules (- , 1. , [ ] ) preserve paragraph indent on the created list and reset inner paragraph indent.
  const exts = [coreExts.Commands, ...noteExtensions()];
  const schema = getSchema(exts);
  const resolved = sortExtensions(resolveExtensions(exts));

  const runListInputRule = (extName, typedText, indent, prevBlocks = []) => {
    const p = schema.node('paragraph', { indent }, [schema.text(typedText)]);
    const doc = schema.node('doc', null, [...prevBlocks, p]);
    const cursorPos = doc.content.size - 1;
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, cursorPos) });
    const ext = resolved.find(e => e.name === extName);
    const rules = ext.config.addInputRules.call({ name: extName, type: schema.nodes[extName], options: ext.options });
    const match = rules[0].find.exec(typedText);
    assert.ok(match, `expected input rule match for ${typedText}`);
    const tr = state.tr;
    const chainState = new Proxy(state, { get: (target, prop) => (prop === 'tr' ? tr : target[prop]) });
    rules[0].handler({ state: chainState, range: { from: cursorPos - typedText.length, to: cursorPos }, match });
    return state.apply(tr).doc.toJSON();
  };

  // Unindented list before an indented paragraph must stay separate rather than swallowing the indented bullet.
  const unindentedList = schema.node('bulletList', null, [
    schema.node('listItem', null, [schema.node('paragraph', null, [schema.text('top')])]),
  ]);
  const bulletFromInput = runListInputRule('bulletList', '- ', 2, [unindentedList]);
  assert.equal(bulletFromInput.content.length, 2);
  assert.equal(bulletFromInput.content[0].attrs?.indent ?? 0, 0);
  assert.equal(bulletFromInput.content[1].type, 'bulletList');
  assert.equal(bulletFromInput.content[1].attrs.indent, 2);
  assert.equal(bulletFromInput.content[1].content[0].content[0].attrs?.indent ?? 0, 0);

  const orderedFromInput = runListInputRule('orderedList', '1. ', 2);
  assert.equal(orderedFromInput.content[0].type, 'orderedList');
  assert.equal(orderedFromInput.content[0].attrs.indent, 2);
  assert.equal(orderedFromInput.content[0].content[0].content[0].attrs?.indent ?? 0, 0);

  const taskFromInput = runListInputRule('taskItem', '[ ] ', 1);
  assert.equal(taskFromInput.content[0].type, 'taskList');
  assert.equal(taskFromInput.content[0].attrs.indent, 1);
  assert.equal(taskFromInput.content[0].content[0].content[0].attrs?.indent ?? 0, 0);

  // 3. Toggle, indentNote, outdentNote, and lift preserve list indentation end-to-end.
  let state = null;
  const fakeEditor = {
    isEditable: true,
    isDestroyed: false,
    schema,
    options: { parseOptions: {} },
    extensionStorage: {},
    emit: () => {},
    get state() { return state; },
    view: { dispatch: tr => { state = state.apply(tr); } },
    isActive: name => {
      const { $from } = state.selection;
      for (let d = $from.depth; d >= 0; d--) {
        if ($from.node(d).type.name === name) return true;
      }
      return false;
    },
  };
  const commandsMap = resolved.reduce((acc, ext) => {
    const fn = getExtensionField(ext, 'addCommands', { name: ext.name, options: ext.options, storage: {}, editor: fakeEditor, type: schema.nodes[ext.name] });
    return fn ? { ...acc, ...fn() } : acc;
  }, {});
  const plugins = resolved.flatMap(ext => {
    const fn = getExtensionField(ext, 'addProseMirrorPlugins', { name: ext.name, options: ext.options, storage: {}, editor: fakeEditor, type: schema.nodes[ext.name] });
    return fn ? fn() : [];
  });
  fakeEditor.extensionManager = { commands: commandsMap, plugins, attributes: [], splittableMarks: [], extensions: resolved };
  const initialDoc = schema.node('doc', null, [schema.node('paragraph', { indent: 2 }, [schema.text('First')])]);
  state = EditorState.create({ doc: initialDoc, selection: TextSelection.create(initialDoc, 6), plugins });
  Object.defineProperty(fakeEditor, 'commands', { get: () => new CommandManager({ editor: fakeEditor }).commands });
  Object.defineProperty(fakeEditor, 'chain', { get: () => () => new CommandManager({ editor: fakeEditor }).chain() });
  Object.defineProperty(fakeEditor, 'can', { get: () => () => new CommandManager({ editor: fakeEditor }).can() });

  fakeEditor.commands.toggleBulletList();
  assert.equal(state.doc.child(0).type.name, 'bulletList');
  assert.equal(state.doc.child(0).attrs.indent, 2);

  fakeEditor.commands.toggleOrderedList();
  assert.equal(state.doc.child(0).type.name, 'orderedList');
  assert.equal(state.doc.child(0).attrs.indent, 2);

  fakeEditor.commands.toggleTaskList();
  assert.equal(state.doc.child(0).type.name, 'taskList');
  assert.equal(state.doc.child(0).attrs.indent, 2);

  // Outdenting top-level task list reduces indent 2 -> 1, then toggling off keeps indent 1 on paragraph.
  fakeEditor.commands.outdentNote();
  assert.equal(state.doc.child(0).attrs.indent, 1);
  fakeEditor.commands.toggleTaskList();
  assert.equal(state.doc.child(0).type.name, 'paragraph');
  assert.equal(state.doc.child(0).attrs.indent, 1);

  // Indenting first bullet item shifts list 1 -> 2; second item nests & un-nests; outdent splits & indent rejoins.
  fakeEditor.commands.toggleBulletList();
  fakeEditor.commands.indentNote();
  assert.equal(state.doc.child(0).attrs.indent, 2);

  fakeEditor.commands.splitListItem('listItem');
  state = state.apply(state.tr.insertText('Second'));
  fakeEditor.commands.indentNote();
  assert.equal(state.doc.child(0).child(0).child(1).type.name, 'bulletList');

  fakeEditor.commands.outdentNote();
  assert.equal(state.doc.child(0).childCount, 2);
  assert.equal(state.doc.child(0).attrs.indent, 2);

  fakeEditor.commands.outdentNote();
  assert.equal(state.doc.child(0).attrs.indent, 2);
  assert.equal(state.doc.child(1).type.name, 'bulletList');
  assert.equal(state.doc.child(1).attrs.indent, 1);

  fakeEditor.commands.indentNote();
  assert.equal(state.doc.child(0).attrs.indent, 2);
  assert.equal(state.doc.child(0).childCount, 2);

  // Pressing Enter on an empty item inside an indented list exits to a paragraph with the same indent.
  fakeEditor.commands.splitListItem('listItem');
  assert.equal(state.doc.child(0).childCount, 3);
  fakeEditor.commands.liftEmptyBlock();
  assert.equal(state.doc.child(1).type.name, 'paragraph');
  assert.equal(state.doc.child(1).attrs.indent, 2);
});

test('note typography converts arrows, dashes, ellipsis, and symbols outside code', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { EditorState, TextSelection } = await import('@tiptap/pm/state');
  const { NoteTypography } = await server.ssrLoadModule('/src/components/noteTypography.ts');

  const schema = getSchema(noteExtensions());
  const rules = NoteTypography.config.addInputRules.call({ name: 'noteTypography', options: {} });

  const applyTyping = (initialText, extraChar, options = {}) => {
    const marks = options.inlineCode ? [schema.marks.code.create()] : undefined;
    const content = initialText ? [schema.text(initialText, marks)] : [];
    const block = options.codeBlock
      ? schema.node('codeBlock', null, content)
      : schema.node('paragraph', null, content);
    const doc = schema.node('doc', null, [block]);
    const endPos = 1 + initialText.length;
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, endPos) });

    // Simulate inserting extraChar and running matching NoteTypography input rule
    const tr = state.tr.insertText(extraChar, endPos, endPos);
    state = state.apply(tr);
    const cursor = state.selection.from;
    const textBefore = state.doc.textBetween(1, cursor, '\n', '\0');
    for (const rule of rules) {
      const match = rule.find.exec(textBefore);
      if (match) {
        const range = { from: cursor - match[0].length, to: cursor };
        const ruleTr = state.tr;
        const chainState = new Proxy(state, { get: (target, prop) => (prop === 'tr' ? ruleTr : target[prop]) });
        const result = rule.handler({ state: chainState, range, match, chain: () => ({}), commands: {}, can: () => ({}) });
        if (result !== null) {
          state = state.apply(ruleTr);
          break;
        }
      }
    }
    return state.doc.textContent;
  };

  assert.equal(applyTyping('a -', '>'), 'a →');
  assert.equal(applyTyping('a —', '>'), 'a →');
  assert.equal(applyTyping('a <', '-'), 'a ←');
  assert.equal(applyTyping('a ←', '>'), 'a ↔');
  assert.equal(applyTyping('a =', '>'), 'a ⇒');
  assert.equal(applyTyping('a ≤', '>'), 'a ⇔');
  assert.equal(applyTyping('wait -', '-'), 'wait —');
  assert.equal(applyTyping('wait ..', '.'), 'wait …');
  assert.equal(applyTyping('a !', '='), 'a ≠');
  assert.equal(applyTyping('a <', '='), 'a ≤');
  assert.equal(applyTyping('a >', '='), 'a ≥');
  assert.equal(applyTyping('a ~', '='), 'a ≈');
  assert.equal(applyTyping('a +', '-'), 'a ±');
  assert.equal(applyTyping('(c', ')'), '©');
  assert.equal(applyTyping('(r', ')'), '®');
  assert.equal(applyTyping('(tm', ')'), '™');

  // Code blocks and inline code must remain untouched.
  assert.equal(applyTyping('a -', '>', { codeBlock: true }), 'a ->');
  assert.equal(applyTyping('a -', '-', { codeBlock: true }), 'a --');
  assert.equal(applyTyping('a -', '>', { inlineCode: true }), 'a ->');
});
