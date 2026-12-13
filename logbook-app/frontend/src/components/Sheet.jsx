import { Button, Checkbox, Select } from "antd";
import { CloseOutlined, PlusOutlined } from "@ant-design/icons";
import { useAskText } from "../ui";

// Spreadsheet-style table that mirrors the exported Excel/PDF layout (header colours, banding, merged group cells).
export const DEFAULT_CONFIG = {
  columns: [], group_key: null,
  header: { bg: "#4472C4", color: "#FFFFFF", height: 54 },
  body: { height: 38, band: ["#FFFFFF", "#D9E1F2"] },
  groups: [{ label: "#DAE0F2", band: "#E8F0FA" }, { label: "#FFF2CC", band: "#FFF2CC" }],
  font: { name: "Calibri", size: 11 }, align: "center",
  initial: { rows: 10, groups: [], rows_per_group: 4 },
};

export function initialRows(cfg) {
  const { initial: ini, group_key: gk } = cfg;
  if (gk && ini.groups.length) return ini.groups.flatMap((g) => Array.from({ length: ini.rows_per_group }, () => ({ group: g, data: {} })));
  return Array.from({ length: ini.rows }, () => ({ group: gk ? "" : null, data: {} }));
}

function resolve(rows, cfg) {
  const gk = cfg.group_key; let g = -1, within = 0, prev;
  return rows.map((r, i) => {
    if (!gk) return { fill: cfg.body.band[i % 2], first: false };
    const first = i === 0 || r.group !== prev;
    if (first) { g++; within = 0; prev = r.group; }
    const pal = cfg.groups[g % cfg.groups.length];
    const fill = within % 2 === 0 ? pal.band : "#FFFFFF"; within++;
    return { fill, label: pal.label, first };
  }).map((x, i, all) => {
    if (x.first) { let n = 1; while (all[i + n] && !all[i + n].first) n++; x.span = n; }
    return x;
  });
}

export default function Sheet({ cfg, rows, onChange, canEditExisting = true, canAdd = true, canDelete = true }) {
  const askText = useAskText();
  const gk = cfg.group_key, cols = cfg.columns, info = resolve(rows, cfg), readOnly = !onChange;
  const set = (fn) => onChange(fn(rows.map((r) => ({ ...r, data: { ...r.data } }))));
  const editable = (r) => !readOnly && (canEditExisting || !r.id);
  const setCell = (i, key, v) => set((rs) => { rs[i].data[key] = v; return rs; });
  const setGroup = (i, n, v) => set((rs) => { for (let k = i; k < i + n; k++) rs[k].group = v; return rs; });
  const addRow = (at, group) => set((rs) => { rs.splice(at, 0, { group, data: {} }); return rs; });
  const addGroup = async () => {
    const name = await askText("Group name?"); if (!name) return;
    set((rs) => [...rs, ...Array.from({ length: cfg.initial.rows_per_group || 1 }, () => ({ group: name, data: {} }))]);
  };
  const font = { fontFamily: cfg.font.name + ", Calibri, Arial, sans-serif", fontSize: cfg.font.size + 3 };
  return (
    <>
      <div className="sheet-wrap">
        <table className="xl" style={{ ...font, width: cols.reduce((s, c) => s + c.width, 0) + (readOnly ? 0 : 44) }}>
          <colgroup>{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}{!readOnly && <col style={{ width: 44 }} />}</colgroup>
          <thead><tr style={{ height: cfg.header.height }}>
            {cols.map((c) => <th key={c.key} style={{ background: cfg.header.bg, color: cfg.header.color }}>{c.name}</th>)}
            {!readOnly && <th style={{ border: 0, background: "none" }} />}
          </tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id ?? `n${i}`} style={{ height: cfg.body.height, background: info[i].fill }}>
                {cols.map((c) => {
                  if (c.key === gk) {
                    if (!info[i].first) return null;
                    return (
                      <td key={c.key} rowSpan={info[i].span} className="lbl" style={{ background: info[i].label, borderTopWidth: 2 }}>
                        <input aria-label="Group" disabled={!editable(r)} value={r.group || ""} onChange={(e) => setGroup(i, info[i].span, e.target.value)} />
                        {canAdd && !readOnly && <Button className="add" size="small" icon={<PlusOutlined />} title="Add row to this group" aria-label="Add row to this group" onClick={() => addRow(i + info[i].span, r.group)} />}
                      </td>
                    );
                  }
                  return (
                    <td key={c.key} style={gk && info[i].first ? { borderTopWidth: 2 } : null}>
                      {c.type === "checkbox" ? (
                        <Checkbox aria-label={c.name} disabled={!editable(r)} checked={r.data[c.key] === "true"} onChange={(e) => setCell(i, c.key, e.target.checked ? "true" : "")} />
                      ) : c.type === "dropdown" ? (
                        <Select aria-label={c.name} variant="borderless" allowClear className="w-full" disabled={!editable(r)} value={r.data[c.key] || undefined} placeholder=" "
                          options={(c.options || []).map((value) => ({ value }))} onChange={(v) => setCell(i, c.key, v ?? "")} />
                      ) : (
                        <input aria-label={c.name} disabled={!editable(r)} value={r.data[c.key] ?? ""} onChange={(e) => setCell(i, c.key, e.target.value)} />
                      )}
                    </td>
                  );
                })}
                {!readOnly && <td className="x">{(canDelete || !r.id) && <Button type="text" danger size="small" icon={<CloseOutlined />} aria-label="Delete row" onClick={() => set((rs) => rs.filter((_, k) => k !== i))} />}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && canAdd && (
        <div className="flex gap-2 my-3">
          <Button icon={<PlusOutlined />} onClick={() => addRow(rows.length, gk ? rows[rows.length - 1]?.group ?? "" : null)}>Add row</Button>
          {gk && <Button onClick={addGroup}>Add group</Button>}
        </div>
      )}
    </>
  );
}
