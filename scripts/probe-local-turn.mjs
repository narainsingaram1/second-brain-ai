// Runs one Synapse chat turn against the local Ollama server and reports what each model request cost.
// Usage: node scripts/probe-local-turn.mjs ["your message"] [model]
import { createServer } from 'vite';

const prompt = process.argv[2] || 'Which resume version should I send for the Ovo Talent application, and add a task to send it Friday?';
const model = process.argv[3] || 'qwen3.5:4b';
const store = new Map([['synapse.ollamaModel', model]]);
globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
globalThis.localStorage = globalThis.window.localStorage;

const server = await createServer({ cacheDir: '/tmp/synapse-probe-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { AutonomousBrainAgent } = await server.ssrLoadModule('/src/services/agentDispatcher.ts');
const { OLLAMA_PROVIDER_BASE, OLLAMA_KEY_PLACEHOLDER } = await server.ssrLoadModule('/src/services/providerTransport.ts');

const realFetch = globalThis.fetch;
const start = Date.now();
let n = 0;
globalThis.fetch = async (url, init = {}) => {
  if (!String(url).includes('11434') || !init.body) return realFetch(url, init);
  const body = JSON.parse(init.body);
  const id = ++n;
  const t0 = Date.now();
  const res = await realFetch(url, init);
  const ttfb = Date.now() - t0;
  const chars = { system: JSON.stringify(body.messages?.[0] ?? '').length, tools: JSON.stringify(body.tools ?? []).length, rest: JSON.stringify(body.messages?.slice(1) ?? []).length };
  const toolNames = (body.tools || []).map((t) => t.function.name);
  console.log(`#${id} ${String(url).replace(/.*11434/, '')} model=${body.model} stream=${!!body.stream} tools=${toolNames.length} chars(system/tools/messages)=${chars.system}/${chars.tools}/${chars.rest} ~tokens=${Math.round((chars.system + chars.tools + chars.rest) / 3.6)} first_byte=${(ttfb / 1000).toFixed(1)}s at=${((t0 - start) / 1000).toFixed(1)}s`);
  console.log(`   tools: ${toolNames.join(', ')}`);
  return res;
};

const today = new Date();
const day = (d) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + d).toISOString().slice(0, 10);
const state = {
  userId: 'probe', theme: 'dark', openRouterKey: OLLAMA_KEY_PLACEHOLDER, selectedModel: model, sections: [], subsections: {},
  tasks: Array.from({ length: 25 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}: follow up on item ${i}`, completed: i % 4 === 0, dueDate: day(i % 7), priority: ['low', 'medium', 'high'][i % 3], createdAt: today.toISOString() })),
  habits: Array.from({ length: 5 }, (_, i) => ({ id: `h${i}`, name: `Habit ${i}`, frequency: 'daily', completedDates: [day(-1)], createdAt: today.toISOString() })),
  journalEntries: [],
  knowledgeItems: Array.from({ length: 15 }, (_, i) => ({ id: `k${i}`, title: `Note ${i}`, content: `Some notes about subject ${i}. `.repeat(10), type: 'note', createdAt: today.toISOString(), updatedAt: today.toISOString() })),
  chatHistory: [],
};

const result = await AutonomousBrainAgent.execute(prompt, state, OLLAMA_KEY_PLACEHOLDER, model, {
  providerBase: OLLAMA_PROVIDER_BASE,
  onStep: () => {},
});
console.log(`total ${((Date.now() - start) / 1000).toFixed(1)}s, status ${result.status}`);
console.log(`answer: ${String(result.queryAnswer).slice(0, 300)}`);
await server.close();
