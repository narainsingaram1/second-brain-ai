import type { StudioFile } from "../types";
import { columnName, computeSheets, hasHeader, parseSheets, SheetError, type CellFormat, type ComputedCell } from "../utils/sheet";

/** An Excel workbook from a file's sheets: live formulas with their values, number formats, a frozen bold heading row and filters. */
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`, MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Excel only accepts its own error values. */
const EXCEL_ERRORS: Record<string, string> = { "#CIRC!": "#REF!", "#ERROR!": "#NAME?" };
/** The Excel number format that shows a value the way the app does. */
export function numberFormat(f: CellFormat): string {
  if (f.kind === "date") return "yyyy-mm-dd";
  if (f.kind === "text" || f.kind === "boolean") return "General";
  const decimals = f.decimals ? `.${"0".repeat(f.decimals)}` : "";
  if (f.kind === "percent") return `0${decimals}%`;
  if (f.kind === "currency") return `"${f.symbol || "$"}"#,##0${decimals};-"${f.symbol || "$"}"#,##0${decimals}`;
  return f.grouped ? `#,##0${decimals}` : f.decimals ? `0${decimals}` : "General";
}
/** Sheet names Excel accepts, all different. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name, i) => {
    const base = name.replace(/[\\/?*[\]:]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Sheet${i + 1}`;
    let next = base;
    for (let n = 2; used.has(next.toLowerCase()); n++) next = `${base.slice(0, 28)} ${n}`;
    used.add(next.toLowerCase());
    return next;
  });
}
export async function excelFile(file: Pick<StudioFile, "title" | "content">): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const sheets = parseSheets(file.content), computed = computeSheets(sheets), names = sheetNames(sheets.map(s => s.name));
  const formats: string[] = [], styles: string[] = [];
  const style = (format: string, bold: boolean) => {
    let id = 0;
    if (format !== "General") { if (!formats.includes(format)) formats.push(format); id = 164 + formats.indexOf(format); }
    const key = `${id}|${bold ? 1 : 0}`;
    if (!styles.includes(key)) styles.push(key);
    return styles.indexOf(key);
  };
  style("General", false);
  const cellXml = (cell: ComputedCell, ref: string, bold: boolean, decimals: { currency: number; percent: number }) => {
    const { value, formula, format } = cell;
    if (value === null && !formula) return "";
    const s = style(numberFormat(format.kind === "currency" || format.kind === "percent" ? { ...format, decimals: decimals[format.kind] } : format), bold), at = `r="${ref}"${s ? ` s="${s}"` : ""}`, f = formula ? `<f>${esc(renameSheets(formula.replace(/^=/, ""), sheets.map(x => x.name), names))}</f>` : "";
    if (value instanceof SheetError) return `<c ${at} t="e">${f}<v>${esc(EXCEL_ERRORS[value.code] || value.code)}</v></c>`;
    if (typeof value === "number") return `<c ${at}>${f}<v>${value}</v></c>`;
    if (typeof value === "boolean") return `<c ${at} t="b">${f}<v>${value ? 1 : 0}</v></c>`;
    if (formula) return `<c ${at} t="str">${f}<v>${esc(String(value ?? ""))}</v></c>`;
    return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(String(value))}</t></is></c>`;
  };
  const bodies = computed.map((rows, i) => {
    const columns = Math.max(1, ...rows.map(r => r.length)), head = hasHeader(rows);
    const widths = Array.from({ length: columns }, (_, c) => Math.min(48, Math.max(9, ...rows.slice(0, 400).map(r => (r[c]?.text.length || 0) + 2))));
    // A column of money or percentages shows the same number of decimals throughout, enough that nothing is rounded away.
    const decimals = Array.from({ length: columns }, (_, c) => {
      const of = (kind: string) => rows.map(r => r[c]).filter(x => x?.format.kind === kind && typeof x.value === "number"), whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;
      return { currency: of("currency").every(x => whole(x.value as number)) ? 0 : 2, percent: Math.max(0, ...of("percent").map(x => x.format.decimals ?? (whole((x.value as number) * 100) ? 0 : 1))) };
    });
    const body = rows.map((row, r) => { const cells = row.map((cell, c) => cellXml(cell, `${columnName(c)}${r + 1}`, head && r === 0, decimals[c])).join(""); return cells ? `<row r="${r + 1}">${cells}</row>` : ""; }).join("");
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"${i === 0 ? ` tabSelected="1"` : ""}>${head ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData>${head && rows.length > 2 ? `<autoFilter ref="A1:${columnName(columns - 1)}${rows.length}"/>` : ""}</worksheet>`;
  });
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${bodies.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  zip.file("_rels/.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${bodies.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${bodies.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  bodies.forEach((body, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, body));
  zip.file("xl/styles.xml", `${HEAD}<styleSheet xmlns="${MAIN}">${formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${styles.map(s => { const [id, bold] = s.split("|"); return `<xf numFmtId="${id}" fontId="${bold}" fillId="0" borderId="0" xfId="0"${id !== "0" ? ` applyNumberFormat="1"` : ""}${bold === "1" ? ` applyFont="1"` : ""}/>`; }).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", compression: "DEFLATE" });
}
/** Formulas follow a sheet whose name Excel made us change. */
function renameSheets(formula: string, from: string[], to: string[]): string {
  return formula.replace(/(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!/g, (all, quoted?: string, bare?: string) => {
    const i = from.findIndex(n => n.toLowerCase() === (quoted?.replace(/''/g, "'") ?? bare)!.toLowerCase());
    return i < 0 ? all : /^[A-Za-z_]\w*$/.test(to[i]) ? `${to[i]}!` : `'${to[i].replace(/'/g, "''")}'!`;
  });
}
