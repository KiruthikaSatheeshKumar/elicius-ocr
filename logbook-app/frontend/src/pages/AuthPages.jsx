import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Field, FormCard } from "../ui";

export function Login({ onAuth }) {
  return (
    <FormCard title="Log in" button="Login" onSubmit={async (v) => onAuth(await api("/auth/login", { method: "POST", urlencoded: { username: v.username, password: v.password } }))}
      footer={<><Link to="/forgot">Forgot password?</Link><Link to="/signup">Sign up</Link></>}>
      <Field name="username" label="Username" autoComplete="username" />
      <Field name="password" label="Password" type="password" autoComplete="current-password" />
    </FormCard>
  );
}

export function Signup({ onAuth }) {
  return (
    <FormCard title="Create your account" button="Sign up" footer={<Link to="/">Back to login</Link>}
      onSubmit={async ({ confirm_password, ...v }) => onAuth(await api("/auth/signup", { method: "POST", body: { ...v, confirm_password } }))}>
      <Field name="email" label="Email" type="email" />
      <Field name="username" label="Username" minLength={3} />
      <Field name="full_name" label="Full name" />
      <Field name="password" label="Password (8+ characters)" type="password" minLength={8} />
      <Field name="confirm_password" label="Confirm password" type="password" matches="password" />
    </FormCard>
  );
}

export function Forgot() {
  return (
    <FormCard title="Reset your password" button="Send reset link" footer={<Link to="/">Back to login</Link>}
      onSubmit={async ({ email }) => (await api("/auth/forgot-password", { method: "POST", body: { email } })).detail}>
      <Field name="email" label="Registered email" type="email" />
    </FormCard>
  );
}

export function Reset() {
  const [q] = useSearchParams();
  return (
    <FormCard title="Choose a new password" button="Save new password" footer={<Link to="/">Back to login</Link>}
      onSubmit={async ({ password }) => (await api("/auth/reset-password", { method: "POST", body: { token: q.get("token") || "", new_password: password } })).detail + " You can log in now."}>
      <Field name="password" label="New password (8+ characters)" type="password" minLength={8} />
      <Field name="confirm" label="Confirm new password" type="password" matches="password" />
    </FormCard>
  );
}
