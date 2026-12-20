import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { BodyDeadlineError, empty, json, readLimitedBody } from "../http/private-http.ts";
import { getMemberServices, type MemberServicesSource } from "./member-http.ts";
import { shulekeeperAmount, shulekeeperPhone, shulekeeperReference, shulekeeperTransactionId } from "./shulekeeper.ts";

const successEvent = "payment.succeeded";
const timestampWindowMs = 5 * 60_000;
const unsignedTimestamp = /^\d{10}$/u;
const signatureFormat = /^sha256=([a-f0-9]{64})$/u;
const paymentSucceeded = z.object({
  event: z.literal(successEvent), eventId: z.string().min(1).max(128), occurredAt: z.iso.datetime({ offset: true }),
  data: z.object({
    transactionId: shulekeeperTransactionId, externalId: shulekeeperReference,
    telephoneNumber: shulekeeperPhone, amount: shulekeeperAmount, currency: z.literal("UGX"), status: z.literal("SUCCEEDED"),
  }),
});

export function createShulekeeperWebhookHandler({
  services = getMemberServices, configuration = () => getRuntimePolicy().shulekeeper, now = Date.now,
}: {
  services?: MemberServicesSource;
  configuration?: () => { webhookSecret: { read(): string } | null; webhookUrl: { read(): string } | null };
  now?: () => number;
} = {}) {
  return async (request: Request): Promise<Response> => {
    try {
      const { webhookSecret, webhookUrl } = configuration();
      if (!webhookSecret || !webhookUrl) return empty(503);
      const incoming = new URL(request.url), expected = new URL(webhookUrl.read());
      // The app can receive an internal URL from the server with the public Host preserved by the proxy.
      if ((request.headers.get("host") ?? incoming.host) !== expected.host || incoming.pathname !== expected.pathname || incoming.search)
        return empty(403);

      const timestamp = request.headers.get("X-Shulekeeper-Timestamp") ?? "";
      const sentSignature = signatureFormat.exec(request.headers.get("X-Shulekeeper-Signature") ?? "")?.[1];
      if (!sentSignature || !unsignedTimestamp.test(timestamp) || Math.abs(now() - Number(timestamp) * 1000) > timestampWindowMs)
        return empty(401);
      const bytes = await readLimitedBody(request, 16 * 1024, { deadlineMs: 5_000 });
      if (!bytes) return empty(413);
      const signature = createHmac("sha256", webhookSecret.read()).update(`${timestamp}.`).update(bytes).digest();
      if (!timingSafeEqual(signature, Buffer.from(sentSignature, "hex"))) return empty(401);

      let payload: unknown;
      try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
      catch { return empty(400); }
      const parsed = paymentSucceeded.safeParse(payload);
      if (!parsed.success) return empty(400);
      const { data, eventId, occurredAt } = parsed.data;
      if (eventId !== request.headers.get("X-Shulekeeper-Event-Id")) return empty(400);
      const paidAt = new Date(occurredAt);
      if (!Number.isFinite(paidAt.getTime())) return empty(400);

      const { checkout, tipsters } = await services();
      const payment = {
        id: data.transactionId, reference: data.externalId, phone: data.telephoneNumber,
        amountUgx: data.amount, currency: data.currency, paidAt,
      };
      const result = await checkout?.reconcileShulekeeper(payment) ?? await tipsters?.reconcileShulekeeper(payment);
      // Reconciliation is durable and idempotent. Unmatched signed payments stay visible in the provider's retry log.
      return result ? json({ received: true }) : empty(503);
    } catch (error) {
      return empty(error instanceof BodyDeadlineError ? 408 : 503);
    }
  };
}
