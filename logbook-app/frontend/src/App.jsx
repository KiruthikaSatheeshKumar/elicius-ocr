import { useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, getToken } from "./api";
import { Forgot, Login, Reset, Signup } from "./pages/AuthPages.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Insights from "./pages/Insights.jsx";
import Documents from "./pages/Documents.jsx";
import ExcelEntry from "./pages/ExcelEntry.jsx";
import Password from "./pages/Password.jsx";
import Scan from "./pages/Scan.jsx";
import Templates from "./pages/Templates.jsx";
import Users from "./pages/Users.jsx";

const MENUS = {
  admin: [["/users", "Manage Users"], ["/documents/all", "All Documents"], ["/documents/mine", "My Documents"], ["/insights", "Insights"], ["/password", "Change Password"]],
  lead: [["/documents/team", "All Team Documents"], ["/documents/mine", "My Documents"], ["/documents/shared", "Shared With Me"], ["/insights", "Insights"], ["/templates", "Templates"], ["/password", "Change Password"]],
  member: [["/documents/mine", "My Documents"], ["/documents/shared", "Shared With Me"], ["/insights", "Insights"], ["/templates", "Templates"], ["/password", "Change Password"]],
};

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken());
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  useEffect(() => {
    if (getToken()) api("/auth/me").then(setUser).catch(() => localStorage.removeItem("token")).finally(() => setReady(true));
  }, []);
  const auth = (r) => { localStorage.setItem("token", r.access_token); setUser(r.user); nav("/"); };
  const logout = () => { localStorage.removeItem("token"); setUser(null); setOpen(false); nav("/"); };
  if (!ready) return <p style={{ padding: 20 }}>Loading…</p>;

  if (!user) return (
    <Routes>
      <Route path="/signup" element={<Signup onAuth={auth} />} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/reset" element={<Reset />} />
      <Route path="*" element={<Login onAuth={auth} />} />
    </Routes>
  );
  return (
    <>
      <header className="bar">
        <Link className="brand" to="/">Logbook</Link>
        <div className="profile">
          <button aria-label="Profile menu" aria-expanded={open} onClick={() => setOpen(!open)}>{user.full_name[0].toUpperCase()}</button>
          {open && (
            <nav className="menu" onClick={() => setOpen(false)}>
              <div className="who"><strong>{user.full_name}</strong><br />{user.role.replace("_", " ")}</div>
              {MENUS[user.role].map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}
              <button onClick={logout}>Logout</button>
            </nav>
          )}
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/entry" element={<ExcelEntry user={user} />} />
          <Route path="/entry/:id" element={<ExcelEntry user={user} />} />
          <Route path="/scan" element={<Scan />} />
          <Route path="/insights" element={<Insights />} />
          <Route path="/documents/:scope" element={<Documents user={user} />} />
          <Route path="/templates" element={(user.role === "lead" || user.role === "member") ? <Templates /> : <Navigate to="/" />} />
          <Route path="/users" element={user.role === "admin" ? <Users /> : <Navigate to="/" />} />
          <Route path="/password" element={<Password />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </>
  );
}
