import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createShulekeeperClient } from "../src/server/members/shulekeeper.ts";
import { createShulekeeperWebhookHandler } from "../src/server/members/shulekeeper-http.ts";

const reference = "b0e33c9a-8032-4770-9cdc-53b7d0b82fa2", phone = "256771000101", amount = 5_000;
const id = "b0e33c9a-8032-4770-9cdc-53b7d0b82fa3";
const url = "https://test.goalhint.com/api/payments/shulekeeper/webhook";
const apiKey = "synthetic-api-key-for-tests", secret = "synthetic-webhook-key-for-tests";
const now = Date.parse("2026-12-12T08:00:00Z"), freshTimestamp = String(now / 1000);
const eventId = `${id}:payment.succeeded`;
const event = {
  event: "payment.succeeded", eventId, occurredAt: "2026-12-12T07:20:00.000Z",
  data: { transactionId: id, externalId: reference, telephoneNumber: phone, amount, currency: "UGX", status: "SUCCEEDED",
    charges: 100, netAmount: 4_900, networkReference: "network-123" },
};
const payment = { reference, phone, amountUgx: amount };
const accepted = { id, reference, status: "PENDING", gatewayReference: null, message: "Payment request sent." };
const configuration = () => ({ webhookSecret: { read: () => secret }, webhookUrl: { read: () => url } });

function send(body = JSON.stringify(event), { timestamp = freshTimestamp, raw = body, key = secret, headerId = eventId,
  address = url, host, signature = `sha256=${createHmac("sha256", key).update(`${timestamp}.${raw}`).digest("hex")}` } = {}) {
  const headers = { "X-Shulekeeper-Timestamp": timestamp, "X-Shulekeeper-Event-Id": headerId };
  if (signature) headers["X-Shulekeeper-Signature"] = signature;
  if (host) headers.Host = host;
  return new Request(address, { method: "POST", headers, body });
}

test("ShuleKeeper creates one charge against the pinned endpoint with the registered number", async () => {
  const calls = [];
  const client = createShulekeeperClient(apiKey, async (address, init) => {
    calls.push({ address, init });
    return Response.json(accepted, { status: 202 });
  });
  assert.equal(await client.create(payment), id);
  assert.equal(calls.length, 1);
  const [{ address, init }] = calls;
  assert.equal(address, "https://payments.shulekeeper.com/api/v1/payments/initiate");
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert.equal(init.method, "POST");
  assert.equal(init.headers["x-api-key"], apiKey);
  assert.deepEqual(JSON.parse(init.body), { externalId: reference, telephoneNumber: phone, amount });

  await assert.rejects(client.create({ ...payment, phone: "0771000101" }), /Invalid ShuleKeeper payment details/);
  assert.equal(calls.length, 1);
});

test("ShuleKeeper treats an ambiguous provider reply as unconfirmed and does not retry", async () => {
  for (const response of [
    Response.json(accepted), Response.json({ ...accepted, reference: id }, { status: 202 }),
    Response.json({ ...accepted, status: "SUCCEEDED" }, { status: 202 }), Response.json({ ...accepted, id: "unknown/123" }, { status: 202 }),
    Response.json({ ...accepted, privateData: "A".repeat(16 * 1024) }, { status: 202 }),
    new Response("broken", { status: 202 }), Response.json({ message: apiKey }, { status: 409 }),
    Response.json({ message: apiKey }, { status: 503 }),
  ]) {
    let attempts = 0;
    const client = createShulekeeperClient(apiKey, async () => { attempts++; return response; });
    await assert.rejects(client.create(payment), { message: "ShuleKeeper payment initiation could not be confirmed." });
    assert.equal(attempts, 1);
  }
  const client = createShulekeeperClient(apiKey, async () => { throw new Error(apiKey); });
  await assert.rejects(client.create(payment), { message: "ShuleKeeper payment initiation could not be confirmed." });
});

test("signed callbacks use the exact raw bytes and current delivery timestamp to reconcile", async () => {
  const received = [];
  const services = async () => ({ checkout: { async reconcileShulekeeper(input) {
    received.push(input);
    return { requestId: input.reference, status: "approved" };
  } } });
  const webhook = createShulekeeperWebhookHandler({ services, configuration, now: () => now });
  const formatted = JSON.stringify(event, null, 2);
  assert.equal((await webhook(send(formatted, { raw: JSON.stringify(event) }))).status, 401);
  const response = await webhook(send(formatted, {
    address: `http://127.0.0.1:3012${new URL(url).pathname}`, host: "test.goalhint.com",
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { received: true });
  assert.deepEqual(received, [{ id, ...payment, currency: "UGX", paidAt: new Date(event.occurredAt) }]);
  const opaqueEventId = "evt-test-1";
  assert.equal((await webhook(send(JSON.stringify({ ...event, eventId: opaqueEventId }), { headerId: opaqueEventId }))).status, 200);
});

test("webhook rejects unsigned, stale, oversized, malformed and misrouted payloads before reconciliation", async () => {
  let called = false;
  const webhook = createShulekeeperWebhookHandler({ configuration, now: () => now, services: async () => { called = true; return {}; } });
  const body = JSON.stringify(event);
  assert.equal((await webhook(send(body, { signature: "" }))).status, 401);
  assert.equal((await webhook(send(body, { key: "other-environment-key" }))).status, 401);
  assert.equal((await webhook(send(body, { timestamp: String(Number(freshTimestamp) - 301) }))).status, 401);
  assert.equal((await webhook(send(body, { timestamp: String(Number(freshTimestamp) + 301) }))).status, 401);
  assert.equal((await webhook(send(body, { host: "goalhint.com" }))).status, 403);
  assert.equal((await webhook(send(body, { address: `${url}?unexpected=1` }))).status, 403);
  assert.equal((await webhook(send(body, { address: url.replace(/webhook$/u, "return") }))).status, 403);
  assert.equal((await webhook(send("x".repeat(16 * 1024 + 1)))).status, 413);
  assert.equal((await webhook(send("broken"))).status, 400);
  assert.equal((await webhook(send(JSON.stringify({ ...event, occurredAt: "2026-12-12T08:00:00+99:00" })))).status, 400);
  assert.equal((await webhook(send(body, { headerId: `${id}:different-event` }))).status, 400);
  assert.equal((await webhook(send(JSON.stringify({ ...event, eventId: "" }), { headerId: "" }))).status, 400);
  for (const data of [{ amount: "5000" }, { amount: 4999.5 }, { currency: "USD" }, { status: "PENDING" },
    { telephoneNumber: "254770100101" }, { externalId: "unbound" }, { transactionId: "a/b" }]) {
    assert.equal((await webhook(send(JSON.stringify({ ...event, data: { ...event.data, ...data } })))).status, 400);
  }
  assert.equal(called, false);
});

test("valid delivery remains retryable until a matching payment can be reconciled", async () => {
  let attempts = 0;
  const services = async () => ({ checkout: { async reconcileShulekeeper() {
    attempts++;
    if (attempts === 1) return null;
    if (attempts === 2) throw new Error("temporarily unavailable");
    return { requestId: reference, status: "approved" };
  } } });
  const webhook = createShulekeeperWebhookHandler({ services, configuration, now: () => now });
  for (const status of [503, 503, 200, 200]) assert.equal((await webhook(send())).status, status);
  const disabled = createShulekeeperWebhookHandler({ configuration: () => ({ webhookSecret: null, webhookUrl: null }) });
  assert.equal((await disabled(send())).status, 503);
});
