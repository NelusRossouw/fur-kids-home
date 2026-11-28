// Supabase Edge Function: the owner's payment page (/pay/?t=...) backend.
//
// Public: called by the website without a login, so deploy it with JWT
// verification off:  supabase functions deploy pay --no-verify-jwt
// The long random code in the link (pay_token) is what identifies the
// booking. Only a first name, the service, dates, area and amount are ever
// returned. Never the address, phone, email or pet details.
//
// POST { action: "info", t }  -> what the page shows
// POST { action: "card", t }  -> { url } to Yoco's hosted checkout
//
// Card payments need YOCO_SECRET_KEY. The EFT box needs EFT_BANK,
// EFT_ACCOUNT_NAME, EFT_ACCOUNT_NUMBER (EFT_BRANCH_CODE and EFT_ACCOUNT_TYPE
// are optional). Until they're set, the page says to contact us instead.
import {
  amountOf, bookingLabels, eftDetails, env, isPaid, json, cors, loadBooking, payable, payLink, serviceClient,
} from "../_shared/common.ts";
import { createCheckout, yocoKey, yocoMode } from "../_shared/yoco.ts";

const REUSE_MINUTES = 30; // reuse a pending checkout this recent for the same amount

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const { action, t } = await req.json().catch(() => ({}));
  if (typeof t !== "string" || !/^[a-f0-9]{32}$/.test(t)) return json({ error: "This payment link isn't valid." }, 404);

  const db = serviceClient();
  const b = await loadBooking(db, "pay_token", t);
  if (!b || ["spam"].includes(b.status)) return json({ error: "This payment link isn't valid." }, 404);

  const amount = amountOf(b);
  const paid = isPaid(b);

  if (action === "info") {
    const labels = await bookingLabels(db, b);
    return json({
      first_name: b.full_name.trim().split(/\s+/)[0],
      service: labels.service,
      area: labels.area,
      start_date: b.start_date,
      end_date: b.end_date,
      amount,
      reference: b.payment_reference,
      invoice_number: b.zoho_invoice_number,
      paid,
      cancelled: b.status === "cancelled",
      card: !!yocoKey() && !paid && payable(b),
      test_mode: yocoMode() === "test",
      eft: !paid && payable(b) ? eftDetails() : null,
      contact_email: env("CONTACT_EMAIL") || "bookings@furkidshome.co.za",
    });
  }

  if (action === "card") {
    if (paid) return json({ error: "This booking is already paid. Thank you!" }, 409);
    if (!payable(b) || amount == null) return json({ error: "This booking isn't ready for payment yet. We'll send you a link once it's confirmed." }, 409);
    if (!yocoKey()) return json({ error: "Card payments aren't available yet. Please pay by EFT or contact us." }, 503);

    // Reuse a recent unpaid checkout for the same amount, so pressing the
    // button twice doesn't make a pile of checkouts.
    const since = new Date(Date.now() - REUSE_MINUTES * 60_000).toISOString();
    const { data: recent } = await db.from("payments")
      .select("id, amount, checkout_url").eq("booking_request_id", b.id).eq("provider", "yoco").eq("status", "pending")
      .eq("yoco_mode", yocoMode()).gte("created_at", since).order("created_at", { ascending: false }).limit(1);
    const reuse = recent?.[0];
    if (reuse && Number(reuse.amount) === amount && reuse.checkout_url) return json({ url: reuse.checkout_url });

    const back = payLink(b.pay_token);
    const paymentId = crypto.randomUUID();
    const checkout = await createCheckout({
      amountRand: amount,
      successUrl: `${back}&r=success`,
      cancelUrl: `${back}&r=cancelled`,
      failureUrl: `${back}&r=failed`,
      metadata: { booking_request_id: b.id, payment_reference: b.payment_reference, payment_id: paymentId },
      idempotencyKey: paymentId,
    }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    if ("error" in checkout) {
      console.error("Yoco checkout failed", checkout.error);
      return json({ error: "We couldn't start the card payment. Please try again in a minute, or pay by EFT." }, 502);
    }

    const { error } = await db.from("payments").insert({
      id: paymentId,
      booking_request_id: b.id,
      method: "card",
      provider: "yoco",
      status: "pending",
      amount,
      yoco_checkout_id: checkout.id,
      yoco_mode: yocoMode(),
      checkout_url: checkout.redirectUrl,
    });
    if (error) {
      console.error("Saving checkout failed", error.message);
      return json({ error: "We couldn't start the card payment. Please try again." }, 500);
    }
    return json({ url: checkout.redirectUrl });
  }

  return json({ error: "Unknown action" }, 400);
});
