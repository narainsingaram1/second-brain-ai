// Google AI Studio (Gemini) as the chat provider, and the user's own voice sent to a model that hears audio.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ cacheDir: '/tmp/synapse-gemini-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const transport = await server.ssrLoadModule('/src/services/providerTransport.ts');
const { testOpenRouterKey, queryOpenRouterWithTools, FAST_MODEL, DEFAULT_MODEL } = await server.ssrLoadModule('/src/services/openrouter.ts');
const { AutonomousBrainAgent, HEARD_NOTE } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
const { webSearch } = await server.ssrLoadModule('/src/services/webTools.ts');
const { GEMINI_PROVIDER_BASE, GEMINI_DEFAULT_MODEL, GEMINI_FAST_MODEL, GEMINI_EMBEDDING_MODEL, providerFetch, validProviderModel, isGeminiProvider } = transport;

const capture = () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    return Response.json({ choices: [{ message: { content: 'hello' } }], data: [{ index: 0, embedding: [0.1, 0.2] }] });
  };
  return calls;
};

test('Gemini models are named plainly and the endpoint is recognized', () => {
  assert.equal(isGeminiProvider(GEMINI_PROVIDER_BASE), true);
  assert.equal(isGeminiProvider('https://openrouter.ai/api/v1'), false);
  assert.equal(validProviderModel(GEMINI_DEFAULT_MODEL, GEMINI_PROVIDER_BASE), true);
});

test('chat goes to Google with only the headers it accepts, and OpenRouter-only fields and model names are translated', async () => {
  const previous = globalThis.fetch;
  try {
    const calls = capture();
    const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }];
    await queryOpenRouterWithTools([{ role: 'user', content: 'hi' }], tools, 'gemini-key', GEMINI_DEFAULT_MODEL, undefined, 'auto', undefined, { onText() {} }, GEMINI_PROVIDER_BASE);
    assert.equal(calls[0].url, `${GEMINI_PROVIDER_BASE}/chat/completions`);
    assert.equal(calls[0].init.headers.Authorization, 'Bearer gemini-key');
    assert.equal(calls[0].init.headers['HTTP-Referer'], undefined, 'Google refuses OpenRouter attribution headers in browsers');
    assert.equal(calls[0].init.headers['X-Title'], undefined);
    assert.equal(calls[0].body.model, GEMINI_DEFAULT_MODEL);
    assert.deepEqual(calls[0].body.tools, tools);
    assert.equal(calls[0].body.usage, undefined);
    await providerFetch('chat/completions', 'gemini-key', { model: FAST_MODEL, plugins: [{ id: 'web' }], reasoning: { enabled: false }, usage: { include: true } }, undefined, GEMINI_PROVIDER_BASE);
    assert.equal(calls[1].body.model, GEMINI_FAST_MODEL, 'a quick background job uses the fast Gemini model');
    assert.equal(calls[1].body.plugins, undefined); assert.equal(calls[1].body.reasoning, undefined); assert.equal(calls[1].body.usage, undefined);
    await providerFetch('chat/completions', 'gemini-key', { model: DEFAULT_MODEL }, undefined, GEMINI_PROVIDER_BASE);
    assert.equal(calls[2].body.model, GEMINI_DEFAULT_MODEL);
    await providerFetch('chat/completions', 'gemini-key', { model: 'google/gemini-3.8-flash' }, undefined, GEMINI_PROVIDER_BASE);
    assert.equal(calls[3].body.model, 'gemini-3.8-flash');
    await providerFetch('embeddings', 'gemini-key', { model: 'openai/text-embedding-3-small', input: ['x'] }, undefined, GEMINI_PROVIDER_BASE);
    assert.equal(calls[4].body.model, GEMINI_EMBEDDING_MODEL);
    // OpenRouter still gets its attribution headers.
    await providerFetch('chat/completions', 'or-key', { model: DEFAULT_MODEL }, undefined, transport.DEFAULT_PROVIDER_BASE);
    assert.equal(calls[5].init.headers['X-Title'], 'Synapse Second Brain');
  } finally { globalThis.fetch = previous; }
});

test('the key test checks a Gemini key with a small Gemini request', async () => {
  const previous = globalThis.fetch;
  try {
    const calls = capture();
    assert.equal((await testOpenRouterKey('gemini-key', GEMINI_DEFAULT_MODEL, GEMINI_PROVIDER_BASE)).success, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GEMINI_PROVIDER_BASE}/chat/completions`);
    assert.equal(calls[0].body.model, GEMINI_DEFAULT_MODEL);
    assert.equal(calls[0].init.headers['HTTP-Referer'], undefined);
  } finally { globalThis.fetch = previous; }
});

test('a voice turn sends the user\'s recording with the transcript, and saves only the transcript', async () => {
  const previous = globalThis.fetch;
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: 'Sure, moved it.' } }] }); };
    const state = { userId: 'u', tasks: [], habits: [], journalEntries: [], knowledgeItems: [], sections: [], subsections: {}, chatHistory: [], openRouterKey: 'k', selectedModel: GEMINI_DEFAULT_MODEL, theme: 'light' };
    const audio = { data: 'UklGRgAAAABXQVZF', format: 'wav' };
    const result = await AutonomousBrainAgent.execute('move my lab to friday', state, 'k', GEMINI_DEFAULT_MODEL, { audio, providerBase: GEMINI_PROVIDER_BASE });
    const last = bodies[0].messages.at(-1);
    assert.ok(Array.isArray(last.content));
    assert.deepEqual(last.content.at(-1), { type: 'input_audio', input_audio: audio });
    assert.equal(last.content.at(-2).text, HEARD_NOTE);
    assert.ok(last.content.some(p => p.type === 'text' && /move my lab to friday/.test(p.text)), 'the transcript is still there');
    assert.ok(!JSON.stringify(result).includes(audio.data), 'the recording is never part of what is kept');
    // Without audio, nothing extra is sent.
    bodies.length = 0;
    await AutonomousBrainAgent.execute('hello', state, 'k', GEMINI_DEFAULT_MODEL, { providerBase: GEMINI_PROVIDER_BASE });
    assert.ok(!JSON.stringify(bodies[0].messages.at(-1)).includes('input_audio'));
  } finally { globalThis.fetch = previous; }
});

test('search on Google AI Studio without Exa says how to turn it on instead of inventing results', async () => {
  await assert.rejects(webSearch(['anything'], 'k', GEMINI_DEFAULT_MODEL, new AbortController().signal, GEMINI_PROVIDER_BASE), /needs an Exa key/);
});
