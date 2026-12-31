import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const server = await createServer({ cacheDir: '/tmp/synapse-iris-views-cache', configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);
const { looseJson } = await load('/src/utils/looseJson.ts');
const { evaluate, fill, isFormula } = await load('/src/utils/viewExpr.ts');
const { runLive, liveRows, SOURCES, sourceRows } = await load('/src/utils/viewData.ts');
const { parseIrisUi, readIrisUi, plainIrisUi } = await load('/src/utils/irisUi.ts');
const { parseLive, viewScope, metricText, liveProblem } = await load('/src/utils/viewSpec.ts');
const { solveChart, treemap, flowLayout, bins, showNumber } = await load('/src/utils/viewChart.ts');
const { axisTicks } = await load('/src/utils/chartSpec.ts');
const { framePage } = await load('/src/components/view/CustomFigure.tsx');
const { ConversationMessage } = await load('/src/components/ConversationMessage.tsx');
const { SAMPLES, cardState } = await load('/tests/fixtures/cardSamples.ts');
const { AutonomousBrainAgent } = await load('/src/services/agentDispatcher.ts');

const fenced = spec => '```iris-ui\n' + (typeof spec === 'string' ? spec : JSON.stringify(spec)) + '\n```';
const render = (content, { state = cardState, streaming, cardState: saved } = {}) => renderToStaticMarkup(React.createElement(ConversationMessage, { message: { id: 'a', role: 'assistant', content, timestamp: '', cardState: saved }, state, streaming }));
const chartOf = raw => { const v = parseIrisUi(JSON.stringify({ type: 'view', blocks: [{ type: 'chart', ...raw }] })); return v?.blocks[0].chart; };
const empty = { tasks: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], sections: [], subsections: {}, chatHistory: [] };
const task = (id, extra) => ({ id, title: id, section: 'Academic', priority: 'low', status: 'not_started', completed: false, dueDate: '', ...extra });

test('JSON with slips is read, and cut-off JSON gives what was written', () => {
  assert.deepEqual(looseJson('{type: "view", // note\n blocks: [1, 2,], \'a\': True,}').value, { type: 'view', blocks: [1, 2], a: true });
  assert.deepEqual(looseJson('{"a":[{"b":"hel'), { value: { a: [{ b: 'hel' }] }, complete: false });
  assert.deepEqual(looseJson('{"a":1,"b":12').value, { a: 1 }, 'a number still being written waits');
  assert.deepEqual(looseJson('{"a":1,"bc').value, { a: 1 });
  assert.equal(looseJson('no json').value, undefined);
  assert.equal(({}).polluted, undefined); looseJson('{__proto__:{"polluted":1},}'); assert.equal(({}).polluted, undefined);
  const whole = JSON.stringify(SAMPLES.dashboard);
  for (let i = 0; i < whole.length; i += 7) assert.doesNotThrow(() => looseJson(whole.slice(0, i)));
});

test('formulas do arithmetic and nothing else', () => {
  const s = { price: 20, qty: 3, name: 'Air', on: true };
  assert.equal(evaluate('price*qty+1', s), 61);
  assert.equal(evaluate('=-2^2', s), -4);
  assert.equal(evaluate('2^3^2', s), 512);
  assert.equal(evaluate("if(qty >= 3 and on, 'Bulk', 'Single')", s), 'Bulk');
  assert.equal(evaluate('qty > 5 ? 1 : 2', s), 2);
  assert.equal(evaluate("name == 'Air'", s), true);
  assert.equal(evaluate('price/0', s), null);
  assert.equal(evaluate('round(10/3, 2)', s), 3.33);
  for (const bad of ['constructor', 'constructor("x")', 'window.alert(1)', 'price[0]', 'a=>a', '`x`', '__proto__', 'toString()']) { const v = evaluate(bad, s); assert.ok(v === null, `${bad} → ${v}`); }
  assert.equal(isFormula('('.repeat(300)), false);
  assert.equal(fill('Save {{round(price*qty)}} on {{name}}', s), 'Save 60 on Air');
  assert.equal(fill('=price*qty', s), '60');
  assert.equal(fill('= not a formula here', s), '= not a formula here');
});

test('live queries count the real records', () => {
  const today = '2026-11-11'; // A Wednesday.
  const state = { ...empty, tasks: [task('a', { status: 'completed', completedAt: '2026-11-10T09:00' }), task('b', { status: 'completed', completedAt: '2026-11-02T09:00', section: 'Career' }), task('c', { dueDate: '2026-11-01' }), task('d', { dueDate: '2026-11-13', estimate: 30 }), task('e', { status: 'completed', completedAt: '2026-08-01T09:00' })] };
  const q = raw => { const p = parseLive(raw); assert.equal(typeof p, 'object', p); return p; };
  const weeks = runLive(state, q({ from: 'tasks', by: 'week', dateField: 'completedAt', where: { status: 'completed' }, last: 28 }), today);
  assert.deepEqual(weeks.series[0].values, [0, 0, 0, 1, 1].slice(-weeks.keys.length), 'quiet weeks are zeros, and older work is left out');
  assert.equal(weeks.keys.at(-1), '2026-11-09');
  const sections = runLive(state, q({ from: 'todos', groupBy: 'section' }), today);
  assert.deepEqual([sections.labels, sections.series[0].values], [['Academic', 'Career'], [4, 1]]);
  assert.deepEqual(liveRows(state, q({ from: 'tasks', where: { overdue: true } }), today).map(r => r.title), ['c']);
  assert.deepEqual(liveRows(state, q({ from: 'tasks', where: { open: true, date: { gte: 'today', lte: '+7d' } } }), today).map(r => r.title), ['d']);
  assert.equal(runLive(state, q({ from: 'tasks', measure: 'avg', field: 'estimate' }), today).series[0].values[0], 30);
  assert.match(parseLive({ from: 'passwords' }), /needs "from"/);
  assert.match(liveProblem(q({ from: 'tasks', by: 'colour' }), state), /no field "colour"/);
  assert.equal(liveProblem(q({ from: 'health', measure: 'avg', field: 'hrv', by: 'day' }), state), null, 'a documented field is fine before there are records');
  for (const name of Object.keys(SOURCES)) assert.doesNotThrow(() => { sourceRows(empty, name); sourceRows(cardState, name); }, name);
});

test('data written in any common shape becomes the same chart', () => {
  const want = [['Jan', 'Feb'], [4, 6]];
  for (const raw of [{ kind: 'bar', labels: ['Jan', 'Feb'], series: [{ name: 'S', values: [4, 6] }] }, { kind: 'bar', labels: ['Jan', 'Feb'], values: [4, 6] }, { kind: 'column', data: [{ month: 'Jan', sales: 4 }, { month: 'Feb', sales: 6 }] },
    { kind: 'bar', data: { Jan: 4, Feb: 6 } }, { kind: 'bar', data: [['Jan', 4], ['Feb', '6']] }, { kind: 'bar', data: 'Month,Sales\nJan,4\nFeb,6' }, { kind: 'bar', categories: ['Jan', 'Feb'], series: [{ label: 'S', data: ['$4', '6'] }] }]) {
    const c = solveChart(chartOf(raw), {}); assert.deepEqual([c.labels, c.series[0].values], want, JSON.stringify(raw));
  }
  assert.equal(chartOf({ kind: 'pie', data: { A: 1, B: 2 } }).kind, 'donut');
  const curve = solveChart(chartOf({ x: { name: 't', from: 0, to: '=years', step: 1 }, series: [{ name: 'B', formula: 'p*(1+r)^t' }] }), { p: 100, r: 1, years: 3 });
  assert.deepEqual(curve.series[0].values, [100, 200, 400, 800]);
  assert.deepEqual(solveChart(chartOf({ kind: 'bar', labels: ['A', 'B'], values: ['=a', '=a*2'] }), { a: 5 }).series[0].values, [5, 10]);
  assert.equal(solveChart(chartOf({ kind: 'line', labels: ['2026-01-01', '2026-01-02', '2026-02-01'], values: [1, 2, 3] }), {}).xScale, 'date');
});

test('one bad block is left out and named; the rest of the card stands', () => {
  const { spec, issues } = readIrisUi(JSON.stringify({ type: 'view', title: 'T', blocks: [{ type: 'text', text: 'Hi' }, { type: 'hologram' }, { type: 'chart', kind: 'bar' }, { type: 'metrics', items: [{ label: 'A', value: 1 }] }] }));
  assert.deepEqual(spec.blocks.map(b => b.t), ['text', 'metrics']);
  assert.equal(issues.length, 2); assert.match(issues[0], /blocks\[1\] \(hologram\)/);
  assert.equal(parseIrisUi('{"type":"stats","items":[{"label":"Due","value":5}]}').type, 'view', 'a single figure is fine');
  assert.equal(parseIrisUi('[{"type":"table","rows":[{"a":1,"b":2}]}]').blocks[0].columns.length, 2);
  assert.equal(parseIrisUi('{"type":"script","src":"x"}'), null);
  let deep = { type: 'text', text: 'x' };
  for (let i = 0; i < 40; i++) deep = { type: 'section', title: 's', blocks: [deep] };
  assert.doesNotThrow(() => readIrisUi(JSON.stringify(deep)));
});

test('inputs feed formulas, conditions and saved values', () => {
  const view = parseIrisUi(JSON.stringify(SAMPLES.calculator)), first = viewScope(view), more = viewScope(view, { monthly: 400 });
  assert.equal(Math.round(more.total), Math.round(first.total * 2));
  assert.equal(metricText({ label: 'x', value: '=paid', unit: '$' }, first), '$60K');
  const shown = render(fenced(SAMPLES.calculator)), low = render(fenced(SAMPLES.calculator), { cardState: { 0: { inputs: { monthly: 10 } } } });
  assert.match(shown, /year 15/); assert.doesNotMatch(low, /year 15/); assert.match(low, /Reset the values/);
});

test('every sample draws whole, in part while it is written, and as text', () => {
  for (const [name, spec] of Object.entries(SAMPLES)) {
    const { issues } = readIrisUi(JSON.stringify(spec)); assert.deepEqual(issues, [], name);
    const html = render(fenced(spec)); assert.match(html, /class="iris-card view"/, name); assert.doesNotMatch(html, /couldn’t be displayed|NaN|Infinity|undefined|&quot;type&quot;/, name);
    const raw = JSON.stringify(spec);
    for (let i = 10; i < raw.length; i += Math.ceil(raw.length / 25)) { const part = render('Hi\n\n```iris-ui\n' + raw.slice(0, i), { streaming: true }); assert.doesNotMatch(part, /NaN|couldn’t be displayed|&quot;blocks/, `${name} at ${i}`); }
    const plain = plainIrisUi(`Before\n${fenced(spec)}\nAfter`, cardState); assert.match(plain, /^Before[\s\S]*After$/); assert.doesNotMatch(plain, /iris-ui|"type"|NaN/, name);
    assert.doesNotThrow(() => plainIrisUi(fenced(spec)));
  }
});

test('odd numbers never break a chart', () => {
  for (const kind of ['bar', 'line', 'area', 'donut', 'heatmap', 'radar', 'funnel', 'treemap', 'waterfall', 'histogram'])
    for (const values of [[0, 0, 0], [5], [-3, -8, -1], [null, 4, null], [1e12, 1, 3], [0.0001, 0.0002, 0.0003], Array.from({ length: 300 }, (_, i) => i % 9)])
      for (const extra of [{}, { stacked: true }, { stacked: 'percent' }, { log: true }]) {
        const html = render(fenced({ type: 'chart', kind, labels: values.map((_, i) => `Item ${i}`), series: [{ name: 'A', values }, { name: 'B', values }], ...extra }));
        assert.doesNotMatch(html, /NaN|Infinity|couldn’t be displayed/, `${kind} ${JSON.stringify(extra)} ${values.slice(0, 3)}`);
      }
  const boxes = treemap([5, 3, 2], 100, 50); assert.ok(Math.abs(boxes.reduce((n, b) => n + b.w * b.h, 0) - 5000) < 1);
  const flow = flowLayout([{ from: 'A', to: 'B', value: 3 }, { from: 'B', to: 'A', value: 1 }, { from: 'B', to: 'C', value: 2 }], 200); assert.equal(flow.columns, 3); assert.equal(flow.bands.length, 2, 'a loop is left out');
  assert.equal(bins([1, 2, 3, 4, 10], axisTicks).values.reduce((a, b) => a + b, 0), 5);
  assert.equal(showNumber(-1250, '$'), '−$1,250');
});

test('a custom figure stays in the sandbox, and text from the model is never markup', () => {
  const html = render(fenced({ type: 'custom', html: '<b>hi</b><script>alert(1)</script>' }));
  assert.match(html, /<iframe[^>]*sandbox="allow-scripts allow-pointer-lock"/); assert.doesNotMatch(html, /alert\(1\)|allow-same-origin/);
  assert.match(framePage('<svg></svg>', () => 'red'), /--ink:red[\s\S]*<body><svg>[\s\S]*page-size/);
  const text = render(fenced({ type: 'view', title: '<img src=x onerror=1>', blocks: [{ type: 'chart', kind: 'bar', title: '<script>', data: { '<b>': 1, c: 2 } }, { type: 'table', columns: ['<i>'], rows: [['<u>']] }] }));
  assert.doesNotMatch(text, /<img src=x|<script>|<u>/);
});

test('cards draw while the model writes them, and a flawed card gets one correction, then shows what works', async () => {
  const sse = events => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const stream = (text, card) => { const args = JSON.stringify({ card: JSON.stringify(card) }), cut = Math.floor(args.length * 0.7);
    return sse([{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'show_card', arguments: args.slice(0, cut) } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(cut) } }] }, finish_reason: 'tool_calls' }] }]); };
  const live = { ...empty, userId: 'test', openRouterKey: 'k', selectedModel: 'test/model' }, original = globalThis.fetch;
  const run = async replies => { const seen = [], requests = []; globalThis.fetch = async (_u, o) => { requests.push(JSON.parse(o.body)); return replies.shift()(); }; const result = await AutonomousBrainAgent.execute('show me a chart', live, 'k', 'test/model', { onText: t => seen.push(t) }); return { result, seen, requests }; };
  try {
    const good = await run([() => stream('Here it is.', SAMPLES.calculator)]);
    assert.equal(good.requests.length, 1);
    const draft = good.seen.find(t => t.includes('```iris-ui')); assert.ok(draft?.startsWith('Here it is.\n\n```iris-ui\n{')); assert.match(render(draft, { streaming: true }), /What your savings grow to/);
    assert.equal(parseIrisUi(good.result.queryAnswer.split('```iris-ui\n')[1].split('\n```')[0]).blocks.length, 4);
    const flawed = { type: 'view', blocks: [{ type: 'text', text: 'Kept' }, { type: 'chart', live: { from: 'nowhere' } }] };
    const bad = await run([() => stream('One.', flawed), () => stream('Two.', flawed)]);
    assert.equal(bad.requests.length, 2, 'one correction, not a loop'); assert.match(bad.requests[1].messages.at(-1).content, /live data needs/);
    assert.match(render(bad.result.queryAnswer), /Kept/);
  } finally { globalThis.fetch = original; }
});
