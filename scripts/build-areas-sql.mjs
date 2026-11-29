// Prints the SQL that loads public/js/areas-data.js into the provinces,
// towns and suburbs tables. Safe to run again: existing rows are updated.
//   node scripts/build-areas-sql.mjs > areas-seed.sql
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../public/js/areas-data.js", import.meta.url), "utf8");
const ctx = { window: {} };
vm.runInNewContext(src, ctx);
const A = ctx.window.FKH_AREAS;
const q = (s) => (s == null ? "null" : "'" + String(s).replace(/'/g, "''") + "'");

const seen = new Set();
for (const s of [...A.towns.map((t) => "t:" + t.slug), ...A.suburbs.map((s) => "s:" + s.slug)]) {
  if (seen.has(s)) throw new Error("Duplicate slug " + s);
  seen.add(s);
}
const towns = new Map(A.towns.map((t) => [t.slug, t]));
for (const s of A.suburbs) if (!towns.has(s.town)) throw new Error("Unknown town " + s.town + " for " + s.slug);

const out = [];
out.push("insert into public.provinces (code, name, active, sort_order) values");
out.push(A.provinces.map((p, i) => `  (${q(p.code)}, ${q(p.name)}, ${p.active ? "true" : "false"}, ${i + 1})`).join(",\n"));
out.push("on conflict (code) do update set name = excluded.name;");
out.push("");
out.push("insert into public.towns (slug, name, province_code, district) values");
out.push(A.towns.map((t) => `  (${q(t.slug)}, ${q(t.name)}, ${q(t.province)}, ${q(t.district)})`).join(",\n"));
out.push("on conflict (slug) do update set name = excluded.name, province_code = excluded.province_code, district = excluded.district;");
out.push("");
out.push("insert into public.suburbs (slug, name, city, town_slug, phase) values");
out.push(A.suburbs.map((s) => `  (${q(s.slug)}, ${q(s.name)}, ${q(towns.get(s.town).name.replace(/\s*\(.*\)$/, ""))}, ${q(s.town)}, 1)`).join(",\n"));
out.push("on conflict (slug) do update set name = excluded.name, city = excluded.city, town_slug = excluded.town_slug;");
process.stdout.write(out.join("\n") + "\n");
