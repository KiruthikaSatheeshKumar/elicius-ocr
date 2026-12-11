import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, download } from "../api";
import ShareDialog from "../components/ShareDialog.jsx";

const TITLES = { mine: "My Documents", shared: "Shared With Me", team: "All Team Documents", all: "All Documents" };

export default function Documents({ user }) {
  const { scope } = useParams();
  const [items, setItems] = useState(null); const [q, setQ] = useState(""); const [err, setErr] = useState(""); const [sharing, setSharing] = useState(null);
  const load = useCallback(() => api(`/logbooks?scope=${scope}&q=${encodeURIComponent(q)}`).then(setItems).catch((e) => setErr(e.message)), [scope, q]);
  useEffect(() => { setErr(""); setItems(null); load(); }, [load]);

  const remove = async (lb) => {
    if (!confirm(`Delete "${lb.title}" and its files? This cannot be undone.`)) return;
    try { await api(`/logbooks/${lb.id}`, { method: "DELETE" }); load(); } catch (x) { setErr(x.message); }
  };
  return (
    <>
      <h1>{TITLES[scope] || "Documents"}</h1>
      <div className="row"><input className="grow" placeholder="Search by title" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {err && <p className="error">{err}</p>}
      {!items ? <p>Loading…</p> : items.length === 0 ? <p>Nothing here yet.</p> : (
        <div className="panel" style={{ overflow: "auto" }}>
          <table className="list">
            <thead><tr><th>Title</th><th>Owner</th><th>Updated</th><th>Access</th><th>Files</th><th></th></tr></thead>
            <tbody>
              {items.map((lb) => (
                <tr key={lb.id}>
                  <td><Link to={`/entry/${lb.id}`}>{lb.title}</Link> <span className="tag">{lb.source.replace("_", " ")}</span></td>
                  <td>{lb.owner}</td><td>{new Date(lb.updated_at + "Z").toLocaleDateString()}</td>
                  <td><span className="tag">{lb.permission}</span>{lb.shared && lb.owner_id === user.id && <span className="tag">shared</span>}</td>
                  <td>{lb.files.map((f) => <button key={f.id} className="link" onClick={() => download(f).catch((e) => setErr(e.message))}>{f.kind === "original" ? "Original" : f.kind.toUpperCase()}&nbsp;</button>)}</td>
                  <td>{lb.owner_id === user.id && <div className="row">
                    <button className="small" onClick={() => setSharing(lb)}>Share</button>
                    <button className="small danger" onClick={() => remove(lb)}>Delete</button></div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sharing && <ShareDialog logbook={sharing} user={user} onClose={(changed) => { setSharing(null); changed && load(); }} />}
    </>
  );
}
