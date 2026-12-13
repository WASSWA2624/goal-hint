import "server-only";

import { z } from "zod";
import { checkoutRules } from "../../domain/checkout.ts";
import { readLimitedBody } from "../http/private-http.ts";

const initiateUrl = "https://payments.shulekeeper.com/api/v1/payments/initiate";
export const shulekeeperReference = z.uuid();
export const shulekeeperTransactionId = z.string().regex(/^[A-Za-z0-9._~-]{1,40}$/u);
export const shulekeeperPhone = z.string().regex(/^2567\d{8}$/u);
export const shulekeeperAmount = z.number().int().positive().max(checkoutRules.maximumUgx);

const createInput = z.object({ reference: shulekeeperReference, amountUgx: shulekeeperAmount, phone: shulekeeperPhone });
const acceptedCharge = z.object({ id: shulekeeperTransactionId, reference: shulekeeperReference, status: z.literal("PENDING") });

export type ShulekeeperClient = Readonly<{
  create(input: z.infer<typeof createInput>): Promise<string>;
}>;

export type ShulekeeperPayment = Readonly<{
  id: string; reference: string; phone: string; amountUgx: number; currency: "UGX"; paidAt: Date;
}>;

export function createShulekeeperClient(apiKey: string, transport: typeof fetch = fetch): ShulekeeperClient {
  return Object.freeze({
    async create(input) {
      const request = createInput.safeParse(input);
      if (!request.success) throw new Error("Invalid ShuleKeeper payment details.");
      const { reference, amountUgx, phone } = request.data;
      try {
        const response = await transport(initiateUrl, {
          method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(9_000),
          headers: { Accept: "application/json", "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({ externalId: reference, telephoneNumber: phone, amount: amountUgx }),
        });
        if (response.status !== 202) {
          await response.body?.cancel();
          throw new Error();
        }
        const bytes = await readLimitedBody(response, 16 * 1024, { deadlineMs: 9_000 });
        if (!bytes) throw new Error();
        const charge = acceptedCharge.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
        if (!charge.success || charge.data.reference !== reference) throw new Error();
        return charge.data.id;
      } catch {
        // The provider only documents its accepted response. A lost or unexpected response can still follow a charge.
        throw new Error("ShuleKeeper payment initiation could not be confirmed.");
      }
    },
  });
}
