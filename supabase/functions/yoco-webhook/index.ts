// Supabase Edge Function: receives Yoco payment notifications.
//
// Yoco calls this, not a person, so deploy it with JWT verification off:
//   supabase functions deploy yoco-webhook --no-verify-jwt
// Every request must carry a valid Yoco signature made with the webhook
// secret (saved by "Connect Yoco" in the admin), and be under 3 minutes old.
//
// On payment.succeeded: the payment and booking are marked paid, and the
// Zoho invoice (when Zoho is connected) gets the payment recorded.
import { getSetting, json, loadBooking, serviceClient, env, today, bookingLabels, amountOf } from "../_shared/common.ts";
import { verifySignature } from "../_shared/yoco.ts";
import { noteInvoiceError, recordZohoPayment, syncInvoice, zohoConnected } from "../_shared/zoho.ts";

type YocoEvent = {
  id?: string;
  type?: string;
  createdDate?: string;
  payload?: {
    id?: string;
    amount?: number;
    currency?: string;
    status?: string;
    mode?: string;
    createdDate?: string;
    metadata?: Record<string, string>;
  };
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const raw = await req.text();
  const db = serviceClient();

  const secrets: string[] = [];
  for (const k of ["yoco_webhook_live", "yoco_webhook_test"]) {
    const s = await getSetting<{ secret?: string }>(db, k);
    if (s?.secret) secrets.push(s.secret);
  }
  if (env("YOCO_WEBHOOK_SECRET")) secrets.push(env("YOCO_WEBHOOK_SECRET"));

  const hookId = req.headers.get("webhook-id");
  const ok = await verifySignature(secrets, {
    id: hookId,
    timestamp: req.headers.get("webhook-timestamp"),
    signature: req.headers.get("webhook-signature"),
  }, raw);
  if (!ok) return json({ error: "Bad signature" }, 401);

  let ev: YocoEvent;
  try { ev = JSON.parse(raw); } catch { return json({ error: "Bad JSON" }, 400); }

  // Remember every event once. Yoco retries, so repeats are expected.
  const { data: seen } = await db.from("webhook_events").select("processed_at").eq("id", hookId!).maybeSingle();
  if (seen?.processed_at) return json({ ok: true, duplicate: true });
  if (!seen) {
    const { error } = await db.from("webhook_events").insert({ id: hookId, provider: "yoco", type: ev.type, payload: ev });
    if (error && !/duplicate/i.test(error.message)) return json({ error: "Could not save event" }, 500);
  }
  const done = (patch: { error?: string } = {}) =>
    db.from("webhook_events").update({ processed_at: new Date().toISOString(), error: patch.error ?? null }).eq("id", hookId!);

  if (ev.type !== "payment.succeeded") { await done(); return json({ ok: true, ignored: ev.type }); }

  const p = ev.payload || {};
  const checkoutId = p.metadata?.checkoutId;
  if (!checkoutId) { await done({ error: "No checkoutId in event" }); return json({ ok: true }); }

  const { data: pay } = await db.from("payments").select("*").eq("yoco_checkout_id", checkoutId).maybeSingle();
  if (!pay) { await done({ error: `Unknown checkout ${checkoutId}` }); return json({ ok: true }); }

  const expectedCents = Math.round(Number(pay.amount) * 100);
  if (p.amount !== expectedCents || (p.currency && p.currency !== "ZAR")) {
    const msg = `Amount mismatch: paid ${p.amount} ${p.currency}, expected ${expectedCents} ZAR`;
    await db.from("payments").update({ notes: msg }).eq("id", pay.id);
    await done({ error: msg });
    return json({ ok: true });
  }

  const paidAt = p.createdDate || ev.createdDate || new Date().toISOString();
  const { error: rpcErr } = await db.rpc("record_booking_payment", {
    p_booking_id: pay.booking_request_id,
    p_method: "card",
    p_amount: Number(pay.amount),
    p_paid_at: paidAt,
    p_checkout_id: checkoutId,
    p_payment_id: p.id || null,
  });
  if (rpcErr) {
    // Leave it unprocessed so Yoco's retry tries again.
    await db.from("webhook_events").update({ error: rpcErr.message }).eq("id", hookId!);
    return json({ error: "Could not record payment" }, 500);
  }

  // Zoho: record the payment on the invoice (making one first if needed).
  if (await zohoConnected(db)) {
    const b = await loadBooking(db, "id", pay.booking_request_id);
    if (b) {
      try {
        if (!b.zoho_invoice_id) {
          const labels = await bookingLabels(db, b);
          const inv = await syncInvoice(db, b, labels, amountOf(b) ?? Number(pay.amount), { email: false });
          b.zoho_invoice_id = inv.invoice_id;
        }
        await recordZohoPayment(db, b, {
          amount: Number(pay.amount),
          date: paidAt.slice(0, 10) || today(),
          mode: "creditcard",
          reference: `Yoco ${p.id || checkoutId}`,
          paymentRowId: pay.id,
        });
      } catch (e) {
        console.error("Zoho update failed", e);
        await noteInvoiceError(db, b.id, e);
      }
    }
  }

  await done();
  return json({ ok: true });
});
