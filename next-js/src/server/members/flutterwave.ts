import "server-only";

import { z } from "zod";
import { validFlutterwaveAuthorizationUrl, type FlutterwaveMode, type FlutterwaveNetwork } from "../../domain/flutterwave-checkout.ts";
import { readLimitedBody } from "../http/private-http.ts";

export { validFlutterwaveCheckoutUrl } from "../../domain/flutterwave-checkout.ts";

const api = "https://api.flutterwave.com/v3/";
export const flutterwaveSessionMinutes = 30;
export const flutterwaveReference = z.uuid();
export const flutterwaveTransactionId = z.union([z.string(), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform(String).pipe(z.string().regex(/^[1-9]\d{0,19}$/u));

export type FlutterwaveTransaction = Readonly<{
  id: string; reference: string; status: string; amountUgx: number; chargedAmountUgx?: number; currency: string; paidAt: Date | null;
}>;
export type FlutterwaveClient = Readonly<{
  create(input: { reference: string; amountUgx: number; email: string; phone: string; network: FlutterwaveNetwork; redirectUrl: string }): Promise<string>;
  verify(reference: string, transactionId?: string): Promise<FlutterwaveTransaction | null>;
}>;

const chargeResponse = z.object({ status: z.literal("success"), meta: z.object({
  authorization: z.object({ mode: z.literal("redirect"), redirect: z.string() }),
}) });
const verificationResponse = z.object({ status: z.literal("success"), data: z.object({
  id: flutterwaveTransactionId, tx_ref: z.string(), status: z.string(), amount: z.number().int().nonnegative(),
  charged_amount: z.number().int().nonnegative().optional(),
  currency: z.string(), created_at: z.iso.datetime({ offset: true }).optional(),
}) });

/** v3 Uganda Mobile Money charges the server-supplied number and returns a provider authorization step. */
export function createFlutterwaveClient(secretKey: string, mode: FlutterwaveMode, transport: typeof fetch = fetch): FlutterwaveClient {
  async function call(path: string, init?: RequestInit) {
    try {
      const response = await transport(new URL(path, api), {
        ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(9_000),
        headers: { Authorization: `Bearer ${secretKey}`, Accept: "application/json", ...init?.headers },
      });
      if (response.status === 404 && !init) return null;
      if (!response.ok) throw new Error();
      const body = await readLimitedBody(response, 64 * 1024, { deadlineMs: 9_000 });
      if (!body) throw new Error();
      return JSON.parse(new TextDecoder().decode(body)) as unknown;
    } catch { throw new Error("Flutterwave is temporarily unavailable."); }
  }

  return Object.freeze({
    async create({ reference, amountUgx, email, phone, network, redirectUrl }) {
      const response = chargeResponse.safeParse(await call("charges?type=mobile_money_uganda", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          tx_ref: reference, amount: amountUgx, currency: "UGX", redirect_url: redirectUrl,
          email, phone_number: `+${phone}`, network: network.toUpperCase(),
        }),
      }));
      const authorization = response.success ? response.data.meta.authorization.redirect : null;
      if (!authorization || !validFlutterwaveAuthorizationUrl(authorization, mode))
        throw new Error("Flutterwave checkout is temporarily unavailable.");
      return authorization;
    },
    async verify(reference, transactionId) {
      if (!flutterwaveReference.safeParse(reference).success || transactionId && !flutterwaveTransactionId.safeParse(transactionId).success) return null;
      const path = transactionId ? `transactions/${transactionId}/verify`
        : `transactions/verify_by_reference?${new URLSearchParams({ tx_ref: reference })}`;
      const body = await call(path);
      if (body === null) return null;
      const response = verificationResponse.safeParse(body);
      if (!response.success) throw new Error("Flutterwave verification is temporarily unavailable.");
      const data = response.data.data;
      return { id: data.id, reference: data.tx_ref, status: data.status, amountUgx: data.amount, currency: data.currency,
        ...(data.charged_amount === undefined ? {} : { chargedAmountUgx: data.charged_amount }),
        paidAt: data.created_at ? new Date(data.created_at) : null };
    },
  });
}
