// Run: deno test supabase/functions/tests/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { sign, verifySignature } from "../_shared/yoco.ts";

// Published Standard Webhooks test vector (the scheme Yoco uses).
const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const ts = "1614265330";
const body = '{"test": 2432232314}';
const expected = "g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";

Deno.test("signs like the Standard Webhooks reference", async () => {
  assertEquals(await sign(secret, id, ts, body), expected);
});

Deno.test("accepts a valid, recent signature (also among several)", async () => {
  const h = { id, timestamp: ts, signature: `v1,bogus= v1,${expected}` };
  assert(await verifySignature(["whsec_dGVzdA==", secret], h, body, Number(ts) + 60));
});

Deno.test("rejects a changed body", async () => {
  const h = { id, timestamp: ts, signature: `v1,${expected}` };
  assertEquals(await verifySignature([secret], h, body.replace("2", "3"), Number(ts)), false);
});

Deno.test("rejects an old or future timestamp", async () => {
  const h = { id, timestamp: ts, signature: `v1,${expected}` };
  assertEquals(await verifySignature([secret], h, body, Number(ts) + 181), false);
  assertEquals(await verifySignature([secret], h, body, Number(ts) - 181), false);
});

Deno.test("rejects missing headers, wrong secret or no secrets", async () => {
  assertEquals(await verifySignature([secret], { id, timestamp: ts, signature: null }, body, Number(ts)), false);
  assertEquals(await verifySignature(["whsec_dGVzdA=="], { id, timestamp: ts, signature: `v1,${expected}` }, body, Number(ts)), false);
  assertEquals(await verifySignature([], { id, timestamp: ts, signature: `v1,${expected}` }, body, Number(ts)), false);
});
