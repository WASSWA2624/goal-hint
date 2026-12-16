import "server-only";

import { z } from "zod";
import { accountPaymentHref } from "../../domain/account-navigation.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { BodyDeadlineError, empty, json, readLimitedBody, redirect } from "../http/private-http.ts";
import { flutterwaveReference, flutterwaveTransactionId } from "./flutterwave.ts";
import { flutterwaveReturnTarget, privateTokenMatches, validFlutterwaveReturn } from "./flutterwave-navigation.ts";
import { getMemberServices, type MemberServicesSource } from "./member-http.ts";

const charge = z.object({ data: z.object({ id: flutterwaveTransactionId, tx_ref: flutterwaveReference }) })
  .transform(({ data }) => ({ id: data.id, reference: data.tx_ref }));
const event = z.object({ event: z.string() });
// Uganda direct charge can post a flat v3 notification with a literal event.type key.
const directCharge = z.object({
  "event.type": z.string().trim().min(1).max(128),
  id: flutterwaveTransactionId,
  txRef: flutterwaveReference,
}).transform(({ id, txRef }) => ({ id, reference: txRef }));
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
      if (type.success && !type.data.event.startsWith("charge.")) return json({ received: true });
      const payment = type.success ? charge.safeParse(payload) : directCharge.safeParse(payload);
      if (!payment.success) return invalid(payload);
      const resolved = await services();
      if (!resolved.checkout && !resolved.tipsters) return empty(503);
      const matched = await resolved.checkout?.reconcileFlutterwave(payment.data.reference, payment.data.id);
      if (!matched) await resolved.tipsters?.reconcileFlutterwave(payment.data.reference, payment.data.id);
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
    const { returnTo, state, topUp } = target;
    const txRef = query.get("tx_ref"), transaction = query.get("transaction_id");
    if (txRef !== null && txRef !== reference || transaction !== null && !flutterwaveTransactionId.safeParse(transaction).success)
      return empty(400);
    let result: { requestId: string; status: string; tipsterSlipCode?: string } | null = null;
    try {
      const { checkout, tipsters, config } = await services();
      if (!validFlutterwaveReturn(reference, returnTo, state, config.key, topUp)) return empty(403);
      if (checkout) {
        try { result = await checkout.reconcileFlutterwave(reference, transaction ?? undefined); }
        catch { /* The status page can reconcile a transient provider failure. */ }
      }
      if (!result && tipsters) {
        try { result = await tipsters.reconcileFlutterwave(reference, transaction ?? undefined); }
        catch { /* The slip page can reconcile a transient provider failure. */ }
      }
    } catch { return empty(503); }
    if (result?.tipsterSlipCode && /^TS[A-F0-9]{16}$/u.test(result.tipsterSlipCode))
      return redirect(`/en/slips?source=tipster&slip=${result.tipsterSlipCode}`);
    // Standard can report an abandoned checkout as failed with only the reference.
    // Browser status supplies UI guidance. Reconciliation uses provider verification.
    const status = query.get("status");
    const providerClosed = (status === "cancelled" || status === "failed") && result?.status !== "approved" && result?.status !== "provider-credit";
    return redirect(accountPaymentHref("en", result?.requestId ?? reference, returnTo, !topUp && !!returnTo, providerClosed));
  };
}
