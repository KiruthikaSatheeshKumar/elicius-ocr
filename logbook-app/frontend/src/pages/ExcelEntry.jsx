import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, Button, Space } from "antd";
import { DownloadOutlined, EditOutlined, SaveOutlined } from "@ant-design/icons";
import { api, download } from "../api";
import Sheet from "../components/Sheet.jsx";
import TableBlock, { layoutOf } from "../components/TableBlock.jsx";
import { ErrorAlert, Field, FormCard, Loading, useAskText } from "../ui";
import { Form, Select } from "antd";

export default function ExcelEntry({ user }) {
  const { id } = useParams(); const nav = useNavigate(); const askText = useAskText();
  const [templates, setTemplates] = useState([]);
  const [lb, setLb] = useState(null); const [dirty, setDirty] = useState({});
  const [dragId, setDragId] = useState(null); const [overId, setOverId] = useState(null); const [armed, setArmed] = useState(null);
  const [layoutState, setLayoutState] = useState(""); const saveTimer = useRef(null); const latest = useRef(null);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  useEffect(() => {
    setErr(""); setLb(null); setDirty({}); setLayoutState("");
    if (id) api(`/logbooks/${id}`).then(setLb).catch((e) => setErr(e.message));
    else api("/templates").then(setTemplates).catch((e) => setErr(e.message));
  }, [id]);

  // Layout (order, alignment, width) saves by itself shortly after every change.
  const persistLayout = useCallback((tables) => {
    latest.current = tables; setLayoutState("saving");
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try { await api(`/logbooks/${id}/layout`, { method: "PUT", body: { tables: latest.current.map((t) => ({ id: t.id, ...layoutOf(t) })) } }); setLayoutState("saved"); }
      catch (x) { setLayoutState("error"); setErr(x.message); }
    }, 600);
  }, [id]);
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  if (!id) return (
    <FormCard title="Excel Entry" button="Create logbook"
      onSubmit={async (v) => { const d = await api("/logbooks", { method: "POST", body: { template_id: Number(v.template_id), title: v.title } }); nav(`/entry/${d.id}`); }}>
      <Form.Item name="template_id" label="Template" rules={[{ required: true, message: "Choose a template" }]}>
        <Select size="large" placeholder="Choose a template" options={templates.map((t) => ({ value: t.id, label: t.name }))} />
      </Form.Item>
      {templates.length === 0 && <Alert type="info" showIcon className="mb-4" message="No templates are available for your team yet. Ask your team head to create one." />}
      <Field name="title" label="Logbook title" maxLength={150} />
    </FormCard>
  );
  if (!lb) return err ? <ErrorAlert error={err} /> : <Loading />;

  const p = lb.permission, canEdit = p === "owner" || p === "editor", canAdd = canEdit || p === "contributor";
  const setRows = (tid, rows) => { setLb({ ...lb, tables: lb.tables.map((x) => (x.id === tid ? { ...x, rows } : x)) }); setDirty({ ...dirty, [tid]: true }); setMsg(""); };
  const changeTables = (tables) => { setLb({ ...lb, tables }); persistLayout(tables); };
  const setLayout = (tid, patch) => changeTables(lb.tables.map((x) => (x.id === tid ? { ...x, config: { ...x.config, layout: { ...layoutOf(x), ...patch } } } : x)));
  const moveTable = (from, to) => { if (from === to || to < 0 || to >= lb.tables.length) return; const a = [...lb.tables]; a.splice(to, 0, a.splice(from, 1)[0]); changeTables(a); };
  const dropOn = (targetId) => { const from = lb.tables.findIndex((x) => x.id === dragId), to = lb.tables.findIndex((x) => x.id === targetId); setDragId(null); setOverId(null); setArmed(null); moveTable(from, to); };

  const save = async () => {
    const saved = {};
    for (const tb of lb.tables) {
      if (!dirty[tb.id]) continue;
      saved[tb.id] = await api(`/logbooks/${lb.id}/tables/${tb.id}/rows`, { method: "PUT", body: { rows: tb.rows.map((r) => ({ id: r.id ?? null, group: r.group, data: r.data })) } });
    }
    setLb((cur) => ({ ...cur, tables: cur.tables.map((x) => (saved[x.id] ? { ...x, rows: saved[x.id] } : x)) })); setDirty({});
  };
  const run = async (fn, ok) => {
    setErr(""); setMsg(""); setBusy(true);
    try { await fn(); setMsg(ok); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const exportFiles = () => run(async () => { await save(); const d = await api(`/logbooks/${lb.id}/export`, { method: "POST" }); setLb((cur) => ({ ...cur, files: d.files })); }, "Saved. PDF and Excel files are in My Documents.");
  const rename = async () => { const n = await askText("New title", lb.title); if (n) run(async () => { await api(`/logbooks/${lb.id}`, { method: "PATCH", body: { title: n } }); setLb({ ...lb, title: n }); }, "Renamed."); };

  return (
    <>
      <h1>{lb.title} {p === "owner" && <Button type="link" icon={<EditOutlined />} onClick={rename}>Rename</Button>}</h1>
      <p>{p === "owner" ? "Private unless you share it from My Documents." : `Owned by ${lb.owner}. Your access: ${p}.`}</p>
      <Space wrap className="mb-4">
        {canAdd && <Button type="primary" icon={<SaveOutlined />} loading={busy} disabled={!Object.keys(dirty).length} onClick={() => run(save, "Saved.")}>Save</Button>}
        {canEdit && <Button disabled={busy} onClick={exportFiles}>Save and generate PDF + Excel</Button>}
        {lb.files.filter((f) => f.kind !== "original").map((f) => <Button key={f.id} icon={<DownloadOutlined />} onClick={() => download(f)}>Download {f.kind.toUpperCase()}</Button>)}
      </Space>
      <ErrorAlert error={err} />{msg && <Alert type="success" showIcon message={msg} className="mb-4" />}
      {canEdit && lb.tables.length > 1 && <p className="text-sm text-slate-500">Drag a table by its handle to rearrange, and choose how it is aligned. {layoutState === "saving" ? "Saving layout…" : layoutState === "saved" ? "Layout saved." : ""}</p>}
      <div className="space-y-5">
        {lb.tables.map((x, i) => (
          <TableBlock key={x.id} title={x.name} dirty={dirty[x.id]} layout={layoutOf(x)} editable={canEdit} first={i === 0} last={i === lb.tables.length - 1}
            dragState={{ id: x.id, dragId, overId, armed, setDragId, setOverId, setArmed }}
            onMove={(d) => moveTable(i, i + d)} onDropOn={() => dropOn(x.id)} onLayout={(patch) => setLayout(x.id, patch)}>
            <Sheet cfg={x.config} rows={x.rows} onChange={canAdd ? (rows) => setRows(x.id, rows) : null} canEditExisting={canEdit} canAdd={canAdd} canDelete={canEdit} />
          </TableBlock>
        ))}
      </div>
      {p === "contributor" && <p>As a contributor you can add rows. Existing rows are locked.</p>}
    </>
  );
}
