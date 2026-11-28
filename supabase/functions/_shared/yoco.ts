// Yoco Checkout API and webhook signatures.
// Docs: https://developer.yoco.com/guides/online-payments
import { env } from "./common.ts";

const API = "https://payments.yoco.com/api";

export function yocoKey(): string {
  return env("YOCO_SECRET_KEY");
}

/** "test" for sk_test_ keys, "live" for sk_live_ keys, null when not set. */
export function yocoMode(key = yocoKey()): "test" | "live" | null {
  if (!key) return null;
  return key.startsWith("sk_live_") ? "live" : "test";
}

async function yocoFetch(path: string, init: RequestInit & { idempotencyKey?: string } = {}) {
  const key = yocoKey();
  if (!key) throw new Error("Yoco isn't set up yet: add YOCO_SECRET_KEY in Supabase secrets");
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  const r = await fetch(API + path, { ...init, headers });
  const text = await r.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const msg = (body.description || body.message || body.errorMessage || text.slice(0, 200) || r.statusText) as string;
    throw new Error(`Yoco ${r.status}: ${msg}`);
  }
  return body;
}

export type Checkout = { id: string; redirectUrl: string; status?: string };

/** Creates a hosted checkout. amountRand is converted to cents. */
export async function createCheckout(opts: {
  amountRand: number;
  successUrl: string;
  cancelUrl: string;
  failureUrl: string;
  metadata: Record<string, string>;
  idempotencyKey: string;
}): Promise<Checkout> {
  const cents = Math.round(opts.amountRand * 100);
  const body = await yocoFetch("/checkouts", {
    method: "POST",
    idempotencyKey: opts.idempotencyKey,
    body: JSON.stringify({
      amount: cents,
      currency: "ZAR",
      successUrl: opts.successUrl,
      cancelUrl: opts.cancelUrl,
      failureUrl: opts.failureUrl,
      metadata: opts.metadata,
    }),
  });
  if (!body.id || !body.redirectUrl) throw new Error("Yoco didn't return a checkout link");
  return { id: String(body.id), redirectUrl: String(body.redirectUrl), status: body.status as string | undefined };
}

/** Registers our webhook URL. The secret is only returned once, so the caller must save it. */
export async function registerWebhook(name: string, url: string): Promise<{ id: string; secret: string }> {
  const body = await yocoFetch("/webhooks", { method: "POST", body: JSON.stringify({ name, url }) });
  if (!body.secret) throw new Error("Yoco didn't return a webhook secret");
  return { id: String(body.id || ""), secret: String(body.secret) };
}

export async function deleteWebhook(id: string): Promise<void> {
  if (id) await yocoFetch(`/webhooks/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
}

// ---------- Webhook signature (Standard Webhooks scheme) ----------
// signed content = `${webhook-id}.${webhook-timestamp}.${raw body}`
// key            = base64-decode(secret without the "whsec_" prefix)
// signature      = base64(HMAC-SHA256(key, signed content)), sent as "v1,<sig>"
const enc = new TextEncoder();

function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64encode(bytes: ArrayBuffer): string {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sign(secret: string, id: string, timestamp: string, body: string): Promise<string> {
  const keyBytes = b64decode(secret.replace(/^whsec_/, ""));
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64encode(await crypto.subtle.sign("HMAC", key, enc.encode(`${id}.${timestamp}.${body}`)));
}

/**
 * True when the request was signed with one of the secrets and is recent.
 * toleranceSec defaults to 3 minutes, as Yoco recommends.
 */
export async function verifySignature(
  secrets: string[],
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  nowSec = Math.floor(Date.now() / 1000),
  toleranceSec = 180,
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secrets.length) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > toleranceSec) return false;
  const given = signature.split(" ").map((p) => p.trim()).filter((p) => p.startsWith("v1,")).map((p) => p.slice(3));
  for (const secret of secrets) {
    let expected: string;
    try { expected = await sign(secret, id, timestamp, body); } catch { continue; }
    if (given.some((g) => safeEqual(g, expected))) return true;
  }
  return false;
}
