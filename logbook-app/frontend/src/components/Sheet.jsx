import { Button, Checkbox, Select } from "antd";
import { CloseOutlined, PlusOutlined } from "@ant-design/icons";
import { useAskText } from "../ui";
import { layoutRegion, regionOf } from "./sheetModel.js";

// Spreadsheet-style table that mirrors the exported Excel/PDF layout (header colours, banding, merged group cells).
export const DEFAULT_CONFIG = {
  columns: [], group_key: null, group_keys: [],
  header: { bg: "#4472C4", color: "#FFFFFF", height: 54 },
  body: { height: 38, band: ["#FFFFFF", "#D9E1F2"] },
  groups: [{ label: "#DAE0F2", band: "#E8F0FA" }, { label: "#FFF2CC", band: "#FFF2CC" }],
  font: { name: "Calibri", size: 11 }, align: "center",
  initial: { rows: 10, groups: [], rows_per_group: 4, merge: {} },
};

/** Merged group columns with their starting labels and rows per group. Older configs only have group_key + initial.groups. */
export function groupSpecs(cfg) {
  const keys = cfg.group_keys ?? (cfg.group_key ? [cfg.group_key] : []);
  const ini = cfg.initial || {};
  return keys.map((key, i) => {
    const m = ini.merge?.[key] ?? (i === 0 ? { groups: ini.groups, rows_per_group: ini.rows_per_group } : {});
    return { key, groups: (m.groups || []).filter((g) => String(g).trim()), rows_per_group: Math.max(1, m.rows_per_group || 4) };
  });
}
/** Config patch that sets the group columns (in column order) and keeps the older single-group fields in step. */
export function withGroups(cfg, specs) {
  const order = cfg.columns.map((c) => c.key);
  const sorted = specs.filter((s) => order.includes(s.key)).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return { group_keys: sorted.map((s) => s.key), group_key: sorted[0]?.key ?? null,
    initial: { ...cfg.initial, merge: Object.fromEntries(sorted.map((s) => [s.key, { groups: s.groups, rows_per_group: s.rows_per_group }])),
      groups: sorted[0]?.groups ?? [], rows_per_group: sorted[0]?.rows_per_group ?? 4 } };
}
// The first group column is stored in row.group, the others in row.data[key].
const getG = (r, key, first) => (first ? r.group : r.data[key]) || "";
const putG = (r, key, first, v) => { if (first) r.group = v; else r.data[key] = v; };

export function initialRows(cfg) {
  const specs = groupSpecs(cfg);
  if (!specs.length) return Array.from({ length: cfg.initial.rows }, () => ({ group: null, data: {} }));
  const n = Math.max(0, ...specs.map((s) => s.groups.length * s.rows_per_group)) || cfg.initial.rows;
  return Array.from({ length: n }, (_, i) => {
    const row = { group: "", data: {} };
    specs.forEach((s, k) => putG(row, s.key, k === 0, s.groups[Math.floor(i / s.rows_per_group)] ?? ""));
    return row;
  });
}

// Each group column merges independently: consecutive rows with the same label form one merged cell.
function resolve(rows, cfg, specs) {
  const runs = specs.map((s, k) => {
    let idx = -1, prev; const res = rows.map((r, i) => { const v = getG(r, s.key, k === 0); const first = i === 0 || v !== prev; if (first) { idx++; prev = v; } return { idx, first, span: 0 }; });
    res.forEach((x, i) => { if (x.first) { let n = 1; while (res[i + n] && !res[i + n].first) n++; x.span = n; } });
    return res;
  });
  let within = 0;
  return rows.map((_, i) => {
    const first = specs.length > 0 && runs[0][i].first;
    let fill = cfg.body.band[i % 2];
    if (specs.length) { within = first ? 0 : within + 1; fill = within % 2 === 0 ? cfg.groups[runs[0][i].idx % cfg.groups.length].band : "#FFFFFF"; }
    const cells = {};
    specs.forEach((s, k) => { cells[s.key] = { ...runs[k][i], label: cfg.groups[runs[k][i].idx % cfg.groups.length].label }; });
    return { fill, first, cells };
  });
}

/** Inline style of a free-form design cell (shared by the entry view and the template canvas). */
export const designStyle = (cell, cfg) => ({
  backgroundColor: cell.bg, color: cell.color, fontWeight: cell.bold ? 700 : undefined, fontStyle: cell.italic ? "italic" : undefined,
  fontSize: (cell.size || cfg.font.size) + 3, textAlign: cell.align || "left", padding: "0 8px", whiteSpace: "pre-wrap",
  border: cell.border ? "1px solid #000" : "none",
});

// Drag helper for the resize handles: reports the new size continuously while the pointer moves.
export function dragSize(e, start, axis, apply) {
  e.preventDefault(); e.stopPropagation();
  const from = axis === "x" ? e.clientX : e.clientY;
  const move = (ev) => apply(Math.round(start + (axis === "x" ? ev.clientX : ev.clientY) - from));
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
}

/** onDesign (template editor only) turns on drag handles: { colWidth(key, px), rowHeight(index, px) }. */
function ColHead({ c, cfg, rowSpan, onDesign }) {
  const st = c.style || {};
  return (
    <th rowSpan={rowSpan} className={onDesign ? "relative" : undefined} style={{ background: st.hbg || cfg.header.bg, color: st.hcolor || cfg.header.color }}>
      {c.name}
      {onDesign && <div role="separator" aria-label="Drag to resize column" className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-white/60 z-10"
        onPointerDown={(e) => dragSize(e, c.width, "x", (w) => onDesign.colWidth(c.key, Math.max(60, w)))} />}
    </th>
  );
}

export default function Sheet({ cfg, rows, onChange, onDesign = null, canEditExisting = true, canAdd = true, canDelete = true }) {
  const askText = useAskText();
  const specs = groupSpecs(cfg), cols = cfg.columns, info = resolve(rows, cfg, specs), readOnly = !onChange;
  const title = cfg.title?.text ? cfg.title : null, hg = cfg.header_groups || [];
  const covered = new Set(hg.flatMap((g) => Array.from({ length: g.span }, (_, k) => g.start + k)));
  const rowHandleCol = cols.find((c) => !info[0]?.cells[c.key])?.key; // the row-resize handle sits in the first plain column
  const design = (name) => layoutRegion(regionOf(cfg, name), cols.length).map((row) => (
    <tr key={`${name}${row.r}`} style={{ height: row.height }}>
      {row.cells.map(({ c, rowSpan, colSpan, cell }) => <td key={c} rowSpan={rowSpan} colSpan={colSpan} style={designStyle(cell, cfg)}>{cell.t}</td>)}
      {!readOnly && <td className="x" />}
    </tr>
  ));
  const gIndex = (key) => specs.findIndex((s) => s.key === key);
  const set = (fn) => onChange(fn(rows.map((r) => ({ ...r, data: { ...r.data } }))));
  const editable = (r) => !readOnly && (canEditExisting || !r.id);
  const setCell = (i, key, v) => set((rs) => { rs[i].data[key] = v; return rs; });
  const setGroup = (i, n, key, v) => set((rs) => { for (let k = i; k < i + n; k++) putG(rs[k], key, gIndex(key) === 0, v); return rs; });
  // A new row repeats the group labels of the row above, so it joins those merged cells; `own` is the column whose group is being extended or started.
  const blankRow = (above, own, name) => {
    const row = { group: specs.length ? "" : null, data: {} };
    specs.forEach((s, k) => putG(row, s.key, k === 0, s.key === own && name != null ? name : above ? getG(above, s.key, k === 0) : ""));
    return row;
  };
  const addRow = (at, own) => set((rs) => { rs.splice(at, 0, blankRow(rs[at - 1], own)); return rs; });
  const addGroup = async (s) => {
    const name = await askText(`${cols.find((c) => c.key === s.key)?.name || "Group"} name?`); if (!name) return;
    set((rs) => [...rs, ...Array.from({ length: s.rows_per_group }, () => blankRow(rs[rs.length - 1], s.key, name))]);
  };
  const font = { fontFamily: cfg.font.name + ", Calibri, Arial, sans-serif", fontSize: cfg.font.size + 3 };
  return (
    <>
      <div className="sheet-wrap">
        <table className="xl" style={{ ...font, width: cols.reduce((s, c) => s + c.width, 0) + (readOnly ? 0 : 44) }}>
          <colgroup>{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}{!readOnly && <col style={{ width: 44 }} />}</colgroup>
          <thead>
            {title && <tr style={{ height: title.height }}><th colSpan={cols.length} style={{ background: title.bg, color: title.color }}>{title.text}</th>{!readOnly && <th style={{ border: 0, background: "none" }} />}</tr>}
            {design("top")}
            {hg.length > 0 && (
              <tr style={{ height: cfg.header.height }}>
                {cols.map((c, j) => {
                  const g = hg.find((x) => x.start === j);
                  if (g) return <th key={c.key} colSpan={g.span} style={{ background: cfg.header.bg, color: cfg.header.color }}>{g.label}</th>;
                  return covered.has(j) ? null : <ColHead key={c.key} c={c} cfg={cfg} rowSpan={2} onDesign={onDesign} />;
                })}
                {!readOnly && <th style={{ border: 0, background: "none" }} />}
              </tr>
            )}
            <tr style={{ height: cfg.header.height }}>
              {cols.map((c, j) => (hg.length && !covered.has(j) ? null : <ColHead key={c.key} c={c} cfg={cfg} onDesign={onDesign} />))}
              {!readOnly && <th style={{ border: 0, background: "none" }} />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id ?? `n${i}`} style={{ height: cfg.row_heights?.[i] ?? cfg.body.height, background: info[i].fill }}>
                {cols.map((c) => {
                  const g = info[i].cells[c.key];
                  if (g) {
                    if (!g.first) return null;
                    return (
                      <td key={c.key} rowSpan={g.span} className="lbl" style={{ background: g.label, borderTopWidth: 2 }}>
                        <input aria-label={`${c.name} group`} disabled={!editable(r)} value={getG(r, c.key, gIndex(c.key) === 0)} onChange={(e) => setGroup(i, g.span, c.key, e.target.value)} />
                        {canAdd && !readOnly && <Button className="add" size="small" icon={<PlusOutlined />} title="Add row to this group" aria-label={`Add row to this ${c.name} group`} onClick={() => addRow(i + g.span, c.key)} />}
                      </td>
                    );
                  }
                  const st = c.style || {};
                  const cellStyle = { ...(info[i].first ? { borderTopWidth: 2 } : null), ...(st.bg ? { background: st.bg } : null), ...(st.color ? { color: st.color } : null), ...(st.bold ? { fontWeight: 700 } : null) };
                  const inStyle = st.align ? { textAlign: st.align } : undefined;
                  return (
                    <td key={c.key} style={cellStyle} className={onDesign ? "relative" : undefined}>
                      {c.type === "checkbox" ? (
                        <Checkbox aria-label={c.name} disabled={!editable(r)} checked={r.data[c.key] === "true"} onChange={(e) => setCell(i, c.key, e.target.checked ? "true" : "")} />
                      ) : c.type === "dropdown" ? (
                        <Select aria-label={c.name} variant="borderless" allowClear className="w-full" disabled={!editable(r)} value={r.data[c.key] || undefined} placeholder=" "
                          options={(c.options || []).map((value) => ({ value }))} onChange={(v) => setCell(i, c.key, v ?? "")} />
                      ) : (
                        <input aria-label={c.name} style={inStyle} disabled={!editable(r)} value={r.data[c.key] ?? ""} onChange={(e) => setCell(i, c.key, e.target.value)} />
                      )}
                      {onDesign && c.key === rowHandleCol && (
                        <div role="separator" aria-label="Drag to resize row" className="absolute left-0 right-0 bottom-0 h-1.5 cursor-row-resize hover:bg-brand-500/40 z-10"
                          onPointerDown={(e) => dragSize(e, cfg.row_heights?.[i] ?? cfg.body.height, "y", (h) => onDesign.rowHeight(i, Math.max(20, h)))} />
                      )}
                    </td>
                  );
                })}
                {!readOnly && <td className="x">{(canDelete || !r.id) && <Button type="text" danger size="small" icon={<CloseOutlined />} aria-label="Delete row" onClick={() => set((rs) => rs.filter((_, k) => k !== i))} />}</td>}
              </tr>
            ))}
          </tbody>
          {regionOf(cfg, "bottom").rows > 0 && <tfoot>{design("bottom")}</tfoot>}
        </table>
      </div>
      {!readOnly && canAdd && (
        <div className="flex gap-2 my-3">
          <Button icon={<PlusOutlined />} onClick={() => addRow(rows.length, null)}>Add row</Button>
          {specs.map((s) => <Button key={s.key} onClick={() => addGroup(s)}>{specs.length > 1 ? `Add ${cols.find((c) => c.key === s.key)?.name} group` : "Add group"}</Button>)}
        </div>
      )}
    </>
  );
}
