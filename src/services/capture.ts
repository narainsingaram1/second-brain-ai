import { ChatFileError, extensionOf } from "../utils/chatFiles";
import { MAX_CAPTURE, pageMarkdown, pdfMarkdown, pdfTitle, withoutMenus, type Captured } from "../utils/captureText";
import { getVisionModel } from "./openrouter";
import { readPdfOnServer, readUrlOnServer } from "./serverApi";
import { webSearchAccess } from "./webSearchPrefs";
import { checkUrl, htmlToText, readWholePage, type WebAccess } from "./webTools";

/** Reads links and files to save as notes, from Iris's panel and the browser extension, on this device. */

const base64Bytes = (data: string) => { const raw = atob(data); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
const looksLikePdf = (url: URL) => /\.pdf$/i.test(url.pathname) || (/(^|\.)arxiv\.org$/.test(url.hostname) && url.pathname.startsWith("/pdf/"));

/** Scanned pages read by AI per capture: each one costs a request. */
const MAX_SCANNED_PAGES = 40;
/** What reading a scan needs. Without it, a PDF with no text layer is refused. */
export interface ReadWith { apiKey?: string; signal?: AbortSignal }
export async function readPdf(bytes: Uint8Array, name: string, progress?: (message: string) => void, ai: ReadWith = {}): Promise<{ title: string; text: string; truncated?: boolean }> {
  const { pdfText } = await import("./studyExtract");
  const { text } = await pdfText(bytes.slice().buffer, { progress });
  const markdown = pdfMarkdown(text);
  if (!markdown) {
    if (!ai.apiKey) throw new ChatFileError("This PDF is a scan, with no text to copy. Connect an AI provider in Settings and it can be read from the pictures.");
    const scan = await pdfText(bytes.slice().buffer, { progress, apiKey: ai.apiKey, visionModel: getVisionModel(), signal: ai.signal, maxVisualPages: MAX_SCANNED_PAGES });
    const read = pageMarkdown(scan.text.replace(/^## Page \d+\s*$/gm, "").replace(/^### What the page shows\s*$/gm, ""));
    if (!read) throw new ChatFileError("This PDF is a scan, and its pages couldn't be read.");
    return { title: pdfTitle(read) || name.replace(/\.pdf$/i, ""), text: read, ...(scan.pages > MAX_SCANNED_PAGES ? { truncated: true } : {}) };
  }
  return { title: pdfTitle(markdown) || name.replace(/\.pdf$/i, ""), text: markdown };
}

const access = (): WebAccess => ({ fetch: (...args) => fetch(...args), manualRedirects: false, relay: readUrlOnServer, ...webSearchAccess() });

/** Reads a whole page or PDF behind a link. Throws a message meant for the user when it can't. */
export async function readLink(raw: string, signal: AbortSignal, progress?: (message: string) => void, apiKey?: string): Promise<Captured> {
  const url = checkUrl(raw);
  const pdf = async (): Promise<Captured | null> => {
    const bytes = await readPdfOnServer(url.toString(), signal);
    if (!bytes) return null;
    const name = decodeURIComponent(url.pathname.split("/").pop() || "PDF");
    return { ...(await readPdf(bytes, name, progress, { apiKey, signal })), kind: "pdf", url: url.toString() };
  };
  progress?.("Reading the page…");
  if (looksLikePdf(url)) {
    try { const read = await pdf(); if (read) return read; } catch (error) { if (signal.aborted) throw error; }
  }
  let page;
  try { page = await readWholePage(url.toString(), access(), signal, MAX_CAPTURE); }
  catch (error) {
    if (signal.aborted || !/\bPDF\b/.test(error instanceof Error ? error.message : "")) throw error;
    const read = await pdf().catch(() => null);
    if (!read) throw new Error("This PDF couldn't be read from its link. Download it and drop the file here instead.");
    return read;
  }
  return { title: page.title, text: withoutMenus(pageMarkdown(page.text)), kind: looksLikePdf(url) ? "pdf" : "web", url: url.toString(), ...(page.truncated ? { truncated: true } : {}) };
}

/** Reads a dropped or chosen file (PDF, Word, slides, spreadsheet, text). */
export async function readFile(file: File, progress?: (message: string) => void, ai: ReadWith = {}): Promise<Captured> {
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    try { return { ...(await readPdf(new Uint8Array(await file.arrayBuffer()), file.name, progress, ai)), kind: "pdf", file: file.name }; }
    catch (error) {
      if (error instanceof ChatFileError) throw error;
      throw new ChatFileError(`${file.name} couldn't be read.${/password/i.test(String(error)) ? " It looks password-protected." : ""}`);
    }
  }
  const { extractChatFile } = await import("./chatFileExtract");
  const read = await extractChatFile(file, progress);
  const ext = extensionOf(file.name), page = /^html?$/.test(ext) ? htmlToText(read.text) : null;
  const text = page ? pageMarkdown(page.text) : /^(md|markdown)$/.test(ext) ? read.text
    : read.kind === "text" && ext !== "txt" || read.kind === "csv" ? `\`\`\`\`${ext}\n${read.text}\n\`\`\`\`` : pageMarkdown(read.text);
  return { title: page?.title || file.name.replace(/\.[a-z0-9]+$/i, ""), text, kind: "file", file: file.name, ...(read.truncated ? { truncated: true } : {}) };
}

// ---- Pages saved from the browser extension ----

/** One thing the user saved with the extension's own button or menu. */
export interface BrowserCapture { id: string; kind: "page" | "selection" | "link" | "pdf"; url: string; title: string; text?: string; truncated?: boolean }
type Call = <T>(request: Record<string, unknown> & { type: string }) => Promise<T>;
const MAX_PDF_BYTES = 25 * 1024 * 1024;

/** The content of a saved item. PDFs come from the extension, which can open ones behind the user's sign-in. */
export async function readBrowserCapture(item: BrowserCapture, call: Call, signal: AbortSignal, apiKey?: string): Promise<Captured> {
  const plain = { title: item.title, url: item.url };
  if (item.kind === "page" || item.kind === "selection")
    return { ...plain, text: item.text || "", kind: item.kind === "page" ? "web" : "selection", ...(item.truncated ? { truncated: true } : {}) };
  if (item.kind === "pdf") {
    try {
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (let part = 0, parts = 1; part < parts; part++) {
        const piece = await call<{ data: string; parts: number }>({ type: "capture_file", id: item.id, part });
        parts = piece.parts;
        const bytes = base64Bytes(piece.data);
        size += bytes.length;
        if (size > MAX_PDF_BYTES) throw new Error("This PDF is too large.");
        chunks.push(bytes);
      }
      const all = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.length; }
      return { ...(await readPdf(all, item.title || "PDF", undefined, { apiKey, signal })), kind: "pdf", url: item.url };
    } catch (error) { if (signal.aborted) throw error; }
  }
  return readLink(item.url, signal, undefined, apiKey);
}
