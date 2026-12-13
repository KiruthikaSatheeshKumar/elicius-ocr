import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Card, Input, Space, Table, Tabs, Upload } from "antd";
import { CameraOutlined, CloseOutlined, FileExcelOutlined, FilePdfOutlined, PlusOutlined } from "@ant-design/icons";
import { api } from "../api";
import { ErrorAlert, Loading, StatusTag } from "../ui";

function Review({ jobId, onDone }) {
  const nav = useNavigate();
  const [tables, setTables] = useState(null); const [tab, setTab] = useState(0); const [title, setTitle] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/scan/${jobId}`).then((j) => setTables(j.preview.tables)).catch((e) => setErr(e.message)); }, [jobId]);
  if (!tables) return err ? <ErrorAlert error={err} /> : <Loading />;
  const t = tables[tab], gc = t.group_col;
  const patch = (fn) => setTables(tables.map((x, i) => (i === tab ? fn(structuredClone(x)) : x)));
  const verify = async () => {
    setErr(""); setBusy(true);
    try { const lb = await api(`/scan/${jobId}/verify`, { method: "POST", body: { title, tables } }); nav(`/entry/${lb.id}`); }
    catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="panel">
      <h2>Check the extracted data</h2>
      <p>Fix any mistakes in the headers and cells, then confirm. Nothing is saved as a logbook until you do.</p>
      <Tabs activeKey={String(tab)} onChange={(k) => setTab(Number(k))} items={tables.map((x, i) => ({ key: String(i), label: x.name }))} />
      <div className="sheet-wrap"><table className="xl" style={{ width: Math.max(600, t.columns.length * 160 + 44) }}>
        <thead><tr style={{ height: 40 }}>{t.columns.map((h, c) => <th key={c} style={{ background: "#4472C4" }}><input style={{ color: "#fff", fontWeight: 700 }} aria-label="Header" value={h} onChange={(e) => patch((x) => { x.columns[c] = e.target.value; return x; })} /></th>)}<th style={{ border: 0 }} /></tr></thead>
        <tbody>{t.rows.map((r, i) => (
          <tr key={i} style={{ background: i % 2 ? "#D9E1F2" : "#fff" }}>
            {r.cells.map((v, c) => <td key={c}><input value={c === gc ? r.group ?? "" : v} onChange={(e) => patch((x) => { if (c === gc) x.rows[i].group = e.target.value; else x.rows[i].cells[c] = e.target.value; return x; })} /></td>)}
            <td className="x"><Button type="text" danger size="small" icon={<CloseOutlined />} aria-label="Delete row" onClick={() => patch((x) => { x.rows.splice(i, 1); return x; })} /></td>
          </tr>))}
        </tbody></table></div>
      <Space className="my-3">
        <Button icon={<PlusOutlined />} onClick={() => patch((x) => { x.rows.push({ group: gc != null ? "" : null, cells: x.columns.map(() => "") }); return x; })}>Add row</Button>
        <Button danger disabled={tables.length < 2} onClick={() => { setTables(tables.filter((_, i) => i !== tab)); setTab(0); }}>Discard this table</Button>
      </Space>
      <label>Logbook title</label><Input size="large" value={title} onChange={(e) => setTitle(e.target.value)} className="mb-4" />
      <ErrorAlert error={err} />
      <Space><Button type="primary" loading={busy} disabled={!title.trim()} onClick={verify}>I have checked it - save logbook</Button><Button onClick={onDone}>Cancel</Button></Space>
    </div>
  );
}

export default function Scan() {
  const nav = useNavigate(); const camera = useRef(null);
  const [jobs, setJobs] = useState([]); const [pages, setPages] = useState([]); const [review, setReview] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(() => api("/scan").then(setJobs).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!jobs.some((j) => j.status === "pending" || j.status === "processing")) return;
    const t = setInterval(load, 2000); return () => clearInterval(t);
  }, [jobs, load]);

  const send = async (input_type, files) => {
    setErr(""); setBusy(true);
    const form = new FormData(); form.append("input_type", input_type); files.forEach((f) => form.append("files", f));
    try { await api("/scan", { method: "POST", form }); setPages([]); await load(); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const retry = async (j) => { try { await api(`/scan/${j.id}/retry`, { method: "POST" }); load(); } catch (x) { setErr(x.message); } };
  const label = { camera: "Camera pages", pdf: "PDF", excel: "Excel" };
  const upload = (type, accept, icon, text) => (
    <Upload.Dragger accept={accept} showUploadList={false} disabled={busy} multiple={false} beforeUpload={(f) => { send(type, [f]); return false; }}>
      <p className="text-4xl text-brand-600">{icon}</p><p>{text}</p>
    </Upload.Dragger>
  );

  if (review) return <Review jobId={review} onDone={() => { setReview(null); load(); }} />;
  const columns = [
    { title: "Scan", render: (_, j) => `${label[j.input_type]} (${j.pages})` },
    { title: "Created", render: (_, j) => new Date(j.created_at + "Z").toLocaleString() },
    { title: "Status", render: (_, j) => <Space><StatusTag value={j.status} />{j.error && <small className="error">{j.error}</small>}</Space> },
    { title: "", render: (_, j) => <Space>
      {j.status === "completed" && !j.logbook_id && <Button type="primary" size="small" onClick={() => setReview(j.id)}>Review and verify</Button>}
      {j.logbook_id && <Button size="small" onClick={() => nav(`/entry/${j.logbook_id}`)}>Open logbook</Button>}
      {j.status === "failed" && <Button size="small" onClick={() => retry(j)}>Retry</Button>}</Space> },
  ];
  return (
    <>
      <h1>Scan Logbook</h1>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-5 mb-5">
        <Card title="Camera"><p>Photograph each page. Add as many pages as you need.</p>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { setPages([...pages, ...e.target.files]); e.target.value = ""; }} />
          <Space wrap>
            <Button icon={<CameraOutlined />} disabled={busy} onClick={() => camera.current.click()}>Add page</Button>
            {pages.length > 0 && <><span>{pages.length} page{pages.length > 1 ? "s" : ""} ready</span>
              <Button type="primary" loading={busy} onClick={() => send("camera", pages)}>Read pages</Button><Button onClick={() => setPages([])}>Clear</Button></>}
          </Space></Card>
        <Card title="Upload PDF"><p>Text and tables are extracted; scanned pages use OCR.</p>{upload("pdf", ".pdf", <FilePdfOutlined />, "Click or drop a PDF")}</Card>
        <Card title="Upload Excel"><p>Read directly, including merged group cells. No OCR.</p>{upload("excel", ".xlsx,.xlsm", <FileExcelOutlined />, "Click or drop an Excel file")}</Card>
      </div>
      <ErrorAlert error={err} />
      <h2>Scan jobs</h2>
      <div className="panel !p-0 overflow-hidden"><Table rowKey="id" columns={columns} dataSource={jobs} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: true }} locale={{ emptyText: "No scans yet." }} /></div>
    </>
  );
}
