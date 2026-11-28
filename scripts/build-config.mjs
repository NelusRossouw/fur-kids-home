// Writes public/js/config.js from environment variables at deploy time,
// so the Supabase keys live in the hosting settings and never in git.
//
//   SUPABASE_URL       e.g. https://abcd1234.supabase.co
//   SUPABASE_ANON_KEY  the project's publishable (anon) key. Never the service_role / secret key.
//   GEOAPIFY_KEY       optional: Geoapify API key for the address lookup on the booking form.
//                      Restrict it to your website's domains in the Geoapify dashboard.
//
// Run: node scripts/build-config.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const url = (process.env.SUPABASE_URL || "").trim();
const key = (process.env.SUPABASE_ANON_KEY || "").trim();
const geoapifyKey = (process.env.GEOAPIFY_KEY || "").trim();

if (/service_role|^sb_secret_/.test(key)) {
  console.error("SUPABASE_ANON_KEY looks like a secret/service key. Use the publishable (anon) key instead.");
  process.exit(1);
}

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "js", "config.js");
const config = url && key ? { supabaseUrl: url, supabaseAnonKey: key } : {};
if (geoapifyKey) config.geoapifyKey = geoapifyKey;
writeFileSync(out, `/* Generated at deploy time by scripts/build-config.mjs. Do not commit. */\nwindow.FKH_CONFIG = ${JSON.stringify(config, null, 2)};\n`);

// A label for this deploy, read by js/pwa.js to tell open apps a new version is live.
// Cloudflare Pages sets CF_PAGES_COMMIT_SHA; anywhere else the build time is used.
const sha = (process.env.CF_PAGES_COMMIT_SHA || process.env.COMMIT_REF || "").trim();
const built = new Date().toISOString();
writeFileSync(join(dirname(out), "..", "version.json"),
  JSON.stringify({ version: sha ? sha.slice(0, 7) : built, built }) + "\n");

console.log(url && key
  ? `Wrote ${out} for ${url}`
  : `Wrote empty ${out}: SUPABASE_URL / SUPABASE_ANON_KEY not set, forms will fall back to WhatsApp/email.`);
