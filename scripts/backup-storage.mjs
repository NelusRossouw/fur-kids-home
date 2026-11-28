// Downloads every file from every Supabase Storage bucket into a folder.
// Used by the nightly backup workflow. Needs SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY in the environment. Prints counts only, never
// file names, so nothing personal ends up in the (public) Actions log.
//
//   node scripts/backup-storage.mjs <out-dir>
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const out = process.argv[2] || "backup/storage";
if (!base || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(1); }

const headers = { apikey: key, Authorization: `Bearer ${key}` };

async function call(path, opts = {}) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(base + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
    if (r.ok) return r;
    if (attempt >= 4 || r.status < 500) throw new Error(`${opts.method || "GET"} ${path.split("/").slice(0, 4).join("/")} failed: ${r.status}`);
    await new Promise((res) => setTimeout(res, 1000 * attempt));
  }
}

// Lists a folder; entries with an id are files, entries without are sub-folders.
async function list(bucket, prefix) {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await call(`/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } })
    });
    const page = await r.json();
    for (const e of page) {
      const p = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.id) files.push(p); else files.push(...(await list(bucket, p)));
    }
    if (page.length < 1000) return files;
  }
}

const buckets = await (await call("/storage/v1/bucket")).json();
let total = 0, bytes = 0;
for (const b of buckets) {
  const files = await list(b.id, "");
  for (const f of files) {
    const r = await call(`/storage/v1/object/${encodeURIComponent(b.id)}/${f.split("/").map(encodeURIComponent).join("/")}`);
    const buf = Buffer.from(await r.arrayBuffer());
    const dest = join(out, b.id, ...f.split("/").filter((s) => s && s !== ".." && s !== "."));
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, buf, { mode: 0o600 });
    bytes += buf.length;
  }
  total += files.length;
  console.log(`${b.id}: ${files.length} files`);
}
await writeFile(join(out, "buckets.json"), JSON.stringify(buckets.map((b) => ({ id: b.id, public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types })), null, 2));
console.log(`Storage: ${total} files, ${(bytes / 1048576).toFixed(1)} MB`);
