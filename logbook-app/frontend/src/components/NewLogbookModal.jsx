import { useEffect, useState } from "react";
import { Alert, Form, Modal, Select } from "antd";
import { api } from "../api";
import { ErrorAlert, Field } from "../ui";

/** Template and logbook name, in a dialog. onCreated(id) is called with the new logbook; the caller decides where to go. */
export default function NewLogbookModal({ onCreated, onClose }) {
  const [form] = Form.useForm(); const [templates, setTemplates] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { api("/templates").then(setTemplates).catch((e) => { setTemplates([]); setErr(e.message); }); }, []);
  const submit = async (v) => {
    setErr(""); setBusy(true);
    try { const d = await api("/logbooks", { method: "POST", body: { template_id: Number(v.template_id), title: v.title } }); onCreated(d.id); }
    catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <Modal open title="Excel Entry" onCancel={onClose} onOk={() => form.submit()} okText="Create logbook" confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={submit} requiredMark={false}>
        <Form.Item name="template_id" label="Template" rules={[{ required: true, message: "Choose a template" }]}>
          <Select size="large" loading={!templates} placeholder="Choose a template" options={(templates || []).map((t) => ({ value: t.id, label: t.name }))} />
        </Form.Item>
        {templates?.length === 0 && !err && <Alert type="info" showIcon className="mb-4" message="No templates are available for your team yet. Ask your team head to create one." />}
        <Field name="title" label="Logbook title" maxLength={150} />
        <ErrorAlert error={err} />
      </Form>
    </Modal>
  );
}
