import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "antd";
import { BarChartOutlined, PlusOutlined } from "@ant-design/icons";
import { api } from "../api";
import ChartEditor from "./ChartEditor.jsx";
import ChartWidget from "./ChartWidget.jsx";
import { BOARD, boardBottom, boardLayout, chartName, configOfPlot, datasetOfTable, defaultConfig, nextPos, overlaps, plotBody, unitsOfHeight, validPos } from "./chartModel.js";
import { ErrorAlert } from "../ui";

/** Plots of this logbook: saved charts are widgets (select, Edit, Duplicate, Remove). Every chart reads the saved rows of its own table, so it redraws when the data is saved. */
export default function Plots({ lb, dirty, canAdd }) {
  const [plots, setPlots] = useState([]); const [err, setErr] = useState(""); const [sel, setSel] = useState(null); const [editing, setEditing] = useState(null);   // editing: a config (new chart or a saved one with .id)
  const saved = useRef({});
  // Charts read the last saved rows: a table with unsaved edits keeps showing its previous saved state until Save.
  for (const t of lb.tables) if (!dirty[t.id] || !saved.current[t.id]) saved.current[t.id] = t;
  const cache = useRef(new Map());
  const dataOf = (tid) => { const t = saved.current[tid]; if (!t) return { fields: [], records: [] }; const c = cache.current.get(tid); if (c?.t === t) return c.ds; const ds = datasetOfTable(t); cache.current.set(tid, { t, ds }); return ds; };
  const datasetFor = useCallback((tid) => dataOf(tid), [lb.tables, dirty]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api(`/logbooks/${lb.id}/plots`).then(setPlots).catch((e) => setErr(e.message)); }, [lb.id]);

  // ---- board: every chart is a box at a saved position and size (units of 1/1000 of the board width)
  const wrap = useRef(null); const [width, setWidth] = useState(1000); const [live, setLive] = useState({});
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(720, el.clientWidth))); ro.observe(el); setWidth(Math.max(720, el.clientWidth));
    return () => ro.disconnect();
  }, [plots.length > 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const layout = { ...boardLayout(plots), ...live }, k = width / BOARD.W;
  const putPos = async (p, pos) => {
    const cfg = { ...configOfPlot(p), pos };
    const q = await api(`/logbooks/${lb.id}/plots/${p.id}`, { method: "PUT", body: plotBody(cfg) }); return q;
  };
  /** Saves the new place of one chart; charts that still have no saved position are saved where they are shown, so nothing else moves. */
  const commitPos = async (id, pos) => {
    const all = { ...boardLayout(plots), [id]: pos }, todo = plots.filter((p) => p.id === id || !validPos(p.settings?.pos));
    const prev = plots; setPlots((l) => l.map((p) => (todo.includes(p) ? { ...p, settings: { ...(p.settings || {}), pos: all[p.id] } } : p)));
    try { const done = await Promise.all(todo.map((p) => putPos(p, all[p.id]))); setPlots((l) => l.map((p) => done.find((q) => q.id === p.id) || p)); }
    catch (x) { setErr(x.message); setPlots(prev); }
  };
  const drag = (e, p, mode) => {
    if (!canAdd || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); setSel(p.id);
    const p0 = layout[p.id], others = Object.entries(layout).filter(([id]) => +id !== p.id).map(([, v]) => v), x0 = e.clientX, y0 = e.clientY, snap = (v) => Math.round(v / BOARD.SNAP) * BOARD.SNAP;
    let last = p0;
    const move = (ev) => {
      const dx = (ev.clientX - x0) / k, dy = (ev.clientY - y0) / k;
      const n = mode === "move" ? { ...p0, x: Math.max(0, Math.min(BOARD.W - p0.w, snap(p0.x + dx))), y: Math.max(0, snap(p0.y + dy)) }
        : { ...p0, w: Math.max(BOARD.MIN_W, Math.min(BOARD.W - p0.x, snap(p0.w + dx))), h: Math.max(BOARD.MIN_H, Math.min(BOARD.MAX_H, snap(p0.h + dy))) };
      if (!others.some((o) => overlaps(n, o))) { last = n; setLive({ [p.id]: n }); }   // charts never overlap: a move onto another chart is ignored
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setLive({}); if (last !== p0) commitPos(p.id, last); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  const create = async (cfg) => { const p = await api(`/logbooks/${lb.id}/plots`, { method: "POST", body: plotBody({ ...cfg, pos: cfg.pos || nextPos(boardLayout(plots), cfg.height) }) }); setPlots((l) => [...l, p]); return p; };
  const save = async (cfg) => {
    if (cfg.id) {
      const lay = boardLayout(plots), old = plots.find((x) => x.id === cfg.id), pos = lay[cfg.id];
      let next = pos;   // the editor never moves a chart; a new height setting resizes it when there is room
      if (old && pos && Number(old.settings?.height || 340) !== Number(cfg.height)) {
        const grown = { ...pos, h: unitsOfHeight(cfg.height) };
        if (!Object.entries(lay).some(([i, o]) => +i !== cfg.id && overlaps(grown, o))) next = grown;
      }
      const p = await api(`/logbooks/${lb.id}/plots/${cfg.id}`, { method: "PUT", body: plotBody({ ...cfg, pos: next }) });
      setPlots((l) => l.map((x) => (x.id === p.id ? p : x))); setSel(p.id);
    } else setSel((await create(cfg)).id);
    setEditing(null);
  };
  const duplicate = async (p) => {
    setErr("");
    try { const cfg = configOfPlot(p); setSel((await create({ ...cfg, pos: undefined, name: `${chartName(cfg, dataOf(cfg.table_id))} (copy)`, colors: [...cfg.colors], y_keys: [...cfg.y_keys] })).id); } catch (x) { setErr(x.message); }
  };
  const remove = async (id) => { setErr(""); try { await api(`/logbooks/${lb.id}/plots/${id}`, { method: "DELETE" }); setPlots((l) => l.filter((p) => p.id !== id)); setSel(null); } catch (x) { setErr(x.message); } };
  const tables = lb.tables.map((t) => ({ id: t.id, name: t.name }));

  return (
    <section className="panel mt-6" aria-label="Plots">
      <div className="flex justify-between items-center gap-2 flex-wrap">
        <h2 className="mt-0 mb-0"><BarChartOutlined /> Plots</h2>
        {canAdd && lb.tables.length > 0 && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing(defaultConfig({ table_id: lb.tables[0].id }))}>Add chart</Button>}
      </div>
      <p className="text-sm text-slate-500">Charts use the saved data of this logbook and update when it is saved. Click a chart to edit, duplicate or remove it.{Object.keys(dirty).length > 0 && " Unsaved edits are not charted until you press Save."}</p>
      <ErrorAlert error={err} />
      {!plots.length && <p className="text-slate-500">No charts yet.</p>}
      {plots.length > 0 && <p className="text-xs text-slate-500">{canAdd ? "Drag a chart by its title to move it, drag its bottom-right corner to resize it. The layout is saved and used in the PDF and Excel exports." : "The layout of the charts is also used in the PDF and Excel exports."}</p>}
      <div ref={wrap} className="overflow-x-auto" aria-label="Chart board">
        <div className="relative" style={{ width: width, height: Math.max(0, boardBottom(Object.values(layout))) * k }}>
          {plots.map((p) => {
            const cfg = configOfPlot(p), ds = dataOf(p.table_id), t = saved.current[p.table_id], pos = layout[p.id];
            return (
              <div key={p.id} className="absolute" style={{ left: pos.x * k, top: pos.y * k, width: pos.w * k, height: pos.h * k, zIndex: live[p.id] ? 5 : sel === p.id ? 2 : 1 }}>
                <ChartWidget config={cfg} dataset={ds} subtitle={t ? `Saved logbook data · ${t.name}` : "The table of this chart no longer exists"} selected={sel === p.id} onSelect={() => setSel(sel === p.id ? null : p.id)}
                  canEdit={canAdd} onEdit={() => setEditing({ ...cfg, id: p.id })} onDuplicate={() => duplicate(p)} onRemove={() => remove(p.id)}
                  board={{ head: BOARD.HEAD * k, pad: (BOARD.PAD / 2) * k, bodyH: (pos.h - BOARD.HEAD - BOARD.PAD) * k, canMove: canAdd, onMoveStart: (e) => drag(e, p, "move"), onResizeStart: (e) => drag(e, p, "resize") }} />
              </div>
            );
          })}
        </div>
      </div>
      {editing && <ChartEditor open title={editing.id ? "Edit Widget" : "Add Widget"} initial={editing} tables={tables} datasetFor={datasetFor} source="Saved Logbook Data" onSave={save} onCancel={() => setEditing(null)} />}
    </section>
  );
}
