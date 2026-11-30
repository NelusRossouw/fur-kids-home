// Shared helpers for the payment and invoice edge functions.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

export const env = (name: string) => (Deno.env.get(name) || "").trim();

export function serviceClient(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** The public website address, without a trailing slash. */
export function siteUrl(): string {
  return (env("SITE_URL") || "https://www.furkidshome.co.za").replace(/\/+$/, "");
}

export function payLink(token: string): string {
  return `${siteUrl()}/pay/?t=${encodeURIComponent(token)}`;
}

// ---------- integration_settings (service role only) ----------
export async function getSetting<T = Record<string, unknown>>(db: SupabaseClient, key: string): Promise<T | null> {
  const { data, error } = await db.from("integration_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`Settings read failed: ${error.message}`);
  return (data?.value as T) ?? null;
}

export async function setSetting(db: SupabaseClient, key: string, value: unknown): Promise<void> {
  const { error } = await db.from("integration_settings").upsert({ key, value }, { onConflict: "key" });
  if (error) throw new Error(`Settings save failed: ${error.message}`);
}

// ---------- Booking helpers ----------
export type Booking = {
  id: string;
  status: string;
  service_code: string;
  suburb_slug: string | null;
  area_other: string | null;
  start_date: string;
  end_date: string;
  pet_count: number;
  pets: { name?: string }[] | null;
  full_name: string;
  email: string;
  phone: string;
  quoted_amount: number | string | null;
  paid_at: string | null;
  pay_token: string;
  payment_reference: string;
  payment_method: string | null;
  zoho_contact_id: string | null;
  zoho_invoice_id: string | null;
  zoho_invoice_number: string | null;
  invoice_status: string | null;
};

export const BOOKING_FIELDS =
  "id, status, service_code, suburb_slug, area_other, start_date, end_date, pet_count, pets, full_name, email, phone, " +
  "quoted_amount, paid_at, pay_token, payment_reference, payment_method, zoho_contact_id, zoho_invoice_id, " +
  "zoho_invoice_number, invoice_status";

export async function loadBooking(db: SupabaseClient, by: "id" | "pay_token", value: string): Promise<Booking | null> {
  const { data, error } = await db.from("booking_requests").select(BOOKING_FIELDS).eq(by, value).maybeSingle();
  if (error) throw new Error(`Booking read failed: ${error.message}`);
  return data as unknown as Booking | null;
}

export async function bookingLabels(db: SupabaseClient, b: Booking): Promise<{ service: string; area: string }> {
  const [{ data: svc }, { data: sub }] = await Promise.all([
    db.from("service_types").select("name").eq("code", b.service_code).maybeSingle(),
    b.suburb_slug ? db.from("suburbs").select("name").eq("slug", b.suburb_slug).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return { service: svc?.name || b.service_code, area: sub?.name || b.area_other || "" };
}

/** Amount in rand as a number, or null when no usable price is set. */
export function amountOf(b: Booking): number | null {
  const n = b.quoted_amount == null ? NaN : Number(b.quoted_amount);
  return Number.isFinite(n) && n >= 2 ? Math.round(n * 100) / 100 : null;
}

/** Bookings the owner can pay: a price is set and it isn't closed. */
export function payable(b: Booking): boolean {
  return amountOf(b) != null && !["cancelled", "spam"].includes(b.status);
}

export function isPaid(b: Booking): boolean {
  return !!b.paid_at || ["paid", "completed"].includes(b.status);
}

export const fmtDate = (d: string) =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Johannesburg" });

export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });

export function eftDetails() {
  const d = {
    bank: env("EFT_BANK"),
    account_name: env("EFT_ACCOUNT_NAME"),
    account_number: env("EFT_ACCOUNT_NUMBER"),
    branch_code: env("EFT_BRANCH_CODE"),
    account_type: env("EFT_ACCOUNT_TYPE"),
  };
  return d.bank && d.account_name && d.account_number ? d : null;
}

/** Signed-in admin's user id, or null. Checks the profiles table with the service role. */
export async function adminUserId(db: SupabaseClient, req: Request): Promise<string | null> {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  const uid = data?.user?.id;
  if (!uid) return null;
  const { data: p } = await db.from("profiles").select("role").eq("id", uid).maybeSingle();
  return p?.role === "admin" ? uid : null;
}
