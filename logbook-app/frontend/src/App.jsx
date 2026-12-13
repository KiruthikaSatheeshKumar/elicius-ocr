import { useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { Avatar, Dropdown, Spin } from "antd";
import { LogoutOutlined } from "@ant-design/icons";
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
    const nav = useNavigate();
  useEffect(() => {
    if (getToken()) api("/auth/me").then(setUser).catch(() => localStorage.removeItem("token")).finally(() => setReady(true));
  }, []);
  const auth = (r) => { localStorage.setItem("token", r.access_token); setUser(r.user); nav("/"); };
  const logout = () => { localStorage.removeItem("token"); setUser(null); nav("/"); };
  if (!ready) return <div className="grid place-items-center h-screen"><Spin size="large" /></div>;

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
        <Link className="brand" to="/">
          <svg className="logo" viewBox="0 0 48 48" aria-hidden="true">
            <rect width="48" height="48" rx="12" fill="#fff" />
            <path d="M14 11h16a4 4 0 0 1 4 4v22H18a4 4 0 0 1-4-4V11z" fill="#4f46e5" />
            <path d="M14 33a4 4 0 0 1 4-4h16v8H18a4 4 0 0 1-4-4z" fill="#818cf8" />
            <path d="M20 17h9M20 22h9" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          <span>Logbook</span>
        </Link>
        <Dropdown trigger={["click"]} placement="bottomRight" menu={{ items: [
          { key: "who", disabled: true, label: <div className="text-ink"><strong>{user.full_name}</strong><br /><span className="text-xs">{user.role.replace("_", " ")}</span></div> },
          { type: "divider" },
          ...MENUS[user.role].map(([to, label]) => ({ key: to, label: <Link to={to}>{label}</Link> })),
          { type: "divider" },
          { key: "logout", danger: true, icon: <LogoutOutlined />, label: "Logout", onClick: logout },
        ] }}>
          <Avatar size={44} className="cursor-pointer !bg-white/20 !border !border-white/70" aria-label="Profile menu">{user.full_name[0].toUpperCase()}</Avatar>
        </Dropdown>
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
