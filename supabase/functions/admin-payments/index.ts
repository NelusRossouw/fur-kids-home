// Supabase Edge Function: payment and invoice actions for the admin portal.
//
// Admins only: the caller's login must have role 'admin' in profiles.
// Deploy normally:  supabase functions deploy admin-payments
//
// POST { action: "status" }
// POST { action: "connect_yoco" }                     registers the webhook, saves its secret
// POST { action: "connect_zoho", code, org_id? }     swaps a Self Client code for a refresh token
// POST { action: "send_link", booking_id, email }     makes/updates the Zoho invoice (emails it if email), returns the pay link
// POST { action: "mark_paid", booking_id, method, amount, paid_on, reference }   EFT or other manual payment
import {
  adminUserId, amountOf, bookingLabels, cors, eftDetails, env, getSetting, isPaid, json, loadBooking, payable,
  payLink, serviceClient, setSetting, today,
} from "../_shared/common.ts";
import { deleteWebhook, registerWebhook, yocoKey, yocoMode } from "../_shared/yoco.ts";
import {
  connectZoho, noteInvoiceError, recordZohoPayment, syncInvoice, ZOHO_SCOPES, zohoConfigured, zohoState,
} from "../_shared/zoho.ts";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const db = serviceClient();
  const uid = await adminUserId(db, req);
  if (!uid) return json({ error: "Admins only. Please sign in again." }, 401);

  const input = await req.json().catch(() => ({}));
  const action = input.action as string;

  try {
    if (action === "status") {
      const mode = yocoMode();
      const hook = mode ? await getSetting<{ id?: string }>(db, `yoco_webhook_${mode}`) : null;
      const z = await zohoState(db);
      return json({
        yoco: { key: !!yocoKey(), mode, webhook: !!hook?.id || !!env("YOCO_WEBHOOK_SECRET") },
        zoho: {
          configured: zohoConfigured(),
          connected: zohoConfigured() && !!(z.refresh_token && z.org_id),
          org_name: z.org_name || null,
          org_id: z.org_id || env("ZOHO_ORG_ID") || null,
          dc: env("ZOHO_DC") || "com",
          scopes: ZOHO_SCOPES,
          tax: !!env("ZOHO_TAX_ID"),
        },
        eft: !!eftDetails(),
        site_url: payLink("x").replace(/\/pay\/\?t=x$/, ""),
      });
    }

    if (action === "connect_yoco") {
      const mode = yocoMode();
      if (!mode) return json({ error: "Add YOCO_SECRET_KEY in Supabase > Edge Functions > Secrets first." }, 400);
      const key = `yoco_webhook_${mode}`;
      const old = await getSetting<{ id?: string }>(db, key);
      if (old?.id) await deleteWebhook(old.id);
      const url = `${env("SUPABASE_URL").replace(/\/+$/, "")}/functions/v1/yoco-webhook`;
      const hook = await registerWebhook(`fur-kids-${mode}`, url);
      await setSetting(db, key, { id: hook.id, secret: hook.secret, url, created_at: new Date().toISOString() });
      return json({ ok: true, mode, url });
    }

    if (action === "connect_zoho") {
      const code = String(input.code || "").trim();
      if (!/^[\w.-]{10,300}$/.test(code)) return json({ error: "Paste the code from the Zoho Self Client's Generate Code tab." }, 400);
      const orgId = String(input.org_id || "").replace(/\D/g, "");
      if (orgId && orgId.length > 20) return json({ error: "The organisation ID is the number in the Zoho Invoice web address." }, 400);
      const s = await connectZoho(db, code, orgId);
      return json({ ok: true, org_name: s.org_name });
    }

    if (action === "send_link" || action === "mark_paid") {
      const id = String(input.booking_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "booking_id missing" }, 400);
      const b = await loadBooking(db, "id", id);
      if (!b) return json({ error: "Booking not found" }, 404);
      const z = await zohoState(db);
      const zoho = zohoConfigured() && !!(z.refresh_token && z.org_id);

      if (action === "send_link") {
        const amount = amountOf(b);
        if (!payable(b) || amount == null) return json({ error: "Set the price quoted to the owner (R2 or more) and save it first." }, 400);
        if (isPaid(b)) return json({ error: "This booking is already paid." }, 409);
        if (["new", "contacted", "matched"].includes(b.status)) {
          await db.from("booking_requests").update({ status: "quoted" }).eq("id", b.id);
        }
        let invoice: Record<string, unknown> | null = null;
        let invoiceError: string | null = null;
        if (zoho) {
          try {
            const labels = await bookingLabels(db, b);
            invoice = await syncInvoice(db, b, labels, amount, { email: input.email !== false });
          } catch (e) {
            invoiceError = errMsg(e);
            await noteInvoiceError(db, b.id, e);
          }
        }
        return json({
          link: payLink(b.pay_token),
          reference: b.payment_reference,
          amount,
          card: !!yocoKey(),
          eft: !!eftDetails(),
          invoice,
          invoice_error: invoiceError,
          zoho,
        });
      }

      // mark_paid
      const method = input.method === "other" ? "other" : "eft";
      const amount = Number(input.amount ?? amountOf(b));
      if (!Number.isFinite(amount) || amount <= 0) return json({ error: "Enter the amount received." }, 400);
      const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(String(input.paid_on || "")) ? String(input.paid_on) : today();
      const reference = String(input.reference || "").trim().slice(0, 120) || b.payment_reference;
      const { data: pay, error } = await db.rpc("record_booking_payment", {
        p_booking_id: b.id,
        p_method: method,
        p_amount: amount,
        p_paid_at: `${paidOn}T12:00:00+02:00`,
        p_reference: reference,
        p_recorded_by: uid,
      });
      if (error) return json({ error: error.message }, 400);

      let invoiceError: string | null = null;
      if (zoho) {
        try {
          const fresh = (await loadBooking(db, "id", b.id))!;
          if (!fresh.zoho_invoice_id) {
            const labels = await bookingLabels(db, fresh);
            const inv = await syncInvoice(db, fresh, labels, amountOf(fresh) ?? amount, { email: false });
            fresh.zoho_invoice_id = inv.invoice_id;
          }
          await recordZohoPayment(db, fresh, {
            amount, date: paidOn, mode: method === "eft" ? "banktransfer" : "others", reference, paymentRowId: pay.id,
          });
        } catch (e) {
          invoiceError = errMsg(e);
          await noteInvoiceError(db, b.id, e);
        }
      }
      return json({ ok: true, payment: pay, invoice_error: invoiceError });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(action, e);
    return json({ error: errMsg(e) }, 500);
  }
});
