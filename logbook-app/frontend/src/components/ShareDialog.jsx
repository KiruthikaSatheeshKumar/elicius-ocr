import { useEffect, useState } from "react";
import { api } from "../api";

const PERMS = [["viewer", "Viewer - can view"], ["contributor", "Contributor - can add rows"], ["editor", "Editor - can edit and delete rows"]];

export default function ShareDialog({ logbook, user, onClose }) {
  const [people, setPeople] = useState([]); const [shares, setShares] = useState(null);
  const [pick, setPick] = useState(""); const [perm, setPerm] = useState("viewer"); const [err, setErr] = useState("");
  useEffect(() => {
    Promise.all([api("/directory"), api(`/logbooks/${logbook.id}/shares`)]).then(([p, s]) => { setPeople(p); setShares(s); }).catch((e) => setErr(e.message));
  }, [logbook.id]);

  const name = (id) => people.find((p) => p.id === id)?.full_name ?? `User ${id}`;
  const save = async (list) => {
    try { await api(`/logbooks/${logbook.id}/shares`, { method: "PUT", body: { shares: list } }); onClose(true); } catch (e) { setErr(e.message); }
  };
  const update = (i, patch) => setShares(shares.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const hasTeam = shares?.some((s) => s.team);

  return (
    <div className="dialog-bg" role="dialog" aria-modal="true"><div className="dialog">
      <h2>Share "{logbook.title}"</h2>
      <p>This logbook is private until you add people. Only you can change sharing.</p>
      {!shares ? <p>Loading…</p> : (
        <>
          {shares.map((s, i) => (
            <div className="row" key={i}>
              <strong className="grow">{s.team ? "Entire team" : name(s.user_id)}</strong>
              <select value={s.permission} onChange={(e) => update(i, { permission: e.target.value })}>{PERMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <button className="danger small" onClick={() => setShares(shares.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <div className="row">
            <select className="grow" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Add a person…</option>
              {people.filter((p) => !shares.some((s) => s.user_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.full_name} ({p.role.replace("_", " ")})</option>)}
              {user.team_id && !hasTeam && <option value="team">Entire team</option>}
            </select>
            <select value={perm} onChange={(e) => setPerm(e.target.value)}>{PERMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <button disabled={!pick} onClick={() => { setShares([...shares, pick === "team" ? { team: true, permission: perm } : { user_id: Number(pick), permission: perm }]); setPick(""); }}>Add</button>
          </div>
        </>
      )}
      {err && <p className="error">{err}</p>}
      <div className="row">
        <button className="primary" disabled={!shares} onClick={() => save(shares)}>Save sharing</button>
        <button className="danger" disabled={!shares?.length} onClick={() => confirm("Stop sharing with everyone?") && save([])}>Stop sharing</button>
        <button onClick={() => onClose(false)}>Cancel</button>
      </div>
    </div></div>
  );
}
