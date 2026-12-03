// Filling in a form never waits for the user, whatever its labels say; only the click that commits it does.
// Skipped where Chrome isn't installed (set CHROME_PATH).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromeAvailable, launch, serve } from '../scripts/agent-bench.mjs';
import { cdpChrome, APP } from '../scripts/agent-chrome.mjs';
import { createAgent } from '../extension/agent-core.js';

const agentSource = await readFile(new URL('../extension/page-agent.js', import.meta.url), 'utf8');

test('fields labelled "Confirm email" or "Do you agree…" fill without asking; Submit still asks', { skip: !chromeAvailable() && 'Chrome not installed', timeout: 60_000 }, async () => {
  const server = await serve();
  const cdp = await launch();
  const base = `http://localhost:${server.address().port}`;
  try {
    const tab = await cdpChrome(cdp, agentSource);
    const agent = createAgent(tab.chrome, { openPairing: () => {}, random: () => 'token', cdp: { ready: async () => false, detach: async () => {}, detachAll: async () => {} } });
    const call = request => agent.fromApp(request, APP);
    let page = await call({ type: 'open', url: `${base}/fixtures/application-questions.html` });
    const flagged = page.elements.filter(l => /needs-confirmation/.test(l));
    assert.deepEqual(flagged.map(l => l.replace(/^\[\d+\] /, '')).filter(l => !/Submit application/.test(l)), [], 'only the submit button is flagged');
    assert.equal(flagged.length, 1);
    // Clicking into a field or opening a dropdown before answering doesn't wait for the user either.
    page = await call({ type: 'act', tabId: 1, steps: [{ action: 'click', target: { name: 'Confirm email' } }, { action: 'click', target: { name: 'Do you agree to relocate?' } }] });
    assert.ok(!page.needsConfirmation, `clicking a field asked: ${JSON.stringify(page.needsConfirmation)}`);
    page = await call({ type: 'act', tabId: 1, steps: [
      { action: 'type', target: { name: 'Email' }, text: 'ada@example.com' },
      { action: 'type', target: { name: 'Confirm email' }, text: 'ada@example.com' },
      { action: 'select', target: { name: 'Do you agree to a background check?' }, value: 'Yes, I agree' },
      { action: 'type', target: { name: 'How did you hear about this post?' }, text: 'A friend shared the posting.' },
      { action: 'type', target: { name: 'How would you connect with our team?' }, text: 'Weekly demos.' },
    ] });
    assert.ok(!page.needsConfirmation, `filling the form asked: ${JSON.stringify(page.needsConfirmation)}`);
    assert.equal(page.done.length, 5, JSON.stringify(page.stopped || page.done));
    assert.equal(await tab.evalIn("document.getElementById('confirm-email').value"), 'ada@example.com');
    assert.equal(await tab.evalIn("document.getElementById('background').value"), 'Yes, I agree');
    page = await call({ type: 'act', tabId: 1, steps: [{ action: 'click', target: { name: 'Submit application' } }] });
    assert.ok(page.needsConfirmation, 'submitting still waits for the user');
    assert.equal(await tab.evalIn("document.getElementById('out').textContent"), '');
  } finally {
    await cdp.close();
    server.close();
  }
});
