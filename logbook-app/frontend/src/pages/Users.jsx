import { useEffect, useState } from "react";
import { Button, Card, Form, Input, Select, Space, Switch, Table } from "antd";
import { api } from "../api";
import { ErrorAlert, useConfirm } from "../ui";

const ROLES = [{ value: "member", label: "Team member" }, { value: "lead", label: "Team head" }, { value: "admin", label: "Admin" }];

export default function Users() {
  const [users, setUsers] = useState([]); const [teams, setTeams] = useState([]); const [err, setErr] = useState(""); const [team, setTeam] = useState("");
  const [form] = Form.useForm(); const confirm = useConfirm();
  const load = () => Promise.all([api("/users"), api("/teams")]).then(([u, t]) => { setUsers(u); setTeams(t); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const act = async (fn) => { setErr(""); try { await fn(); await load(); } catch (x) { setErr(x.message); } };
  const patch = (u, body) => act(() => api(`/users/${u.id}`, { method: "PATCH", body }));
  const teamOpts = [{ value: 0, label: "No team" }, ...teams.map((t) => ({ value: t.id, label: t.name }))];

  const columns = [
    { title: "Name", dataIndex: "full_name" }, { title: "Username", dataIndex: "username" }, { title: "Email", dataIndex: "email" },
    { title: "Role", render: (_, u) => <Select value={u.role} options={ROLES} onChange={(role) => patch(u, { role })} className="w-36" /> },
    { title: "Team", render: (_, u) => <Select value={u.team_id ?? 0} options={teamOpts} onChange={(v) => patch(u, { team_id: v || null })} className="w-40" /> },
    { title: "Active", render: (_, u) => <Switch checked={u.is_active} aria-label="Active" onChange={async (on) => { if (on || await confirm(`Deactivate ${u.full_name}?`)) patch(u, { is_active: on }); }} /> },
  ];
  return (
    <>
      <h1>Manage Users</h1>
      <ErrorAlert error={err} />
      <Card title="Create team" className="mb-5">
        <Space.Compact className="w-full max-w-lg">
          <Input size="large" placeholder="Team name" value={team} onChange={(e) => setTeam(e.target.value)} onPressEnter={() => team.trim() && act(async () => { await api("/teams", { method: "POST", body: { name: team } }); setTeam(""); })} />
          <Button size="large" type="primary" disabled={!team.trim()} onClick={() => act(async () => { await api("/teams", { method: "POST", body: { name: team } }); setTeam(""); })}>Create team</Button>
        </Space.Compact>
      </Card>
      <Card title="Create user" className="mb-5">
        <Form form={form} layout="vertical" initialValues={{ role: "member", team_id: 0 }} requiredMark={false}
          onFinish={(v) => act(async () => { await api("/users", { method: "POST", body: { ...v, team_id: v.team_id || null } }); form.resetFields(); })}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-4">
            <Form.Item name="email" label="Email" rules={[{ required: true, type: "email" }]}><Input /></Form.Item>
            <Form.Item name="username" label="Username" rules={[{ required: true, min: 3 }]}><Input /></Form.Item>
            <Form.Item name="full_name" label="Full name" rules={[{ required: true }]}><Input /></Form.Item>
            <Form.Item name="password" label="Temporary password (8+)" rules={[{ required: true, min: 8 }]}><Input.Password /></Form.Item>
            <Form.Item name="role" label="Role"><Select options={ROLES} /></Form.Item>
            <Form.Item name="team_id" label="Team"><Select options={teamOpts} /></Form.Item>
          </div>
          <Button type="primary" htmlType="submit">Create user</Button>
        </Form>
      </Card>
      <div className="panel !p-0 overflow-hidden"><Table rowKey="id" columns={columns} dataSource={users} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: true }} /></div>
    </>
  );
}
