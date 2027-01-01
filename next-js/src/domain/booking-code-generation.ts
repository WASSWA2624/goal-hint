import { z } from "zod";
import { tipsterManualMarketFamilies } from "./tipster-slips.ts";

const pick = z.strictObject({ fixtureId: z.uuid(), marketFamily: z.enum(tipsterManualMarketFamilies), outcome: z.string().min(1).max(32) });

export const bookingCodeGenerationSchema = z.strictObject({
  bookmakerKey: z.string().regex(/^[a-z0-9._-]{1,64}$/u),
  requestId: z.uuid(),
  verifyIntent: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  slipCode: z.string().regex(/^TS[A-F0-9]{16}$/u).optional(),
  goalHintSlipId: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  draftId: z.uuid().optional(),
  privateSlipId: z.uuid().optional(),
  picks: z.array(pick).min(1).max(30).optional(),
}).superRefine((input, context) => {
  if (Number(!!input.slipCode) + Number(!!input.goalHintSlipId) + Number(!!input.draftId) +
      Number(!!input.privateSlipId) + Number(!!input.picks) !== 1)
    context.addIssue({ code: "custom", path: ["draftId"], message: "Choose one slip source." });
  const fixtures = new Set<string>();
  for (const [index, item] of (input.picks ?? []).entries()) {
    if (fixtures.has(item.fixtureId)) context.addIssue({ code: "custom", path: ["picks", index, "fixtureId"], message: "Choose one pick per fixture." });
    fixtures.add(item.fixtureId);
  }
});

export type BookingCodeGenerationRequest = z.infer<typeof bookingCodeGenerationSchema>;
export type ManageBetCodesExclusion = Readonly<{ fixtureId: string; match: string; reason: string }>;
export type ManageBetCodesBooking = Readonly<{ intentId: string; code: string; totalOdds: string; verified: true; exclusions: readonly ManageBetCodesExclusion[] }>;
