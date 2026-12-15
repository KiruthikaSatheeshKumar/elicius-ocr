import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Alert, Button, Input, Space, Table, Tooltip } from "antd";
import { EditOutlined } from "@ant-design/icons";
import { api, download } from "../api";
import ShareDialog from "../components/ShareDialog.jsx";
import { ConfirmButton, StatusTag } from "../ui";

const TITLES = { mine: "My Documents", shared: "Shared With Me", team: "All Team Documents", all: "All Documents" };

export default function Documents({ user }) {
  const { scope } = useParams();
  const [items, setItems] = useState(null); const [q, setQ] = useState(""); const [err, setErr] = useState(""); const [sharing, setSharing] = useState(null);
  const load = useCallback(() => api(`/logbooks?scope=${scope}&q=${encodeURIComponent(q)}`).then(setItems).catch((e) => setErr(e.message)), [scope, q]);
  useEffect(() => { setErr(""); setItems(null); load(); }, [load]);

  const remove = async (lb) => { try { await api(`/logbooks/${lb.id}`, { method: "DELETE" }); load(); } catch (x) { setErr(x.message); } };

  const columns = [
    { title: "Title", render: (_, lb) => <Space><Link to={`/entry/${lb.id}`}>{lb.title}</Link><StatusTag value={lb.source} /></Space> },
    { title: "Owner", dataIndex: "owner" },
    { title: "Updated", dataIndex: "updated_at", render: (d) => new Date(d + "Z").toLocaleDateString() },
    { title: "Access", render: (_, lb) => <Space size={4}><StatusTag value={lb.permission} />{lb.shared && lb.owner_id === user.id && <StatusTag value="shared" />}</Space> },
    { title: "Files", render: (_, lb) => lb.files.map((f) => <Button key={f.id} type="link" size="small" onClick={() => download(f).catch((e) => setErr(e.message))}>{f.kind === "original" ? "Original" : f.kind.toUpperCase()}</Button>) },
    { title: "", render: (_, lb) => (
      <Space>
        {lb.permission !== "viewer" && <Tooltip title="Edit"><Link to={`/entry/${lb.id}`}><Button size="small" icon={<EditOutlined />} aria-label={`Edit ${lb.title}`} /></Link></Tooltip>}
        {lb.owner_id === user.id && <>
          <Button size="small" onClick={() => setSharing(lb)}>Share</Button>
          <ConfirmButton size="small" danger title={`Delete "${lb.title}" and its files? This cannot be undone.`} onConfirm={() => remove(lb)}>Delete</ConfirmButton>
        </>}
      </Space>) },
  ];
  return (
    <>
      <h1>{TITLES[scope] || "Documents"}</h1>
      <Input.Search allowClear size="large" placeholder="Search by title" onSearch={setQ} className="mb-4" />
      {err && <Alert type="error" showIcon message={err} className="mb-4" />}
      <div className="panel !p-0 overflow-hidden">
        <Table rowKey="id" columns={columns} dataSource={items || []} loading={!items && !err} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: true }} locale={{ emptyText: "Nothing here yet." }} />
      </div>
      {sharing && <ShareDialog logbook={sharing} user={user} onClose={(changed) => { setSharing(null); changed && load(); }} />}
    </>
  );
}
