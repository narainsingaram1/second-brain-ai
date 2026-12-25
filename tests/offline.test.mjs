// The service worker: the network first for pages, saved copies only when it fails, and never the API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
function start() {
  const store = new Map(), handlers = {}; let net = () => { throw new Error('offline'); };
  const key = r => (typeof r === 'string' ? new URL(r, 'https://app.test').href : r.url);
  const cache = { put: async (r, res) => { store.set(key(r), res); }, match: async r => store.get(key(r))?.clone(), keys: async () => [...store.keys()].map(url => ({ url })), delete: async r => store.delete(key(r)) };
  const self = { location: { origin: 'https://app.test' }, addEventListener: (n, f) => { handlers[n] = f; }, skipWaiting() {}, clients: { claim: async () => {} } };
  new Function('self', 'caches', 'fetch', source)(self, { open: async () => cache, keys: async () => [], delete: async () => {} }, async r => net(r));
  const get = async (path, mode = 'no-cors', method = 'GET') => { let answer; handlers.fetch({ request: { url: new URL(path, 'https://app.test').href, mode, method }, respondWith: p => { answer = p; } }); return answer; };
  return { store, get, online: f => { net = f; } };
}
const page = body => new Response(body, { headers: { 'content-type': 'text/html' } }), script = body => new Response(body, { headers: { 'content-type': 'text/javascript' } });
test('a new release is always used online, and the last one opens offline from any address', async () => {
  const sw = start(); sw.online(() => page('v1')); await sw.get('/', 'navigate'); sw.online(() => page('v2'));
  assert.equal(await (await sw.get('/tasks', 'navigate')).text(), 'v2');
  sw.online(() => { throw new Error('offline'); }); assert.equal(await (await sw.get('/notes', 'navigate')).text(), 'v2');
});
test('built files are saved once; a page sent in place of a missing file is not', async () => {
  const sw = start(); let n = 0; sw.online(() => { n++; return script('js'); });
  await sw.get('/assets/a.js'); assert.equal(await (await sw.get('/assets/a.js')).text(), 'js'); assert.equal(n, 1);
  sw.online(() => page('app')); await sw.get('/assets/gone.js'); assert.ok(!sw.store.has('https://app.test/assets/gone.js'));
});
test('the API, other sites, writes and the vault are left alone', async () => {
  const sw = start(); sw.online(() => script('x'));
  for (const args of [['/api/agent'], ['https://openrouter.ai/x'], ['/', 'navigate', 'POST'], ['/vault.html', 'navigate']]) assert.equal(await sw.get(...args), undefined, args[0]);
});
