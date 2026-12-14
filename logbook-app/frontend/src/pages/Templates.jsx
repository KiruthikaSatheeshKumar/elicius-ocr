import { useEffect, useState } from "react";
import { Button, Card, Input, InputNumber, Select, Space, Table } from "antd";
import { ArrowLeftOutlined, ArrowRightOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { api } from "../api";
import Sheet, { DEFAULT_CONFIG, groupSpecs, initialRows, withGroups } from "../components/Sheet.jsx";
import { ColorField, ErrorAlert, Loading, useConfirm } from "../ui";
import { Alert } from "antd";

const uid = () => Math.random().toString(36).slice(2, 10);
const newTable = () => ({ name: "New table", config: { ...structuredClone(DEFAULT_CONFIG), columns: [{ key: uid(), name: "Column 1", width: 160 }] } });
const Num = ({ label, ...p }) => <span className="inline-flex items-center gap-2 text-sm">{label}<InputNumber className="w-24" {...p} /></span>;
const TYPES = [{ value: "text", label: "Text" }, { value: "dropdown", label: "Dropdown" }, { value: "checkbox", label: "Checkbox" }];
const ALIGN = ["center", "left", "right"].map((value) => ({ value }));

// Keeps the raw text while typing so a trailing comma isn't swallowed; the parsed list is reported on every change.
function LabelsInput({ value, onChange }) {
  const [text, setText] = useState(value.join(", "));
  return <Input className="flex-1 min-w-[200px]" aria-label="Group labels" placeholder="Group labels, comma separated" value={text}
    onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(",").map((x) => x.trim()).filter(Boolean)); }} />;
}

function TableEditor({ t, onChange, onRemove, canRemove }) {
  const c = t.config;
  const cfg = (patch) => onChange({ ...t, config: { ...c, ...patch } });
  const nested = (k, patch) => cfg({ [k]: { ...c[k], ...patch } });
  const col = (i, patch) => cfg({ columns: c.columns.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i, d) => { const a = [...c.columns]; [a[i], a[i + d]] = [a[i + d], a[i]]; cfg({ columns: a }); };
  const specs = groupSpecs(c).filter((g) => c.columns.some((x) => x.key === g.key && (x.type || "text") === "text"));
  const setSpecs = (next) => cfg(withGroups(c, next));
  const setSpec = (key, patch) => setSpecs(specs.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  const pal = (i, patch) => cfg({ groups: c.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  return (
    <Card className="mb-5" title={<Input aria-label="Table name" value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} />} extra={canRemove && <Button danger onClick={onRemove}>Remove table</Button>}>
      <h2>Columns (fixed for members)</h2>
      <Space direction="vertical" className="w-full">
        {c.columns.map((x, i) => (
          <div className="flex gap-2 items-center flex-wrap" key={x.key}>
            <Input className="flex-1 min-w-[160px]" aria-label="Column name" value={x.name} onChange={(e) => col(i, { name: e.target.value })} />
            <Select className="w-32" aria-label="Column type" value={x.type || "text"} options={TYPES} onChange={(type) => cfg({ columns: c.columns.map((y, j) => (j === i ? { ...y, type, options: type === "dropdown" ? y.options || [] : undefined } : y)), ...(type === "text" ? {} : withGroups(c, specs.filter((g) => g.key !== x.key))) })} />
            {x.type === "dropdown" && <Select mode="tags" className="flex-1 min-w-[200px]" aria-label="Dropdown options" placeholder="Type an option and press Enter" tokenSeparators={[","]} open={false} value={x.options || []} onChange={(options) => col(i, { options })} />}
            <InputNumber className="w-24" min={60} aria-label="Width in pixels" value={x.width} onChange={(v) => col(i, { width: v ?? 60 })} />
            <Button icon={<ArrowLeftOutlined />} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move left" />
            <Button icon={<ArrowRightOutlined />} disabled={i === c.columns.length - 1} onClick={() => move(i, 1)} aria-label="Move right" />
            <Button danger icon={<DeleteOutlined />} disabled={c.columns.length === 1} onClick={() => cfg({ columns: c.columns.filter((_, j) => j !== i), ...withGroups({ ...c, columns: c.columns.filter((_, j) => j !== i) }, specs.filter((g) => g.key !== x.key)) })}>Remove</Button>
          </div>
        ))}
        <Button icon={<PlusOutlined />} onClick={() => cfg({ columns: [...c.columns, { key: uid(), name: `Column ${c.columns.length + 1}`, width: 160 }] })}>Add column</Button>
      </Space>
      <h2>Rows</h2>
      <div className="flex gap-3 items-center flex-wrap">
        <span className="inline-flex items-center gap-2 text-sm">Merged group columns
          <Select mode="multiple" className="min-w-[220px]" aria-label="Merged group columns" placeholder="None" allowClear maxTagCount="responsive" value={specs.map((g) => g.key)}
            options={c.columns.filter((x) => (x.type || "text") === "text").map((x) => ({ value: x.key, label: x.name }))}
            onChange={(keys) => setSpecs(keys.map((k) => specs.find((g) => g.key === k) || { key: k, groups: [], rows_per_group: 4 }))} /></span>
        {!specs.length && <Num label="Starting rows" min={1} value={c.initial.rows} onChange={(v) => nested("initial", { rows: Math.max(1, v || 1) })} />}
      </div>
      {specs.map((g) => (
        <div key={g.key} className="flex gap-3 items-center flex-wrap mt-2">
          <strong className="w-32 truncate">{c.columns.find((x) => x.key === g.key)?.name}</strong>
          <LabelsInput value={g.groups} onChange={(groups) => setSpec(g.key, { groups })} />
          <Num label="Rows per group" min={1} value={g.rows_per_group} onChange={(v) => setSpec(g.key, { rows_per_group: Math.max(1, v || 1) })} />
        </div>
      ))}
      <h2>Formatting</h2>
      <div className="flex gap-4 items-center flex-wrap mb-3">
        <ColorField label="Header" value={c.header.bg} onChange={(v) => nested("header", { bg: v })} /><ColorField label="Header text" value={c.header.color} onChange={(v) => nested("header", { color: v })} />
        {!specs.length && <><ColorField label="Row colour 1" value={c.body.band[0]} onChange={(v) => nested("body", { band: [v, c.body.band[1]] })} /><ColorField label="Row colour 2" value={c.body.band[1]} onChange={(v) => nested("body", { band: [c.body.band[0], v] })} /></>}
        {specs.length > 0 && c.groups.map((g, i) => <span key={i} className="inline-flex gap-3"><ColorField label={`Group ${i + 1} label`} value={g.label} onChange={(v) => pal(i, { label: v })} /><ColorField label="rows" value={g.band} onChange={(v) => pal(i, { band: v })} /></span>)}
      </div>
      <div className="flex gap-4 items-center flex-wrap">
        <Num label="Header height" value={c.header.height} onChange={(v) => nested("header", { height: v || 0 })} />
        <Num label="Row height" value={c.body.height} onChange={(v) => nested("body", { height: v || 0 })} />
        <Num label="Font size" value={c.font.size} onChange={(v) => nested("font", { size: v || 0 })} />
        <span className="inline-flex items-center gap-2 text-sm">Align <Select className="w-28" value={c.align} options={ALIGN} onChange={(v) => cfg({ align: v })} /></span>
      </div>
      <h2>Preview</h2>
      <Sheet cfg={c} rows={initialRows(c).slice(0, 8)} onChange={null} />
    </Card>
  );
}

export default function Templates() {
  const [list, setList] = useState(null); const [ed, setEd] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const confirm = useConfirm();
  const load = () => api("/templates").then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const save = async () => {
    setErr(""); setMsg("");
    try {
      const body = { name: ed.name, tables: ed.tables.map(({ name, config }) => ({ name, config })) };
      await api(ed.id ? `/templates/${ed.id}` : "/templates", { method: ed.id ? "PUT" : "POST", body });
      setEd(null); setMsg("Template saved. It applies to new logbooks only."); load();
    } catch (x) { setErr(x.message); }
  };
  const remove = async (t) => { if (await confirm(`Delete template "${t.name}"? Existing logbooks are not affected.`)) { await api(`/templates/${t.id}`, { method: "DELETE" }); load(); } };

  if (ed) return (
    <>
      <h1>{ed.id ? "Edit template" : "New template"}</h1>
      <label>Template name</label><Input size="large" className="mb-4" value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />
      {ed.tables.map((t, i) => <TableEditor key={i} t={t} canRemove={ed.tables.length > 1} onRemove={() => setEd({ ...ed, tables: ed.tables.filter((_, j) => j !== i) })} onChange={(n) => setEd({ ...ed, tables: ed.tables.map((x, j) => (j === i ? n : x)) })} />)}
      <Button icon={<PlusOutlined />} className="mb-4" onClick={() => setEd({ ...ed, tables: [...ed.tables, newTable()] })}>Add table</Button>
      <ErrorAlert error={err} />
      <Space><Button type="primary" onClick={save}>Save template</Button><Button onClick={() => { setEd(null); setErr(""); }}>Cancel</Button></Space>
    </>
  );
  return (
    <>
      <h1>Templates</h1>
      <Button type="primary" icon={<PlusOutlined />} className="mb-4" onClick={() => setEd({ id: null, name: "", tables: [newTable()] })}>Create template</Button>
      <ErrorAlert error={err} />{msg && <Alert type="success" showIcon message={msg} className="mb-4" />}
      {!list ? <Loading /> : (
        <div className="panel !p-0 overflow-hidden">
          <Table rowKey="id" showHeader={false} dataSource={list} pagination={false} locale={{ emptyText: "No templates yet. Create one so your team can use it in Excel Entry." }}
            columns={[{ dataIndex: "name" }, { render: (_, t) => `${t.tables.length} table${t.tables.length > 1 ? "s" : ""}` },
              { align: "right", render: (_, t) => <Space><Button onClick={() => setEd(structuredClone(t))}>Edit</Button><Button danger onClick={() => remove(t)}>Delete</Button></Space> }]} />
        </div>
      )}
    </>
  );
}
