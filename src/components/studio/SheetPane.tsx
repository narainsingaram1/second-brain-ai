import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { columnName, computeSheets, formatValue, hasHeader, MAX_COLUMNS, MAX_ROWS, parseSheets, serializeSheets, SheetError } from "../../utils/sheet";

const ROW = 30, OVERSCAN = 12;
interface Spot { row: number; column: number }
const same = (a: Spot, b: Spot) => a.row === b.row && a.column === b.column;

/** A spreadsheet to read and edit: type in a cell, use the arrow keys, drag over a range to see its sum. */
export function SheetPane({ content, sheet, onSheet, onSave, readOnly }: { content: string; sheet: number; onSheet: (index: number) => void; onSave: (content: string) => void; readOnly?: boolean }) {
  const sheets = useMemo(() => parseSheets(content), [content]), computed = useMemo(() => computeSheets(sheets), [sheets]);
  const index = Math.min(sheet, sheets.length - 1), rows = computed[index] || [], source = sheets[index]?.rows || [];
  const columns = Math.min(MAX_COLUMNS, readOnly ? Math.max(...rows.map(r => r.length), 1) : Math.max(8, ...rows.map(r => r.length + 2))), count = Math.min(MAX_ROWS, rows.length + (readOnly ? 0 : 12)), head = useMemo(() => hasHeader(rows), [rows]);
  const [at, setAt] = useState<Spot>({ row: 0, column: 0 }), [end, setEnd] = useState<Spot>({ row: 0, column: 0 }), [editing, setEditing] = useState<string | null>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  const grid = useRef<HTMLDivElement>(null), dragging = useRef(false);
  useEffect(() => { setAt({ row: 0, column: 0 }); setEnd({ row: 0, column: 0 }); setEditing(null); grid.current?.scrollTo({ top: 0, left: 0 }); }, [index]);
  useEffect(() => { const up = () => { dragging.current = false; }; addEventListener("pointerup", up); return () => removeEventListener("pointerup", up); }, []);
  useEffect(() => { const el = grid.current; if (!el) return; const o = new ResizeObserver(() => setView(v => ({ ...v, height: el.clientHeight }))); o.observe(el); return () => o.disconnect(); }, []);
  const widths = useMemo(() => Array.from({ length: columns }, (_, c) => Math.min(280, Math.max(84, ...rows.slice(0, 200).map(r => (r[c]?.text.length || 0) * 7.6 + 26)))), [rows, columns]);
  const raw = (s: Spot) => source[s.row]?.[s.column] ?? "";
  const range = { top: Math.min(at.row, end.row), bottom: Math.max(at.row, end.row), left: Math.min(at.column, end.column), right: Math.max(at.column, end.column) };

  const write = useCallback((changes: Array<Spot & { value: string }>) => {
    if (readOnly) return;
    const next = sheets.map((s, i) => i === index ? { ...s, rows: s.rows.map(r => [...r]) } : s), body = next[index].rows;
    for (const { row, column, value } of changes) {
      if (row >= MAX_ROWS || column >= MAX_COLUMNS) continue;
      while (body.length <= row) body.push([]);
      while (body[row].length <= column) body[row].push("");
      body[row][column] = value;
    }
    for (const row of body) while (row.length && !row[row.length - 1]) row.pop();
    while (body.length > 1 && !body[body.length - 1].length) body.pop();
    const text = serializeSheets(next);
    if (text !== content) onSave(text);
  }, [sheets, index, content, onSave, readOnly]);
  const move = (row: number, column: number, extend = false) => {
    const spot = { row: Math.max(0, Math.min(count - 1, row)), column: Math.max(0, Math.min(columns - 1, column)) };
    if (!extend) setAt(spot);
    setEnd(spot);
    const el = grid.current;
    if (!el) return;
    const top = spot.row * ROW, left = widths.slice(0, spot.column).reduce((a, b) => a + b, 0);
    if (top < el.scrollTop) el.scrollTop = top; else if (top + ROW * 2 > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW * 2 - el.clientHeight;
    if (left < el.scrollLeft) el.scrollLeft = left; else if (left + widths[spot.column] + 48 > el.scrollLeft + el.clientWidth) el.scrollLeft = left + widths[spot.column] + 48 - el.clientWidth;
  };
  /** Saves the cell being typed in, before anything else is selected. */
  const finish = () => {
    if (editing === null) return;
    // A bare number typed over money or a percentage stays money or a percentage, as in any spreadsheet.
    const before = rows[at.row]?.[at.column], bare = /^-?\d[\d,]*(\.\d+)?$|^-?\.\d+$/.test(editing.trim()) && typeof before?.value === "number" && !before.formula;
    const value = bare && before.format.kind === "currency" ? editing.trim().replace(/^(-?)/, `$1${(before.format.symbol || "$").replace("$", "$$$$")}`) : bare && before.format.kind === "percent" ? `${editing.trim()}%` : editing;
    if (value !== raw(at)) write([{ ...at, value }]);
    setEditing(null);
  };
  const commit = (row: number, column: number) => { finish(); move(row, column); grid.current?.focus({ preventScroll: true }); };
  const keyDown = (event: React.KeyboardEvent) => {
    if (editing !== null) {
      if (event.key === "Enter") { event.preventDefault(); commit(at.row + (event.shiftKey ? -1 : 1), at.column); }
      else if (event.key === "Tab") { event.preventDefault(); commit(at.row, at.column + (event.shiftKey ? -1 : 1)); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setEditing(null); grid.current?.focus({ preventScroll: true }); }
      return;
    }
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
    const from = event.shiftKey ? end : at;
    if (step) { event.preventDefault(); const jump = event.metaKey || event.ctrlKey ? 1e6 : 1; move(from.row + step[0] * jump, from.column + step[1] * jump, event.shiftKey); }
    else if (event.metaKey || event.ctrlKey || event.altKey) return;
    else if (event.key === "Tab") { event.preventDefault(); move(at.row, at.column + (event.shiftKey ? -1 : 1)); }
    else if (event.key === "Enter" || event.key === "F2") { event.preventDefault(); if (!readOnly) setEditing(raw(at)); }
    else if ((event.key === "Backspace" || event.key === "Delete") && !readOnly) { event.preventDefault(); const cleared: Array<Spot & { value: string }> = []; for (let r = range.top; r <= range.bottom; r++) for (let c = range.left; c <= range.right; c++) if (raw({ row: r, column: c })) cleared.push({ row: r, column: c, value: "" }); write(cleared); }
    else if (event.key.length === 1 && !readOnly) { event.preventDefault(); setEditing(event.key); }
  };
  const copy = (event: React.ClipboardEvent) => {
    if (editing !== null) return;
    event.preventDefault();
    const lines: string[] = [];
    for (let r = range.top; r <= range.bottom; r++) lines.push(Array.from({ length: range.right - range.left + 1 }, (_, c) => rows[r]?.[range.left + c]?.text ?? "").join("\t"));
    event.clipboardData.setData("text/plain", lines.join("\n"));
  };
  const paste = (event: React.ClipboardEvent) => {
    if (editing !== null || readOnly) return;
    event.preventDefault();
    const lines = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map(l => l.split("\t"));
    write(lines.flatMap((line, r) => line.map((value, c) => ({ row: at.row + r, column: at.column + c, value }))));
    setEnd({ row: Math.min(count - 1, at.row + lines.length - 1), column: Math.min(columns - 1, at.column + Math.max(...lines.map(l => l.length)) - 1) });
  };

  const totals = useMemo(() => {
    if (same(at, end)) return "";
    const numbers: number[] = []; let filled = 0, format = undefined as Parameters<typeof formatValue>[1] | undefined;
    for (let r = range.top; r <= range.bottom; r++) for (let c = range.left; c <= range.right; c++) { const cell = rows[r]?.[c]; if (!cell || cell.value === null) continue; filled++; if (typeof cell.value === "number" && cell.format.kind !== "date") { numbers.push(cell.value); format ??= cell.format; } }
    const sum = numbers.reduce((a, b) => a + b, 0), show = (n: number) => formatValue(n, format?.kind === "number" ? { ...format, decimals: undefined, grouped: true } : format!);
    return numbers.length > 1 ? `Sum ${show(sum)}    Average ${show(sum / numbers.length)}    Count ${filled}` : filled ? `Count ${filled}` : "";
  }, [rows, at, end]);
  const first = Math.max(0, Math.floor(view.top / ROW) - OVERSCAN), last = Math.min(count, Math.ceil((view.top + view.height) / ROW) + OVERSCAN), cell = rows[at.row]?.[at.column], problem = cell?.value instanceof SheetError ? cell.value.code : "";
  const total = widths.reduce((a, b) => a + b, 0) + 44;

  return <div className="studio-sheet">
    <div className="studio-formula">
      <span className="studio-cell-name">{columnName(at.column)}{at.row + 1}</span>
      <input value={editing ?? raw(at)} readOnly={readOnly} aria-label={`Contents of ${columnName(at.column)}${at.row + 1}`} placeholder="Empty" spellCheck={false}
        onFocus={() => { if (!readOnly && editing === null) setEditing(raw(at)); }} onChange={e => setEditing(e.target.value)} onKeyDown={keyDown} onBlur={finish} />
      {problem && <span className="studio-formula-error" role="status">{ERRORS[problem] || problem}</span>}
    </div>
    <div ref={grid} className="studio-grid" tabIndex={0} role="grid" aria-label={sheets[index]?.name} aria-rowcount={rows.length} aria-colcount={columns} onKeyDown={keyDown} onCopy={copy} onPaste={paste}
      onScroll={e => { const top = e.currentTarget.scrollTop; setView(v => Math.abs(v.top - top) < ROW * 4 ? v : { ...v, top }); }}>
      <div className="studio-grid-head" style={{ width: total }} role="row"><span className="studio-corner" />{widths.map((w, c) => <span key={c} style={{ width: w }} className={c >= range.left && c <= range.right ? "is-on" : ""} role="columnheader">{columnName(c)}</span>)}</div>
      <div style={{ height: count * ROW, width: total, position: "relative" }}>
        {Array.from({ length: Math.max(0, last - first) }, (_, k) => {
          const r = first + k;
          return <div key={r} className={`studio-row ${head && r === 0 ? "is-head" : ""}`} style={{ top: r * ROW, width: total }} role="row" aria-rowindex={r + 1}>
            <span className={`studio-row-number ${r >= range.top && r <= range.bottom ? "is-on" : ""}`} role="rowheader">{r + 1}</span>
            {widths.map((w, c) => {
              const here = rows[r]?.[c], active = at.row === r && at.column === c, chosen = r >= range.top && r <= range.bottom && c >= range.left && c <= range.right;
              if (active && editing !== null) return <input key={c} className="studio-cell-input" style={{ width: Math.max(w, Math.min(420, editing.length * 7.8 + 30)) }} autoFocus={document.activeElement === grid.current} value={editing} spellCheck={false} aria-label={`Edit ${columnName(c)}${r + 1}`}
                onChange={e => setEditing(e.target.value)} onBlur={e => { if (!(e.relatedTarget instanceof HTMLInputElement)) finish(); }} />;
              return <span key={c} role="gridcell" aria-selected={chosen} title={here?.formula} style={{ width: w }}
                className={`studio-cell ${typeof here?.value === "number" ? "is-number" : ""} ${here?.value instanceof SheetError ? "is-error" : ""} ${chosen ? "is-chosen" : ""} ${active ? "is-active" : ""}`}
                onPointerDown={e => { if (e.button) return; finish(); dragging.current = true; if (e.shiftKey) { e.preventDefault(); setEnd({ row: r, column: c }); } else { setAt({ row: r, column: c }); setEnd({ row: r, column: c }); } }}
                onPointerEnter={() => { if (dragging.current) setEnd({ row: r, column: c }); }} onDoubleClick={() => { if (!readOnly) { grid.current?.focus({ preventScroll: true }); setEditing(raw({ row: r, column: c })); } }}>{here?.text}</span>;
            })}
          </div>;
        })}
      </div>
    </div>
    <div className="studio-sheet-foot">
      <div className="studio-tabs" role="tablist" aria-label="Sheets">
        {sheets.map((s, i) => <button key={i} type="button" role="tab" aria-selected={i === index} onClick={() => onSheet(i)}>{s.name}</button>)}
        {!readOnly && <button type="button" className="studio-icon" aria-label="Add a sheet" title="Add a sheet" onClick={() => { let n = sheets.length + 1; while (sheets.some(s => s.name === `Sheet${n}`)) n++; onSave(serializeSheets([...sheets, { name: `Sheet${n}`, rows: [[""]] }])); onSheet(sheets.length); }}><Plus size={14} /></button>}
      </div>
      <span className="studio-totals" role="status">{totals}</span>
    </div>
  </div>;
}
const ERRORS: Record<string, string> = { "#DIV/0!": "This divides by zero", "#NAME?": "Unknown function or name", "#REF!": "Points to a cell that isn't there", "#VALUE!": "Uses text where a number is needed", "#N/A": "Nothing matched", "#NUM!": "The number is out of range", "#CIRC!": "The formula depends on itself", "#ERROR!": "The formula can't be read" };
