import type { FixtureSnapshot } from "./fixture-snapshot.ts";
import { z } from "zod";
import { isSlipMarketSelection, slipMarketFamilies, type SlipMarketFamily } from "./slip-markets.ts";
import { totalDecimalOdds } from "./odds.ts";

export const tipsterStatuses = ["not_applied", "pending", "approved", "rejected", "suspended"] as const;
export const tipsterSlipStatuses = ["draft", "published", "hidden", "suspended"] as const;
export const tipsterTimeframes = [7, 15, 30, 90, 0] as const;
export const tipsterManualMarketFamilies = slipMarketFamilies;
export type TipsterManualMarketFamily = SlipMarketFamily;

/** Authorized projection of an immutable published selection for the shared slip rows. */
export type TipsterSlipSelectionView = Readonly<{
  fixtureId: string;
  kickoffAt: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  marketFamily: TipsterManualMarketFamily;
  outcome: string;
  line: number | null;
  oddsDecimal: string | null;
  /** Available on eligible drafts and publications that captured a forecast probability. */
  probability?: number | null;
  homeTeamLogoUrl: string | null;
  awayTeamLogoUrl: string | null;
  competitionLogoUrl: string | null;
  competitionCountry: string | null;
  competitionCountryFlagUrl: string | null;
  fixtureStatus: string;
  liveClock?: FixtureSnapshot["liveClock"];
  score: Readonly<{ home: number; away: number }> | null;
  selectionResult: "correct" | "incorrect" | "pending" | "void" | "unavailable";
}>;

export const tipsterApplicationSchema = z.object({
  nickname: z.string().trim().min(2).max(48),
  payoutProvider: z.enum(["mtn", "airtel"]),
  payoutPhone: z.string().trim().regex(/^256\d{9}$/u),
  payoutAccountHolder: z.string().trim().min(2).max(100),
});

export const tipsterSelectionInputSchema = z.object({
  fixtureId: z.uuid(),
  marketFamily: z.enum(tipsterManualMarketFamilies),
  outcome: z.string().min(1).max(32),
  line: z.number().finite().nullable().optional(),
  defaultBookmakerPrice: z.literal(true).optional(),
});

export const tipsterDraftSchema = z.object({
  priceUgx: z.number().int().min(0).max(100_000),
  selections: z.array(tipsterSelectionInputSchema).min(1).max(30),
}).superRefine((draft, context) => {
  const fixtures = new Set<string>();
  for (const [index, selection] of draft.selections.entries()) {
    if (!isSlipMarketSelection(selection.marketFamily, selection.outcome)) {
      context.addIssue({ code: "custom", path: ["selections", index, "outcome"], message: "Unsupported outcome." });
    }
    if (fixtures.has(selection.fixtureId)) {
      context.addIssue({ code: "custom", path: ["selections", index, "fixtureId"], message: "Choose one outcome per fixture." });
    }
    fixtures.add(selection.fixtureId);
    const line = /(?:^|[-:])(\d+\.\d+)$/u.exec(selection.outcome);
    if (selection.line != null && (!line || selection.line !== Number(line[1])))
      context.addIssue({ code: "custom", path: ["selections", index, "line"], message: "The line must match the selected outcome." });
  }
});

export type TipsterDraft = z.infer<typeof tipsterDraftSchema>;
export type TipsterSelectionInput = z.infer<typeof tipsterSelectionInputSchema>;

export function eligiblePrice(priceUgx: number, policy: Readonly<{ minimumPriceUgx: number; maximumPriceUgx: number; priceIncrementUgx: number }>): boolean {
  return Number.isSafeInteger(priceUgx) && (priceUgx === 0 || priceUgx >= policy.minimumPriceUgx && priceUgx <= policy.maximumPriceUgx
    && priceUgx % policy.priceIncrementUgx === 0);
}

export function tipsterSlipVisible({ priceUgx, owner, purchased, freeAccessPolicy, signedInMember }: {
  priceUgx: number; owner: boolean; purchased: boolean; freeAccessPolicy: string; signedInMember: boolean;
}): boolean {
  return owner || purchased || priceUgx === 0 && (freeAccessPolicy === "public" || signedInMember);
}

/** Projects the complete pick list only after the authorization decision is made. */
export function projectTipsterSlip<Metadata extends Record<string, unknown>, Selection>(metadata: Metadata, selections: readonly Selection[], visible: boolean) {
  return { ...metadata, selections: visible ? selections : null };
}

export function totalTipsterOdds(odds: readonly (string | null)[]): string | null {
  if (!odds.length || odds.some((price) => price === null)) return null;
  return totalDecimalOdds(odds as readonly string[]);
}

export type TipsterPickResult = "correct" | "incorrect" | "pending" | "void" | "cancelled" | "unavailable";
export type TipsterSlipResult = "won" | "lost" | "pending" | "void" | "cancelled";

/** Void legs are neutral beside graded picks; a slip is Void only when every leg is void. */
export function settleTipsterSlip(results: readonly TipsterPickResult[]): TipsterSlipResult {
  if (!results.length) return "pending";
  if (results.includes("incorrect")) return "lost";
  if (results.includes("pending") || results.includes("unavailable")) return "pending";
  if (results.includes("correct")) return "won";
  if (results.every((result) => result === "void")) return "void";
  return "cancelled";
}

export function tipsterWinRate(won: number, lost: number): number | null {
  const settled = won + lost;
  return settled > 0 ? Math.round((won / settled) * 10_000) / 100 : null;
}

export function tipsterSaleShares(grossUgx: number, shareBasisPoints = 6_000) {
  if (!Number.isSafeInteger(grossUgx) || grossUgx < 0 || !Number.isSafeInteger(shareBasisPoints) || shareBasisPoints < 0 || shareBasisPoints > 10_000) {
    throw new RangeError("Sale values are outside the supported range.");
  }
  const tipsterUgx = Math.floor(grossUgx * shareBasisPoints / 10_000);
  return Object.freeze({ grossUgx, tipsterUgx, platformGrossUgx: grossUgx - tipsterUgx });
}

export const tipsterPayoutStatuses = ["requested", "approved", "processing", "paid", "failed", "cancelled"] as const;
const payoutTransitions: Readonly<Record<typeof tipsterPayoutStatuses[number], readonly typeof tipsterPayoutStatuses[number][]>> = {
  requested: ["approved", "failed", "cancelled"],
  approved: ["processing", "failed", "cancelled"],
  processing: ["paid", "failed"],
  paid: [], failed: [], cancelled: [],
};

export function canTransitionTipsterPayout(from: string, to: string): boolean {
  return (payoutTransitions as Readonly<Record<string, readonly string[]>>)[from]?.includes(to) ?? false;
}
