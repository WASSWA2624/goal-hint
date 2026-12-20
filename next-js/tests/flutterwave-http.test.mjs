import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createFlutterwaveReturnHandler, createFlutterwaveWebhookHandler } from "../src/server/members/flutterwave-http.ts";
import { flutterwaveCheckoutOrigin, flutterwaveReturnUrl } from "../src/server/members/flutterwave-navigation.ts";
import { createFlutterwaveClient, FlutterwaveStartRefused } from "../src/server/members/flutterwave.ts";
import { validFlutterwaveCheckoutUrl } from "../src/domain/flutterwave-checkout.ts";

const reference = "b0e33c9a-8032-4770-9cdc-53b7d0b82fa2";
const production = "https://goalhint.com", staging = "https://test.goalhint.com";
const url = `${staging}/api/payments/flutterwave/webhook`;
const testKey = "synthetic-key-for-transport-tests", secret = "synthetic-webhook-config";
const key = (purpose, value) => createHmac("sha256", "synthetic-return-key").update(`${purpose}\0${value}`).digest("hex");
const successful = { id: 12345, tx_ref: reference, amount: 5000, currency: "UGX", status: "successful", created_at: "2026-11-22T06:07:00Z" };
const hostedLink = "https://checkout.flutterwave.com/v3/hosted/pay/test-link";
const sandboxLink = "https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/test-link";
const authorizationLink = "https://checkout-v2.dev-flutterwave.com/captcha/verify/2363:synthetic-ref/transaction";
const redirectsTo = (redirect) => ({ status: "success", meta: { authorization: { mode: "redirect", redirect } } });
function standardReturn(destination) {
  const callback = new URL(`/api/payments/flutterwave/return/${reference}`, staging);
  callback.searchParams.set("return", destination);
  callback.searchParams.set("state", key("flutterwave-return", JSON.stringify([reference, destination])));
  return callback;
}

test("Flutterwave Tanzania charge uses the registered phone and returns the pinned authorization URL", async () => {
  const observed = [];
  const client = createFlutterwaveClient(testKey, "sandbox", async (address, init) => {
    observed.push([address.href, init]);
    return Response.json(init.method === "POST" ? redirectsTo(authorizationLink) : { status: "success", data: successful });
  });
  const redirectUrl = flutterwaveReturnUrl(staging, reference, "/en/slips", key);
  assert.equal(await client.create({ reference, country: "TZ", payerRoute: "registered", amountUgx: 500000, email: "sandbox@example.com", phone: "255712345678", redirectUrl }), authorizationLink);
  const [createUrl, createRequest] = observed[0];
  assert.equal(createUrl, "https://api.flutterwave.com/v3/charges?type=mobile_money_tanzania");
  assert.equal(createRequest.redirect, "error");
  assert.equal(createRequest.headers.Authorization, `Bearer ${testKey}`);
  assert.deepEqual(JSON.parse(createRequest.body), {
    tx_ref: reference, amount: 5000, currency: "TZS", redirect_url: redirectUrl,
    email: "sandbox@example.com", phone_number: "255712345678",
  });
  assert.deepEqual(await client.verify(reference, "12345"), {
    id: "12345", reference, status: "successful", amountUgx: 5000, currency: "UGX", paidAt: new Date(successful.created_at),
  });
  assert.equal(observed[1][0], "https://api.flutterwave.com/v3/transactions/12345/verify");
  await client.verify(reference);
  assert.equal(observed[2][0], `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${reference}`);
  assert.equal(await client.verify(reference, "../balances"), null);
  assert.equal(observed.length, 3);
});

test("new charges reject a Standard URL, off-site redirect, or unsupported authorization", async () => {
  for (const body of [redirectsTo(sandboxLink), redirectsTo(authorizationLink.replace("flutterwave.com/", "flutterwave.com.example/")),
    { status: "success", meta: { authorization: { mode: "pin" } } }]) {
    const invalid = createFlutterwaveClient(testKey, "sandbox", async () => Response.json(body));
    await assert.rejects(invalid.create({ reference, country: "TZ", payerRoute: "registered", amountUgx: 500000, phone: "255712345678", email: "sandbox@example.com", redirectUrl: staging }),
      { message: "Flutterwave is temporarily unavailable." });
  }
  const error = createFlutterwaveClient(testKey, "sandbox", async () => { throw new Error(`Error containing ${testKey}`); });
  await assert.rejects(error.verify(reference), { message: "Flutterwave is temporarily unavailable." });
  assert.equal(await createFlutterwaveClient(testKey, "sandbox", async () => new Response(null, { status: 404 })).verify(reference), null);
});

test("only a documented provider authentication refusal proves the start was refused", async () => {
  const start = { reference, country: "TZ", payerRoute: "registered", amountUgx: 500000, email: "sandbox@example.com", phone: "255712345678",
    redirectUrl: staging };
  const envelope = { status: "error", message: "Authorization required", data: null };
  const client = (body, status) => createFlutterwaveClient(testKey, "sandbox", async () => Response.json(body, { status }));
  await assert.rejects(client(envelope, 401).create(start), FlutterwaveStartRefused);
  for (const [body, status] of [[envelope, 503], [envelope, 400], [{ ...envelope, message: "Gateway refused" }, 401]]) {
    await assert.rejects(client(body, status).create(start), error => !(error instanceof FlutterwaveStartRefused));
  }
});

test("only a structured reference lookup miss is evidence for closing an unstarted checkout", async () => {
  const envelope = { status: "error", message: "No transaction was found for this id", data: null };
  const client = response => createFlutterwaveClient(testKey, "sandbox", async () => response());
  for (const status of [400, 404]) {
    const provider = client(() => Response.json(envelope, { status }));
    assert.deepEqual(await provider.lookup(reference), { kind: "missing" });
  }
  assert.deepEqual(await client(() => new Response(null, { status: 404 })).lookup(reference), { kind: "unconfirmed" });
  assert.deepEqual(await client(() => Response.json(envelope, { status: 404 })).lookup(reference, "12345"), { kind: "unconfirmed" });
  await assert.rejects(client(() => Response.json(envelope, { status: 400 })).lookup(reference, "12345"));
  await assert.rejects(client(() => Response.json(envelope, { status: 503 })).lookup(reference));
});

test("sandbox authorization and pre-existing hosted links are only accepted on pinned URLs", async () => {
  assert.equal(validFlutterwaveCheckoutUrl(sandboxLink, "sandbox"), true);
  assert.equal(validFlutterwaveCheckoutUrl(sandboxLink), true);
  assert.equal(validFlutterwaveCheckoutUrl(sandboxLink, "live"), false);
  assert.equal(validFlutterwaveCheckoutUrl(hostedLink, "live"), true);
  assert.equal(validFlutterwaveCheckoutUrl(sandboxLink.replace(".com/", ".com.other.example/"), "sandbox"), false);
  assert.equal(validFlutterwaveCheckoutUrl(authorizationLink, "sandbox"), true);
  assert.equal(validFlutterwaveCheckoutUrl(authorizationLink, "live"), false);
  assert.equal(validFlutterwaveCheckoutUrl(`${authorizationLink}?next=https://example.com`), false);
  const client = createFlutterwaveClient(testKey, "live", async () => Response.json(redirectsTo(authorizationLink)));
  await assert.rejects(client.create({ reference, country: "TZ", payerRoute: "registered", amountUgx: 500000, phone: "255712345678", email: "sandbox@example.com", redirectUrl: production }),
    { message: "Flutterwave is temporarily unavailable." });
});

test("a v3 webhook authenticates the environment hash and acknowledges events only after reconciliation", async () => {
  let attempts = 0;
  const services = async () => ({ checkout: { async reconcileFlutterwave(ref, transaction) {
    assert.equal(ref, reference); assert.equal(transaction, "12345");
    if (++attempts === 2) throw new Error("temporary provider refusal");
    return { requestId: ref, status: "approved" };
  } } });
  const configuration = () => ({ webhookSecret: { read: () => secret }, webhookUrl: { read: () => url } });
  const webhook = createFlutterwaveWebhookHandler({ services, configuration });
  const payload = { event: "charge.completed", data: successful };
  const request = (signature, body = payload, host = "test.goalhint.com") => new Request(`http://127.0.0.1:3012${new URL(url).pathname}`, {
    method: "POST", headers: { Host: host, ...(signature ? { "verif-hash": signature } : {}) }, body: JSON.stringify(body),
  });
  assert.equal((await webhook(request())).status, 401);
  assert.equal((await webhook(request("wrong"))).status, 401);
  assert.equal((await webhook(request(secret, payload, "goalhint.com"))).status, 403);
  assert.equal((await webhook(request(secret, { event: "charge.completed", data: {} }))).status, 400);
  assert.equal((await webhook(request(secret, { event: "transfer.completed" }))).status, 200);
  assert.equal(attempts, 0);
  const acknowledged = await webhook(request(secret));
  assert.equal(acknowledged.status, 200);
  assert.equal(acknowledged.headers.get("cache-control"), "no-store");
  assert.equal((await webhook(request(secret))).status, 503);
  assert.equal((await createFlutterwaveWebhookHandler({ services, configuration: () => ({ webhookSecret: null, webhookUrl: null }) })(request(secret))).status, 503);
});

test("authenticated flat Uganda notifications reconcile by their provider transaction identity", async () => {
  const payment = { "event.type": "synthetic-charge-event", id: 12345, txRef: reference };
  const seen = [];
  const webhook = createFlutterwaveWebhookHandler({
    configuration: () => ({ webhookSecret: { read: () => secret }, webhookUrl: { read: () => url } }),
    services: async () => ({ checkout: { async reconcileFlutterwave(ref, transaction) { seen.push([ref, transaction]); } } }),
  });
  const send = (payload, signature = secret) => webhook(new Request(url, {
    method: "POST", headers: { "verif-hash": signature }, body: JSON.stringify(payload),
  }));
  assert.equal((await send(payment, "incorrect")).status, 401);
  assert.equal((await send({ ...payment, "event.type": "" })).status, 400);
  assert.equal((await send({ ...payment, txRef: "unknown" })).status, 400);
  assert.equal((await send({ id: payment.id, txRef: reference })).status, 400);
  assert.equal((await send(payment)).status, 200);
  assert.deepEqual(seen, [[reference, "12345"]]);
});

test("the signed browser return preserves the current attempt and destination without trusting query status", async () => {
  let calls = 0, approved = false;
  const handle = createFlutterwaveReturnHandler(async () => ({ config: { key }, checkout: { async reconcileFlutterwave(ref, id) {
    assert.equal(ref, reference); assert.equal(id, "12345"); calls++;
    return { requestId: ref, status: approved ? "approved" : "provider-pending" };
  } } }));
  const callback = standardReturn("/en/slips");
  callback.searchParams.set("tx_ref", reference);
  callback.searchParams.set("transaction_id", "12345");
  callback.searchParams.set("status", "cancelled");
  const forged = new URL(callback);
  forged.searchParams.set("return", "//another-site.example");
  assert.equal((await handle(new Request(forged), reference)).status, 403);
  forged.searchParams.set("tx_ref", "wrong-reference");
  assert.equal((await handle(new Request(forged), reference)).status, 400);
  assert.equal(calls, 0);
  const response = await handle(new Request(callback), reference);
  assert.equal(response.status, 303);
  const next = new URL(response.headers.get("location"), staging);
  assert.equal(next.pathname, "/en/account");
  assert.deepEqual(Object.fromEntries(next.searchParams), { section: "payments", return: "/en/slips", checkout: "1", payment: reference, paymentStatus: "cancelled" });
  approved = true;
  const settled = await handle(new Request(callback), reference);
  assert.equal(new URL(settled.headers.get("location"), staging).searchParams.has("paymentStatus"), false);
});

test("a failed Standard return with only a reference guides recovery and honors approval verified by reference", async () => {
  const match = "/en/matches/a-17/sample-home-away";
  const callback = standardReturn(match);
  callback.searchParams.set("tx_ref", reference);
  callback.searchParams.set("status", "failed");
  let verifiedStatus = "provider-pending", calls = 0;
  const handle = createFlutterwaveReturnHandler(async () => ({ config: { key }, checkout: { async reconcileFlutterwave(ref, id) {
    assert.equal(ref, reference);
    assert.equal(id, undefined);
    calls++;
    return { requestId: ref, status: verifiedStatus };
  } } }));

  const abandoned = await handle(new Request(callback), reference);
  assert.equal(abandoned.status, 303);
  const next = new URL(abandoned.headers.get("location"), staging);
  assert.equal(next.pathname, "/en/account");
  assert.deepEqual(Object.fromEntries(next.searchParams), { section: "payments", return: match, checkout: "1", payment: reference, paymentStatus: "cancelled" });
  assert.equal(calls, 1);

  verifiedStatus = "approved";
  const approved = await handle(new Request(callback), reference);
  assert.equal(approved.status, 303);
  assert.deepEqual(Object.fromEntries(new URL(approved.headers.get("location"), staging).searchParams),
    { section: "payments", return: match, checkout: "1", payment: reference });
  assert.equal(calls, 2);
});

test("direct return retains its signed path when Flutterwave replaces the entire query", async () => {
  let calls = 0;
  const handle = createFlutterwaveReturnHandler(async () => ({ config: { key }, checkout: { async reconcileFlutterwave(ref, transaction) {
    assert.equal(ref, reference);
    assert.equal(transaction, undefined, "Response JSON does not select a transaction");
    calls++;
    return { requestId: ref, status: "approved" };
  } } }));
  const callback = new URL(flutterwaveReturnUrl(staging, reference, "/en/slips", key));
  const segment = callback.pathname.split("/").at(-1);
  assert.equal(callback.search, "");
  callback.searchParams.set("resp", JSON.stringify({ status: "success", data: { id: 987, txRef: "fake" } }));
  const forged = `${segment.slice(0, segment.lastIndexOf("."))}.${Buffer.from("/en/builder").toString("base64url")}`;
  assert.equal((await handle(new Request(callback), forged)).status, 403);
  const response = await handle(new Request(callback), segment);
  const next = new URL(response.headers.get("location"), staging);
  assert.equal(response.status, 303);
  assert.deepEqual(Object.fromEntries(next.searchParams), { section: "payments", return: "/en/slips", checkout: "1", payment: reference });
  assert.equal(calls, 1);
});

test("a top-up return opens the exact Account payment and rejects an injected purpose", async () => {
  let calls = 0;
  const handle = createFlutterwaveReturnHandler(async () => ({ config: { key }, checkout: { async reconcileFlutterwave(ref) {
    calls++;
    return { requestId: ref, status: "cancelled" };
  } } }));
  const changedPurpose = new URL(flutterwaveReturnUrl(staging, reference, null, key) + "..topup");
  assert.equal((await handle(new Request(changedPurpose), changedPurpose.pathname.split("/").at(-1))).status, 403);
  const callback = new URL(flutterwaveReturnUrl(staging, reference, null, key, true));
  callback.searchParams.set("status", "cancelled");
  const response = await handle(new Request(callback), callback.pathname.split("/").at(-1));
  assert.equal(response.status, 303);
  assert.deepEqual(Object.fromEntries(new URL(response.headers.get("location"), staging).searchParams),
    { section: "payments", payment: reference, paymentStatus: "cancelled" });
  assert.equal(calls, 1);
});

test("live, hosted sandbox and local sandbox checkout use only their own app origin", () => {
  const request = (host, origin) => new Request("http://localhost:3012/api/account/checkout", { headers: { Host: host, Origin: origin } });
  assert.equal(flutterwaveCheckoutOrigin(request("goalhint.com", production), "live", production), production);
  assert.equal(flutterwaveCheckoutOrigin(request("test.goalhint.com", staging), "live", production), null);
  assert.equal(flutterwaveCheckoutOrigin(request("goalhint.com", staging), "live", production), null);
  assert.equal(flutterwaveCheckoutOrigin(request("test.goalhint.com", staging), "sandbox", staging), staging);
  assert.equal(flutterwaveCheckoutOrigin(request("localhost:3012", "http://localhost:3012"), "sandbox", staging), null);
  assert.equal(flutterwaveCheckoutOrigin(request("localhost:3012", "http://localhost:3012"), "sandbox"), "http://localhost:3012");
  assert.equal(flutterwaveCheckoutOrigin(request("test.goalhint.com", staging), "sandbox"), null);
});
