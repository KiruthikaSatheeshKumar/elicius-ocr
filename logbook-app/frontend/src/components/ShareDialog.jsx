import { useEffect, useState } from "react";
import { Alert, Button, Modal, Popconfirm, Select, Skeleton, Space } from "antd";
import { api } from "../api";

const PERMS = [["viewer", "Viewer - can view"], ["contributor", "Contributor - can add rows"], ["editor", "Editor - can edit and delete rows"]].map(([value, label]) => ({ value, label }));

export default function ShareDialog({ logbook, user, onClose }) {
  const [people, setPeople] = useState([]); const [shares, setShares] = useState(null);
  const [pick, setPick] = useState(null); const [perm, setPerm] = useState("viewer"); const [err, setErr] = useState("");
  useEffect(() => {
    Promise.all([api("/directory"), api(`/logbooks/${logbook.id}/shares`)]).then(([p, s]) => { setPeople(p); setShares(s); }).catch((e) => setErr(e.message));
  }, [logbook.id]);

  const name = (id) => people.find((p) => p.id === id)?.full_name ?? `User ${id}`;
  const save = async (list) => {
    try { await api(`/logbooks/${logbook.id}/shares`, { method: "PUT", body: { shares: list } }); onClose(true); } catch (e) { setErr(e.message); }
  };
  const update = (i, patch) => setShares(shares.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const hasTeam = shares?.some((s) => s.team);
  const options = shares ? [
    ...people.filter((p) => !shares.some((s) => s.user_id === p.id)).map((p) => ({ value: p.id, label: `${p.full_name} (${p.role.replace("_", " ")})` })),
    ...(user.team_id && !hasTeam ? [{ value: "team", label: "Entire team" }] : []),
  ] : [];

  return (
    <Modal open title={`Share "${logbook.title}"`} onCancel={() => onClose(false)} width={600}
      footer={<Space>
        <Button onClick={() => onClose(false)}>Cancel</Button>
        <Popconfirm title="Stop sharing with everyone?" disabled={!shares?.length} onConfirm={() => save([])}><Button danger disabled={!shares?.length}>Stop sharing</Button></Popconfirm>
        <Button type="primary" disabled={!shares} onClick={() => save(shares)}>Save sharing</Button>
      </Space>}>
      <p>This logbook is private until you add people. Only you can change sharing.</p>
      {!shares ? <Skeleton active /> : (
        <Space direction="vertical" className="w-full">
          {shares.map((s, i) => (
            <div className="flex gap-2 items-center" key={i}>
              <strong className="flex-1">{s.team ? "Entire team" : name(s.user_id)}</strong>
              <Select value={s.permission} options={PERMS} onChange={(v) => update(i, { permission: v })} className="w-56" />
              <Button danger size="small" onClick={() => setShares(shares.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <div className="flex gap-2">
            <Select className="flex-1" showSearch optionFilterProp="label" placeholder="Add a person…" value={pick} onChange={setPick} options={options} />
            <Select value={perm} options={PERMS} onChange={setPerm} className="w-56" />
            <Button disabled={pick == null} onClick={() => { setShares([...shares, pick === "team" ? { team: true, permission: perm } : { user_id: Number(pick), permission: perm }]); setPick(null); }}>Add</Button>
          </div>
        </Space>
      )}
      {err && <Alert type="error" showIcon message={err} className="mt-3" />}
    </Modal>
  );
}
