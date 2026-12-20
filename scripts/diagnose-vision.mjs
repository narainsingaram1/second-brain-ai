// Tries free OpenRouter models with text and with an image, the way Synapse calls them, and prints each result.
// Usage: OPENROUTER_API_KEY=sk-or-... node scripts/diagnose-vision.mjs [model ...]
// The key is read from the environment only and is never printed.
import { readFileSync } from "node:fs";

const key = process.env.OPENROUTER_API_KEY?.trim();
if (!key) { console.error("Set OPENROUTER_API_KEY first."); process.exit(1); }
const models = process.argv.slice(2).length ? process.argv.slice(2) : [
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
];
const image = `data:image/png;base64,${readFileSync(new URL("../src-tauri/icons/Square107x107Logo.png", import.meta.url)).toString("base64")}`;
const tool = { type: "function", function: { name: "create_task", description: "Create a task.", parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } } };
const cases = {
  "text": [{ role: "user", content: "Say hi in three words." }],
  "text + system": [{ role: "system", content: "You are a helpful assistant." }, { role: "user", content: "Say hi in three words." }],
  "image (how Synapse's vision model reads it)": [{ role: "user", content: [{ type: "text", text: "Describe this image in one sentence." }, { type: "image_url", image_url: { url: image, detail: "high" } }] }],
  "image, no detail field": [{ role: "user", content: [{ type: "text", text: "Describe this image in one sentence." }, { type: "image_url", image_url: { url: image } }] }],
  "image + system + tools (chat model sees it directly)": [{ role: "system", content: "You are a helpful assistant." }, { role: "user", content: [{ type: "text", text: "What is in this image?" }, { type: "image_url", image_url: { url: image } }] }],
};

for (const model of models) {
  console.log(`\n== ${model}`);
  for (const [name, messages] of Object.entries(cases)) {
    const body = { model, messages, max_tokens: 200, temperature: 0.2, ...(name.includes("tools") ? { tools: [tool], tool_choice: "auto" } : {}) };
    const started = Date.now();
    try {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST", signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (!res.ok || data.error) {
        const raw = data.error?.metadata?.raw;
        console.log(`  ✗ ${name}: HTTP ${res.status} ${data.error?.message || ""}${raw ? ` | ${String(raw).slice(0, 300)}` : ""} (${secs}s)`);
      } else {
        const text = (data.choices?.[0]?.message?.content || "").replace(/\s+/g, " ").slice(0, 90);
        console.log(`  ✓ ${name}: "${text || "(empty reply)"}" via ${data.provider || "?"} (${secs}s)`);
      }
    } catch (err) {
      console.log(`  ✗ ${name}: ${err.message}`);
    }
  }
}
