import { useEffect, useMemo, useState } from "react";
import { Button, ColorPicker, Input, InputNumber, Modal, Segmented, Select, Switch } from "antd";
import Chart from "./Chart.jsx";
import { KINDS, KIND_HINT, PALETTE, buildFigure, can3d, chartName, kindOf } from "./chartModel.js";
import { ErrorAlert } from "../ui";

const Row = ({ label, children, hint }) => <div className="mb-3"><div className="text-sm font-medium mb-1">{label}</div>{children}{hint && <div className="text-xs text-slate-500 mt-1">{hint}</div>}</div>;
const Section = ({ children }) => <h3 className="text-xs uppercase tracking-wide text-slate-500 mt-5 mb-2 border-b border-rule pb-1">{children}</h3>;

/** Edit Widget: settings on the left, live Plotly preview on the right.
 *  tables: [{ id, name }] to choose from (logbook plots) or null (one fixed data set); datasetFor(tableId) gives the fields and records;
 *  source: label for the data source; onSave(config) saves (may throw). */
export default function ChartEditor({ open, title = "Edit Widget", initial, tables, datasetFor, source, onSave, onCancel }) {
  const [c, setC] = useState(initial); const [tick, setTick] = useState(0); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setC(initial); setErr(""); setTick(0); } }, [open, initial]);
  const ds = useMemo(() => datasetFor(c.table_id), [datasetFor, c.table_id]);
  const def = kindOf(c.kind) || KINDS[0], three = can3d(c.kind, c.y_keys.length);
  const figure = useMemo(() => buildFigure(c, ds), [c, ds]);
  const set = (patch) => setC((cur) => ({ ...cur, ...patch }));
  const opt = (hide) => ds.fields.filter((f) => !hide.includes(f.key)).map((f) => ({ value: f.key, label: f.name }));   // a field used on one axis is hidden from the other

  const changeKind = (kind) => { const d = kindOf(kind); const ys = d.multi ? c.y_keys : c.y_keys.slice(0, 1); set({ kind, y_keys: ys, view: d.d3 && ys.length >= 2 ? c.view : "2d" }); };
  const changeY = (v) => { const ys = (Array.isArray(v) ? v : v ? [v] : []).slice(0, 8); set({ y_keys: ys, view: can3d(c.kind, ys.length) ? c.view : "2d" }); };
  const save = async () => {
    setErr("");
    if (!c.y_keys.length || (!def.noX && !c.x_key)) return setErr("Choose the X-axis and Y-axis fields.");
    setBusy(true);
    try { await onSave({ ...c, name: c.name.trim() || chartName(c, ds) }); } catch (x) { setErr(x.message); }
    setBusy(false);
  };

  return (
    <Modal open={open} title={title} width={1180} centered maskClosable={false} destroyOnHidden onCancel={onCancel}
      footer={[<Button key="c" onClick={onCancel}>Cancel</Button>, <Button key="p" onClick={() => setTick(tick + 1)}>Show Preview</Button>, <Button key="s" type="primary" loading={busy} onClick={save}>Save Changes</Button>]}>
      <div className="flex gap-5 max-md:flex-col">
        <div className="w-[360px] max-md:w-full shrink-0 max-h-[68vh] overflow-y-auto pr-3">
          <Section>General</Section>
          <Row label="Chart name"><Input maxLength={100} value={c.name} placeholder={chartName(c, ds)} onChange={(e) => set({ name: e.target.value })} /></Row>
          <Row label="View" hint={three ? "" : "3D is available for Line, Scatter, Bubble and Heatmap charts with two or more Y fields."}>
            <Segmented value={c.view} options={[{ value: "2d", label: "2D" }, { value: "3d", label: "3D", disabled: !three }]} onChange={(view) => set({ view })} />
          </Row>
          <Section>Data</Section>
          <Row label="Data source"><Select className="w-full" disabled value="src" options={[{ value: "src", label: source }]} /></Row>
          <Row label="Chart type" hint={KIND_HINT[c.kind]}><Select className="w-full" value={c.kind} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} onChange={changeKind} /></Row>
          {tables && <Row label="Table"><Select className="w-full" value={c.table_id} options={tables.map((t) => ({ value: t.id, label: t.name }))} onChange={(table_id) => set({ table_id, x_key: "", y_keys: [], colors: [], view: "2d" })} /></Row>}
          {!def.noX && <Row label="X-axis field"><Select className="w-full" showSearch optionFilterProp="label" placeholder="Choose a field" value={c.x_key || undefined} options={opt(c.y_keys)} onChange={(x_key) => set({ x_key })} /></Row>}
          <Row label={def.multi ? "Y-axis fields" : "Y-axis field"}>
            <Select className="w-full" mode={def.multi ? "multiple" : undefined} maxCount={8} showSearch optionFilterProp="label" placeholder="Choose a field" value={def.multi ? c.y_keys : c.y_keys[0]} options={opt(c.x_key ? [c.x_key] : [])} onChange={changeY} />
          </Row>
          <Section>Appearance</Section>
          <Row label="Title"><Input maxLength={200} value={c.title} onChange={(e) => set({ title: e.target.value })} /></Row>
          {c.kind !== "pie" && <Row label="X-axis label"><Input maxLength={100} value={c.x_label} placeholder="Field name" onChange={(e) => set({ x_label: e.target.value })} /></Row>}
          {c.kind !== "pie" && <Row label="Y-axis label"><Input maxLength={100} value={c.y_label} placeholder="Field name" onChange={(e) => set({ y_label: e.target.value })} /></Row>}
          <div className="flex gap-6 mb-3"><label className="m-0 flex items-center gap-2">Legend <Switch checked={c.legend} onChange={(legend) => set({ legend })} /></label><label className="m-0 flex items-center gap-2">Grid <Switch checked={c.grid} onChange={(grid) => set({ grid })} /></label></div>
          <Row label="Height (px)"><InputNumber min={200} max={900} step={20} value={c.height} onChange={(height) => set({ height: height || 340 })} /></Row>
          <Row label="Colors" hint={c.kind === "pie" ? "Slice colors, in order." : ""}>
            <div className="flex flex-wrap gap-3">
              {(c.kind === "pie" ? [0, 1, 2, 3, 4, 5, 6, 7] : c.y_keys.map((_, i) => i)).map((i) => (
                <label key={i} className="m-0 flex items-center gap-1 text-xs">{c.kind === "pie" ? i + 1 : ds.fields.find((f) => f.key === c.y_keys[i])?.name}
                  <ColorPicker size="small" disabledAlpha value={c.colors[i] || PALETTE[i % PALETTE.length]} onChange={(col) => { const colors = [...c.colors]; for (let j = 0; j <= i; j++) colors[j] ||= PALETTE[j % PALETTE.length]; colors[i] = col.toHexString(); set({ colors }); }} /></label>
              ))}
            </div>
          </Row>
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium mb-2">Preview</div>
          <Chart key={tick} figure={figure} filename={chartName(c, ds)} />
          <ErrorAlert error={err} />
        </div>
      </div>
    </Modal>
  );
}
