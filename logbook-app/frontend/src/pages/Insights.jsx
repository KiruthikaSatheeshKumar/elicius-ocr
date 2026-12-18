import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, Checkbox, Empty, Input, Select, Space, Statistic, Table, Tag, Typography } from "antd";
import { BulbOutlined, SendOutlined } from "@ant-design/icons";
import { api } from "../api";
import ChartEditor from "../components/ChartEditor.jsx";
import ChartWidget from "../components/ChartWidget.jsx";
import { datasetOfResult, defaultConfig } from "../components/chartModel.js";
import { ErrorAlert, Loading } from "../ui";


function Records({ d }) {
  const names = []; d.rows.forEach((r) => r.cells.forEach(([n]) => !names.includes(n) && names.push(n)));
  const data = d.rows.map((r, i) => ({ key: i, ...r, cellMap: Object.fromEntries(r.cells) }));
  const columns = [
    { title: "Logbook", render: (_, r) => <Link to={`/entry/${r.logbook_id}`}>{r.logbook}</Link> },
    { title: "Date", dataIndex: "date" }, { title: "Table", dataIndex: "table" }, { title: "Row", dataIndex: "row" },
    ...names.map((n) => ({ title: n, render: (_, r) => r.cellMap[n] ?? "" })),
  ];
  return (
    <Card className="mb-5">
      <h2>{d.total} matching row{d.total === 1 ? "" : "s"} in {d.logbooks.length} logbook{d.logbooks.length === 1 ? "" : "s"}{d.total > d.shown ? ` (showing first ${d.shown})` : ""}</h2>
      <div className="mb-3 flex gap-2 flex-wrap">{d.logbooks.slice(0, 30).map((l) => <Link key={l.id} to={`/entry/${l.id}`}><Tag>{l.title}: {l.matches}</Tag></Link>)}{d.logbooks.length > 30 && <span>…</span>}</div>
      <Table size="small" columns={columns} dataSource={data} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: true }} locale={{ emptyText: "No rows match. Try removing a condition." }} />
    </Card>
  );
}

/** The chart of an answer as editable widgets (select, Edit, Duplicate, Remove). They only change how this answer is drawn; nothing is saved. */
function AnswerCharts({ chart }) {
  const ds = useMemo(() => datasetOfResult(chart), [chart]);
  const first = useMemo(() => defaultConfig({ name: chart.title, kind: chart.kind, x_key: "__x", y_keys: chart.series.map((_, i) => `s${i}`) }), [chart]);
  const [items, setItems] = useState([{ id: 1, cfg: first }]); const [sel, setSel] = useState(null); const [editing, setEditing] = useState(null); const next = useMemo(() => ({ n: 1 }), []);
  const datasetFor = useCallback(() => ds, [ds]);
  const add = (cfg) => { const id = ++next.n; setItems((l) => [...l, { id, cfg }]); setSel(id); };
  return (
    <div className="space-y-4">
      {!items.length && <Button onClick={() => add(first)}>Show the chart again</Button>}
      {items.map((it) => (
        <Card key={it.id} title={it.id === 1 ? chart.title : undefined} styles={it.id === 1 ? undefined : { body: { padding: 12 } }}>
          <ChartWidget config={it.cfg} dataset={ds} subtitle="Insights result" selected={sel === it.id} onSelect={() => setSel(sel === it.id ? null : it.id)} canEdit
            onEdit={() => setEditing({ ...it.cfg, id: it.id })} onDuplicate={() => add({ ...it.cfg, name: `${it.cfg.name || chart.title} (copy)`, colors: [...it.cfg.colors], y_keys: [...it.cfg.y_keys] })}
            onRemove={() => { setItems((l) => l.filter((x) => x.id !== it.id)); setSel(null); }} />
        </Card>
      ))}
      {editing && <ChartEditor open title="Edit Widget" initial={editing} tables={null} datasetFor={datasetFor} source="Insights result"
        onSave={(cfg) => { setItems((l) => l.map((x) => (x.id === cfg.id ? { id: x.id, cfg } : x))); setEditing(null); }} onCancel={() => setEditing(null)} />}
    </div>
  );
}

function Answer({ r }) {
  if (!r.found) return <Card className="mb-5"><Empty description={r.message || "No matching data found."} /></Card>;
  return (
    <div className="space-y-5">
      <Card>
        <Typography.Title level={4} className="!mt-0">Answer</Typography.Title>
        <p className="text-base">{r.answer}</p>
        <Space size={[6, 6]} wrap>{r.chips.map((c, i) => <Tag key={i} color="geekblue" bordered={false}>{c.label}: {c.value}</Tag>)}</Space>
        {r.kpis.length > 0 && <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4 mt-4">{r.kpis.map((k) => <Statistic key={k.label} title={k.label} value={k.value} valueStyle={{ fontSize: 20 }} />)}</div>}
      </Card>
      {r.chart && <AnswerCharts key={JSON.stringify(r.chart)} chart={r.chart} />}
      {r.tables.map((t) => (
        <Card key={t.title} title={t.title} styles={{ body: { padding: 0 } }}>
          <Table size="small" pagination={{ pageSize: 15, hideOnSinglePage: true }} scroll={{ x: true }} dataSource={t.rows.map((row, i) => ({ key: i, row }))}
            columns={t.columns.map((title, c) => ({ title, render: (_, { row }) => row[c] ?? "-" }))} />
        </Card>
      ))}
      {r.records && r.records.rows.length > 0 && <Records d={r.records} />}
      <Card title="Source logbooks" size="small">
        <Space size={[6, 8]} wrap>{r.sources.map((s) => <Link key={s.id} to={`/entry/${s.id}`}><Tag color="blue">{s.title} · {s.matches} row{s.matches === 1 ? "" : "s"}</Tag></Link>)}</Space>
      </Card>
    </div>
  );
}

function Ask() {
  const [opts, setOpts] = useState(null); const [tpl, setTpl] = useState(null); const [sel, setSel] = useState([]);
  const [cols, setCols] = useState([]);
  const [q, setQ] = useState(""); const [res, setRes] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { api("/insights/filters").then(setOpts).catch((e) => setErr(e.message)); }, []);
  useEffect(() => {   // suggestions come from the columns of the selected logbooks, so every one of them can be answered from the data
    if (!sel.length) { setCols([]); return; }
    let live = true; api(`/insights/columns?ids=${sel.join(",")}`).then((c) => live && setCols(c)).catch(() => live && setCols([]));
    return () => { live = false; };
  }, [sel]);
  const examples = useMemo(() => {
    const filled = cols.filter((c) => c.filled), num = filled.filter((c) => c.type === "number"), txt = filled.filter((c) => c.type === "text");
    const out = ["Summarize the selected logbooks", "How many entries are there?"];
    if (num[0]) out.push(`Total ${num[0].name.trim()}`, `Average ${num[0].name.trim()}`, `Highest ${num[0].name.trim()}`);
    if (num[1]) out.push(`Compare ${num[0].name.trim()} and ${num[1].name.trim()}`);
    if (txt[0]) out.push(`Which ${txt[0].name.trim()} appears most frequently?`);
    if (txt[0] && num[0]) out.push(`${num[0].name.trim()} by ${txt[0].name.trim()}`);
    return out;
  }, [cols]);
  const list = useMemo(() => (opts && tpl ? opts.logbooks.filter((l) => l.template_id === tpl) : []), [opts, tpl]);
  if (!opts) return err ? <ErrorAlert error={err} /> : <Loading />;

  const ask = async () => {
    setErr(""); setBusy(true); setRes(null);
    try { setRes(await api("/insights/ask", { method: "POST", body: { question: q, logbook_ids: sel, template_id: tpl } })); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <>
      <Card className="mb-5">
        <label className="!mt-0">Logbook template</label>
        <Select size="large" className="w-full" showSearch optionFilterProp="label" placeholder="Choose a template" value={tpl}
          onChange={(v) => { setTpl(v); setSel([]); setRes(null); }} options={opts.templates.map((t) => ({ value: t.id, label: t.name }))} />
        {tpl && (
          <>
            <div className="flex items-center justify-between mt-4 mb-2 flex-wrap gap-2">
              <strong>Logbooks <span className="font-normal text-slate-500">({sel.length} of {list.length} selected)</span></strong>
              <Space>
                <Button size="small" disabled={sel.length === list.length || !list.length} onClick={() => setSel(list.map((l) => l.id))}>Select all</Button>
                <Button size="small" disabled={!sel.length} onClick={() => setSel([])}>Clear selection</Button>
              </Space>
            </div>
            {list.length === 0 ? <Empty description="No logbooks you can access use this template yet." /> : (
              <Checkbox.Group value={sel} onChange={setSel} className="!grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2 max-h-72 overflow-auto border border-rule rounded-lg p-3">
                {list.map((l) => <Checkbox key={l.id} value={l.id}><span className="font-medium">{l.title}</span> <span className="text-slate-500 text-xs">{l.date}</span></Checkbox>)}
              </Checkbox.Group>
            )}
          </>
        )}
        <label>Your question</label>
        <Input.TextArea rows={3} maxLength={500} showCount value={q} onChange={(e) => setQ(e.target.value)} disabled={!sel.length}
          placeholder="Ask anything about your selected logbooks..." onPressEnter={(e) => { if (!e.shiftKey && q.trim().length > 2 && sel.length && !busy) { e.preventDefault(); ask(); } }} />
        <Space size={[6, 6]} wrap className="mt-3"><BulbOutlined className="text-brand-600" />{examples.map((x) => <Tag key={x} className="cursor-pointer" onClick={() => sel.length && setQ(x)}>{x}</Tag>)}</Space>
        <div className="mt-4"><Button type="primary" size="large" icon={<SendOutlined />} loading={busy} disabled={!sel.length || q.trim().length < 3} onClick={ask}>Ask</Button></div>
      </Card>
      <ErrorAlert error={err} />
      {res && <Answer r={res} />}
    </>
  );
}

export default function Insights() {
  return (
    <>
      <h1>Insights</h1>
      <p>Ask questions about your saved logbooks in plain language. Answers come from your actual data, and only from logbooks you have access to.</p>
      <Ask />
    </>
  );
}
