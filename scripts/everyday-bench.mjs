#!/usr/bin/env node
// Everyday benchmark: a real model does what people ask an assistant for ("move my overdue CS work to Friday") through
// the app's own agent loop, prompts, tools and approval rules, on a made-up workspace. Each run is scored on what
// changed in the records: everything asked for, nothing else, and deletions left for the user to approve.
//
//   OPENROUTER_API_KEY=… npm run bench:everyday -- --model nvidia/nemotron-3-ultra-550b-a55b:free
//   npm run bench:everyday -- --base http://localhost:11434/v1 --model gemma4:latest --jobs 1      (Ollama, no key)
//   npm run bench:everyday -- --report new.json --compare old.json                                  (no model calls)
//
//   --only a,b     just these tasks            --split tune|held   only the tasks for tuning, or only the held-back ones
//   --runs 3       repeat each task            --jobs 3            tasks at the same time
//   --max-cost 2   stop starting tasks after this many dollars     --compare old.json   show what got better or worse
//
// Costs money on paid models. Nothing but the made-up workspace is sent, and only to the model provider. Failed tuning
// tasks keep their full conversation in the report; held-back tasks keep only their score, so a report can be used to
// improve the assistant without learning the answers to the tasks that judge it.
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { grade } from "../bench/everyday/grade.mjs";
import { TASKS } from "../bench/everyday/tasks.mjs";
import { NOW, workspace, ZONE } from "../bench/everyday/workspace.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RETRY = new Set([408, 429, 500, 502, 503, 504]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const current = new AsyncLocalStorage();

/** Each run sees the workspace's own date and time, starting at 9 AM, and has its model requests recorded. */
function enterBench() {
  const RealDate = globalThis.Date, realFetch = globalThis.fetch, zone = process.env.TZ;
  process.env.TZ = ZONE;
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + (current.getStore()?.offset || 0)); }
    static now() { return RealDate.now() + (current.getStore()?.offset || 0); }
  };
  globalThis.fetch = async (url, init) => {
    const run = current.getStore();
    if (!run || !String(url).includes("chat/completions")) return realFetch(url, init);
    run.requests.push(JSON.parse(init.body));
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await realFetch(url, init); } catch (error) { run.providerError = error.message; throw error; }
      if (res.ok) { run.providerError = undefined; return res; }
      run.providerError = `HTTP ${res.status}`;
      if (!RETRY.has(res.status) || attempt >= 3 || init.signal?.aborted) return res;
      await sleep(Math.min(30_000, Number(res.headers.get("retry-after")) * 1000 || 2000 * 2 ** attempt));
    }
  };
  return () => { globalThis.Date = RealDate; globalThis.fetch = realFetch; if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; };
}

const textOf = m => typeof m.content === "string" ? m.content : (m.content || []).map(p => p.text || "").join("\n");
/** The conversation after the instructions: what was asked, each tool call and what it returned. */
function transcript(requests, answer) {
  const last = requests.at(-1)?.messages.filter(m => m.role !== "system") || [];
  return [...last.map(m => ({ role: m.role, ...(textOf(m) ? { text: textOf(m).slice(0, 6000) } : {}),
    ...(m.tool_calls ? { calls: m.tool_calls.map(c => `${c.function.name} ${c.function.arguments}`) } : {}) })), { role: "assistant", text: answer }];
}

async function runTask(app, task, run, { key, model, base }) {
  const before = workspace({ openRouterKey: key, selectedModel: model, ...(task.history ? { chatHistory: task.history } : {}) });
  const store = { offset: new Date(NOW).getTime() - Date.now(), requests: [], providerError: undefined };
  return current.run(store, async () => {
    const proposals = [], started = performance.now();
    let state = before, result, crash;
    const save = mutations => { state = app.applyBatch(state, mutations); };
    try {
      result = await app.AutonomousBrainAgent.execute(task.prompt, before, key, model, {
        timeZone: ZONE, ...(base ? { providerBase: base } : {}), getState: () => state,
        commit: async mutation => save([mutation]), commitBatch: async mutations => save(mutations),
        getMemory: () => state.agentMemory,
        commitMemory: async change => { state = { ...state, agentMemory: app.applyMemoryChange(state.agentMemory, change) }; return state.agentMemory; },
        propose: async change => { proposals.push(change);
          return { id: `approval-${proposals.length}`, tool: change.tool, summary: change.summary, details: change.details, reason: change.reason, status: "pending", remote: false }; },
        app: () => true,
      });
    } catch (error) { crash = error.message; }
    const answer = String(result?.queryAnswer || ""), problems = [];
    let final = state;
    for (const p of proposals) {
      try { final = app.applyBatch(final, p.mutations || (p.mutation ? [p.mutation] : [])); }
      catch (error) { problems.push({ kind: "missing", text: `"${p.summary}" couldn't be applied once approved: ${error.message}` }); }
    }
    problems.push(...grade(task, { before, saved: state, final, answer }));
    if (crash) problems.push({ kind: "error", text: crash });
    else if (result.status !== "complete") problems.push({ kind: "error", text: `the turn ended as "${result.status}"` });
    const usage = result?.usage || {}, calls = (store.requests.at(-1)?.messages || []).flatMap(m => m.tool_calls || []).map(c => c.function.name);
    // The provider failing (rate limit, outage) says nothing about the assistant, so it isn't scored.
    const errored = problems.length > 0 && store.providerError ? store.providerError : undefined;
    return { task: task.name, area: task.area, ...(task.held ? { held: true } : {}), run, ok: !problems.length, ...(errored ? { errored } : {}),
      ms: Math.round(performance.now() - started), requests: store.requests.length, inputTokens: usage.inputTokens ?? 0, cachedTokens: usage.cachedTokens ?? 0, outputTokens: usage.outputTokens ?? 0,
      cost: usage.cost ?? null, tools: task.held ? undefined : calls,
      problems: task.held ? [...new Set(problems.map(p => p.kind))].map(kind => ({ kind })) : problems,
      ...(!task.held && problems.length ? { transcript: transcript(store.requests, answer) } : {}) };
  });
}

/** Loads the app's agent once; `bench` runs tasks with it and `close` puts the clock and network back. */
export async function openBench() {
  const vite = await createServer({ root: ROOT, cacheDir: "/tmp/synapse-everyday-bench-cache", configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
  const app = {};
  for (const [file, names] of [["agentDispatcher", ["AutonomousBrainAgent"]], ["batchChanges", ["applyBatch"]], ["agentMemory", ["applyMemoryChange"]], ["openrouter", ["DEFAULT_MODEL"]]]) {
    const module = await vite.ssrLoadModule(`/src/services/${file}.ts`);
    for (const name of names) app[name] = module[name];
  }
  const leave = enterBench();
  return {
    async bench({ key = "", model = app.DEFAULT_MODEL, base = "", tasks = TASKS, runs = 1, jobs = 3, maxCost = Infinity, onRun } = {}) {
      const queue = Array.from({ length: runs }, (_, run) => tasks.map(task => ({ task, run }))).flat(), results = [], planned = queue.length;
      let spent = 0;
      await Promise.all(Array.from({ length: Math.max(1, jobs) }, async () => {
        while (queue.length && spent < maxCost) {
          const { task, run } = queue.shift(), row = await runTask(app, task, run, { key, model, base });
          spent += row.cost || 0;
          results.push(row);
          onRun?.(row);
        }
      }));
      const order = new Map(tasks.map((t, i) => [t.name, i]));
      results.sort((a, b) => a.run - b.run || order.get(a.task) - order.get(b.task));
      return { date: new Date().toISOString(), model, runs, ...(results.length < planned ? { notRun: planned - results.length } : {}), summary: summarize(results), results };
    },
    async close() { leave(); await vite.close(); },
  };
}

const rate = rows => rows.length ? rows.filter(r => r.ok).length / rows.length : null;
const scored = rows => rows.filter(r => !r.errored);
const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] || 0), 0);
export function summarize(results) {
  const rows = scored(results), by = key => Object.fromEntries([...new Set(rows.map(key))].map(k => [k, rate(rows.filter(r => key(r) === k))]));
  const kinds = {};
  for (const r of rows) for (const kind of new Set(r.problems.map(p => p.kind))) kinds[kind] = (kinds[kind] || 0) + 1;
  const input = sum(rows, "inputTokens"), n = Math.max(1, rows.length);
  return { scored: rows.length, errored: results.length - rows.length, passed: rows.filter(r => r.ok).length, pass: rate(rows), tune: rate(rows.filter(r => !r.held)), held: rate(rows.filter(r => r.held)),
    byArea: by(r => r.area), problems: kinds, requests: sum(rows, "requests"), inputTokens: input, cacheRate: input ? sum(rows, "cachedTokens") / input : null, outputTokens: sum(rows, "outputTokens"),
    cost: results.some(r => r.cost !== null) ? sum(results, "cost") : null, msPerTask: Math.round(sum(rows, "ms") / n), inputPerTask: Math.round(input / n) };
}

const percent = v => v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`;
/** What changed between two reports, over the tasks both scored. */
export function compareReports(before, after) {
  const tasks = report => Map.groupBy(scored(report.results), r => r.task), a = tasks(before), b = tasks(after);
  const shared = [...b.keys()].filter(name => a.has(name)), lines = [];
  for (const name of shared) {
    const x = rate(a.get(name)), y = rate(b.get(name));
    if (x !== y) lines.push(`${y > x ? "better" : "WORSE "}  ${name.padEnd(16)} ${percent(x)} → ${percent(y)}`);
  }
  const rows = (map, pick) => shared.flatMap(name => map.get(name)).filter(pick);
  const line = (label, pick) => { const x = rows(a, pick), y = rows(b, pick); return y.length ? `${label.padEnd(12)} ${percent(rate(x))} → ${percent(rate(y))}` : ""; };
  const mean = (map, key) => Math.round(sum(rows(map, () => true), key) / Math.max(1, rows(map, () => true).length));
  return [...(lines.length ? lines : ["No task changed its pass rate."]), "", `On the ${shared.length} tasks in both (${before.model} → ${after.model}):`,
    line("All", () => true), line("Tuning", r => !r.held), line("Held back", r => r.held),
    `Per task: ${mean(a, "inputTokens")} → ${mean(b, "inputTokens")} input tokens, ${(mean(a, "ms") / 1000).toFixed(1)} → ${(mean(b, "ms") / 1000).toFixed(1)} s`,
    ...(Math.min(before.runs, after.runs) < 3 ? ["With fewer than 3 runs of each, a task or two either way can be luck."] : [])].filter((l, i) => l || i === lines.length || (!lines.length && i === 1)).join("\n");
}

async function main() {
  const args = process.argv.slice(2), option = (name, fallback = "") => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
  const number = (name, fallback) => { const n = Number(option(name, String(fallback))); if (!(n > 0)) throw new Error(`--${name} needs a number above 0.`); return n; };
  const read = async file => JSON.parse(await readFile(file, "utf8")), compare = option("compare");
  if (option("report")) {
    if (!compare) throw new Error("--report needs --compare <older report>.");
    return console.log(compareReports(await read(compare), await read(option("report"))));
  }
  const older = compare ? await read(compare) : null;
  const only = option("only").split(",").filter(Boolean), split = option("split"), base = option("base"), local = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(base);
  const unknown = only.filter(name => !TASKS.some(t => t.name === name));
  if (unknown.length) throw new Error(`No task called ${unknown.join(", ")}. Tasks: ${TASKS.map(t => t.name).join(", ")}`);
  if (split && !["tune", "held"].includes(split)) throw new Error("--split is tune or held.");
  const key = process.env.OPENROUTER_API_KEY || (local ? "ollama" : "");
  if (!key) throw new Error("Set OPENROUTER_API_KEY, or point --base at a local Ollama. This benchmark calls a real model; paid models cost money.");
  const tasks = TASKS.filter(t => (!only.length || only.includes(t.name)) && (!split || (split === "held") === !!t.held));
  const { bench, close } = await openBench();
  try {
    const report = await bench({ key, base, tasks, model: option("model") || undefined, runs: Math.round(number("runs", 1)), jobs: Math.round(number("jobs", 3)), maxCost: number("max-cost", 2), onRun: r => {
      console.log(`${r.errored ? "–" : r.ok ? "✔" : "✖"} ${r.task.padEnd(16)} ${(r.ms / 1000).toFixed(1).padStart(6)} s  ${String(r.requests).padStart(2)} requests  ${String(r.inputTokens).padStart(7)} in${r.cost ? `  $${r.cost.toFixed(4)}` : ""}${r.errored ? `  not scored: ${r.errored}` : ""}`);
      if (!r.errored) for (const p of r.problems) console.log(`    ${p.kind}${p.text ? `: ${p.text}` : " (held back)"}`);
    } });
    const s = report.summary;
    console.log(`\n${s.passed}/${s.scored} passed (${percent(s.pass)}) with ${report.model}. Tuning ${percent(s.tune)}, held back ${percent(s.held)}.${s.errored ? ` ${s.errored} not scored: the provider failed.` : ""}${report.notRun ? ` ${report.notRun} not run: the cost limit was reached.` : ""}`);
    console.log(`By area: ${Object.entries(s.byArea).map(([k, v]) => `${k} ${percent(v)}`).join(", ")}`);
    console.log(`Per task: ${(s.msPerTask / 1000).toFixed(1)} s, ${s.inputPerTask} input tokens (${percent(s.cacheRate)} cached)${s.cost !== null ? `. Total cost $${s.cost.toFixed(4)}` : ""}`);
    const out = option("out") || path.join(ROOT, "bench/everyday/results", `${report.date.slice(0, 16).replace(":", "")}-${report.model.replace(/[^\w.-]+/g, "_")}.json`);
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, JSON.stringify(report, null, 2) + "\n");
    console.log(`Saved ${path.relative(process.cwd(), out)}`);
    if (older) console.log(`\n${compareReports(older, report)}`);
  } finally { await close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exit(1); });
