import { useEffect, useRef, useState } from "react";
import { Button, InputNumber, Segmented, Select, Tooltip } from "antd";
import { AlignCenterOutlined, AlignLeftOutlined, AlignRightOutlined, BoldOutlined, BorderOutlined, ClearOutlined, CopyOutlined, DeleteColumnOutlined,
  DeleteRowOutlined, InsertRowAboveOutlined, InsertRowBelowOutlined, InsertRowLeftOutlined, InsertRowRightOutlined, ItalicOutlined, MergeCellsOutlined,
  RedoOutlined, SplitCellsOutlined, UndoOutlined } from "@ant-design/icons";
import { ColorField } from "../ui";
import { designStyle, dragSize } from "./Sheet.jsx";
import * as M from "./sheetModel.js";

export const MAX_ROWS = 200, MAX_COLS = 52;
const SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24, 32].map((value) => ({ value }));
const KINDS = [{ value: "", label: "Fixed text" }, { value: "text", label: "Fill-in: text" }, { value: "dropdown", label: "Fill-in: dropdown" }, { value: "checkbox", label: "Fill-in: checkbox" }];
const MARK = { text: "✎", dropdown: "▾", checkbox: "☐" };
export const letter = (i) => (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const ref = (r, c) => `${letter(c)}${r + 1}`;
const Group = ({ label, children }) => (
  <div className="flex items-center gap-1.5 flex-wrap pr-3 mr-1 border-r border-rule last:border-0" role="group" aria-label={label}>
    <span className="text-[11px] uppercase tracking-wide text-slate-400 mr-1">{label}</span>{children}
  </div>
);

/**
 * A free-cell spreadsheet designer. Every cell is editable; rows and columns can be added, duplicated, deleted and resized; cells can be merged and formatted.
 * `value` is the sheet ({rows, cols, cells, merges, heights, widths}), `onChange` receives the next sheet. Nothing is mutated.
 * Click or drag to select (click a row/column header for the whole line), type or double-click to edit, Enter/Tab move,
 * arrows move (Shift extends), Delete clears, Ctrl+B/I format, Ctrl+Z/Y undo/redo, Ctrl+C/X/V copy, cut and paste (also from Excel).
 */
export default function FreeCanvas({ value: reg, font, onChange }) {
  const n = reg.cols, cfg = { font };
  const [sel, setSel] = useState({ a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
  const [edit, setEdit] = useState(null);   // { r, c, text }
  const dragging = useRef(false); const box = useRef(null); const clip = useRef(null);
  const live = useRef(reg); live.current = reg;                       // the newest sheet, also between two changes of one event
  const hist = useRef({ past: [], future: [], gesture: null });
  useEffect(() => { const up = () => { dragging.current = false; }; window.addEventListener("mouseup", up); return () => window.removeEventListener("mouseup", up); }, []);
  useEffect(() => {   // deleting rows/columns must not leave the selection outside the sheet
    const fit = (p) => ({ r: Math.min(p.r, reg.rows - 1), c: Math.min(p.c, reg.cols - 1) });
    setSel((s) => ((s.a.r < reg.rows && s.b.r < reg.rows && s.a.c < reg.cols && s.b.c < reg.cols) ? s : { a: fit(s.a), b: fit(s.b) }));
  }, [reg.rows, reg.cols]);

  // Every change goes through here so it can be undone. Changes sharing a `gesture` (a drag, typing a number) become one undo step.
  const change = (next, gesture = null) => {
    const h = hist.current;
    if (!gesture || h.gesture !== gesture) { h.past = [...h.past.slice(-99), live.current]; h.future = []; }
    h.gesture = gesture; live.current = next; onChange(next);
  };
  const undo = () => { const h = hist.current; if (!h.past.length) return; h.future.push(live.current); const prev = h.past.pop(); h.gesture = null; live.current = prev; onChange(prev); };
  const redo = () => { const h = hist.current; if (!h.future.length) return; h.past.push(live.current); const next = h.future.pop(); h.gesture = null; live.current = next; onChange(next); };

  const q = M.expand(reg, M.rect(sel.a, sel.b));
  const cur = reg.cells[M.key(q.r1, q.c1)] || {};
  const isMerged = !!M.mergeAt(reg, q.r1, q.c1);
  const nRows = q.r2 - q.r1 + 1, nCols = q.c2 - q.c1 + 1;
  // Row and column operations act on exactly the rows/columns the user selected; only formatting and merging grow the selection to whole merged cells.
  const s = M.rect(sel.a, sel.b), sR = s.r2 - s.r1 + 1, sC = s.c2 - s.c1 + 1;
  const fmt = (patch) => change(M.format(reg, q, patch));
  const pick = (r, c, extend) => setSel((s) => (extend ? { ...s, b: { r, c } } : { a: { r, c }, b: { r, c } }));
  const selectRows = (r1, r2) => setSel({ a: { r: r1, c: 0 }, b: { r: r2, c: n - 1 } });
  const selectCols = (c1, c2) => setSel({ a: { r: 0, c: c1 }, b: { r: reg.rows - 1, c: c2 } });

  const startEdit = (r, c, text) => setEdit({ r, c, text: text ?? reg.cells[M.key(r, c)]?.t ?? "" });
  const commit = (move) => {
    if (!edit) return;
    const e = edit; setEdit(null);
    change(M.setText(live.current, e.r, e.c, e.text));
    if (move) pick(Math.max(0, Math.min(reg.rows - 1, e.r + move[0])), Math.max(0, Math.min(n - 1, e.c + move[1])));
    box.current?.focus();
  };

  // ---- rows and columns
  const addRows = (at) => { if (reg.rows + sR > MAX_ROWS) return; let out = reg; for (let i = 0; i < sR; i++) out = M.insertRow(out, at); change(out); selectRows(at, at + sR - 1); };
  const dupRows = () => { if (reg.rows + sR > MAX_ROWS) return; let out = reg; for (let i = 0; i < sR; i++) out = M.duplicateRow(out, s.r1 + i, s.r2 + 1 + i); change(out); selectRows(s.r2 + 1, s.r2 + sR); };
  const delRows = () => { if (sR >= reg.rows) return; let out = reg; for (let r = s.r2; r >= s.r1; r--) out = M.deleteRow(out, r); change(out); };
  const addCols = (at) => { if (n + sC > MAX_COLS) return; let out = reg; for (let i = 0; i < sC; i++) out = M.insertCol(out, at); change(out); selectCols(at, at + sC - 1); };
  const dupCols = () => { if (n + sC > MAX_COLS) return; let out = reg; for (let i = 0; i < sC; i++) out = M.duplicateCol(out, s.c1 + i, s.c2 + 1 + i); change(out); selectCols(s.c2 + 1, s.c2 + sC); };
  const delCols = () => { if (sC >= n) return; let out = reg; for (let c = s.c2; c >= s.c1; c--) out = M.deleteCol(out, c); change(out); };
  // While a number is being typed, partial values below the minimum are ignored.
  const setRowH = (h) => { if (!h || h < 14) return; let out = live.current; for (let r = s.r1; r <= s.r2; r++) out = M.setHeight(out, r, h); change(out, `rh${s.r1}-${s.r2}`); };
  const setColW = (w) => { if (!w || w < 30) return; let out = live.current; for (let c = s.c1; c <= s.c2; c++) out = M.setWidth(out, c, w); change(out, `cw${s.c1}-${s.c2}`); };

  // ---- clipboard
  const onCopy = (e, cut) => {
    if (edit) return;
    const grid = M.copyGrid(reg, q), text = M.gridText(grid);
    clip.current = { text, grid }; e.clipboardData.setData("text/plain", text); e.preventDefault();
    if (cut) change(M.clearText(reg, q));
  };
  const onPaste = (e) => {
    if (edit) return;
    const text = e.clipboardData.getData("text/plain"); if (!text) return;
    e.preventDefault();
    const same = clip.current && clip.current.text === text.replace(/\r/g, "").replace(/\n$/, "");
    change(M.pasteGrid(reg, q.r1, q.c1, same ? clip.current.grid : M.parseText(text), !!same));
  };

  const onKey = (e) => {
    if (edit || e.target !== e.currentTarget) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const go = (dr, dc, soft) => {
      const from = e.shiftKey && !soft ? sel.b : sel.a, r = Math.max(0, Math.min(reg.rows - 1, from.r + dr)), c = Math.max(0, Math.min(n - 1, from.c + dc));
      if (soft && r === from.r && c === from.c) return;   // Tab at the first/last cell leaves the sheet, so the keyboard is never trapped
      e.preventDefault(); pick(r, c, e.shiftKey && !soft);
    };
    if (e.key === "ArrowUp") go(-1, 0); else if (e.key === "ArrowDown") go(1, 0); else if (e.key === "ArrowLeft") go(0, -1); else if (e.key === "ArrowRight") go(0, 1);
    else if (e.key === "Tab") go(0, e.shiftKey ? -1 : 1, true);
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); startEdit(q.r1, q.c1); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); change(M.clearText(reg, q)); }
    else if (mod && k === "b") { e.preventDefault(); fmt({ bold: !cur.bold }); }
    else if (mod && k === "i") { e.preventDefault(); fmt({ italic: !cur.italic }); }
    else if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === "y") { e.preventDefault(); redo(); }
    else if (mod && k === "a") { e.preventDefault(); setSel({ a: { r: 0, c: 0 }, b: { r: reg.rows - 1, c: n - 1 } }); }
    else if (!mod && e.key.length === 1) { e.preventDefault(); startEdit(q.r1, q.c1, e.key); }
  };

  const total = Array.from({ length: n }, (_, c) => reg.widths[c] ?? M.DEFAULT_COL).reduce((a, b) => a + b, 40);
  const kind = cur.input || "";
  const toolbar = (
    <div className="flex flex-wrap gap-y-2 items-center mb-2 p-2 bg-slate-50 border border-rule rounded-lg" role="toolbar" aria-label="Spreadsheet tools">
      <Group label="Edit">
        <Tooltip title="Undo (Ctrl+Z)"><Button size="small" icon={<UndoOutlined />} aria-label="Undo" disabled={!hist.current.past.length} onClick={undo} /></Tooltip>
        <Tooltip title="Redo (Ctrl+Y)"><Button size="small" icon={<RedoOutlined />} aria-label="Redo" disabled={!hist.current.future.length} onClick={redo} /></Tooltip>
      </Group>
      <Group label="Cells">
        <Tooltip title="Merge the selected cells, across rows and columns"><Button size="small" icon={<MergeCellsOutlined />} disabled={nRows * nCols < 2} onClick={() => change(M.merge(reg, q))}>Merge</Button></Tooltip>
        <Tooltip title="Split a merged cell"><Button size="small" icon={<SplitCellsOutlined />} disabled={!isMerged} onClick={() => change(M.unmerge(reg, q))}>Unmerge</Button></Tooltip>
      </Group>
      <Group label="Format">
        <Tooltip title="Bold (Ctrl+B)"><Button size="small" type={cur.bold ? "primary" : "default"} icon={<BoldOutlined />} aria-label="Bold" aria-pressed={!!cur.bold} onClick={() => fmt({ bold: !cur.bold })} /></Tooltip>
        <Tooltip title="Italic (Ctrl+I)"><Button size="small" type={cur.italic ? "primary" : "default"} icon={<ItalicOutlined />} aria-label="Italic" aria-pressed={!!cur.italic} onClick={() => fmt({ italic: !cur.italic })} /></Tooltip>
        <Tooltip title="Border around each selected cell"><Button size="small" type={cur.border ? "primary" : "default"} icon={<BorderOutlined />} aria-label="Border" aria-pressed={!!cur.border} onClick={() => fmt({ border: !cur.border })} /></Tooltip>
        <Select size="small" className="w-20" aria-label="Font size" placeholder="Size" value={cur.size} options={SIZES} onChange={(v) => fmt({ size: v })} allowClear onClear={() => fmt({ size: null })} />
        <Segmented size="small" value={cur.align || "left"} onChange={(v) => fmt({ align: v })}
          options={[{ value: "left", icon: <AlignLeftOutlined /> }, { value: "center", icon: <AlignCenterOutlined /> }, { value: "right", icon: <AlignRightOutlined /> }]} />
        <ColorField label="Fill" value={cur.bg || "#FFFFFF"} onChange={(v) => fmt({ bg: v })} />
        <Button size="small" disabled={!cur.bg} onClick={() => fmt({ bg: null })}>No fill</Button>
        <ColorField label="Text" value={cur.color || "#000000"} onChange={(v) => fmt({ color: v })} />
        <Tooltip title="Remove all formatting from the selection (keeps text and fill-in settings)"><Button size="small" icon={<ClearOutlined />}
          onClick={() => fmt({ bg: null, color: null, bold: null, italic: null, size: null, align: null, border: null })}>Clear format</Button></Tooltip>
      </Group>
      <Group label="Members fill in">
        <Select size="small" className="w-40" aria-label="Cell type" value={kind} options={KINDS} onChange={(v) => fmt({ input: v || null, options: v === "dropdown" ? cur.options || [] : null })} />
        {kind === "dropdown" && <Select size="small" mode="tags" className="min-w-[180px]" aria-label="Dropdown options" placeholder="Type an option, press Enter" tokenSeparators={[","]} open={false}
          value={cur.options || []} onChange={(options) => fmt({ options })} />}
      </Group>
      <Group label="Rows">
        <Tooltip title="Insert row above"><Button size="small" icon={<InsertRowAboveOutlined />} aria-label="Insert row above" onClick={() => addRows(s.r1)} /></Tooltip>
        <Tooltip title="Insert row below"><Button size="small" icon={<InsertRowBelowOutlined />} aria-label="Insert row below" onClick={() => addRows(s.r2 + 1)} /></Tooltip>
        <Tooltip title="Duplicate the selected rows"><Button size="small" icon={<CopyOutlined />} aria-label="Duplicate row" onClick={dupRows} /></Tooltip>
        <Tooltip title="Delete the selected rows"><Button size="small" danger icon={<DeleteRowOutlined />} aria-label="Delete row" disabled={sR >= reg.rows} onClick={delRows} /></Tooltip>
        <InputNumber size="small" className="w-20" min={14} max={400} aria-label="Row height" addonAfter="px" value={reg.heights[s.r1] ?? M.DEFAULT_ROW} onChange={setRowH} />
      </Group>
      <Group label="Columns">
        <Tooltip title="Insert column to the left"><Button size="small" icon={<InsertRowLeftOutlined />} aria-label="Insert column left" onClick={() => addCols(s.c1)} /></Tooltip>
        <Tooltip title="Insert column to the right"><Button size="small" icon={<InsertRowRightOutlined />} aria-label="Insert column right" onClick={() => addCols(s.c2 + 1)} /></Tooltip>
        <Tooltip title="Duplicate the selected columns"><Button size="small" icon={<CopyOutlined />} aria-label="Duplicate column" onClick={dupCols} /></Tooltip>
        <Tooltip title="Delete the selected columns"><Button size="small" danger icon={<DeleteColumnOutlined />} aria-label="Delete column" disabled={sC >= n} onClick={delCols} /></Tooltip>
        <InputNumber size="small" className="w-20" min={30} max={800} aria-label="Column width" addonAfter="px" value={reg.widths[s.c1] ?? M.DEFAULT_COL} onChange={setColW} />
      </Group>
    </div>
  );

  const rows = M.layoutRegion(reg, n).map((row) => (
    <tr key={row.r} style={{ height: row.height }}>
      <th scope="row" className={`relative border border-slate-300 text-xs font-normal select-none sticky left-0 ${s.r1 <= row.r && row.r <= s.r2 && s.c1 === 0 && s.c2 === n - 1 ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-500"}`}
        onMouseDown={(e) => { e.preventDefault(); if (e.shiftKey) selectRows(Math.min(sel.a.r, row.r), Math.max(sel.a.r, row.r)); else selectRows(row.r, row.r); box.current?.focus(); }}>
        {row.r + 1}
        <div role="separator" aria-label="Drag to resize row" className="absolute left-0 right-0 bottom-0 h-1.5 cursor-row-resize hover:bg-brand-500/40"
          onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => { const g = Symbol(); dragSize(e, row.height, "y", (h) => change(M.setHeight(live.current, row.r, h), g)); }} />
      </th>
      {row.cells.map(({ c, rowSpan, colSpan, cell }) => {
        const on = row.r + rowSpan - 1 >= q.r1 && row.r <= q.r2 && c + colSpan - 1 >= q.c1 && c <= q.c2;
        const editing = edit && edit.r === row.r && edit.c === c;
        return (
          <td key={c} rowSpan={rowSpan} colSpan={colSpan} data-cell={`${row.r}-${c}`} title={cell.input ? `Fill-in cell (${cell.input})` : undefined}
            style={{ ...designStyle(cell, cfg), position: "relative", border: cell.border ? "1px solid #000" : "1px dashed #d5dbe5", padding: editing ? 0 : "0 8px", wordBreak: "break-word",
              backgroundColor: cell.bg || (cell.input ? "#FFFBE6" : undefined), outline: cell.input ? "1px dashed #d97706" : undefined, outlineOffset: -2,
              ...(on ? { boxShadow: "inset 0 0 0 2px #3b82f6", backgroundImage: "linear-gradient(rgba(59,130,246,.15),rgba(59,130,246,.15))" } : null) }}
            onMouseDown={(e) => { if (e.button !== 0 || editing) return; dragging.current = true; pick(row.r, c, e.shiftKey); box.current?.focus(); }}
            onMouseEnter={() => { if (dragging.current) setSel((s) => ({ ...s, b: { r: row.r, c } })); }}
            onMouseUp={() => { if (dragging.current) setSel((s) => ({ ...s, b: { r: row.r, c } })); }}
            onDoubleClick={() => startEdit(row.r, c)}>
            {editing ? (
              <textarea autoFocus aria-label="Cell text" className="w-full h-full resize-none border-0 outline-none bg-white px-2" style={{ font: "inherit", textAlign: cell.align || "left", minHeight: row.height - 2 }}
                value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} onBlur={() => commit(null)}
                onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); commit([1, 0]); }
                  else if (e.key === "Tab") { e.preventDefault(); commit([0, e.shiftKey ? -1 : 1]); }
                  else if (e.key === "Escape") { setEdit(null); box.current?.focus(); }
                }} />
            ) : <>
              {cell.input ? <span className="opacity-60">{cell.t}</span> : cell.t}
              {cell.input && <span aria-hidden className="absolute right-1 top-0 text-[10px] leading-4 text-amber-600">{MARK[cell.input]}</span>}
            </>}
          </td>
        );
      })}
    </tr>
  ));

  return (
    <div>
      {toolbar}
      <div ref={box} tabIndex={0} onKeyDown={onKey} onCopy={(e) => onCopy(e, false)} onCut={(e) => onCopy(e, true)} onPaste={onPaste}
        className="overflow-auto max-h-[70vh] outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded border border-rule" aria-label="Spreadsheet canvas">
        <table className="border-collapse table-fixed bg-white" style={{ width: total, fontFamily: `${font.name}, Calibri, Arial, sans-serif` }}>
          <colgroup><col style={{ width: 40 }} />{Array.from({ length: n }, (_, c) => <col key={c} style={{ width: reg.widths[c] ?? M.DEFAULT_COL }} />)}</colgroup>
          <thead>
            <tr style={{ height: 24 }}>
              <th className="bg-slate-100 border border-slate-300 sticky top-0 left-0 z-20"
                onMouseDown={(e) => { e.preventDefault(); setSel({ a: { r: 0, c: 0 }, b: { r: reg.rows - 1, c: n - 1 } }); box.current?.focus(); }} aria-label="Select all" />
              {Array.from({ length: n }, (_, c) => (
                <th key={c} className={`relative border border-slate-300 text-xs font-normal select-none sticky top-0 z-10 ${s.c1 <= c && c <= s.c2 && s.r1 === 0 && s.r2 === reg.rows - 1 ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-500"}`}
                  onMouseDown={(e) => { e.preventDefault(); if (e.shiftKey) selectCols(Math.min(sel.a.c, c), Math.max(sel.a.c, c)); else selectCols(c, c); box.current?.focus(); }}>
                  {letter(c)}
                  <div role="separator" aria-label="Drag to resize column" className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-brand-500/40"
                    onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => { const g = Symbol(); dragSize(e, reg.widths[c] ?? M.DEFAULT_COL, "x", (w) => change(M.setWidth(live.current, c, w), g)); }} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 mt-1 mb-0">
        {nRows * nCols === 1 ? ref(q.r1, q.c1) : `${ref(q.r1, q.c1)}:${ref(q.r2, q.c2)}`} · {reg.rows} rows × {n} columns · {Object.keys(M.freeInputs(reg)).length} fill-in cells
      </p>
    </div>
  );
}
