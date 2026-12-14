import { useEffect, useRef, useState } from "react";
import { Button, Segmented, Select, Tooltip } from "antd";
import { AlignCenterOutlined, AlignLeftOutlined, AlignRightOutlined, BoldOutlined, BorderOutlined, ClearOutlined, DeleteRowOutlined,
  InsertRowAboveOutlined, InsertRowBelowOutlined, ItalicOutlined, MergeCellsOutlined, PlusOutlined, SplitCellsOutlined } from "@ant-design/icons";
import { ColorField } from "../ui";
import { designStyle, dragSize } from "./Sheet.jsx";
import * as M from "./sheetModel.js";

const SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24, 32].map((value) => ({ value }));
const letter = (i) => (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const REGIONS = [{ name: "top" }, { name: "bottom" }];

/**
 * Spreadsheet-style canvas for the free-form cells above and below the data band.
 * Click or drag to select, type to edit, Enter/Tab to move, Delete to clear, arrows to move (Shift extends), Ctrl+B / Ctrl+I to format.
 * Columns are the table's data columns, so dragging a column edge here resizes the data column too.
 */
export default function SheetCanvas({ cfg, onChange }) {
  const cols = cfg.columns, n = cols.length;
  const [sel, setSel] = useState(null);      // { region, a: {r, c}, b: {r, c} }
  const [edit, setEdit] = useState(null);    // { region, r, c, text }
  const dragging = useRef(false); const box = useRef(null);
  useEffect(() => { const up = () => { dragging.current = false; }; window.addEventListener("mouseup", up); return () => window.removeEventListener("mouseup", up); }, []);

  const reg = (name) => M.regionOf(cfg, name);
  const update = (name, next) => onChange(M.withRegion(cfg, name, next));
  const q = sel ? M.expand(reg(sel.region), M.rect(sel.a, sel.b)) : null;
  const here = sel ? reg(sel.region) : null;
  const cur = q ? here.cells[M.key(q.r1, q.c1)] || {} : {};
  const isMerged = q && !!M.mergeAt(here, q.r1, q.c1);
  const apply = (fn) => q && update(sel.region, fn(here, q));
  const fmt = (patch) => apply((rg, s) => M.format(rg, s, patch));
  const pick = (region, r, c, extend) => setSel((s) => (extend && s && s.region === region ? { ...s, b: { r, c } } : { region, a: { r, c }, b: { r, c } }));

  const startEdit = (region, r, c, text) => setEdit({ region, r, c, text: text ?? reg(region).cells[M.key(r, c)]?.t ?? "" });
  const commit = (move) => {
    if (!edit) return;
    update(edit.region, M.setText(reg(edit.region), edit.r, edit.c, edit.text));
    setEdit(null);
    if (move) pick(edit.region, Math.min(reg(edit.region).rows - 1, edit.r + move[0]), Math.min(n - 1, edit.c + move[1]));
    box.current?.focus();
  };

  const onKey = (e) => {
    if (edit || !sel) return;
    const mod = e.ctrlKey || e.metaKey, rg = reg(sel.region);
    const go = (dr, dc) => {
      e.preventDefault();
      const from = e.shiftKey ? sel.b : sel.a, r = Math.max(0, Math.min(rg.rows - 1, from.r + dr)), c = Math.max(0, Math.min(n - 1, from.c + dc));
      pick(sel.region, r, c, e.shiftKey);
    };
    if (e.key === "ArrowUp") go(-1, 0); else if (e.key === "ArrowDown") go(1, 0); else if (e.key === "ArrowLeft") go(0, -1); else if (e.key === "ArrowRight") go(0, 1);
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); startEdit(sel.region, q.r1, q.c1); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); apply((r, s) => M.clearText(r, s)); }
    else if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); fmt({ bold: !cur.bold }); }
    else if (mod && e.key.toLowerCase() === "i") { e.preventDefault(); fmt({ italic: !cur.italic }); }
    else if (!mod && e.key.length === 1) { e.preventDefault(); startEdit(sel.region, q.r1, q.c1, e.key); }
  };

  const delRows = () => apply((rg, s) => { let out = rg; for (let r = s.r2; r >= s.r1; r--) out = M.deleteRow(out, r); return out; });
  const total = cols.reduce((s, c) => s + c.width, 0) + 36;
  const toolbar = (
    <div className="flex flex-wrap gap-2 items-center mb-2 p-2 bg-slate-50 border border-rule rounded-lg" role="toolbar" aria-label="Cell formatting">
      <Tooltip title="Merge selected cells"><Button size="small" icon={<MergeCellsOutlined />} disabled={!q || (q.r1 === q.r2 && q.c1 === q.c2)} onClick={() => apply(M.merge)}>Merge</Button></Tooltip>
      <Tooltip title="Split a merged cell"><Button size="small" icon={<SplitCellsOutlined />} disabled={!isMerged} onClick={() => apply(M.unmerge)}>Unmerge</Button></Tooltip>
      <Tooltip title="Bold (Ctrl+B)"><Button size="small" type={cur.bold ? "primary" : "default"} icon={<BoldOutlined />} disabled={!q} aria-pressed={!!cur.bold} onClick={() => fmt({ bold: !cur.bold })} /></Tooltip>
      <Tooltip title="Italic (Ctrl+I)"><Button size="small" type={cur.italic ? "primary" : "default"} icon={<ItalicOutlined />} disabled={!q} aria-pressed={!!cur.italic} onClick={() => fmt({ italic: !cur.italic })} /></Tooltip>
      <Tooltip title="Borders around each selected cell"><Button size="small" type={cur.border ? "primary" : "default"} icon={<BorderOutlined />} disabled={!q} aria-pressed={!!cur.border} onClick={() => fmt({ border: !cur.border })} /></Tooltip>
      <Select size="small" className="w-20" aria-label="Font size" placeholder="Size" disabled={!q} value={cur.size} options={SIZES} onChange={(v) => fmt({ size: v })} allowClear onClear={() => fmt({ size: null })} />
      <Segmented size="small" disabled={!q} value={cur.align || "left"} onChange={(v) => fmt({ align: v })}
        options={[{ value: "left", icon: <AlignLeftOutlined /> }, { value: "center", icon: <AlignCenterOutlined /> }, { value: "right", icon: <AlignRightOutlined /> }]} />
      <ColorField label="Fill" value={cur.bg || "#FFFFFF"} onChange={(v) => q && fmt({ bg: v })} />
      <Button size="small" disabled={!q || !cur.bg} onClick={() => fmt({ bg: null })}>No fill</Button>
      <ColorField label="Text" value={cur.color || "#000000"} onChange={(v) => q && fmt({ color: v })} />
      <Tooltip title="Remove all formatting from the selection"><Button size="small" icon={<ClearOutlined />} disabled={!q}
        onClick={() => fmt({ bg: null, color: null, bold: null, italic: null, size: null, align: null, border: null })}>Clear format</Button></Tooltip>
      <span className="border-l border-rule h-5" />
      <Button size="small" icon={<InsertRowAboveOutlined />} disabled={!q} onClick={() => apply((rg, s) => M.insertRow(rg, s.r1))}>Row above</Button>
      <Button size="small" icon={<InsertRowBelowOutlined />} disabled={!q} onClick={() => apply((rg, s) => M.insertRow(rg, s.r2 + 1))}>Row below</Button>
      <Button size="small" danger icon={<DeleteRowOutlined />} disabled={!q} onClick={delRows}>Delete row</Button>
    </div>
  );

  const rowsOf = (name) => M.layoutRegion(reg(name), n).map((row) => (
    <tr key={`${name}${row.r}`} style={{ height: row.height }}>
      <th scope="row" className="relative bg-slate-100 border border-slate-300 text-xs font-normal text-slate-500 select-none"
        onMouseDown={() => { setSel({ region: name, a: { r: row.r, c: 0 }, b: { r: row.r, c: n - 1 } }); box.current?.focus(); }}>
        {row.r + 1}
        <div role="separator" aria-label="Drag to resize row" className="absolute left-0 right-0 bottom-0 h-1.5 cursor-row-resize hover:bg-brand-500/40"
          onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => dragSize(e, row.height, "y", (h) => update(name, M.setHeight(reg(name), row.r, h)))} />
      </th>
      {row.cells.map(({ c, rowSpan, colSpan, cell }) => {
        const on = sel && sel.region === name && q && row.r >= q.r1 && row.r <= q.r2 && c >= q.c1 && c <= q.c2;
        const editing = edit && edit.region === name && edit.r === row.r && edit.c === c;
        return (
          <td key={c} rowSpan={rowSpan} colSpan={colSpan} data-cell={`${name}-${row.r}-${c}`}
            style={{ ...designStyle(cell, cfg), border: cell.border ? "1px solid #000" : "1px dashed #cbd5e1", padding: editing ? 0 : "0 8px",
              ...(on ? { boxShadow: "inset 0 0 0 2px #3b82f6", backgroundImage: "linear-gradient(rgba(59,130,246,.15),rgba(59,130,246,.15))" } : null) }}
            onMouseDown={(e) => { if (e.button !== 0 || editing) return; dragging.current = true; pick(name, row.r, c, e.shiftKey); box.current?.focus(); }}
            onMouseEnter={() => { if (dragging.current) setSel((s) => (s && s.region === name ? { ...s, b: { r: row.r, c } } : s)); }}
            onMouseUp={() => { if (dragging.current) setSel((s) => (s && s.region === name ? { ...s, b: { r: row.r, c } } : s)); }}
            onDoubleClick={() => startEdit(name, row.r, c)}>
            {editing ? (
              <textarea autoFocus aria-label="Cell text" className="w-full h-full resize-none border-0 outline-none bg-white px-2" style={{ font: "inherit", textAlign: cell.align || "left" }}
                value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} onBlur={() => commit(null)}
                onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); commit([1, 0]); }
                  else if (e.key === "Tab") { e.preventDefault(); commit([0, e.shiftKey ? -1 : 1]); }
                  else if (e.key === "Escape") { setEdit(null); box.current?.focus(); }
                }} />
            ) : cell.t}
          </td>
        );
      })}
    </tr>
  ));

  const band = (
    <>
      <tr style={{ height: cfg.header.height / 2 }}>
        <th className="bg-slate-100 border border-slate-300" />
        {cols.map((c) => <th key={c.key} className="border border-black text-center" style={{ background: c.style?.hbg || cfg.header.bg, color: c.style?.hcolor || cfg.header.color, fontSize: cfg.font.size + 3 }}>{c.name}</th>)}
      </tr>
      <tr style={{ height: 28 }}>
        <th className="bg-slate-100 border border-slate-300" />
        <td colSpan={n} className="text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-300">Data rows: members fill these in, the columns above are fixed</td>
      </tr>
    </>
  );

  return (
    <div>
      {toolbar}
      <div ref={box} tabIndex={0} onKeyDown={onKey} className="overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded" aria-label="Sheet canvas">
        <table className="border-collapse table-fixed" style={{ width: total, fontFamily: `${cfg.font.name}, Calibri, Arial, sans-serif` }}>
          <colgroup><col style={{ width: 36 }} />{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
          <thead>
            <tr>
              <th className="bg-slate-100 border border-slate-300" />
              {cols.map((c, j) => (
                <th key={c.key} className="relative bg-slate-100 border border-slate-300 text-xs font-normal text-slate-500 select-none">
                  {letter(j)}
                  <div role="separator" aria-label="Drag to resize column" className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-brand-500/40"
                    onPointerDown={(e) => dragSize(e, c.width, "x", (w) => onChange({ columns: cfg.columns.map((x) => (x.key === c.key ? { ...x, width: Math.max(60, w) } : x)) }))} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowsOf("top")}
            {band}
            {rowsOf("bottom")}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2 mt-2 flex-wrap">
        {REGIONS.map(({ name }) => (
          <Button key={name} size="small" icon={<PlusOutlined />} onClick={() => { update(name, M.insertRow(reg(name), reg(name).rows)); pick(name, reg(name).rows, 0, false); }}>
            Add row {name === "top" ? "above" : "below"} the table{reg(name).rows ? ` (${reg(name).rows})` : ""}
          </Button>
        ))}
      </div>
    </div>
  );
}
