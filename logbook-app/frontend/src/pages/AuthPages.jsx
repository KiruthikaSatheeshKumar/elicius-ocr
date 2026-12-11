import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";

function Form({ title, onSubmit, children, button, footer }) {
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(""); setMsg(""); setBusy(true);
    try { const m = await onSubmit(); if (m) setMsg(m); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="panel narrow" onSubmit={submit}>
      <h1>{title}</h1>{children}
      {err && <p className="error" role="alert">{err}</p>}{msg && <p className="ok">{msg}</p>}
      <div className="row"><button className="primary" disabled={busy}>{busy ? "Please wait…" : button}</button></div>
      <div className="row">{footer}</div>
    </form>
  );
}
const Field = ({ label, v, set, ...p }) => <><label>{label}</label><input value={v} onChange={(e) => set(e.target.value)} required {...p} /></>;

export function Login({ onAuth }) {
  const [u, setU] = useState(""); const [p, setP] = useState("");
  return (
    <Form title="Log in" button="Login" onSubmit={async () => onAuth(await api("/auth/login", { method: "POST", urlencoded: { username: u, password: p } }))}
      footer={<><Link to="/forgot">Forgot password?</Link><Link to="/signup">Sign up</Link></>}>
      <Field label="Username" v={u} set={setU} autoComplete="username" />
      <Field label="Password" v={p} set={setP} type="password" autoComplete="current-password" />
    </Form>
  );
}

export function Signup({ onAuth }) {
  const [f, setF] = useState({ email: "", username: "", full_name: "", password: "", confirm_password: "" });
  const s = (k) => (v) => setF({ ...f, [k]: v });
  return (
    <Form title="Create your account" button="Sign up" footer={<Link to="/">Back to login</Link>}
      onSubmit={async () => {
        if (f.password !== f.confirm_password) throw new Error("Passwords do not match");
        onAuth(await api("/auth/signup", { method: "POST", body: f }));
      }}>
      <Field label="Email" type="email" v={f.email} set={s("email")} />
      <Field label="Username" v={f.username} set={s("username")} minLength={3} />
      <Field label="Full name" v={f.full_name} set={s("full_name")} />
      <Field label="Password (8+ characters)" type="password" minLength={8} v={f.password} set={s("password")} />
      <Field label="Confirm password" type="password" v={f.confirm_password} set={s("confirm_password")} />
    </Form>
  );
}

export function Forgot() {
  const [email, setEmail] = useState("");
  return (
    <Form title="Reset your password" button="Send reset link" footer={<Link to="/">Back to login</Link>}
      onSubmit={async () => (await api("/auth/forgot-password", { method: "POST", body: { email } })).detail}>
      <Field label="Registered email" type="email" v={email} set={setEmail} />
    </Form>
  );
}

export function Reset() {
  const [q] = useSearchParams(); const [p, setP] = useState(""); const [c, setC] = useState("");
  return (
    <Form title="Choose a new password" button="Save new password" footer={<Link to="/">Back to login</Link>}
      onSubmit={async () => {
        if (p !== c) throw new Error("Passwords do not match");
        return (await api("/auth/reset-password", { method: "POST", body: { token: q.get("token") || "", new_password: p } })).detail + " You can log in now.";
      }}>
      <Field label="New password (8+ characters)" type="password" minLength={8} v={p} set={setP} />
      <Field label="Confirm new password" type="password" v={c} set={setC} />
    </Form>
  );
}
