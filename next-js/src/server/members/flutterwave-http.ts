import "server-only";

import { z } from "zod";
import { memberNextPath } from "../../domain/member-navigation.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { BodyDeadlineError, empty, json, readLimitedBody, redirect } from "../http/private-http.ts";
import { flutterwaveReference, flutterwaveTransactionId } from "./flutterwave.ts";
import { flutterwaveReturnTarget, privateTokenMatches, validFlutterwaveReturn } from "./flutterwave-navigation.ts";
import { getMemberServices, type MemberServicesSource } from "./member-http.ts";

const charge = z.object({ data: z.object({ id: flutterwaveTransactionId, tx_ref: flutterwaveReference }) });
const event = z.object({ event: z.string() });
const directCharge = z.union([
  z.object({ id: flutterwaveTransactionId, txRef: flutterwaveReference, paymentType: z.literal("mobilemoneyug") })
    .transform(({ id, txRef }) => ({ id, reference: txRef })),
  z.object({ id: flutterwaveTransactionId, tx_ref: flutterwaveReference, payment_type: z.literal("mobilemoneyug") })
    .transform(({ id, tx_ref }) => ({ id, reference: tx_ref })),
]);
const directEnvelope = z.union([z.object({ data: directCharge }).transform(({ data }) => data), directCharge]);
const object = z.record(z.string(), z.unknown());

function paymentShape(value: unknown) {
  const parsed = object.safeParse(value);
  if (!parsed.success) return null;
  const body = parsed.data;
  return {
    event: Object.hasOwn(body, "event"), chargeCompleted: body.event === "charge.completed", legacyEvent: Object.hasOwn(body, "event.type"),
    id: Object.hasOwn(body, "id"), validId: flutterwaveTransactionId.safeParse(body.id).success,
    reference: Object.hasOwn(body, "tx_ref"), camelReference: Object.hasOwn(body, "txRef"),
    validReference: flutterwaveReference.safeParse(body.tx_ref ?? body.txRef).success,
    paymentType: Object.hasOwn(body, "payment_type"), camelPaymentType: Object.hasOwn(body, "paymentType"),
    ugandaMobileMoney: body.payment_type === "mobilemoneyug" || body.paymentType === "mobilemoneyug",
  };
}

export function createFlutterwaveWebhookHandler({
  services = getMemberServices, configuration = () => getRuntimePolicy().flutterwave,
}: {
  services?: MemberServicesSource;
  configuration?: () => {
    webhookSecret: { read(): string } | null; webhookUrl: { read(): string } | null;
    mode?: string | null; checkoutOrigin?: string | null;
  };
} = {}) {
  return async (request: Request): Promise<Response> => {
    try {
      const { webhookSecret, webhookUrl, mode, checkoutOrigin } = configuration();
      if (!webhookSecret || !webhookUrl) return empty(503);
      const signature = request.headers.get("verif-hash");
      if (!signature || signature.length > 4096 || !privateTokenMatches(signature, webhookSecret.read())) return empty(401);
      const incoming = new URL(request.url), expected = new URL(webhookUrl.read());
      if ((request.headers.get("host") ?? incoming.host) !== expected.host || incoming.pathname !== expected.pathname || incoming.search) return empty(403);
      const bytes = await readLimitedBody(request, 64 * 1024, { deadlineMs: 5_000 });
      if (!bytes) return empty(413);
      const invalid = (payload?: unknown) => {
        if (mode === "sandbox" && checkoutOrigin) {
          const envelope = object.safeParse(payload);
          console.warn("Flutterwave sandbox webhook rejected", {
            json: payload !== undefined,
            envelope: paymentShape(payload),
            data: envelope.success ? paymentShape(envelope.data.data) : null,
          });
        }
        return empty(400);
      };
      let payload: unknown;
      try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
      catch { return invalid(); }
      const type = event.safeParse(payload);
      if (type.success && type.data.event !== "charge.completed") return json({ received: true });
      const standard = type.success ? charge.safeParse(payload) : null;
      const direct = standard?.success ? null : directEnvelope.safeParse(payload);
      const payment = standard?.success ? { reference: standard.data.data.tx_ref, id: standard.data.data.id }
        : direct?.success ? direct.data : null;
      if (!payment) return invalid(payload);
      const checkout = (await services()).checkout;
      if (!checkout) return empty(503);
      await checkout.reconcileFlutterwave(payment.reference, payment.id);
      return json({ received: true });
    } catch (error) {
      return empty(error instanceof BodyDeadlineError ? 408 : 503);
    }
  };
}

export function createFlutterwaveReturnHandler(services: MemberServicesSource = getMemberServices) {
  return async (request: Request, segment: string): Promise<Response> => {
    const query = new URL(request.url).searchParams;
    const target = flutterwaveReturnTarget(segment, query);
    const attempt = flutterwaveReference.safeParse(target?.reference);
    if (!target || !attempt.success) return empty(400);
    const reference = attempt.data;
    const { returnTo, state } = target;
    const txRef = query.get("tx_ref"), transaction = query.get("transaction_id");
    if (txRef !== null && txRef !== reference || transaction !== null && !flutterwaveTransactionId.safeParse(transaction).success)
      return empty(400);
    let result: { requestId: string; status: string } | null = null;
    try {
      const { checkout, config } = await services();
      if (!validFlutterwaveReturn(reference, returnTo, state, config.key)) return empty(403);
      if (checkout) {
        try { result = await checkout.reconcileFlutterwave(reference, transaction ?? undefined); }
        catch { /* The status page can reconcile a transient provider failure. */ }
      }
    } catch { return empty(503); }
    const next = new URL(memberNextPath("subscribe", returnTo, undefined, !!returnTo), request.url);
    next.searchParams.set("payment", result?.requestId ?? reference);
    // Standard can report an abandoned checkout as failed with only the reference.
    // Browser status supplies UI guidance. Reconciliation uses provider verification.
    const status = query.get("status");
    if ((status === "cancelled" || status === "failed") && result?.status !== "approved") next.searchParams.set("paymentStatus", "cancelled");
    return redirect(`${next.pathname}${next.search}`);
  };
}
