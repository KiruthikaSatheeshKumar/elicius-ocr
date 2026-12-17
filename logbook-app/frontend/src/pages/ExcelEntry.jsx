import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, Button, Space } from "antd";
import { DownloadOutlined, EditOutlined, SaveOutlined } from "@ant-design/icons";
import { api, download } from "../api";
import ArrangeTables from "../components/ArrangeTables.jsx";
import ColumnTools from "../components/ColumnTools.jsx";
import FreeSheet from "../components/FreeSheet.jsx";
import Sheet from "../components/Sheet.jsx";
import TableBlock, { layoutOf } from "../components/TableBlock.jsx";
import { renderPlotImages } from "../components/plotImages.js";
import Plots from "../components/Plots.jsx";
import NewLogbookModal from "../components/NewLogbookModal.jsx";
import { ErrorAlert, Loading, useAskText } from "../ui";
import Dashboard from "./Dashboard.jsx";

/** /entry: pick a template and a name in a dialog, then continue on the full editing page. */
function NewLogbook() {
  const nav = useNavigate();
  return <><Dashboard /><NewLogbookModal onClose={() => (window.history.length > 1 ? nav(-1) : nav("/"))} onCreated={(id) => nav(`/entry/${id}`)} /></>;
}

export default function ExcelEntry(props) {
  return useParams().id ? <EntryPage {...props} /> : <NewLogbook />;
}

function EntryPage({ user }) {
  const { id } = useParams(); const nav = useNavigate(); const askText = useAskText();
  const [templates, setTemplates] = useState([]);
  const [lb, setLb] = useState(null); const [dirty, setDirty] = useState({});
  const [dragId, setDragId] = useState(null); const [over, setOverState] = useState({ id: null, after: false }); const gridRef = useRef(null);
  const setOver = (id, after = false) => setOverState((o) => (o.id === id && o.after === after ? o : { id, after }));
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

  if (!lb) return err ? <ErrorAlert error={err} /> : <Loading />;

  const p = lb.permission, canEdit = p === "owner" || p === "editor", canAdd = canEdit || p === "contributor";
  const setRows = (tid, rows) => { setLb({ ...lb, tables: lb.tables.map((x) => (x.id === tid ? { ...x, rows } : x)) }); setDirty({ ...dirty, [tid]: true }); setMsg(""); };
  const setConfig = (tid, config) => setLb((cur) => ({ ...cur, tables: cur.tables.map((x) => (x.id === tid ? { ...x, config } : x)) }));   // rows and unsaved edits are kept
  const changeTables = (tables) => { setLb({ ...lb, tables }); persistLayout(tables); };
  const setLayout = (tid, patch) => changeTables(lb.tables.map((x) => (x.id === tid ? { ...x, config: { ...x.config, layout: { ...layoutOf(x), ...patch } } } : x)));
  // Drop before/after the target table; the flow layout then decides whether they sit side by side or wrap.
  const dropOn = (targetId) => {
    const after = over.after; setDragId(null); setOver(null);
    if (dragId == null || dragId === targetId) return;
    const moved = lb.tables.find((x) => x.id === dragId); const rest = lb.tables.filter((x) => x.id !== dragId);
    rest.splice(rest.findIndex((x) => x.id === targetId) + (after ? 1 : 0), 0, moved);
    changeTables(rest);
  };
  const dropAtEnd = () => { const d = dragId; setDragId(null); setOver(null); if (d == null) return; const moved = lb.tables.find((x) => x.id === d); changeTables([...lb.tables.filter((x) => x.id !== d), moved]); };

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
  const exportFiles = () => run(async () => { await save(); const plot_images = await renderPlotImages(lb.id, lb.tables); const d = await api(`/logbooks/${lb.id}/export`, { method: "POST", body: { plot_images } }); setLb((cur) => ({ ...cur, files: d.files })); }, "Saved. PDF and Excel files are in My Documents.");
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
      {canEdit && lb.tables.length > 1 && <ArrangeTables tables={lb.tables} onChange={changeTables} status={layoutState === "saving" ? "Saving layout…" : layoutState === "saved" ? "Layout saved." : ""} />}
      {canEdit && lb.tables.length > 1 && <p className="text-sm text-slate-500">Drag a table by its handle onto the left or right side of another table to place it there, drag a table's right edge to resize it, and pick its width and position in its header. Tables wrap to the next row when they don't fit.</p>}
      <div ref={gridRef} className="flex flex-wrap items-start gap-4" onDragOver={(e) => { if (dragId != null && e.target === e.currentTarget) e.preventDefault(); }} onDrop={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); dropAtEnd(); } }}>
        {lb.tables.map((x) => {
          const layout = layoutOf(x);
          return (
            <Fragment key={x.id}>
              {layout.new_row && <div className="basis-full h-0" aria-hidden />}
              <TableBlock title={x.name} dirty={dirty[x.id]} layout={layout} editable={canEdit} containerRef={gridRef}
                dragState={{ id: x.id, dragId, overId: over.id, overAfter: over.after, setDragId, setOver }}
                onDropOn={() => dropOn(x.id)} onLayout={(patch) => setLayout(x.id, patch)}>
                {x.config.kind === "free" ? (
                  <>
                    <FreeSheet cfg={x.config} values={x.rows[0]?.data || {}} canOverwrite={canEdit}
                      onChange={canAdd ? (data) => setRows(x.id, [{ ...(x.rows[0] || { id: null, group: null }), data }]) : null} />
                    {canAdd && <ColumnTools lbId={lb.id} table={x} onConfig={setConfig} canColumns={canEdit} />}
                  </>
                ) : (
                  <>
                    <Sheet cfg={x.config} rows={x.rows} onChange={canAdd ? (rows) => setRows(x.id, rows) : null} canEditExisting={canEdit} canAdd={canAdd} canDelete={canEdit} />
                    {canEdit && <ColumnTools lbId={lb.id} table={x} onConfig={setConfig} />}
                  </>
                )}
              </TableBlock>
            </Fragment>
          );
        })}
      </div>
      <Plots lb={lb} dirty={dirty} canAdd={canAdd} />
      {p === "contributor" && <p>As a contributor you can add rows. Existing rows are locked.</p>}
    </>
  );
}
