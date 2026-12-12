import "server-only";

import { z } from "zod";
import { validFlutterwaveAuthorizationUrl, type FlutterwaveMode, type FlutterwaveNetwork } from "../../domain/flutterwave-checkout.ts";
import { readLimitedBody } from "../http/private-http.ts";

export { flutterwaveSessionMinutes, validFlutterwaveCheckoutUrl } from "../../domain/flutterwave-checkout.ts";

const api = "https://api.flutterwave.com/v3/";
export const flutterwaveReference = z.uuid();
export const flutterwaveTransactionId = z.union([z.string(), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform(String).pipe(z.string().regex(/^[1-9]\d{0,19}$/u));

export type FlutterwaveTransaction = Readonly<{
  id: string; reference: string; status: string; amountUgx: number; chargedAmountUgx?: number; currency: string; paidAt: Date | null;
}>;
type FlutterwaveLookup = { kind: "found"; transaction: FlutterwaveTransaction } | { kind: "missing" | "unconfirmed" };
export type FlutterwaveClient = Readonly<{
  create(input: { reference: string; amountUgx: number; email: string; phone: string; network?: FlutterwaveNetwork; redirectUrl: string }): Promise<string>;
  lookup(reference: string, transactionId?: string): Promise<FlutterwaveLookup>;
  verify(reference: string, transactionId?: string): Promise<FlutterwaveTransaction | null>;
}>;

export class FlutterwaveStartRefused extends Error {
  constructor() {
    super("Flutterwave refused to start this payment.");
    this.name = "FlutterwaveStartRefused";
  }
}

const chargeResponse = z.object({ status: z.literal("success"), meta: z.object({
  authorization: z.object({ mode: z.literal("redirect"), redirect: z.string() }),
}) });
const errorResponse = z.object({ status: z.literal("error"), message: z.string(), data: z.null() });
const verificationResponse = z.object({ status: z.literal("success"), data: z.object({
  id: flutterwaveTransactionId, tx_ref: z.string(), status: z.string(), amount: z.number().int().nonnegative(),
  charged_amount: z.number().int().nonnegative().optional(),
  currency: z.string(), created_at: z.iso.datetime({ offset: true }).optional(),
}) });

/** v3 Uganda Mobile Money charges the server-supplied number and returns a provider authorization step. */
export function createFlutterwaveClient(secretKey: string, mode: FlutterwaveMode, transport: typeof fetch = fetch): FlutterwaveClient {
  const unavailable = () => new Error("Flutterwave is temporarily unavailable.");
  async function call(path: string, init?: RequestInit) {
    try {
      const response = await transport(new URL(path, api), {
        ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(9_000),
        headers: { Authorization: `Bearer ${secretKey}`, Accept: "application/json", ...init?.headers },
      });
      if (!response.ok && ![400, 401, 404].includes(response.status)) throw unavailable();
      const body = await readLimitedBody(response, 64 * 1024, { deadlineMs: 9_000 });
      if (!body) throw unavailable();
      return { status: response.status, ok: response.ok,
        body: body.length ? JSON.parse(new TextDecoder().decode(body)) as unknown : null };
    } catch { throw unavailable(); }
  }

  async function lookup(reference: string, transactionId?: string): Promise<FlutterwaveLookup> {
    if (!flutterwaveReference.safeParse(reference).success || transactionId && !flutterwaveTransactionId.safeParse(transactionId).success)
      return { kind: "unconfirmed" };
    const path = transactionId ? `transactions/${transactionId}/verify`
      : `transactions/verify_by_reference?${new URLSearchParams({ tx_ref: reference })}`;
    const { status, ok, body } = await call(path);
    const error = errorResponse.safeParse(body);
    if (!transactionId && (status === 400 || status === 404) && error.success && error.data.message === "No transaction was found for this id")
      return { kind: "missing" };
    if (status === 404) return { kind: "unconfirmed" };
    const response = verificationResponse.safeParse(body);
    if (!ok || !response.success) throw unavailable();
    const data = response.data.data;
    return { kind: "found", transaction: { id: data.id, reference: data.tx_ref, status: data.status, amountUgx: data.amount, currency: data.currency,
      ...(data.charged_amount === undefined ? {} : { chargedAmountUgx: data.charged_amount }),
      paidAt: data.created_at ? new Date(data.created_at) : null } };
  }

  return Object.freeze({
    async create({ reference, amountUgx, email, phone, network, redirectUrl }) {
      const { status, ok, body } = await call("charges?type=mobile_money_uganda", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          tx_ref: reference, amount: amountUgx, currency: "UGX", redirect_url: redirectUrl,
          email, phone_number: `+${phone}`, ...(network ? { network: network.toUpperCase() } : {}),
        }),
      });
      const error = errorResponse.safeParse(body);
      if (status === 401 && error.success && error.data.message === "Authorization required") throw new FlutterwaveStartRefused();
      const response = chargeResponse.safeParse(body);
      const authorization = response.success ? response.data.meta.authorization.redirect : null;
      if (!ok || !authorization || !validFlutterwaveAuthorizationUrl(authorization, mode)) throw new Error("Flutterwave checkout is temporarily unavailable.");
      return authorization;
    },
    lookup,
    async verify(reference, transactionId) {
      const result = await lookup(reference, transactionId);
      return result.kind === "found" ? result.transaction : null;
    },
  });
}
