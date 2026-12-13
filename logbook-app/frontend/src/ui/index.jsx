// Reusable Ant Design based components shared across pages.
import { useState } from "react";
import { Alert, App as AntApp, Button, ColorPicker, ConfigProvider, Form, Input, Popconfirm, Spin, Tag } from "antd";

export const theme = {
  token: { colorPrimary: "#4f46e5", fontFamily: "Poppins, system-ui, sans-serif", borderRadius: 8, colorTextBase: "#1e293b" },
  components: { Button: { controlHeight: 40 }, Input: { controlHeight: 40 }, Select: { controlHeight: 40 } },
};

export const AppProvider = ({ children }) => <ConfigProvider theme={theme}><AntApp>{children}</AntApp></ConfigProvider>;

/** Card-style form: handles busy state, error and success messages. onSubmit(values) may return a success message. */
export function FormCard({ title, onSubmit, button, footer, children, resetOnSuccess = false }) {
  const [form] = Form.useForm();
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const finish = async (values) => {
    setErr(""); setMsg(""); setBusy(true);
    try { const m = await onSubmit(values); if (m) setMsg(m); if (resetOnSuccess) form.resetFields(); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <div className="panel narrow">
      <h1>{title}</h1>
      <Form form={form} layout="vertical" onFinish={finish} requiredMark={false}>
        {children}
        {err && <Alert type="error" showIcon message={err} className="mb-4" role="alert" />}
        {msg && <Alert type="success" showIcon message={msg} className="mb-4" />}
        <Button type="primary" htmlType="submit" loading={busy} block size="large">{button}</Button>
      </Form>
      {footer && <div className="flex justify-between mt-4 text-sm">{footer}</div>}
    </div>
  );
}

/** Text / email / password field with built-in required + min length rules. */
export function Field({ name, label, type = "text", minLength, matches, ...rest }) {
  const rules = [{ required: true, message: `${typeof label === "string" ? label : "This field"} is required` }];
  if (type === "email") rules.push({ type: "email", message: "Enter a valid email" });
  if (minLength) rules.push({ min: minLength, message: `At least ${minLength} characters` });
  if (matches) rules.push(({ getFieldValue }) => ({ validator: (_, v) => (!v || getFieldValue(matches) === v ? Promise.resolve() : Promise.reject(new Error("Passwords do not match"))) }));
  const Control = type === "password" ? Input.Password : Input;
  return <Form.Item name={name} label={label} rules={rules} dependencies={matches ? [matches] : undefined}><Control size="large" type={type === "password" ? undefined : type} {...rest} /></Form.Item>;
}

/** Button that asks for confirmation before running onConfirm. */
export const ConfirmButton = ({ title, onConfirm, children, ...btn }) => (
  <Popconfirm title={title} okText="Yes" cancelText="No" onConfirm={onConfirm} okButtonProps={{ danger: btn.danger }}>
    <Button {...btn}>{children}</Button>
  </Popconfirm>
);

const TAG_COLORS = { completed: "success", failed: "error", viewer: "default", contributor: "blue", editor: "purple", owner: "gold", shared: "cyan" };
export const StatusTag = ({ value }) => <Tag color={TAG_COLORS[value] || "default"} bordered={false}>{String(value).replace("_", " ")}</Tag>;

/** Standard states for pages. */
export const ErrorAlert = ({ error, className = "mb-4" }) => error ? <Alert type="error" showIcon message={error} className={className} role="alert" /> : null;
export const Loading = () => <div className="py-10 text-center"><Spin /></div>;

/** Colour input with a label; value and onChange use #rrggbb strings. */
export const ColorField = ({ label, value, onChange }) => (
  <span className="inline-flex items-center gap-2 text-sm">{label}<ColorPicker value={value} disabledAlpha onChange={(_, hex) => onChange(hex)} /></span>
);

/** Hooks replacing window.confirm / window.prompt with themed modals. Both return promises. */
export function useConfirm() {
  const { modal } = AntApp.useApp();
  return (title, danger = true) => new Promise((resolve) => modal.confirm({ title, okText: "Yes", cancelText: "No", okButtonProps: { danger }, onOk: () => resolve(true), onCancel: () => resolve(false) }));
}
export function useAskText() {
  const { modal } = AntApp.useApp();
  return (title, initial = "") => new Promise((resolve) => {
    let val = initial;
    modal.confirm({ title, icon: null, okText: "OK", content: <Input autoFocus defaultValue={initial} onChange={(e) => { val = e.target.value; }} />, onOk: () => resolve(val), onCancel: () => resolve(null) });
  });
}
