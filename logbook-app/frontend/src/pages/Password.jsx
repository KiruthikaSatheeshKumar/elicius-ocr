import { useState } from "react";
import { api } from "../api";

export default function Password() {
  const [f, setF] = useState({ old_password: "", new_password: "", confirm: "" });
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setMsg(""); setErr("");
    if (f.new_password !== f.confirm) return setErr("New passwords do not match");
    try { await api("/auth/change-password", { method: "POST", body: { old_password: f.old_password, new_password: f.new_password } }); setMsg("Password changed."); setF({ old_password: "", new_password: "", confirm: "" }); }
    catch (x) { setErr(x.message); }
  };
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>Change Password</h1>
      <label>Current password</label><input type="password" value={f.old_password} onChange={s("old_password")} required />
      <label>New password (8+ characters)</label><input type="password" minLength={8} value={f.new_password} onChange={s("new_password")} required />
      <label>Confirm new password</label><input type="password" value={f.confirm} onChange={s("confirm")} required />
      {err && <p className="error">{err}</p>}{msg && <p className="ok">{msg}</p>}
      <div className="row"><button className="primary">Save password</button></div>
    </form>
  );
}
