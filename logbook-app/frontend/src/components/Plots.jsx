import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Popconfirm, Select } from "antd";
import { BarChartOutlined, DeleteOutlined, SaveOutlined } from "@ant-design/icons";
import { api } from "../api";
import Chart from "./Chart.jsx";
import { ErrorAlert } from "../ui";

const KINDS = [{ value: "bar", label: "Bar" }, { value: "line", label: "Line" }, { value: "pie", label: "Pie" }];
const COLORS = ["#4472C4", "#B8661B", "#1b6b3a", "#a32626", "#6a4c93", "#2a8fa8", "#8a8a2a", "#c2549a"];

/** Columns a plot can use, and the (x, y) text pairs of the saved rows. Grid tables use their columns; a free sheet uses its fill-in columns (key "c<index>"), paired row by row. */
function columnsOf(t) {
  if (t.config.kind !== "free") return t.config.columns.map((c) => ({ key: c.key, name: c.name }));
  const cells = t.config.free?.cells || {}, byCol = {};
  for (const [k, cell] of Object.entries(cells)) {
    if (!cell.input) continue;
    const [r, c] = k.split(",").map(Number);
    byCol[c] = Math.min(byCol[c] ?? Infinity, r);
  }
  return Object.keys(byCol).map(Number).sort((a, b) => a - b).map((c) => {
    let head = "";
    for (let r = byCol[c]; r >= 0 && !head; r--) head = cells[`${r},${c}`]?.t || "";
    return { key: `c${c}`, name: head || `Column ${c + 1}` };
  });
}
function pairsOf(t, xk, yk) {
  if (t.config.kind !== "free") {
    const gk = t.config.group_key, val = (r, k) => (k === gk ? r.group : r.data?.[k]);
    return t.rows.map((r) => [val(r, xk), val(r, yk)]);
  }
  const cells = t.config.free?.cells || {}, data = t.rows[0]?.data || {}, cx = +xk.slice(1), cy = +yk.slice(1), rows = new Set();
  for (const k of Object.keys(cells)) { const [r, c] = k.split(",").map(Number); if (cells[k].input && (c === cx || c === cy)) rows.add(r); }
  return [...rows].sort((a, b) => a - b).map((r) => [data[`${r},${cx}`], data[`${r},${cy}`]]);
}
const num = (v) => { if (v === "true") return 1; const s = String(v ?? "").replace(/,/g, "").trim(), n = Number(s); return s !== "" && Number.isFinite(n) ? n : null; };

/** Chart data from saved values. Line keeps the row order; bar and pie add up the Y values of rows that share an X value. */
function build(kind, pairs) {
  const pts = pairs.map(([x, y]) => [String(x ?? "").trim(), num(y)]).filter(([x, y]) => x && y != null);
  if (kind === "line") return { labels: pts.map((p) => p[0]), values: pts.map((p) => p[1]) };
  const sums = new Map();
  for (const [x, y] of pts) sums.set(x, (sums.get(x) || 0) + y);
  const e = [...sums].filter(([, v]) => kind !== "pie" || v > 0);
  return { labels: e.map((p) => p[0]), values: e.map((p) => p[1]) };
}

function Pie({ labels, values }) {
  const total = values.reduce((a, b) => a + b, 0), R = 90, C = 100;
  let a0 = -Math.PI / 2;
  const slices = values.map((v, i) => {
    const a1 = a0 + (v / total) * 2 * Math.PI, big = a1 - a0 > Math.PI ? 1 : 0, pt = (a) => `${C + R * Math.cos(a)} ${C + R * Math.sin(a)}`;
    const d = values.length === 1 ? `M ${C - R} ${C} A ${R} ${R} 0 1 1 ${C + R} ${C} A ${R} ${R} 0 1 1 ${C - R} ${C}` : `M ${C} ${C} L ${pt(a0)} A ${R} ${R} 0 ${big} 1 ${pt(a1)} Z`;
    a0 = a1;
    return <path key={i} d={d} fill={COLORS[i % COLORS.length]} stroke="#fff" strokeWidth="1"><title>{`${labels[i]}: ${v} (${((v / total) * 100).toFixed(1)}%)`}</title></path>;
  });
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 200 200" role="img" aria-label="Pie chart" style={{ width: 220 }}>{slices}</svg>
      <ul className="m-0 p-0 list-none text-sm">
        {labels.map((l, i) => <li key={i} className="flex items-center gap-2"><span className="inline-block w-3 h-3" style={{ background: COLORS[i % COLORS.length] }} />{l}: {Number(values[i].toFixed(2))} ({((values[i] / total) * 100).toFixed(1)}%)</li>)}
      </ul>
    </div>
  );
}

function Plot({ table, xk, yk, kind }) {
  const cols = columnsOf(table), x = cols.find((c) => c.key === xk), y = cols.find((c) => c.key === yk);
  if (xk === yk) return <p className="text-slate-500">This plot uses the same column for both axes, so it cannot be drawn.</p>;
  if (!x || !y) return <p className="text-slate-500">A column of this plot is no longer in the table.</p>;
  const { labels, values } = build(kind, pairsOf(table, xk, yk));
  if (!values.length) return <p className="text-slate-500">No saved rows with an {x.name} value and a numeric {y.name} value yet.</p>;
  return kind === "pie" ? <Pie labels={labels} values={values} /> : <Chart labels={labels} series={[{ name: y.name, values }]} kind={kind} xLabel={x.name} yLabel={y.name} />;
}

/** Plots of this logbook: pick table, X, Y and type to preview; saved plots are stored with the logbook and always redraw from its saved rows. */
export default function Plots({ lb, dirty, canAdd }) {
  const [plots, setPlots] = useState([]); const [err, setErr] = useState("");
  const [sel, setSel] = useState({ table: lb.tables[0]?.id, x: null, y: null, kind: "bar" }); const [preview, setPreview] = useState(null);
  const saved = useRef({});
  // Charts read the last saved rows: a table with unsaved edits keeps showing its previous saved state until Save.
  for (const t of lb.tables) if (!dirty[t.id] || !saved.current[t.id]) saved.current[t.id] = t;
  const view = (id) => saved.current[id];

  useEffect(() => { api(`/logbooks/${lb.id}/plots`).then(setPlots).catch((e) => setErr(e.message)); }, [lb.id]);
  const table = view(sel.table), cols = useMemo(() => (table ? columnsOf(table) : []), [table]);
  const opts = cols.map((c) => ({ value: c.key, label: c.name }));
  const ready = table && sel.x !== sel.y && cols.some((c) => c.key === sel.x) && cols.some((c) => c.key === sel.y);

  const save = async () => {
    setErr("");
    try { const p = await api(`/logbooks/${lb.id}/plots`, { method: "POST", body: { table_id: sel.table, x_key: sel.x, y_key: sel.y, kind: sel.kind } }); setPlots((l) => [...l, p]); }
    catch (x) { setErr(x.message); }
  };
  const remove = async (id) => { setErr(""); try { await api(`/logbooks/${lb.id}/plots/${id}`, { method: "DELETE" }); setPlots((l) => l.filter((p) => p.id !== id)); } catch (x) { setErr(x.message); } };
  const title = (t, xk, yk) => { const c = columnsOf(t), n = (k) => c.find((z) => z.key === k)?.name || "?"; return `${n(yk)} by ${n(xk)}`; };

  return (
    <section className="panel mt-6" aria-label="Plots">
      <h2 className="mt-0"><BarChartOutlined /> Plots</h2>
      <p className="text-sm text-slate-500 mt-0">Charts use the saved data of this logbook and update when it is saved. Bar and pie charts add up the Y values of rows that share an X value.</p>
      <div className="flex flex-wrap gap-3 items-end">
        <label className="m-0">Table<Select className="w-48 block" value={sel.table} options={lb.tables.map((t) => ({ value: t.id, label: t.name }))} onChange={(v) => { setSel({ ...sel, table: v, x: null, y: null }); setPreview(null); }} /></label>
        <label className="m-0">X-axis column<Select className="w-48 block" value={sel.x} options={opts.map((o) => ({ ...o, disabled: o.value === sel.y }))} placeholder="Choose" onChange={(x) => setSel({ ...sel, x })} /></label>
        <label className="m-0">Y-axis column<Select className="w-48 block" value={sel.y} options={opts.map((o) => ({ ...o, disabled: o.value === sel.x }))} placeholder="Choose" onChange={(y) => setSel({ ...sel, y })} /></label>
        <label className="m-0">Chart type<Select className="w-28 block" value={sel.kind} options={KINDS} onChange={(kind) => setSel({ ...sel, kind })} /></label>
        <Button type="primary" disabled={!ready} onClick={() => setPreview({ ...sel })}>Generate preview</Button>
      </div>
      {!!cols.length || <p className="text-slate-500">This table has no columns to plot.</p>}
      <ErrorAlert error={err} />
      {preview && view(preview.table) && (
        <div className="mt-4">
          <h3 className="m-0 text-base">{title(view(preview.table), preview.x, preview.y)} · {view(preview.table).name}</h3>
          <Plot table={view(preview.table)} xk={preview.x} yk={preview.y} kind={preview.kind} />
          {canAdd && <Button icon={<SaveOutlined />} onClick={save}>Save plot to this logbook</Button>}
        </div>
      )}
      {Object.keys(dirty).length > 0 && <p className="text-sm text-slate-500">Unsaved edits are not charted until you press Save.</p>}
      {plots.map((p) => {
        const t = view(p.table_id);
        return (
          <div key={p.id} className="mt-5 border-t border-rule pt-3">
            <div className="flex justify-between items-center gap-2">
              <strong>{t ? `${title(t, p.x_key, p.y_key)} · ${t.name}` : "Plot"} <span className="font-normal text-slate-500">({p.kind})</span></strong>
              {canAdd && <Popconfirm title="Delete this plot?" onConfirm={() => remove(p.id)}><Button size="small" danger icon={<DeleteOutlined />}>Delete</Button></Popconfirm>}
            </div>
            {t ? <Plot table={t} xk={p.x_key} yk={p.y_key} kind={p.kind} /> : <p className="text-slate-500">The table of this plot no longer exists.</p>}
          </div>
        );
      })}
    </section>
  );
}
