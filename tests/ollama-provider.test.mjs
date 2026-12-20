// Local Ollama as a free, key-less, multimodal chat provider on desktop and local web.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  cacheDir: '/tmp/synapse-ollama-test-cache',
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
after(() => server.close());

const transport = await server.ssrLoadModule('/src/services/providerTransport.ts');
const {
  testOpenRouterKey,
  queryOpenRouterWithTools,
  modelSupportsImages,
  FAST_MODEL,
  DEFAULT_MODEL,
} = await server.ssrLoadModule('/src/services/openrouter.ts');
const { webSearch } = await server.ssrLoadModule('/src/services/webTools.ts');

const {
  OLLAMA_PROVIDER_BASE,
  OLLAMA_DEFAULT_MODEL,
  OLLAMA_KEY_PLACEHOLDER,
  isOllamaProvider,
  validProviderModel,
  providerFetch,
  ollamaModelFor,
  setOllamaThink,
} = transport;
const { AutonomousBrainAgent, LOCAL_COMPACT_INSTRUCTIONS } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');

const capture = (models = [{ id: 'qwen3.5:9b' }, { id: 'gemma4:12b' }]) => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    if (String(url).endsWith('/models')) return Response.json({ data: models });
    return Response.json({ choices: [{ message: { content: 'hello from local ollama' } }] });
  };
  return calls;
};

test('Ollama endpoint and model names are recognized', () => {
  assert.equal(isOllamaProvider(OLLAMA_PROVIDER_BASE), true);
  assert.equal(isOllamaProvider('http://127.0.0.1:11434/v1'), true);
  assert.equal(isOllamaProvider('https://openrouter.ai/api/v1'), false);
  assert.equal(validProviderModel(OLLAMA_DEFAULT_MODEL, OLLAMA_PROVIDER_BASE), true);
  assert.equal(validProviderModel('gemma4:12b', OLLAMA_PROVIDER_BASE), true);
  assert.equal(validProviderModel('bad model', OLLAMA_PROVIDER_BASE), false);
});

test('Ollama requests work without an API key and strip OpenRouter-only fields', async () => {
  const previous = globalThis.fetch;
  try {
    const calls = capture();
    const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }];
    await queryOpenRouterWithTools(
      [{ role: 'user', content: 'hi' }],
      tools,
      '',
      OLLAMA_DEFAULT_MODEL,
      undefined,
      'auto',
      undefined,
      { onText() {} },
      OLLAMA_PROVIDER_BASE,
    );
    assert.equal(calls[0].url, `${OLLAMA_PROVIDER_BASE}/chat/completions`);
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${OLLAMA_KEY_PLACEHOLDER}`);
    assert.equal(calls[0].init.headers['HTTP-Referer'], undefined);
    assert.equal(calls[0].init.headers['X-Title'], undefined);
    assert.equal(calls[0].body.model, OLLAMA_DEFAULT_MODEL);
    assert.deepEqual(calls[0].body.tools, tools);
    assert.equal(calls[0].body.usage, undefined);

    // Background jobs naming OpenRouter models are translated to the local Ollama model.
    await providerFetch(
      'chat/completions',
      '',
      { model: FAST_MODEL, plugins: [{ id: 'web' }], reasoning: { enabled: false }, usage: { include: true } },
      undefined,
      OLLAMA_PROVIDER_BASE,
    );
    assert.equal(calls[1].body.model, OLLAMA_DEFAULT_MODEL);
    assert.equal(calls[1].body.plugins, undefined);
    assert.equal(calls[1].body.reasoning, undefined);
    assert.equal(calls[1].body.usage, undefined);

    // Default OpenRouter model also maps to the local Ollama model.
    assert.equal(ollamaModelFor(DEFAULT_MODEL), OLLAMA_DEFAULT_MODEL);
    assert.equal(ollamaModelFor('gemma4:12b'), 'gemma4:12b');
  } finally {
    globalThis.fetch = previous;
  }
});

test('Ollama gets text-only message parts as one string so its prompt cache is reused', async () => {
  const previous = globalThis.fetch;
  try {
    const calls = capture();
    const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } };
    await providerFetch('chat/completions', '', { model: 'gemma4:12b', messages: [
      { role: 'system', content: 'rules' },
      { role: 'user', content: [{ type: 'text', text: '<synapse_context>today</synapse_context>' }, { type: 'text', text: 'hey' }] },
      { role: 'user', content: [{ type: 'text', text: 'what is this?' }, image] },
    ] }, undefined, OLLAMA_PROVIDER_BASE);
    const [system, text, withImage] = calls[0].body.messages;
    assert.equal(system.content, 'rules');
    assert.equal(text.content, '<synapse_context>today</synapse_context>\n\nhey');
    assert.deepEqual(withImage.content, [{ type: 'text', text: 'what is this?' }, image]);
  } finally {
    globalThis.fetch = previous;
  }
});

test('Ollama connection test checks /models without requiring an API key', async () => {
  const previous = globalThis.fetch;
  try {
    capture([{ id: 'qwen3.5:9b' }]);
    const ok = await testOpenRouterKey('', 'qwen3.5:9b', OLLAMA_PROVIDER_BASE);
    assert.equal(ok.success, true);
    assert.match(ok.message, /Connected to local Ollama/);

    const missing = await testOpenRouterKey('', 'gemma4:12b', OLLAMA_PROVIDER_BASE);
    assert.equal(missing.success, false);
    assert.match(missing.message, /not downloaded yet/);
  } finally {
    globalThis.fetch = previous;
  }
});

test('Recommended Ollama multimodal models are recognized as vision-capable', async () => {
  const prevStorage = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (k === 'synapse.providerBase' ? OLLAMA_PROVIDER_BASE : null),
      setItem() {},
      removeItem() {},
    },
  };
  try {
    assert.equal(await modelSupportsImages('qwen3.5:9b'), true);
    assert.equal(await modelSupportsImages('gemma4:12b'), true);
    assert.equal(await modelSupportsImages('ministral-3:8b'), true);
    assert.equal(await modelSupportsImages('qwen3-vl:8b'), true);
  } finally {
    globalThis.window = prevStorage;
  }
});

test('Ollama disables hidden thinking by default and always disables it for background jobs', async () => {
  const previous = globalThis.fetch;
  const prevStorage = globalThis.window;
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
  };
  try {
    const calls = capture();
    // Default (Fast mode): reasoning_effort is "none"
    await providerFetch('chat/completions', '', { model: 'gemma4:12b', messages: [{ role: 'user', content: 'hi' }] }, undefined, OLLAMA_PROVIDER_BASE);
    assert.equal(calls[0].body.reasoning_effort, 'none');

    // Thinking enabled: interactive chat omits reasoning_effort: "none", but background job still skips thinking.
    setOllamaThink(true);
    await providerFetch('chat/completions', '', { model: 'gemma4:12b', messages: [{ role: 'user', content: 'hi' }] }, undefined, OLLAMA_PROVIDER_BASE);
    assert.equal(calls[1].body.reasoning_effort, undefined);

    await providerFetch('chat/completions', '', { model: FAST_MODEL, messages: [{ role: 'user', content: 'title' }] }, undefined, OLLAMA_PROVIDER_BASE);
    assert.equal(calls[2].body.reasoning_effort, 'none');
    assert.equal(calls[2].body.model, OLLAMA_DEFAULT_MODEL);
  } finally {
    globalThis.fetch = previous;
    globalThis.window = prevStorage;
  }
});

test('Ollama uses compact instructions and core tools with load_tools by default', async () => {
  const previous = globalThis.fetch;
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init = {}) => {
      bodies.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: { content: 'Done!' } }] });
    };
    const state = {
      userId: 'u',
      tasks: [],
      habits: [],
      journalEntries: [],
      knowledgeItems: [],
      sections: [],
      subsections: {},
      chatHistory: [],
      openRouterKey: OLLAMA_KEY_PLACEHOLDER,
      selectedModel: 'gemma4:12b',
      theme: 'light',
    };
    await AutonomousBrainAgent.execute('hello', state, OLLAMA_KEY_PLACEHOLDER, 'gemma4:12b', { providerBase: OLLAMA_PROVIDER_BASE });
    const sent = bodies[0];
    assert.equal(sent.messages[0].role, 'system');
    assert.ok(sent.messages[0].content.includes(LOCAL_COMPACT_INSTRUCTIONS.slice(0, 40)));
    assert.ok(sent.tools.some((t) => t.function.name === 'load_tools'));
    assert.ok(sent.tools.length <= 10, `expected compact tool set, got ${sent.tools.length}`);
    assert.equal(sent.reasoning_effort, 'none');
  } finally {
    globalThis.fetch = previous;
  }
});

const localState = (chatHistory = []) => ({
  userId: 'u', tasks: [], habits: [], journalEntries: [], knowledgeItems: [], sections: [], subsections: {},
  chatHistory, openRouterKey: OLLAMA_KEY_PLACEHOLDER, selectedModel: 'qwen3.5:4b', theme: 'light',
});
const chatOf = (count) => Array.from({ length: count }, (_, i) => ({
  id: `m${i}`, role: i % 2 ? 'assistant' : 'user', content: `message number ${i}`, timestamp: new Date(2026, 0, 1, 0, i).toISOString(),
}));

test('local history drops old messages in blocks so the prompt start stays the same for several turns', async () => {
  const { localHistoryStart, LOCAL_HISTORY_MIN, LOCAL_HISTORY_STEP } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
  for (let n = 0; n <= 60; n++) {
    const start = localHistoryStart(n);
    assert.ok(n - start >= Math.min(n, LOCAL_HISTORY_MIN), `keeps at least ${LOCAL_HISTORY_MIN} of ${n}`);
    assert.ok(n - start <= LOCAL_HISTORY_MIN + LOCAL_HISTORY_STEP, `keeps at most ${LOCAL_HISTORY_MIN + LOCAL_HISTORY_STEP} of ${n}`);
    assert.equal(start % LOCAL_HISTORY_STEP, 0);
  }
  const previous = globalThis.fetch;
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init = {}) => {
      bodies.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: { content: 'Done!' } }] });
    };
    // Two consecutive turns past the old 12-message window: the second prompt must extend the first.
    await AutonomousBrainAgent.execute('next', localState(chatOf(22)), OLLAMA_KEY_PLACEHOLDER, 'qwen3.5:4b', { providerBase: OLLAMA_PROVIDER_BASE });
    await AutonomousBrainAgent.execute('next', localState(chatOf(24)), OLLAMA_KEY_PLACEHOLDER, 'qwen3.5:4b', { providerBase: OLLAMA_PROVIDER_BASE });
    const [first, second] = bodies.map((b) => b.messages.slice(0, -1).map((m) => JSON.stringify(m)));
    assert.deepEqual(second.slice(0, first.length), first);
  } finally {
    globalThis.fetch = previous;
  }
});

test('a local turn keeps one tool list: load_tools sends definitions back and the tool can then be called', async () => {
  const previous = globalThis.fetch;
  try {
    const bodies = [];
    const replies = [
      { content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'load_tools', arguments: JSON.stringify({ tools: ['create_note'] }) } }] },
      { content: '', tool_calls: [{ id: 't2', type: 'function', function: { name: 'create_note', arguments: JSON.stringify({ title: 'Groceries', content: 'milk, eggs' }) } }] },
      { content: 'Saved your Groceries note.' },
    ];
    globalThis.fetch = async (_url, init = {}) => {
      bodies.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: replies[Math.min(bodies.length - 1, replies.length - 1)] }] });
    };
    await AutonomousBrainAgent.execute('make a groceries note', localState(), OLLAMA_KEY_PLACEHOLDER, 'qwen3.5:4b', { providerBase: OLLAMA_PROVIDER_BASE });
    assert.ok(bodies.length >= 3, `expected 3 requests, got ${bodies.length}`);
    const lists = bodies.map((b) => JSON.stringify(b.tools));
    for (const list of lists) assert.equal(list, lists[0], 'the tool list must not change within the turn');
    assert.ok(!bodies[0].tools.some((t) => t.function.name === 'create_note'));
    const loadResult = JSON.parse(bodies[1].messages.find((m) => m.role === 'tool' && m.tool_call_id === 't1').content);
    assert.equal(loadResult.definitions[0].name, 'create_note');
    assert.ok(loadResult.definitions[0].parameters);
    const noteResult = bodies[2].messages.find((m) => m.role === 'tool' && m.tool_call_id === 't2').content;
    assert.doesNotMatch(noteResult, /Unsupported tool/);
    assert.match(noteResult, /"saved"/, 'create_note ran (this test session has no storage, so it reports saved: false)');
  } finally {
    globalThis.fetch = previous;
  }
});

test('web search on local Ollama without Exa explains how to enable it', async () => {
  await assert.rejects(
    webSearch(['anything'], 'ollama', OLLAMA_DEFAULT_MODEL, new AbortController().signal, OLLAMA_PROVIDER_BASE),
    /needs an Exa key/,
  );
});
