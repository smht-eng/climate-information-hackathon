// Minimal Supabase REST + Storage client for the sync job (Node). Uses the
// secret key from the SUPABASE_SECRET_KEY env var, which bypasses row-level
// security, so it must only ever run in GitHub Actions or locally.

export function supabaseClient({ url, key, fetchImpl = fetch }) {
  if (!url || !key) throw new Error("Supabase URL and key are required");
  const base = url.replace(/\/$/, "");
  const headers = (extra = {}) => ({ apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}), ...extra });

  async function req(path, { method = "GET", body, headers: h = {}, raw = false } = {}) {
    const res = await fetchImpl(`${base}${path}`, { method, headers: headers(h), body, signal: AbortSignal.timeout(120000) });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const err = new Error(`Supabase ${method} ${path.split("?")[0]} -> ${res.status} ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    if (raw) return Buffer.from(await res.arrayBuffer());
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    select: (table, query = "select=*") => req(`/rest/v1/${table}?${query}`),
    update: (table, filter, patch) =>
      req(`/rest/v1/${table}?${filter}`, { method: "PATCH", body: JSON.stringify(patch), headers: { "Content-Type": "application/json", Prefer: "return=minimal" } }),
    download: (bucket, path) => req(`/storage/v1/object/${bucket}/${path}`, { raw: true }),
    upload: (bucket, path, bytes, contentType) =>
      req(`/storage/v1/object/${bucket}/${path}`, { method: "POST", body: bytes, headers: { "Content-Type": contentType, "x-upsert": "true" } }),
    remove: (bucket, paths) =>
      req(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: paths }), headers: { "Content-Type": "application/json" } }),
    publicUrl: (bucket, path) => `${base}/storage/v1/object/public/${bucket}/${path}`,
  };
}
