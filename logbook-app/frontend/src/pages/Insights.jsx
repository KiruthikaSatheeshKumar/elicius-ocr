import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, downloadPost } from "../api";
import Chart from "../components/Chart.jsx";

const OPS = [["eq", "equals"], ["ne", "does not equal"], ["gt", "greater than"], ["gte", "at least"], ["lt", "less than"], ["lte", "at most"],
  ["contains", "contains"], ["missing", "is missing"], ["present", "has a value"], ["on_or_after", "date on or after"], ["on_or_before", "date on or before"]];
const GROUPS = [["none", "Everything together"], ["logbook", "Each logbook"], ["day", "Logbook date"], ["month", "Month"], ["date_column", "A date column in the rows"], ["table", "Table name"], ["template", "Template"], ["team", "Team"]];
const EMPTY = { logbook_ids: [], template_id: "", team_id: "", table_name: "", source: "", date_from: "", date_to: "", q: "", include_empty_rows: false };

function Pick({ label, options, value, onChange }) {  // multi-select with checkboxes
  return (
    <details className="pick"><summary>{label}{value.length ? ` (${value.length})` : ""}</summary>
      <div className="opts">{options.map((o) => (
        <label key={o.value}><input type="checkbox" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />{o.label}</label>))}
      </div></details>
  );
}
const fmt = (v) => (v == null ? "-" : typeof v === "number" ? Number(v.toFixed(3)) : v);

export default function Insights() {
  const [opts, setOpts] = useState(null); const [cols, setCols] = useState([]);
  const [f, setF] = useState(EMPTY); const [conds, setConds] = useState([]); const [mode, setMode] = useState("records");
  const [show, setShow] = useState([]); const [acols, setAcols] = useState([]); const [groupBy, setGroupBy] = useState("none"); const [dateCol, setDateCol] = useState("");
  const [res, setRes] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  useEffect(() => { api("/insights/filters").then(setOpts).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { api(`/insights/columns${f.template_id ? `?template_id=${f.template_id}` : ""}`).then(setCols).catch((e) => setErr(e.message)); }, [f.template_id]);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const colOpts = cols.map((c) => ({ value: c.name, label: `${c.name} (${c.type}, ${c.logbooks} logbooks)` }));
  const dateCols = cols.filter((c) => c.type === "date");
  const numCols = useMemo(() => cols.filter((c) => c.type === "number"), [cols]);

  const filters = () => ({
    logbook_ids: f.logbook_ids, template_id: f.template_id ? Number(f.template_id) : null, team_id: f.team_id ? Number(f.team_id) : null,
    table_name: f.table_name || null, source: f.source || null, date_from: f.date_from || null, date_to: f.date_to || null,
    q: f.q.trim() || null, include_empty_rows: f.include_empty_rows,
    conditions: conds.filter((c) => c.column).map((c) => ({ column: c.column, op: c.op, value: ["missing", "present"].includes(c.op) ? null : c.value })),
  });
  const body = () => (mode === "records" ? { ...filters(), show_columns: show, limit: 200 } : { ...filters(), columns: acols, group_by: groupBy, date_column: groupBy === "date_column" ? dateCol : null });

  async function run() {
    setErr(""); setBusy(true); setRes(null);
    try { setRes({ mode, data: await api(mode === "records" ? "/insights/search" : "/insights/analyze", { method: "POST", body: body() }) }); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  }
  const exportXlsx = () => downloadPost("/insights/export", mode === "records" ? { mode: "records", search: body() } : { mode: "analysis", analyze: body() }, "insights.xlsx").catch((x) => setErr(x.message));
  const upd = (i, patch) => setConds(conds.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  if (!opts) return <p className={err ? "error" : ""}>{err || "Loading…"}</p>;
  return (
    <>
      <h1>Insights</h1>
      <p>Ask questions across all the logbooks you can access, without opening each one. Columns are searched by their real names.</p>
      <div className="panel">
        <div className="row">
          <Pick label="Logbooks" value={f.logbook_ids} onChange={(v) => setF({ ...f, logbook_ids: v })} options={opts.logbooks.map((l) => ({ value: l.id, label: `${l.title} (${l.date})` }))} />
          <select aria-label="Template" value={f.template_id} onChange={set("template_id")}><option value="">Any template</option>{opts.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          {opts.teams.length > 1 && <select aria-label="Team" value={f.team_id} onChange={set("team_id")}><option value="">Any team</option>{opts.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
          <select aria-label="Table" value={f.table_name} onChange={set("table_name")}><option value="">Any table</option>{opts.tables.map((t) => <option key={t}>{t}</option>)}</select>
          <select aria-label="Source" value={f.source} onChange={set("source")}><option value="">Manual and scanned</option><option value="excel_entry">Manual entry</option><option value="scan_camera">Scanned (camera)</option><option value="scan_pdf">Scanned (PDF)</option><option value="scan_excel">Scanned (Excel)</option></select>
        </div>
        <div className="row">
          <label style={{ margin: 0 }}>Logbook created from <input type="date" value={f.date_from} onChange={set("date_from")} /></label>
          <label style={{ margin: 0 }}>to <input type="date" value={f.date_to} onChange={set("date_to")} /></label>
          <input className="grow" placeholder='Text in any cell, e.g. "Pump A"' value={f.q} onChange={set("q")} />
          <label style={{ margin: 0 }}><input type="checkbox" checked={f.include_empty_rows} onChange={set("include_empty_rows")} /> include untouched template rows</label>
        </div>
        <strong>Conditions</strong> (a row must match all of them)
        {conds.map((c, i) => (
          <div className="row" key={i}>
            <select aria-label="Column" value={c.column} onChange={(e) => upd(i, { column: e.target.value })}><option value="">Column…</option>{cols.map((x) => <option key={x.key}>{x.name}</option>)}</select>
            <select aria-label="Operator" value={c.op} onChange={(e) => upd(i, { op: e.target.value })}>{OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            {!["missing", "present"].includes(c.op) && <input aria-label="Value" style={{ width: 160 }} type={c.op.startsWith("on_or") ? "date" : "text"} value={c.value} onChange={(e) => upd(i, { value: e.target.value })} />}
            <button className="small danger" onClick={() => setConds(conds.filter((_, j) => j !== i))}>Remove</button>
          </div>))}
        <div className="row"><button onClick={() => setConds([...conds, { column: "", op: "gt", value: "" }])}>Add condition</button></div>
      </div>
      <div className="tabs"><button className={mode === "records" ? "on" : ""} onClick={() => { setMode("records"); setRes(null); }}>Find records</button>
        <button className={mode === "analysis" ? "on" : ""} onClick={() => { setMode("analysis"); setRes(null); }}>Analyse numbers</button></div>
      <div className="panel">
        {mode === "records" ? (
          <div className="row"><Pick label="Columns to show (all if none)" options={colOpts.map((o) => ({ ...o, value: o.value }))} value={show} onChange={setShow} /></div>
        ) : (
          <div className="row">
            <Pick label="Columns to analyse (none = count rows)" options={colOpts} value={acols} onChange={setAcols} />
            <select aria-label="Group by" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>{GROUPS.map(([v, l]) => <option key={v} value={v}>Group: {l}</option>)}</select>
            {groupBy === "date_column" && <select aria-label="Date column" value={dateCol} onChange={(e) => setDateCol(e.target.value)}><option value="">Date column…</option>{dateCols.map((c) => <option key={c.key}>{c.name}</option>)}</select>}
          </div>)}
        {mode === "analysis" && numCols.length > 0 && <small>Number columns found: {numCols.map((c) => c.name).join(", ")}</small>}
        <div className="row"><button className="primary" disabled={busy || (mode === "analysis" && groupBy === "date_column" && !dateCol)} onClick={run}>{busy ? "Working…" : mode === "records" ? "Search" : "Analyse"}</button>
          <button disabled={!res} onClick={exportXlsx}>Export to Excel</button></div>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {res?.mode === "records" && <Records d={res.data} />}
      {res?.mode === "analysis" && <Analysis d={res.data} />}
    </>
  );
}

function Records({ d }) {
  const names = []; d.rows.forEach((r) => r.cells.forEach(([n]) => !names.includes(n) && names.push(n)));
  return (
    <div className="panel">
      <h2>{d.total} matching row{d.total === 1 ? "" : "s"} in {d.logbooks.length} logbook{d.logbooks.length === 1 ? "" : "s"}{d.total > d.shown ? ` (showing first ${d.shown})` : ""}</h2>
      <div className="chips">{d.logbooks.slice(0, 30).map((l) => <Link key={l.id} className="tag" to={`/entry/${l.id}`}>{l.title}: {l.matches}</Link>)}{d.logbooks.length > 30 && <span>…</span>}</div>
      {d.rows.length === 0 ? <p>No rows match. Try removing a condition.</p> : (
        <div style={{ overflow: "auto", maxHeight: 520 }}><table className="list">
          <thead><tr><th>Logbook</th><th>Date</th><th>Table</th><th>Row</th>{names.map((n) => <th key={n}>{n}</th>)}</tr></thead>
          <tbody>{d.rows.map((r, i) => { const m = Object.fromEntries(r.cells); return (
            <tr key={i}><td><Link to={`/entry/${r.logbook_id}`}>{r.logbook}</Link></td><td>{r.date}</td><td>{r.table}</td><td>{r.row}</td>{names.map((n) => <td key={n}>{m[n] ?? ""}</td>)}</tr>); })}</tbody>
        </table></div>)}
    </div>
  );
}

function Analysis({ d }) {
  const timeKind = ["logbook", "day", "month", "date_column"].includes(d.group_by);
  const withAvg = d.series.filter((s) => s.type !== "count");
  const labels = [...new Set(d.series.flatMap((s) => s.groups.map((g) => g.label)))];
  const chartSeries = d.series.map((s) => ({ name: s.column, values: labels.map((l) => { const g = s.groups.find((x) => x.label === l); return g ? (s.type === "count" ? g.count : g.avg) : null; }) }));
  return (
    <>
      {d.series.map((s) => (
        <div className="panel" key={s.column}>
          <h2>{s.column}</h2>
          {s.type === "count" ? <div className="stats"><div className="stat"><b>{s.overall.count}</b>entries</div></div> : (
            <div className="stats">{[["Entries", s.overall.count], ["Missing", s.overall.missing], ["Numeric", s.overall.numeric_count], ["Sum", s.overall.sum], ["Average", s.overall.avg], ["Min", s.overall.min], ["Max", s.overall.max]].map(([l, v]) => <div className="stat" key={l}><b>{fmt(v)}</b>{l}</div>)}</div>)}
          {s.type === "text" && <p>This column is mostly text, so numeric statistics are limited. {s.groups[0]?.distinct != null && `Distinct values: ${s.groups.reduce((m, g) => Math.max(m, g.distinct), 0)}.`}</p>}
          {s.highest && <p><strong>Highest average:</strong> {s.highest}. <strong>Lowest:</strong> {s.lowest}.</p>}
          {s.trend && <p><strong>Trend:</strong> {s.trend.direction === "flat" ? "stays about the same" : s.trend.direction === "up" ? "going up" : "going down"} (first {fmt(s.trend.first)}, last {fmt(s.trend.last)}{s.trend.change_pct != null ? `, ${s.trend.change_pct}%` : ""}).</p>}
          <div style={{ overflow: "auto", maxHeight: 360 }}><table className="list">
            <thead><tr><th>Group</th><th>Entries</th>{s.type !== "count" && <><th>Missing</th><th>Sum</th><th>Average</th><th>Min</th><th>Max</th></>}</tr></thead>
            <tbody>{s.groups.map((g) => <tr key={g.key}><td>{g.label}</td><td>{g.count}</td>{s.type !== "count" && <><td>{g.missing}</td><td>{fmt(g.sum)}</td><td>{fmt(g.avg)}</td><td>{fmt(g.min)}</td><td>{fmt(g.max)}</td></>}</tr>)}</tbody>
          </table></div>
        </div>))}
      {labels.length > 1 && (withAvg.length > 0 || d.series[0].type === "count") && <div className="panel"><h2>{d.series[0].type === "count" ? "Entries" : "Average"} by group</h2><Chart labels={labels} series={chartSeries} kind={timeKind ? "line" : "bar"} /></div>}
    </>
  );
}
