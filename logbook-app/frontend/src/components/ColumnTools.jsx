import { useState } from "react";
import { Button, Input, Modal, Select } from "antd";
import { ApartmentOutlined, PlusOutlined } from "@ant-design/icons";
import { api } from "../api";
import * as M from "./sheetModel.js";
import { ErrorAlert } from "../ui";

const TYPES = [{ value: "text", label: "Text" }, { value: "dropdown", label: "Dropdown" }, { value: "checkbox", label: "Checkbox" }];

/** Owners and editors can grow a table in their own logbook: a brand-new column, or columns picked from the ones used elsewhere. Rows and the template are not touched. */
export default function ColumnTools({ lbId, table, onConfig, canColumns = true }) {
  const free = table.config.kind === "free";
  const [mode, setMode] = useState(null);   // "new" | "existing"
  const [form, setForm] = useState({ name: "", type: "text", options: [] });
  const [avail, setAvail] = useState(null); const [picked, setPicked] = useState([]);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const base = `/logbooks/${lbId}/tables/${table.id}`;

  const open = async (m) => {
    setErr(""); setForm({ name: "", type: "text", options: [] }); setPicked([]); setAvail(null); setMode(m);
    if (m === "existing") api(`${base}/available-columns`).then(setAvail).catch((e) => setErr(e.message));
  };
  const grow = async (free) => (await api(`${base}/sheet`, { method: "PUT", body: { free } })).config;
  const addRow = async () => {
    setErr("");
    try { const reg = M.freeOf(table.config); if (reg.rows >= 200) throw new Error("A sheet can have up to 200 rows"); onConfig(table.id, await grow(M.appendRow(reg))); }
    catch (x) { setErr(x.message); }
  };
  const submit = async () => {
    setErr(""); setBusy(true);
    try {
      const specs = mode === "new" ? [form] : picked.map((i) => avail[i]);
      if (!specs.length) throw new Error("Choose at least one column");
      let cfg = null;
      if (free) {   // a sheet grows on the right; the name becomes the header of the new column
        let reg = M.freeOf(table.config);
        const used = new Set(Object.values(reg.cells).map((c) => (c.t || "").trim().toLowerCase()));
        for (const s of specs) {
          if (!s.name?.trim()) throw new Error("Give the column a name");
          if (mode === "new" && used.has(s.name.trim().toLowerCase())) throw new Error(`This sheet already has "${s.name.trim()}"`);
          if (s.type === "dropdown" && !(s.options || []).length) throw new Error("A dropdown column needs at least one option");
          if (reg.cols >= 52) throw new Error("A sheet can have up to 52 columns");
          reg = M.appendCol(reg, { name: s.name.trim(), type: s.type, options: s.options || [] }); used.add(s.name.trim().toLowerCase());
        }
        cfg = await grow(reg);
      } else {
        for (const s of specs) cfg = (await api(`${base}/columns`, { method: "POST", body: { name: s.name, type: s.type, options: s.options || [], width: s.width || 160, duplicate: mode === "existing" } })).config;
      }
      onConfig(table.id, cfg); setMode(null);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };

  return (
    <>
      <div className="flex gap-2 my-3 flex-wrap">
        {free && <Button icon={<PlusOutlined />} onClick={addRow}>Add row</Button>}
        {canColumns && <Button icon={<PlusOutlined />} onClick={() => open("new")}>Add column</Button>}
        {canColumns && <Button icon={<ApartmentOutlined />} onClick={() => open("existing")}>Add existing column</Button>}
      </div>
      {!mode && err && <ErrorAlert error={err} />}
      <Modal open={!!mode} title={mode === "new" ? "Add a column" : "Add existing columns"} okText="Add" confirmLoading={busy} onOk={submit} onCancel={() => setMode(null)} destroyOnHidden>
        <p className="text-sm text-slate-500 mt-0">The column is added at the end of this {free ? "sheet, styled like your last fill-in column, with its name as the header" : "table"}. Existing entries stay as they are; the new column starts empty. The template is not changed.</p>
        {mode === "new" ? (
          <div className="flex flex-col gap-3">
            <Input aria-label="Column name" placeholder="Column name" maxLength={100} autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onPressEnter={submit} />
            <Select aria-label="Column type" value={form.type} options={TYPES} onChange={(type) => setForm({ ...form, type })} />
            {form.type === "dropdown" && <Select mode="tags" aria-label="Dropdown options" placeholder="Type an option and press Enter" tokenSeparators={[","]} open={false} value={form.options} onChange={(options) => setForm({ ...form, options })} />}
          </div>
        ) : avail && !avail.length ? (
          <p>The original template table has no columns to add.</p>
        ) : (
          <Select mode="multiple" className="w-full" aria-label="Available columns" placeholder={avail ? "Select columns to add" : "Loading…"} loading={!avail} value={picked} onChange={setPicked}
            optionFilterProp="label" options={(avail || []).map((a, i) => ({ value: i, label: `${a.name} (${a.type}) · from ${a.source}` }))} />
        )}
        <ErrorAlert error={err} />
      </Modal>
    </>
  );
}
