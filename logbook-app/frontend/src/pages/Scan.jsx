import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

function Review({ jobId, onDone }) {
  const nav = useNavigate();
  const [tables, setTables] = useState(null); const [tab, setTab] = useState(0); const [title, setTitle] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/scan/${jobId}`).then((j) => setTables(j.preview.tables)).catch((e) => setErr(e.message)); }, [jobId]);
  if (!tables) return <p className={err ? "error" : ""}>{err || "Loading…"}</p>;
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
      <div className="tabs">{tables.map((x, i) => <button key={i} className={i === tab ? "on" : ""} onClick={() => setTab(i)}>{x.name}</button>)}</div>
      <div className="sheet-wrap"><table className="xl" style={{ width: Math.max(600, t.columns.length * 160 + 44) }}>
        <thead><tr style={{ height: 40 }}>{t.columns.map((h, c) => <th key={c} style={{ background: "#4472C4" }}><input style={{ color: "#fff", fontWeight: 700 }} aria-label="Header" value={h} onChange={(e) => patch((x) => { x.columns[c] = e.target.value; return x; })} /></th>)}<th style={{ border: 0 }} /></tr></thead>
        <tbody>{t.rows.map((r, i) => (
          <tr key={i} style={{ background: i % 2 ? "#D9E1F2" : "#fff" }}>
            {r.cells.map((v, c) => <td key={c}><input value={c === gc ? r.group ?? "" : v} onChange={(e) => patch((x) => { if (c === gc) x.rows[i].group = e.target.value; else x.rows[i].cells[c] = e.target.value; return x; })} /></td>)}
            <td className="x"><button className="danger" aria-label="Delete row" onClick={() => patch((x) => { x.rows.splice(i, 1); return x; })}>✕</button></td>
          </tr>))}
        </tbody></table></div>
      <div className="row"><button onClick={() => patch((x) => { x.rows.push({ group: gc != null ? "" : null, cells: x.columns.map(() => "") }); return x; })}>Add row</button>
        <button className="danger" disabled={tables.length < 2} onClick={() => { setTables(tables.filter((_, i) => i !== tab)); setTab(0); }}>Discard this table</button></div>
      <label>Logbook title</label><input value={title} onChange={(e) => setTitle(e.target.value)} />
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row"><button className="primary" disabled={busy || !title.trim()} onClick={verify}>{busy ? "Saving…" : "I have checked it - save logbook"}</button><button onClick={onDone}>Cancel</button></div>
    </div>
  );
}

export default function Scan() {
  const nav = useNavigate();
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

  if (review) return <Review jobId={review} onDone={() => { setReview(null); load(); }} />;
  return (
    <>
      <h1>Scan Logbook</h1>
      <div className="big-actions">
        <div className="panel"><h2>Camera</h2><p>Photograph each page. Add as many pages as you need.</p>
          <input type="file" accept="image/*" capture="environment" disabled={busy} onChange={(e) => { setPages([...pages, ...e.target.files]); e.target.value = ""; }} />
          <div className="row">{pages.length > 0 && <><span>{pages.length} page{pages.length > 1 ? "s" : ""} ready</span>
            <button className="primary" disabled={busy} onClick={() => send("camera", pages)}>Read pages</button><button onClick={() => setPages([])}>Clear</button></>}</div></div>
        <div className="panel"><h2>Upload PDF</h2><p>Text and tables are extracted; scanned pages use OCR.</p>
          <input type="file" accept=".pdf" disabled={busy} onChange={(e) => { e.target.files[0] && send("pdf", [e.target.files[0]]); e.target.value = ""; }} /></div>
        <div className="panel"><h2>Upload Excel</h2><p>Read directly, including merged group cells. No OCR.</p>
          <input type="file" accept=".xlsx,.xlsm" disabled={busy} onChange={(e) => { e.target.files[0] && send("excel", [e.target.files[0]]); e.target.value = ""; }} /></div>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <h2>Scan jobs</h2>
      {jobs.length === 0 ? <p>No scans yet.</p> : (
        <div className="panel" style={{ overflow: "auto" }}><table className="list"><tbody>
          {jobs.map((j) => (
            <tr key={j.id}><td>{label[j.input_type]} ({j.pages})</td><td>{new Date(j.created_at + "Z").toLocaleString()}</td>
              <td><span className={`tag ${j.status}`}>{j.status}</span> {j.error && <small className="error">{j.error}</small>}</td>
              <td>{j.status === "completed" && !j.logbook_id && <button className="primary small" onClick={() => setReview(j.id)}>Review and verify</button>}
                {j.logbook_id && <button className="small" onClick={() => nav(`/entry/${j.logbook_id}`)}>Open logbook</button>}
                {j.status === "failed" && <button className="small" onClick={() => retry(j)}>Retry</button>}</td></tr>
          ))}
        </tbody></table></div>
      )}
    </>
  );
}
