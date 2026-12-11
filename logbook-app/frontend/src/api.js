export const getToken = () => localStorage.getItem("token");

export async function api(path, { method = "GET", body, form, urlencoded } = {}) {
  const headers = {};
  if (getToken()) headers.Authorization = `Bearer ${getToken()}`;
  let payload;
  if (form) payload = form;
  else if (urlencoded) { headers["Content-Type"] = "application/x-www-form-urlencoded"; payload = new URLSearchParams(urlencoded); }
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch("/api" + path, { method, headers, body: payload });
  if (res.status === 401 && getToken()) { localStorage.removeItem("token"); location.href = "/"; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => x.msg.replace("Value error, ", "")).join(". ") : "Something went wrong");
  }
  return data;
}

export async function download(file) {
  const res = await fetch(`/api/files/${file.id}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error("Download failed");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob()); a.download = file.filename; a.click();
  URL.revokeObjectURL(a.href);
}

export async function downloadPost(path, body, filename) {
  const res = await fetch("/api" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Export failed");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob()); a.download = filename; a.click();
  URL.revokeObjectURL(a.href);
}
