import type { AIMessage, BrainState, StudioFile } from "../types";
import type { ExternalToolset } from "./agentDispatcher";
import { records, type RecordType } from "./brainRetrieval";
import { fitsAsFile, isTextOutput, runPython, shortTraceback, type InputFile, type RunResult } from "./codeSandbox";
import { keepRunOutput } from "./runOutputs";
import { sessionFileBlob, sessionFileText } from "../utils/chatFiles";
import { codeExtension, fileName } from "../utils/studioFiles";
import { computeSheets, parseSheets, toCsv } from "../utils/sheet";

/**
 * run_code: the assistant writes Python and it runs on the user's device, in the sandbox. For numbers it should not
 * work out in its head, data in attached files, and charts. It can read what it is handed and return results; anything
 * kept goes through create_file like every other change.
 */
const RECORD_TYPES = ["task", "habit", "journal", "knowledge", "tracker", "event", "course", "deck", "quiz", "health", "workout", "workout_plan", "nutrition_log"] as const;
const definition = { type: "function" as const, function: {
  name: "run_code",
  description: "Run Python on the user's device and get back what it printed, its last value, charts and any files it wrote. Use it for real calculations, statistics, simulations, analyzing an attached spreadsheet or the user's own records, and drawing charts from data. Not for simple sums or for writing documents.",
  parameters: { type: "object", additionalProperties: false, required: ["purpose", "code"], properties: {
    purpose: { type: "string", description: "What it does, in a few plain words starting with an -ing verb, shown to the user: \"Working out your average sleep by weekday\"." },
    code: { type: "string", description: "A complete Python script. Nothing carries over from an earlier run." },
    records: { type: "array", items: { type: "string", enum: [...RECORD_TYPES] }, description: "The user's records the script needs. Each arrives as records/<type>.json, a list of full records." },
  } },
} };

/** What is mounted for a script, and under which names. */
export interface CodeInputs { state: () => BrainState; messages: () => AIMessage[] }
const EXTENSIONS: Partial<Record<StudioFile["kind"], string>> = { document: "md", slides: "md", page: "html" };
const MAX_INPUT_BYTES = 30_000_000;
const safe = (name: string) => name.replace(/[^\p{L}\p{N}._ -]+/gu, "_").replace(/^\.+/, "").slice(0, 120) || "file";
const text = (value: string) => new TextEncoder().encode(value).buffer as ArrayBuffer;

/** Files of this conversation a script can open, by name. Originals last until the tab is reloaded; after that only their text is left. */
function attached(messages: AIMessage[]): Map<string, () => Promise<ArrayBuffer>> {
  const found = new Map<string, () => Promise<ArrayBuffer>>();
  for (const file of messages.flatMap(m => m.role === "user" ? m.files || [] : [])) {
    const blob = sessionFileBlob(file.id), name = safe(file.name);
    if (blob) found.set(name, () => blob.arrayBuffer());
    else if (file.kind === "csv" || file.kind === "text") found.set(name, async () => text(sessionFileText(file.id) ?? file.text));
    else found.set(`${name}.txt`, async () => text(sessionFileText(file.id) ?? file.text));
  }
  return found;
}
/** The user's files as a script opens them. A spreadsheet comes as one CSV per sheet, formulas already worked out. */
function studio(state: BrainState): Map<string, string> {
  const found = new Map<string, string>(), put = (name: string, content: string) => { if (!found.has(name)) found.set(name, content); };
  for (const file of [...(state.studioFiles || [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 30)) {
    if (file.kind !== "sheet") { put(safe(fileName(file.title, EXTENSIONS[file.kind] || codeExtension(file.language))), file.content); continue; }
    const sheets = parseSheets(file.content), values = computeSheets(sheets);
    sheets.forEach((sheet, i) => put(safe(fileName(sheets.length > 1 ? `${file.title} - ${sheet.name}` : file.title, "csv")), toCsv(values[i].map(row => row.map(cell => cell.value === null ? "" : String(cell.value))))));
  }
  return found;
}

/** The result as the model reads it: text it can use, and how to put charts and data into a file or the reply. */
async function report(run: RunResult, saveImage: (blob: Blob) => Promise<string>) {
  const images: { name: string; markdown: string }[] = [], files: { name: string; size: number; fromOutput?: string; start?: string; note?: string }[] = [];
  const key = crypto.randomUUID().slice(0, 8);
  for (const made of run.made) {
    const type = /\.(png|jpe?g|webp|gif)$/i.exec(made.name)?.[1].toLowerCase();
    if (!made.bytes) files.push({ name: made.name, size: made.size, note: "Too large to keep." });
    else if (type) {
      const ref = await saveImage(new Blob([made.bytes], { type: `image/${type === "jpg" ? "jpeg" : type}` }));
      images.push({ name: made.name, markdown: `![${made.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ")}](${ref})` });
    } else if (isTextOutput(made.name) && fitsAsFile(made.size)) {
      const body = new TextDecoder().decode(made.bytes);
      files.push({ name: made.name, size: made.size, fromOutput: keepRunOutput(`${key}/${made.name}`, body), start: body.slice(0, 600) });
    } else files.push({ name: made.name, size: made.size, note: "Only images and text files can be kept." });
  }
  return {
    ...(run.error ? { failed: shortTraceback(run.error), next: "Fix the script and run it again." } : {}),
    ...(run.printed ? { printed: run.printed.length > 12_000 ? `${run.printed.slice(0, 11_000)}\n[… ${run.printed.length - 11_000} more characters; print less]` : run.printed } : {}),
    ...(run.value ? { result: run.value.slice(0, 6000) } : {}),
    ...(images.length ? { images, showImages: "The user can't see these yet. Put the markdown, exactly as given and with better alt text, in your reply or in a document." } : {}),
    ...(files.length ? { files } : {}),
    ...(!run.error && !run.printed && !run.value && !run.made.length ? { note: "The script finished but printed nothing. Print what you need." } : {}),
  };
}

export function codeToolset(inputs: CodeInputs, onStatus: (message: string) => void, saveImage: (blob: Blob) => Promise<string>): ExternalToolset {
  return {
    definitions: [definition],
    instructions: `## Running code
- run_code runs a Python script on the user's device: numpy, pandas, matplotlib, scipy, sympy, statsmodels, scikit-learn, networkx, Pillow, pymupdf. No internet and no pip. The first run takes several seconds to load.
- The working folder holds the files attached to this conversation and the user's own files, under the names listed in the context. Read .xlsx with pandas and engine="calamine" (also write \`import python_calamine\`).
- Print the numbers you need and answer from them; never state a computed figure you didn't get from a run. If a script fails, fix it and run again.
- Open matplotlib figures come back as images. Prefer a \`\`\`chart block when the chart is simple; draw with matplotlib for anything else (distributions, regressions, many series, annotations). Titles say the finding, axes have units.
- To give the user the data as a file, write a CSV or text file in the script and pass its fromOutput value to create_file.`,
    context: async () => {
      const names = [...attached(inputs.messages()).keys(), ...studio(inputs.state()).keys()];
      return names.length ? `Files run_code can open: ${names.map(n => JSON.stringify(n)).join(", ")}.` : "";
    },
    async execute(name, args, signal) {
      if (name !== "run_code") throw new Error("Unsupported tool.");
      const state = inputs.state(), files: InputFile[] = [];
      let bytes = 0;
      const add = (file: InputFile) => { bytes += file.bytes.byteLength; if (bytes > MAX_INPUT_BYTES) throw new Error("The files in this conversation are too large to run code on."); files.push(file); };
      // Only what the script names is copied in.
      const code = String(args.code);
      for (const [file, content] of studio(state)) if (code.includes(file) || /listdir|glob|scandir|iterdir/.test(code)) add({ name: file, bytes: text(content) });
      for (const [file, read] of attached(inputs.messages())) add({ name: file, bytes: await read() });
      for (const type of (args.records as string[] | undefined) || []) add({ name: `records/${type}.json`, bytes: text(JSON.stringify(records(state, type as RecordType).map(r => r.data))) });
      const run = await runPython({ code, files, signal, onStatus });
      return { output: await report(run, saveImage) };
    },
  };
}

const CODE_WORDS = /\b(python|run (?:the |this |some |a )?(?:code|script)|script|calculat\w*|comput(?:e|ing)|simulat\w*|monte carlo|statistic\w*|regression|correlat\w*|median|standard deviation|std ?dev|probabilit\w*|distribution|histogram|scatter|plot(?:s|ted|ting)?|chart(?:s|ed|ing)?|graph(?:s|ed|ing)?|visuali[sz]\w*|analy[sz]\w*|trend(?:s|ing)?|average|per (?:day|week|month)|forecast\w*|projection|amorti[sz]\w*|compound(?:ed|ing)?|integral|derivative|solve|equation|matrix|data ?set|csv|excel|xlsx|spreadsheet)\b/i;
/**
 * Whether this conversation may need code. Code runs on the user's device, so such a turn runs here rather than on the
 * server; generous on purpose, since a turn here can do everything a server turn can.
 */
export function needsCode(prompt: string, history: AIMessage[] = [], current: Pick<AIMessage, "files"> = {}): boolean {
  if (CODE_WORDS.test(prompt)) return true;
  if ([current, ...history.slice(-6)].some(m => m.files?.some(f => f.kind === "xlsx" || f.kind === "csv"))) return true;
  return history.slice(-6).some(m => (m.activity || []).some(s => s.kind === "code"));
}
