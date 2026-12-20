// Groq as the main chat provider (OpenAI-compatible endpoint with fast inference and free tier).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ cacheDir: '/tmp/synapse-groq-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());

const transport = await server.ssrLoadModule('/src/services/providerTransport.ts');
const { testOpenRouterKey, queryOpenRouterWithTools, FAST_MODEL, DEFAULT_MODEL } = await server.ssrLoadModule('/src/services/openrouter.ts');
const { webSearch } = await server.ssrLoadModule('/src/services/webTools.ts');
const { GROQ_PROVIDER_BASE, GROQ_DEFAULT_MODEL, GROQ_FAST_MODEL, providerFetch, validProviderModel, isGroqProvider } = transport;

const capture = () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    return Response.json({ choices: [{ message: { content: 'hello' } }], data: [] });
  };
  return calls;
};

test('Groq endpoint and both slashed and unslashed model IDs are recognized', () => {
  assert.equal(isGroqProvider(GROQ_PROVIDER_BASE), true);
  assert.equal(isGroqProvider('https://openrouter.ai/api/v1'), false);
  assert.equal(validProviderModel(GROQ_DEFAULT_MODEL, GROQ_PROVIDER_BASE), true);
  assert.equal(validProviderModel('llama-3.3-70b-versatile', GROQ_PROVIDER_BASE), true);
  assert.equal(validProviderModel('bad model', GROQ_PROVIDER_BASE), false);
});

test('chat goes to Groq without OpenRouter-only fields or attribution headers, preserving native Groq model IDs', async () => {
  const previous = globalThis.fetch;
  try {
    const calls = capture();
    const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }];
    await queryOpenRouterWithTools([{ role: 'user', content: 'hi' }], tools, 'gsk_test_key', GROQ_DEFAULT_MODEL, undefined, 'auto', undefined, { onText() {} }, GROQ_PROVIDER_BASE);
    assert.equal(calls[0].url, `${GROQ_PROVIDER_BASE}/chat/completions`);
    assert.equal(calls[0].init.headers.Authorization, 'Bearer gsk_test_key');
    assert.equal(calls[0].init.headers['HTTP-Referer'], undefined);
    assert.equal(calls[0].init.headers['X-Title'], undefined);
    assert.equal(calls[0].body.model, GROQ_DEFAULT_MODEL);
    assert.deepEqual(calls[0].body.tools, tools);
    assert.equal(calls[0].body.usage, undefined);

    await providerFetch('chat/completions', 'gsk_test_key', { model: FAST_MODEL, plugins: [{ id: 'web' }], reasoning: { enabled: false }, usage: { include: true } }, undefined, GROQ_PROVIDER_BASE);
    assert.equal(calls[1].body.model, GROQ_FAST_MODEL, 'a quick background job uses the fast Groq model');
    assert.equal(calls[1].body.plugins, undefined);
    assert.equal(calls[1].body.reasoning, undefined);
    assert.equal(calls[1].body.usage, undefined);

    await providerFetch('chat/completions', 'gsk_test_key', { model: DEFAULT_MODEL }, undefined, GROQ_PROVIDER_BASE);
    assert.equal(calls[2].body.model, GROQ_DEFAULT_MODEL);

    await providerFetch('chat/completions', 'gsk_test_key', { model: 'openai/gpt-oss-120b' }, undefined, GROQ_PROVIDER_BASE);
    assert.equal(calls[3].body.model, 'openai/gpt-oss-120b', 'native slashed Groq model IDs are kept verbatim');

    await providerFetch('chat/completions', 'gsk_test_key', { model: 'llama-3.3-70b-versatile' }, undefined, GROQ_PROVIDER_BASE);
    assert.equal(calls[4].body.model, 'llama-3.3-70b-versatile');
  } finally {
    globalThis.fetch = previous;
  }
});

test('the key test checks a Groq key with a small Groq request', async () => {
  const previous = globalThis.fetch;
  try {
    const calls = capture();
    assert.equal((await testOpenRouterKey('gsk_test_key', GROQ_DEFAULT_MODEL, GROQ_PROVIDER_BASE)).success, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GROQ_PROVIDER_BASE}/chat/completions`);
    assert.equal(calls[0].body.model, GROQ_DEFAULT_MODEL);
    assert.equal(calls[0].init.headers['HTTP-Referer'], undefined);
  } finally {
    globalThis.fetch = previous;
  }
});

test('search on Groq without Exa says how to turn it on instead of inventing results', async () => {
  await assert.rejects(webSearch(['anything'], 'gsk_test_key', GROQ_DEFAULT_MODEL, new AbortController().signal, GROQ_PROVIDER_BASE), /needs an Exa key/);
});
