// Zoho Invoice API (v3) with OAuth refresh tokens.
// Docs: https://www.zoho.com/invoice/api/v3/
//
// Secrets: ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET (from a "Self Client" at
// api-console.zoho.com) and ZOHO_DC (com, eu, in, com.au, jp, ca or sa:
// the end of the address you see when signed in to Zoho). Optional:
// ZOHO_TAX_ID, only once VAT registered (prices are then treated as VAT
// inclusive); ZOHO_ORG_ID, the organisation to use when the login has several.
// The refresh token and organisation id are saved in the integration_settings
// table by "Connect Zoho" in the admin.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { type Booking, env, fmtDate, getSetting, payLink, setSetting } from "./common.ts";

const DCS: Record<string, { api: string; accounts: string }> = {
  "com": { api: "https://www.zohoapis.com", accounts: "https://accounts.zoho.com" },
  "eu": { api: "https://www.zohoapis.eu", accounts: "https://accounts.zoho.eu" },
  "in": { api: "https://www.zohoapis.in", accounts: "https://accounts.zoho.in" },
  "com.au": { api: "https://www.zohoapis.com.au", accounts: "https://accounts.zoho.com.au" },
  "jp": { api: "https://www.zohoapis.jp", accounts: "https://accounts.zoho.jp" },
  "ca": { api: "https://www.zohoapis.ca", accounts: "https://accounts.zohocloud.ca" },
  "sa": { api: "https://www.zohoapis.sa", accounts: "https://accounts.zoho.sa" },
};

export const ZOHO_SCOPES =
  "ZohoInvoice.contacts.ALL,ZohoInvoice.invoices.ALL,ZohoInvoice.customerpayments.ALL,ZohoInvoice.settings.READ";

type ZohoState = {
  refresh_token?: string;
  access_token?: string;
  expires_at?: number; // ms since epoch
  org_id?: string;
  org_name?: string;
  dc?: string;
};

function dc() {
  const key = (env("ZOHO_DC") || "com").toLowerCase().replace(/^\./, "");
  const d = DCS[key];
  if (!d) throw new Error(`ZOHO_DC "${key}" isn't recognised. Use one of: ${Object.keys(DCS).join(", ")}`);
  return { key, ...d };
}

export function zohoConfigured(): boolean {
  return !!(env("ZOHO_CLIENT_ID") && env("ZOHO_CLIENT_SECRET"));
}

export async function zohoState(db: SupabaseClient): Promise<ZohoState> {
  return (await getSetting<ZohoState>(db, "zoho")) || {};
}

export async function zohoConnected(db: SupabaseClient): Promise<boolean> {
  if (!zohoConfigured()) return false;
  const s = await zohoState(db);
  return !!(s.refresh_token && s.org_id);
}

async function tokenRequest(params: Record<string, string>) {
  const r = await fetch(`${dc().accounts}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("ZOHO_CLIENT_ID"), client_secret: env("ZOHO_CLIENT_SECRET"), ...params }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.error || !body.access_token) {
    throw new Error(`Zoho sign-in failed: ${body.error || r.statusText}. Check ZOHO_DC and the client id and secret.`);
  }
  return body as { access_token: string; refresh_token?: string; expires_in?: number };
}

type ZohoOrg = { organization_id: string; name: string; is_default_org?: boolean };

/** Zoho's own error text from an API answer, for messages the admin can act on. */
function zohoError(body: { message?: string; code?: number }, r: Response) {
  return body.message ? `${body.message}${body.code != null ? ` (Zoho code ${body.code})` : ""}` : `HTTP ${r.status}`;
}

/**
 * Picks the Fur Kids organisation. An organisation id typed in the admin (or the
 * ZOHO_ORG_ID secret) wins. Otherwise the list from Zoho: the only one, else the one
 * named Fur Kids. With several and no match, it asks for the id,
 * so invoices never land in another business.
 */
function chooseOrg(orgs: ZohoOrg[]): ZohoOrg {
  if (orgs.length === 1) return orgs[0];
  const named = orgs.filter((o) => /fur\s*kids/i.test(o.name || ""));
  if (named.length === 1) return named[0];
  throw new Error(
    `Zoho has ${orgs.length} organisations (${orgs.map((o) => `${o.name} ${o.organization_id}`).join(", ")}). ` +
      "Type the Fur Kids organisation ID in the box and connect again.",
  );
}

/** Swaps a Self Client code (valid 10 minutes, single use) for a refresh token, and finds the organisation. */
export async function connectZoho(db: SupabaseClient, code: string, orgIdIn = ""): Promise<ZohoState> {
  if (!zohoConfigured()) throw new Error("Add ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET in Supabase secrets first");
  const orgId = (orgIdIn || env("ZOHO_ORG_ID") || "").replace(/\D/g, "");
  const t = await tokenRequest({ grant_type: "authorization_code", code: code.trim() });
  if (!t.refresh_token) throw new Error("Zoho didn't return a refresh token. Generate a new code and try again.");
  const state: ZohoState = {
    refresh_token: t.refresh_token,
    access_token: t.access_token,
    expires_at: Date.now() + ((t.expires_in || 3600) - 120) * 1000,
    dc: dc().key,
  };
  const auth = { Authorization: `Zoho-oauthtoken ${t.access_token}` };
  // The organisation list needs the ZohoInvoice.settings.READ scope; without it we can
  // still connect when the organisation id is known.
  const r = await fetch(`${dc().api}/invoice/v3/organizations`, { headers: auth });
  const body = await r.json().catch(() => ({}));
  const orgs = (r.ok && Array.isArray(body.organizations) ? body.organizations : []) as ZohoOrg[];
  if (!r.ok || body.code) console.warn("Zoho organizations lookup:", r.status, JSON.stringify(body).slice(0, 300));

  let org: ZohoOrg | undefined;
  if (orgId) {
    org = orgs.find((o) => String(o.organization_id) === orgId);
    if (!org && orgs.length) {
      throw new Error(`Organisation ${orgId} isn't in this Zoho login. It has: ${orgs.map((o) => `${o.name} ${o.organization_id}`).join(", ")}.`);
    }
    if (!org) {
      // No list (scope missing): check the id works by reading one contact.
      const c = await fetch(`${dc().api}/invoice/v3/contacts?organization_id=${orgId}&per_page=1`, { headers: auth });
      const cb = await c.json().catch(() => ({}));
      if (!c.ok || cb.code) throw new Error(`Zoho refused organisation ${orgId}: ${zohoError(cb, c)}. Check the ID and ZOHO_DC.`);
      org = { organization_id: orgId, name: "Zoho Invoice organisation " + orgId };
    }
  } else if (orgs.length) {
    org = chooseOrg(orgs);
  } else {
    throw new Error(
      `Zoho didn't list your organisations (${zohoError(body, r)}). Type the organisation ID (the number in the ` +
        "Zoho Invoice web address, after /app/) in the box, generate a new code and connect again.",
    );
  }
  state.org_id = String(org.organization_id);
  state.org_name = org.name;
  await setSetting(db, "zoho", state);
  return state;
}

async function accessToken(db: SupabaseClient): Promise<{ token: string; org: string }> {
  const s = await zohoState(db);
  if (!s.refresh_token || !s.org_id) throw new Error("Zoho isn't connected yet");
  if (s.access_token && s.expires_at && s.expires_at > Date.now()) return { token: s.access_token, org: s.org_id };
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: s.refresh_token });
  const next = { ...s, access_token: t.access_token, expires_at: Date.now() + ((t.expires_in || 3600) - 120) * 1000 };
  await setSetting(db, "zoho", next);
  return { token: t.access_token, org: s.org_id };
}

async function zapi(db: SupabaseClient, method: string, path: string, body?: unknown, query: Record<string, string> = {}) {
  const { token, org } = await accessToken(db);
  const qs = new URLSearchParams({ organization_id: org, ...query });
  const r = await fetch(`${dc().api}/invoice/v3${path}?${qs}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || (out.code !== undefined && out.code !== 0)) {
    throw new Error(`Zoho ${r.status}: ${out.message || r.statusText}`);
  }
  return out;
}

function splitName(full: string) {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] || full, last: parts.slice(1).join(" ") };
}

async function ensureContact(db: SupabaseClient, b: Booking): Promise<string> {
  if (b.zoho_contact_id) return b.zoho_contact_id;
  const found = await zapi(db, "GET", "/contacts", undefined, { email: b.email });
  let id = (found.contacts || [])[0]?.contact_id as string | undefined;
  if (!id) {
    const { first, last } = splitName(b.full_name);
    const made = await zapi(db, "POST", "/contacts", {
      contact_name: b.full_name,
      contact_persons: [{ first_name: first, last_name: last, email: b.email, phone: b.phone, is_primary_contact: true }],
    });
    id = made.contact?.contact_id;
  }
  if (!id) throw new Error("Zoho didn't return a customer id");
  await db.from("booking_requests").update({ zoho_contact_id: String(id) }).eq("id", b.id);
  b.zoho_contact_id = String(id);
  return b.zoho_contact_id;
}

function invoiceBody(b: Booking, labels: { service: string; area: string }, amount: number, contactId: string) {
  const dates = b.start_date === b.end_date ? fmtDate(b.start_date) : `${fmtDate(b.start_date)} to ${fmtDate(b.end_date)}`;
  const petNames = (Array.isArray(b.pets) ? b.pets : []).map((p) => p.name).filter(Boolean).join(", ");
  const taxId = env("ZOHO_TAX_ID");
  const line: Record<string, unknown> = {
    name: labels.service,
    description: [dates, labels.area, petNames || `${b.pet_count} pet${b.pet_count === 1 ? "" : "s"}`].filter(Boolean).join(" · "),
    rate: amount,
    quantity: 1,
  };
  if (taxId) line.tax_id = taxId;
  return {
    customer_id: contactId,
    reference_number: b.payment_reference,
    line_items: [line],
    is_inclusive_tax: !!taxId,
    notes: `Pay online by card: ${payLink(b.pay_token)}\nOr pay by EFT using the reference ${b.payment_reference}.`,
    terms: "Payment confirms your booking. See furkidshome.co.za/terms.html for our terms and cancellation policy.",
  };
}

/**
 * Creates the customer and invoice in Zoho (or updates the invoice if the
 * price changed), and optionally emails it with the PDF attached.
 */
export async function syncInvoice(
  db: SupabaseClient,
  b: Booking,
  labels: { service: string; area: string },
  amount: number,
  opts: { email: boolean },
): Promise<{ invoice_id: string; invoice_number: string; emailed: boolean }> {
  const contactId = await ensureContact(db, b);
  const body = invoiceBody(b, labels, amount, contactId);
  let inv: { invoice_id: string; invoice_number: string; status?: string };
  if (b.zoho_invoice_id) {
    const cur = await zapi(db, "GET", `/invoices/${b.zoho_invoice_id}`);
    inv = cur.invoice;
    if (inv.status !== "paid" && inv.status !== "void") {
      inv = (await zapi(db, "PUT", `/invoices/${b.zoho_invoice_id}`, body)).invoice;
    }
  } else {
    inv = (await zapi(db, "POST", "/invoices", body)).invoice;
  }
  const patch: Record<string, unknown> = {
    zoho_invoice_id: String(inv.invoice_id),
    zoho_invoice_number: inv.invoice_number,
    invoice_status: inv.status === "paid" ? "paid" : b.invoice_status === "sent" ? "sent" : "draft",
    invoice_error: null,
  };
  let emailed = false;
  if (opts.email && inv.status !== "paid") {
    const first = splitName(b.full_name).first;
    await zapi(db, "POST", `/invoices/${inv.invoice_id}/email`, {
      to_mail_ids: [b.email],
      subject: `Your Fur Kids Home Sitters invoice ${inv.invoice_number}`,
      body:
        `<p>Hi ${escapeHtml(first)},</p>` +
        `<p>Thank you for booking with Fur Kids Home Sitters. Your invoice for ${escapeHtml(labels.service.toLowerCase())} ` +
        `is attached. The amount due is <b>R${amount.toFixed(2)}</b>.</p>` +
        `<p><a href="${payLink(b.pay_token)}">Pay securely online</a> by card, or pay by EFT with the reference ` +
        `<b>${escapeHtml(b.payment_reference)}</b>.</p><p>Fur Kids Home Sitters</p>`,
    }, { send_attachment: "true" });
    patch.invoice_status = "sent";
    patch.invoice_sent_at = new Date().toISOString();
    emailed = true;
  }
  await db.from("booking_requests").update(patch).eq("id", b.id);
  return { invoice_id: String(inv.invoice_id), invoice_number: inv.invoice_number, emailed };
}

/** Records the payment against the booking's Zoho invoice, which marks it paid. */
export async function recordZohoPayment(
  db: SupabaseClient,
  b: Booking,
  opts: { amount: number; date: string; mode: "creditcard" | "banktransfer" | "others"; reference: string; paymentRowId: string },
): Promise<string | null> {
  if (!b.zoho_invoice_id || !b.zoho_contact_id) return null;
  const out = await zapi(db, "POST", "/customerpayments", {
    customer_id: b.zoho_contact_id,
    payment_mode: opts.mode,
    amount: opts.amount,
    date: opts.date,
    reference_number: opts.reference.slice(0, 100),
    description: `Fur Kids booking ${b.payment_reference}`,
    invoices: [{ invoice_id: b.zoho_invoice_id, amount_applied: opts.amount }],
  });
  const id = out.payment?.payment_id ? String(out.payment.payment_id) : null;
  if (id) await db.from("payments").update({ zoho_payment_id: id }).eq("id", opts.paymentRowId);
  await db.from("booking_requests").update({ invoice_status: "paid", invoice_error: null }).eq("id", b.id);
  return id;
}

export async function noteInvoiceError(db: SupabaseClient, bookingId: string, err: unknown) {
  const msg = (err instanceof Error ? err.message : String(err)).slice(0, 480);
  await db.from("booking_requests").update({ invoice_status: "error", invoice_error: msg }).eq("id", bookingId);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
