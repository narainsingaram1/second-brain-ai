// Iris's hands (src/services/pageControl.ts) in a real Chrome, on a small page with the shapes the app uses: rows with
// the same buttons, windows, "Are you sure?" in three styles, controlled fields, keys, and parts she may not touch.
// Skipped where Chrome isn't installed (set CHROME_PATH to point at one).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { launch, chromeAvailable } from '../scripts/agent-bench.mjs';

const PAGE = `<!doctype html><style>[hidden]{display:none}</style><div class="synapse-app"><aside class="synapse-sidebar"><button>Tasks</button></aside>
<main id="main-content" style="height:300px;overflow:auto"><h1>Tasks</h1>
<div role="group" aria-label="Task view"><button aria-pressed="true" id="list">List</button><button aria-pressed="false" id="board">Board</button></div>
<ul><li><span>Physics essay</span><button class="edit">Edit</button><button class="del">Delete</button></li><li><span>Lab report</span><button class="edit">Edit</button><button class="del">Delete</button></li></ul>
<label>Search<input id="search"></label><label>Sort by<select id="sort"><option value="due">Due date</option><option value="pri">Priority</option></select></label>
<label><input type="checkbox" id="done">Completed</label><button id="none">Does nothing</button><button id="gone" disabled>Publish</button><button id="slow">Slow window</button>
<button id="step">Remove photo</button><button id="alert">Export</button><button id="ask">New section</button>
<label>API key<input id="key"></label><input type="password" aria-label="Pin" id="pw">
<section data-iris-off="Permissions: only the user decides."><label><input type="checkbox" id="perm">Ask before every change</label></section>
<div style="height:1500px"></div><h2>Far below</h2></main></div>
<div class="iris-dock"><button>Stop Iris</button></div>
<div id="win" role="dialog" aria-modal="true" aria-label="Edit task" hidden><h2>Edit task</h2><input aria-label="Title" value="Physics essay"><button id="save">Save</button></div>
<script>{
window.log=[];const $=s=>document.querySelector(s),on=(s,f,t='click')=>document.querySelectorAll(s).forEach(e=>e.addEventListener(t,f));
on('#board',()=>{$('#board').ariaPressed='true';$('#list').ariaPressed='false'});
on('.del',e=>{const li=e.target.closest('li');if(confirm('Delete “'+li.firstChild.textContent+'”? This can\\'t be undone.')){log.push('deleted '+li.firstChild.textContent);li.remove()}});
on('.edit',e=>{log.push('edit '+e.target.closest('li').firstChild.textContent);$('#win').hidden=false});
on('#search',e=>log.push('search '+e.target.value),'input');on('#search',()=>log.push('left search'),'blur');on('#sort',e=>log.push('sort '+e.target.value),'change');
on('#slow',()=>{$('#slow').parentElement.dataset.x='1';setTimeout(()=>{$('#win').hidden=false;$('#win').append(document.createElement('p'))},250)});
on('#step',e=>{if(e.target.textContent==='Remove photo')e.target.textContent='Confirm remove';else{log.push('removed');e.target.remove()}});
on('#alert',()=>{log.push('export');alert('Saved to Downloads')});on('#ask',()=>log.push('name '+prompt('Name of the section?')));
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('#win').hidden=true});on('#save',()=>{$('#win').hidden=true;log.push('saved '+$('#win input').value)});
}</script>`;

const skip = !chromeAvailable() && 'Chrome not installed';
let cdp, session, source;
before(async () => {
  if (skip) return;
  const bundle = await rolldown({ input: fileURLToPath(new URL('../src/services/pageControl.ts', import.meta.url)), logLevel: 'silent' });
  source = (await bundle.generate({ format: 'iife', name: 'hands' })).output[0].code; await bundle.close();
  cdp = await launch();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  session = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
});
after(() => cdp?.close());
const js = async expression => { const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
/** A fresh page; `use` works it, answering each question with `yes`. */
async function fresh() {
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, session);
  await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: PAGE }, session);
  await js(`${source};globalThis.hands=hands;globalThis.log.length=0`);
  return async (steps, { yes = true, done = false, gate = {} } = {}) => js(`(async()=>{const asked=[];const r=await hands.operatePage(${JSON.stringify({ steps, done })},${JSON.stringify({ untrustedRead: false, changes: 0, askBeforeChanges: false, ...gate })},
    {signal:new AbortController().signal,records:()=>[log.length],confirm:async(l,w)=>{asked.push(l);return ${yes}}});return{...r,asked,log:[...log]}})()`);
}
const press = (target, more) => ({ action: 'press', target, ...more });

test('looking lists the page, without Iris herself, the sidebar, keys, or the user’s own settings', { skip }, async () => {
  const use = await fresh(), { page } = await use(undefined);
  assert.match(page.controls, /## Tasks/); assert.match(page.controls, /button "Board" \(off\)/); assert.match(page.controls, /list "Sort by" \(Due date\)/); assert.match(page.controls, /"Publish" \(unavailable\)/);
  for (const hidden of ['Stop Iris', 'Ask before every change', '"Save"']) assert.ok(!page.controls.includes(hidden), hidden);
  assert.equal(page.controls.match(/"Tasks"/g), null); assert.deepEqual(page.userOnly, ['Permissions: only the user decides.']);
});

test('several steps run in one call, in order, and fields behave as if typed in', { skip }, async () => {
  const use = await fresh();
  const r = await use([press('Board'), { action: 'type', target: 'search', value: 'raft' }, { action: 'choose', target: 'sort by', value: 'priority' }, { action: 'turn_on', target: 'completed' }, { action: 'turn_on', target: 'completed' }], { done: true });
  assert.equal(r.failed, undefined); assert.equal(r.did.length, 5); assert.match(r.did[4], /already on/);
  assert.deepEqual(r.log, ['search raft', 'left search', 'sort pri']); assert.equal(await js("document.querySelector('#done').checked && document.querySelector('#board').ariaPressed"), 'true');
  assert.equal(r.page, undefined, 'nothing is sent back when all of it is done');
});

test('one of many alike is found by its row, and never guessed', { skip }, async () => {
  const use = await fresh();
  const vague = await use([press('Edit')]);
  assert.deepEqual(vague.log, []); assert.equal(vague.candidates.length, 2); assert.match(vague.candidates[1], /Lab report/);
  const exact = await use([press('Edit', { in: 'lab report' })]);
  assert.deepEqual(exact.log, ['edit Lab report']); assert.equal(exact.page.dialog, 'Edit task'); assert.match(exact.page.controls, /"Save"/); assert.ok(!exact.page.controls.includes('Board'), 'only the window in front counts');
});

test('a window that loads late is waited for, then worked in the same call', { skip }, async () => {
  const use = await fresh();
  const r = await use([press('Slow window'), { action: 'type', target: 'title', value: 'New title' }, press('Save')], { done: true });
  assert.equal(r.failed, undefined, r.failed); assert.deepEqual(r.log, ['saved New title']);
  await use([press('Slow window')]);
  assert.equal((await use([press('close')], { done: true })).failed, undefined); assert.equal(await js("document.querySelector('#win').hidden"), true);
});

test('deleting waits for a yes, shows the page’s own warning, and a no leaves everything', { skip }, async () => {
  const use = await fresh(), del = [press('Delete', { in: 'physics' })];
  const no = await use(del, { yes: false, done: true });
  assert.deepEqual(no.asked, ['Press “Delete” for “Physics essay”']); assert.match(no.failed, /said no/); assert.deepEqual(no.log, []); assert.equal(no.page, undefined);
  const yes = await use(del, { done: true });
  assert.equal(yes.asked.length, 2); assert.match(yes.asked[1], /can't be undone/); assert.deepEqual(yes.log, ['deleted Physics essay']);
  const twoStep = await use([press('Remove photo')], { done: true });
  assert.equal(twoStep.asked.length, 1); assert.deepEqual(twoStep.log.slice(-1), ['removed'], 'the second "Confirm" is not left unpressed');
});

test('keys, permissions, disabled buttons and dead buttons are reported, not worked around', { skip }, async () => {
  const use = await fresh();
  assert.match((await use([{ action: 'type', target: 'api key', value: 'x' }])).failed, /typed by the user only/); assert.match((await use([{ action: 'type', target: 'pin', value: 'x' }])).failed, /typed by the user only/);
  assert.match((await use([press('Ask before every change')])).failed, /for the user to change/); assert.equal(await js("document.querySelector('#perm').checked"), false);
  assert.equal((await use([press('Completed')], { done: true })).failed, undefined, 'a ticked box is a change, though nothing is redrawn');
  assert.match((await use([press('Publish')])).failed, /unavailable/); assert.match((await use([press('Does nothing')], { done: true })).failed, /changed nothing/);
  assert.match((await use([press('Stop Iris')])).failed, /no "Stop Iris"/);
});

test('the page’s own pop-ups never freeze it, and what they say is passed on', { skip }, async () => {
  const use = await fresh();
  assert.deepEqual((await use([press('Export')])).theAppSaid, ['Saved to Downloads']);
  assert.match((await use([press('New section')])).failed, /Name of the section\?/);
});

test('with "ask before every change" on, views are free and the rest asks', { skip }, async () => {
  const use = await fresh(), gate = { askBeforeChanges: true };
  assert.deepEqual((await use([press('Board')], { gate, yes: false })).asked, []);
  assert.equal((await use([{ action: 'turn_on', target: 'completed' }], { gate, yes: false })).asked.length, 1); assert.equal(await js("document.querySelector('#done').checked"), false);
});

test('scrolling moves the page inside its frame, not the frame', { skip }, async () => {
  const use = await fresh();
  assert.equal((await use([{ action: 'scroll', target: 'far below' }], { done: true })).failed, undefined);
  assert.ok(await js("document.querySelector('main').scrollTop") > 800); assert.equal(await js('document.scrollingElement.scrollTop'), 0);
  await use([{ action: 'scroll', target: 'top' }]); assert.equal(await js("document.querySelector('main').scrollTop"), 0);
});

test('a page with 2,000 rows is still quick to work', { skip }, async () => {
  const use = await fresh();
  await js("document.querySelector('ul').innerHTML=Array.from({length:2000},(_,i)=>`<li><span>Row ${i} item</span><button class=edit>Edit</button><button>Delete row ${i}</button></li>`).join('')");
  const r = await js(`(async()=>{const t=performance.now();const r=await hands.operatePage({steps:[{action:'press',target:'Edit',in:'Row 1777 item'},{action:'press',target:'Board'}]},{untrustedRead:false,changes:0,askBeforeChanges:false},{signal:new AbortController().signal,records:()=>[],confirm:async()=>false});return{ms:performance.now()-t,did:r.did,chars:JSON.stringify(r).length}})()`);
  assert.equal(r.did.length, 2); assert.ok(r.ms < 5000, `${Math.round(r.ms)} ms`); assert.ok(r.chars < 7500, `${r.chars} characters`);
  const looks = await js("(async()=>{const t=performance.now();for(let i=0;i<5;i++)await hands.operatePage({},{},{signal:new AbortController().signal,records:()=>[],confirm:async()=>false});return(performance.now()-t)/5})()");
  console.log(`Reading it: ${Math.round(looks)} ms. 2,000 rows: ${Math.round(r.ms)} ms, ${r.chars} characters`);
});
