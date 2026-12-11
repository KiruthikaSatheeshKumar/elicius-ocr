import { useEffect, useState } from "react";
import { api } from "../api";
import Sheet, { DEFAULT_CONFIG, initialRows } from "../components/Sheet.jsx";

const uid = () => Math.random().toString(36).slice(2, 10);
const newTable = () => ({ name: "New table", config: { ...structuredClone(DEFAULT_CONFIG), columns: [{ key: uid(), name: "Column 1", width: 160 }] } });
const Color = ({ label, v, set }) => <label style={{ margin: 0 }}>{label} <input type="color" value={v} onChange={(e) => set(e.target.value)} /></label>;

function TableEditor({ t, onChange, onRemove, canRemove }) {
  const c = t.config;
  const cfg = (patch) => onChange({ ...t, config: { ...c, ...patch } });
  const nested = (k, patch) => cfg({ [k]: { ...c[k], ...patch } });
  const col = (i, patch) => cfg({ columns: c.columns.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i, d) => { const a = [...c.columns]; [a[i], a[i + d]] = [a[i + d], a[i]]; cfg({ columns: a }); };
  const pal = (i, patch) => cfg({ groups: c.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  return (
    <div className="panel">
      <div className="row"><input className="grow" aria-label="Table name" value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} />
        {canRemove && <button className="danger" onClick={onRemove}>Remove table</button>}</div>
      <h2>Columns (fixed for members)</h2>
      {c.columns.map((x, i) => (
        <div className="row" key={x.key}>
          <input className="grow" aria-label="Column name" value={x.name} onChange={(e) => col(i, { name: e.target.value })} />
          <input style={{ width: 90 }} type="number" min="60" aria-label="Width in pixels" value={x.width} onChange={(e) => col(i, { width: Number(e.target.value) })} />
          <button className="small" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move left">←</button>
          <button className="small" disabled={i === c.columns.length - 1} onClick={() => move(i, 1)} aria-label="Move right">→</button>
          <button className="small danger" disabled={c.columns.length === 1} onClick={() => cfg({ columns: c.columns.filter((_, j) => j !== i), group_key: c.group_key === x.key ? null : c.group_key })}>Remove</button>
        </div>
      ))}
      <button onClick={() => cfg({ columns: [...c.columns, { key: uid(), name: `Column ${c.columns.length + 1}`, width: 160 }] })}>Add column</button>
      <h2>Rows</h2>
      <div className="row">
        <label style={{ margin: 0 }}>Merged group column{" "}
          <select value={c.group_key || ""} onChange={(e) => cfg({ group_key: e.target.value || null })}>
            <option value="">None</option>{c.columns.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select></label>
        {c.group_key ? (<>
          <input className="grow" aria-label="Initial groups" placeholder="Groups, comma separated" value={c.initial.groups.join(", ")} onChange={(e) => nested("initial", { groups: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
          <label style={{ margin: 0 }}>Rows per group <input style={{ width: 80 }} type="number" min="1" value={c.initial.rows_per_group} onChange={(e) => nested("initial", { rows_per_group: Math.max(1, Number(e.target.value)) })} /></label>
        </>) : <label style={{ margin: 0 }}>Starting rows <input style={{ width: 80 }} type="number" min="1" value={c.initial.rows} onChange={(e) => nested("initial", { rows: Math.max(1, Number(e.target.value)) })} /></label>}
      </div>
      <h2>Formatting</h2>
      <div className="row">
        <Color label="Header" v={c.header.bg} set={(v) => nested("header", { bg: v })} /><Color label="Header text" v={c.header.color} set={(v) => nested("header", { color: v })} />
        {!c.group_key && <><Color label="Row colour 1" v={c.body.band[0]} set={(v) => nested("body", { band: [v, c.body.band[1]] })} /><Color label="Row colour 2" v={c.body.band[1]} set={(v) => nested("body", { band: [c.body.band[0], v] })} /></>}
        {c.group_key && c.groups.map((g, i) => <span key={i} className="row" style={{ margin: 0 }}><Color label={`Group ${i + 1} label`} v={g.label} set={(v) => pal(i, { label: v })} /><Color label="rows" v={g.band} set={(v) => pal(i, { band: v })} /></span>)}
      </div>
      <div className="row">
        <label style={{ margin: 0 }}>Header height <input style={{ width: 80 }} type="number" value={c.header.height} onChange={(e) => nested("header", { height: Number(e.target.value) })} /></label>
        <label style={{ margin: 0 }}>Row height <input style={{ width: 80 }} type="number" value={c.body.height} onChange={(e) => nested("body", { height: Number(e.target.value) })} /></label>
        <label style={{ margin: 0 }}>Font size <input style={{ width: 80 }} type="number" value={c.font.size} onChange={(e) => nested("font", { size: Number(e.target.value) })} /></label>
        <label style={{ margin: 0 }}>Align <select value={c.align} onChange={(e) => cfg({ align: e.target.value })}><option>center</option><option>left</option><option>right</option></select></label>
      </div>
      <h2>Preview</h2>
      <Sheet cfg={c} rows={initialRows(c).slice(0, 8)} onChange={null} />
    </div>
  );
}

export default function Templates() {
  const [list, setList] = useState(null); const [ed, setEd] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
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
  const remove = async (t) => { if (confirm(`Delete template "${t.name}"? Existing logbooks are not affected.`)) { await api(`/templates/${t.id}`, { method: "DELETE" }); load(); } };

  if (ed) return (
    <>
      <h1>{ed.id ? "Edit template" : "New template"}</h1>
      <label>Template name</label><input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />
      {ed.tables.map((t, i) => <TableEditor key={i} t={t} canRemove={ed.tables.length > 1} onRemove={() => setEd({ ...ed, tables: ed.tables.filter((_, j) => j !== i) })} onChange={(n) => setEd({ ...ed, tables: ed.tables.map((x, j) => (j === i ? n : x)) })} />)}
      <div className="row"><button onClick={() => setEd({ ...ed, tables: [...ed.tables, newTable()] })}>Add table</button></div>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row"><button className="primary" onClick={save}>Save template</button><button onClick={() => { setEd(null); setErr(""); }}>Cancel</button></div>
    </>
  );
  return (
    <>
      <h1>Templates</h1>
      <div className="row"><button className="primary" onClick={() => setEd({ id: null, name: "", tables: [newTable()] })}>Create template</button></div>
      {err && <p className="error">{err}</p>}{msg && <p className="ok">{msg}</p>}
      {!list ? <p>Loading…</p> : list.length === 0 ? <p>No templates yet. Create one so your team can use it in Excel Entry.</p> : (
        <div className="panel"><table className="list"><tbody>
          {list.map((t) => (
            <tr key={t.id}><td>{t.name}</td><td>{t.tables.length} table{t.tables.length > 1 ? "s" : ""}</td>
              <td><div className="row"><button onClick={() => setEd(structuredClone(t))}>Edit</button><button className="danger" onClick={() => remove(t)}>Delete</button></div></td></tr>
          ))}
        </tbody></table></div>
      )}
    </>
  );
}
