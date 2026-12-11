import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, download } from "../api";
import Sheet from "../components/Sheet.jsx";

export default function ExcelEntry({ user }) {
  const { id } = useParams(); const nav = useNavigate();
  const [templates, setTemplates] = useState([]); const [templateId, setTemplateId] = useState(""); const [title, setTitle] = useState("");
  const [lb, setLb] = useState(null); const [tab, setTab] = useState(0); const [dirty, setDirty] = useState({});
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  useEffect(() => {
    setErr(""); setLb(null); setDirty({});
    if (id) api(`/logbooks/${id}`).then(setLb).catch((e) => setErr(e.message));
    else api("/templates").then(setTemplates).catch((e) => setErr(e.message));
  }, [id]);

  const create = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { const d = await api("/logbooks", { method: "POST", body: { template_id: Number(templateId), title } }); nav(`/entry/${d.id}`); }
    catch (x) { setErr(x.message); setBusy(false); }
  };

  if (!id) return (
    <form className="panel narrow" onSubmit={create}>
      <h1>Excel Entry</h1>
      <label>Template</label>
      <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
        <option value="">Choose a template</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      {templates.length === 0 && <p>No templates are available for your team yet. Ask your team head to create one.</p>}
      <label>Logbook title</label><input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={150} />
      {err && <p className="error">{err}</p>}
      <div className="row"><button className="primary" disabled={busy}>{busy ? "Creating…" : "Create logbook"}</button></div>
    </form>
  );
  if (!lb) return <p className={err ? "error" : ""}>{err || "Loading…"}</p>;

  const p = lb.permission, canEdit = p === "owner" || p === "editor", canAdd = canEdit || p === "contributor";
  const t = lb.tables[tab];
  const setRows = (rows) => { setLb({ ...lb, tables: lb.tables.map((x, i) => (i === tab ? { ...x, rows } : x)) }); setDirty({ ...dirty, [t.id]: true }); setMsg(""); };

  const save = async () => {
    const tables = [...lb.tables];
    for (const [i, tb] of tables.entries()) {
      if (!dirty[tb.id]) continue;
      const rows = await api(`/logbooks/${lb.id}/tables/${tb.id}/rows`, { method: "PUT", body: { rows: tb.rows.map((r) => ({ id: r.id ?? null, group: r.group, data: r.data })) } });
      tables[i] = { ...tb, rows };
    }
    setLb((cur) => ({ ...cur, tables })); setDirty({});
  };
  const run = async (fn, ok) => {
    setErr(""); setMsg(""); setBusy(true);
    try { await fn(); setMsg(ok); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const exportFiles = () => run(async () => { await save(); const d = await api(`/logbooks/${lb.id}/export`, { method: "POST" }); setLb((cur) => ({ ...cur, files: d.files })); }, "Saved. PDF and Excel files are in My Documents.");
  const rename = () => { const n = prompt("New title", lb.title); if (n) run(async () => { await api(`/logbooks/${lb.id}`, { method: "PATCH", body: { title: n } }); setLb({ ...lb, title: n }); }, "Renamed."); };

  return (
    <>
      <h1>{lb.title} {p === "owner" && <button className="link" onClick={rename}>Rename</button>}</h1>
      <p>{p === "owner" ? "Private unless you share it from My Documents." : `Owned by ${lb.owner}. Your access: ${p}.`}</p>
      <div className="row">
        {canAdd && <button className="primary" disabled={busy || !Object.keys(dirty).length} onClick={() => run(save, "Saved.")}>Save</button>}
        {canEdit && <button disabled={busy} onClick={exportFiles}>Save and generate PDF + Excel</button>}
        {lb.files.filter((f) => f.kind !== "original").map((f) => <button key={f.id} onClick={() => download(f)}>Download {f.kind.toUpperCase()}</button>)}
      </div>
      {err && <p className="error" role="alert">{err}</p>}{msg && <p className="ok">{msg}</p>}
      <div className="tabs" role="tablist">
        {lb.tables.map((x, i) => <button key={x.id} role="tab" className={i === tab ? "on" : ""} onClick={() => setTab(i)}>{x.name}{dirty[x.id] ? " •" : ""}</button>)}
      </div>
      <Sheet key={t.id} cfg={t.config} rows={t.rows} onChange={canAdd ? setRows : null} canEditExisting={canEdit} canAdd={canAdd} canDelete={canEdit} />
      {p === "contributor" && <p>As a contributor you can add rows. Existing rows are locked.</p>}
    </>
  );
}
