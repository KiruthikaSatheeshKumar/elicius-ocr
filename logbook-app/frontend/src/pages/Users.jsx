import { useEffect, useState } from "react";
import { api } from "../api";

export default function Users() {
  const [users, setUsers] = useState([]); const [teams, setTeams] = useState([]); const [err, setErr] = useState("");
  const [nu, setNu] = useState({ email: "", username: "", full_name: "", password: "", role: "member", team_id: "" }); const [team, setTeam] = useState("");
  const load = () => Promise.all([api("/users"), api("/teams")]).then(([u, t]) => { setUsers(u); setTeams(t); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const act = async (fn) => { setErr(""); try { await fn(); await load(); } catch (x) { setErr(x.message); } };
  const patch = (u, body) => act(() => api(`/users/${u.id}`, { method: "PATCH", body }));
  const set = (k) => (e) => setNu({ ...nu, [k]: e.target.value });
  return (
    <>
      <h1>Manage Users</h1>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="panel">
        <strong>Create team</strong>
        <div className="row"><input className="grow" placeholder="Team name" value={team} onChange={(e) => setTeam(e.target.value)} />
          <button disabled={!team.trim()} onClick={() => act(async () => { await api("/teams", { method: "POST", body: { name: team } }); setTeam(""); })}>Create team</button></div>
      </div>
      <form className="panel" onSubmit={(e) => { e.preventDefault(); act(async () => { await api("/users", { method: "POST", body: { ...nu, team_id: nu.team_id ? Number(nu.team_id) : null } }); setNu({ email: "", username: "", full_name: "", password: "", role: "member", team_id: "" }); }); }}>
        <strong>Create user</strong>
        <div className="row">
          <input className="grow" type="email" placeholder="Email" value={nu.email} onChange={set("email")} required />
          <input className="grow" placeholder="Username" value={nu.username} onChange={set("username")} required minLength={3} />
          <input className="grow" placeholder="Full name" value={nu.full_name} onChange={set("full_name")} required />
          <input className="grow" type="password" placeholder="Temporary password (8+)" value={nu.password} onChange={set("password")} required minLength={8} />
          <select value={nu.role} onChange={set("role")}><option value="member">Team member</option><option value="team_head">Team head</option><option value="admin">Admin</option></select>
          <select value={nu.team_id} onChange={set("team_id")}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <button className="primary">Create user</button>
        </div>
      </form>
      <div className="panel" style={{ overflow: "auto" }}>
        <table className="list">
          <thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Role</th><th>Team</th><th>Active</th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}><td>{u.full_name}</td><td>{u.username}</td><td>{u.email}</td>
              <td><select value={u.role} onChange={(e) => patch(u, { role: e.target.value })}><option value="member">Team member</option><option value="team_head">Team head</option><option value="admin">Admin</option></select></td>
              <td><select value={u.team_id ?? ""} onChange={(e) => patch(u, { team_id: e.target.value ? Number(e.target.value) : null })}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></td>
              <td><input type="checkbox" aria-label="Active" checked={u.is_active} onChange={(e) => (e.target.checked || confirm(`Deactivate ${u.full_name}?`)) && patch(u, { is_active: e.target.checked })} /></td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
