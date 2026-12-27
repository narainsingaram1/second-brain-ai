import type { StudioFile } from "../types";
import { codeExtension, fileName } from "../utils/studioFiles";
import { computeSheets, parseSheets, toCsv } from "../utils/sheet";
import { saveBlob } from "./exportShared";

/** The formats each kind of file can be downloaded in, the usual one first. PDF goes through the print window. */
export type ExportFormat = "docx" | "pptx" | "xlsx" | "pdf" | "md" | "csv" | "html" | "source";
export const EXPORTS: Record<StudioFile["kind"], ReadonlyArray<{ format: ExportFormat; label: string; extension: string }>> = {
  document: [{ format: "docx", label: "Word", extension: "docx" }, { format: "pdf", label: "PDF", extension: "pdf" }, { format: "md", label: "Markdown", extension: "md" }],
  sheet: [{ format: "xlsx", label: "Excel", extension: "xlsx" }, { format: "csv", label: "CSV", extension: "csv" }],
  slides: [{ format: "pptx", label: "PowerPoint", extension: "pptx" }, { format: "pdf", label: "PDF", extension: "pdf" }, { format: "md", label: "Markdown", extension: "md" }],
  page: [{ format: "html", label: "Web page", extension: "html" }],
  code: [{ format: "source", label: "Source file", extension: "" }],
};
const plain = (text: string, type = "text/plain") => new Blob([text], { type: `${type};charset=utf-8` });

export async function buildExport(file: StudioFile, format: Exclude<ExportFormat, "pdf">, sheet = 0): Promise<{ blob: Blob; name: string }> {
  switch (format) {
    case "docx": return { blob: await (await import("./exportWord")).wordFile(file), name: fileName(file.title, "docx") };
    case "pptx": return { blob: await (await import("./exportPowerPoint")).powerPointFile(file), name: fileName(file.title, "pptx") };
    case "xlsx": return { blob: await (await import("./exportExcel")).excelFile(file), name: fileName(file.title, "xlsx") };
    case "csv": {
      const sheets = parseSheets(file.content), rows = computeSheets(sheets)[sheet] || [];
      // The mark at the start makes Excel read accents correctly.
      return { blob: plain(`\ufeff${toCsv(rows.map(r => r.map(c => c.text)))}`, "text/csv"), name: fileName(sheets.length > 1 ? `${file.title} ${sheets[sheet]?.name}` : file.title, "csv") };
    }
    case "html": return { blob: plain(file.content, "text/html"), name: fileName(file.title, "html") };
    case "md": return { blob: plain(file.content, "text/markdown"), name: fileName(file.title, "md") };
    case "source": return { blob: plain(file.content), name: fileName(file.title, codeExtension(file.language)) };
  }
}
export async function downloadFile(file: StudioFile, format: ExportFormat, sheet = 0): Promise<void> {
  if (format === "pdf") { await (await import("../components/studio/printFile")).printFile(file); return; }
  const { blob, name } = await buildExport(file, format, sheet);
  saveBlob(blob, name);
}
