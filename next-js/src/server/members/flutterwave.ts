import "server-only";

import { decimalAmount, isCountry, markets, minorUnits, wholeAmount } from "../../domain/payment-markets.ts";
import { cardCountries, directCharges, memberCountry } from "./payment-markets.ts";
import { z } from "zod";
import { flutterwaveSessionMinutes, validFlutterwaveCheckoutUrl, validFlutterwaveAuthorizationUrl, type FlutterwaveMode } from "../../domain/flutterwave-checkout.ts";
import { readLimitedBody } from "../http/private-http.ts";

export { flutterwaveSessionMinutes, validFlutterwaveCheckoutUrl } from "../../domain/flutterwave-checkout.ts";

const api = "https://api.flutterwave.com/v3/";
export const flutterwaveReference = z.uuid();
export const flutterwaveTransactionId = z.union([z.string(), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform(String).pipe(z.string().regex(/^[1-9]\d{0,19}$/u));

export type FlutterwaveTransaction = Readonly<{
  merchantId?: string; paymentType?: string;
  id: string; reference: string; status: string; amountUgx: number; chargedAmountUgx?: number; currency: string; paidAt: Date | null;
}>;
type FlutterwaveLookup = { kind: "found"; transaction: FlutterwaveTransaction } | { kind: "missing" | "unconfirmed" };
export type FlutterwaveClient = Readonly<{
  create(input: { country: string; payerRoute: string | null; reference: string; amountUgx: number; email: string; phone: string; redirectUrl: string }): Promise<string | null>;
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
  id: flutterwaveTransactionId, tx_ref: z.string(), status: z.string(), amount: z.string(),
  charged_amount: z.string().optional(), account_id: flutterwaveTransactionId.optional(), payment_type: z.string().optional(),
  currency: z.string(), created_at: z.iso.datetime({ offset: true }).optional(),
}) });

/** Old direct UGX transactions predate the merchant ID snapshot. New requests always require it. */
export function matchesFlutterwaveIntent(row: { merchantId: string | null; payerRoute: string | null; currency: string; country: string },
  transaction: FlutterwaveTransaction) {
  if (!isCountry(row.country) || markets[row.country].currency !== row.currency || transaction.currency !== row.currency) return false;
  if (!row.merchantId) return row.currency === "UGX" && row.payerRoute !== "card";
  if (transaction.merchantId !== row.merchantId) return false;
  return row.payerRoute === "card" ? transaction.paymentType === "card"
    : row.payerRoute === "registered" && !!directCharges[row.country]
      && (row.country === "KE" ? transaction.paymentType === "mpesa" : transaction.paymentType?.startsWith("mobilemoney") === true);
}

/** v3 Standard handles all card authentication. Mobile money uses a server-bound phone. */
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
        body: body.length ? JSON.parse(new TextDecoder().decode(body), (key, value: unknown, context?: { source?: string }) =>
          (key === "amount" || key === "charged_amount") && typeof value === "number" ? context?.source ?? String(value) : value) as unknown : null };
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
    const units = (amount: string) => minorUnits(amount.replace(/\.0+$/u, ""), data.currency);
    const amount = units(data.amount);
    const charged = data.charged_amount === undefined ? undefined : units(data.charged_amount);
    if (amount === null || charged === null) return { kind: "unconfirmed" };
    return { kind: "found", transaction: { id: data.id, reference: data.tx_ref, status: data.status, amountUgx: amount, currency: data.currency,
      ...(data.account_id && { merchantId: data.account_id }), ...(data.payment_type && { paymentType: data.payment_type }),
      ...(charged === undefined ? {} : { chargedAmountUgx: charged }),
      paidAt: data.created_at ? new Date(data.created_at) : null } };
  }

  return Object.freeze({
    async create({ country, payerRoute, reference, amountUgx, email, phone, redirectUrl }) {
      if (!isCountry(country) || memberCountry(phone) !== country || !Number.isSafeInteger(amountUgx) || amountUgx <= 0) throw unavailable();
      const currency = markets[country].currency, card = payerRoute === "card";
      const charge = directCharges[country], amount = decimalAmount(amountUgx, currency);
      if (card ? !cardCountries.has(country) : !charge || payerRoute !== "registered" || !wholeAmount(amountUgx, currency)) throw unavailable();
      const payload = card ? {
        tx_ref: reference, amount, currency, redirect_url: redirectUrl, payment_options: "card",
        customer: { email, phone_number: "+" + phone }, configuration: { session_duration: flutterwaveSessionMinutes },
      } : {
        tx_ref: reference, amount: Number(amount), currency, email, phone_number: phone,
        ...(charge === "mobile_money_franco" && { country }),
        ...(country === "TZ" && { redirect_url: redirectUrl }),
      };
      const result = await call(card ? "payments" : "charges?type=" + charge, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const error = errorResponse.safeParse(result.body);
      if (result.status === 401 && error.success && error.data.message === "Authorization required") throw new FlutterwaveStartRefused();
      if (!result.ok) throw unavailable();
      if (card) {
        const response = z.object({ status: z.literal("success"), data: z.object({ link: z.string() }) }).safeParse(result.body);
        if (!response.success || !validFlutterwaveCheckoutUrl(response.data.data.link, mode)
          || !new URL(response.data.data.link).pathname.startsWith("/v3/hosted/pay/")) throw unavailable();
        return response.data.data.link;
      }
      const authorization = chargeResponse.safeParse(result.body);
      if (authorization.success && validFlutterwaveAuthorizationUrl(authorization.data.meta.authorization.redirect, mode))
        return authorization.data.meta.authorization.redirect;
      // A handset prompt may have no redirect. Only verification can settle this reference.
      if (z.object({ status: z.literal("success"), data: z.object({ tx_ref: z.literal(reference) }) }).safeParse(result.body).success) return null;
      throw unavailable();
    },
    lookup,
    async verify(reference, transactionId) {
      const result = await lookup(reference, transactionId);
      return result.kind === "found" ? result.transaction : null;
    },
  });
}
