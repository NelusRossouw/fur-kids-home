// Supabase Edge Function: emails the admin and the owner when a sitter checks in.
//
// Called by the sitter portal right after a check-in, with the sitter's login.
// It does nothing (and says so) until email is set up. Secrets to set in
// Supabase > Edge Functions > Secrets:
//   RESEND_API_KEY  from resend.com (free tier), with furkidshome.co.za verified
//   NOTIFY_FROM     e.g. "Fur Kids Home Sitters <bookings@furkidshome.co.za>"
//   ADMIN_EMAIL     where your copy goes, e.g. bookings@furkidshome.co.za
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Deploy: supabase functions deploy notify-checkin
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Who is calling?
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await admin.auth.getUser(jwt);
  if (!who?.user) return json({ error: "Not signed in" }, 401);

  const { checkin_id } = await req.json().catch(() => ({}));
  if (!checkin_id) return json({ error: "checkin_id missing" }, 400);

  const { data: ci } = await admin.from("checkins").select("*").eq("id", checkin_id).maybeSingle();
  if (!ci) return json({ error: "Not found" }, 404);
  const { data: sitter } = await admin.from("sitter_applications")
    .select("id, full_name, user_id").eq("id", ci.sitter_application_id).maybeSingle();
  if (!sitter || sitter.user_id !== who.user.id) return json({ error: "Not your check-in" }, 403);
  if (ci.notified_at) return json({ sent: false, reason: "already sent" });

  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("NOTIFY_FROM");
  const adminEmail = Deno.env.get("ADMIN_EMAIL");
  if (!key || !from) return json({ sent: false, reason: "email not set up yet" });

  const { data: b } = await admin.from("booking_requests")
    .select("full_name, email, service_code, start_date, end_date, pets").eq("id", ci.booking_request_id).maybeSingle();
  if (!b) return json({ error: "Booking not found" }, 404);

  let photoUrl = "";
  if (ci.photo_path) {
    const { data } = await admin.storage.from("visit-photos").createSignedUrl(ci.photo_path, 60 * 60 * 24 * 7);
    photoUrl = data?.signedUrl || "";
  }
  const when = new Date(ci.created_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const sitterFirst = String(sitter.full_name).split(" ")[0];
  const ownerFirst = String(b.full_name).split(" ")[0];
  const petNames = (Array.isArray(b.pets) ? b.pets : []).map((p: { name?: string }) => p.name).filter(Boolean).join(" and ") || "your pets";
  const where = ci.distance_m == null ? "" : ci.distance_m <= 150 ? "at your home" : `${(ci.distance_m / 1000).toFixed(1)} km from your address`;

  const html = (hello: string) => `
    <div style="font-family:Arial,sans-serif;color:#1C2B36;max-width:560px">
      <p>${esc(hello)}</p>
      <p><strong>${esc(sitterFirst)}</strong> checked in with ${esc(petNames)} on ${esc(when)}${where ? ` (${esc(where)})` : ""}.</p>
      ${ci.note ? `<p style="background:#FBF1E4;padding:12px 14px;border-radius:10px">${esc(ci.note)}</p>` : ""}
      ${photoUrl ? `<p><img src="${esc(photoUrl)}" alt="Check-in photo" style="max-width:100%;border-radius:12px"></p><p style="font-size:12px;color:#4E5F6B">The photo link works for 7 days.</p>` : ""}
      <p>Fur Kids Home Sitters</p>
    </div>`;

  const send = (to: string, subject: string, body: string) =>
    fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject, html: body, reply_to: adminEmail || undefined }),
    }).then((r) => r.ok);

  const results = await Promise.all([
    b.email ? send(b.email, `${sitterFirst} checked in with ${petNames}`, html(`Hi ${ownerFirst},`)) : Promise.resolve(false),
    adminEmail ? send(adminEmail, `Check-in: ${sitterFirst} at ${b.full_name}`, html("New check-in:")) : Promise.resolve(false),
  ]);
  if (results.some(Boolean)) await admin.from("checkins").update({ notified_at: new Date().toISOString() }).eq("id", ci.id);
  return json({ sent: results });
});
