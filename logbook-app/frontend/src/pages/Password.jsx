import { api } from "../api";
import { Field, FormCard } from "../ui";

export default function Password() {
  return (
    <FormCard title="Change Password" button="Save password" resetOnSuccess
      onSubmit={async (v) => { await api("/auth/change-password", { method: "POST", body: { old_password: v.old_password, new_password: v.new_password } }); return "Password changed."; }}>
      <Field name="old_password" label="Current password" type="password" />
      <Field name="new_password" label="New password (8+ characters)" type="password" minLength={8} />
      <Field name="confirm" label="Confirm new password" type="password" matches="new_password" />
    </FormCard>
  );
}
