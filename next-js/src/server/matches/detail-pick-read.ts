import "server-only";

import type { PublicExtendedMarketSnapshot } from "../../domain/extended-markets.ts";
import { legacyForecastOutcome } from "../../domain/legacy-goal-market-identities.ts";
import type { DetailPick, StoredDetailSnapshot } from "../../domain/match-detail.ts";
import { predictionPickCatalogue } from "../../domain/prediction-pick-catalogue.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { fixturePickRowsFromDecision, readFixturePickPredictions, readUnavailableFixturePickPredictions } from "../predictions/fixture-pick-store.ts";
import { storedRefreshResult } from "../predictions/publication-read.ts";
import { readExactPickSettlementEvaluator } from "./featured-settlement.ts";

type OfficialIdentity = Readonly<{ marketKey: string; selection: string }>;

/** Project the accepted run, or the latest explicit abstention for the active occurrence.
 * Earlier revisions can use their sealed decision or published probabilities as evidence. */
export async function readExactMatchDetailPicks(tx: Prisma.TransactionClient, fixtureId: string,
  snapshot: StoredDetailSnapshot | null, extended: PublicExtendedMarketSnapshot | null | undefined,
  official?: OfficialIdentity): Promise<DetailPick[] | undefined> {
  const revisionId = snapshot?.revisionId;
  const indexed = revisionId ? (await readFixturePickPredictions(tx, [revisionId])).get(revisionId)
    : (await readUnavailableFixturePickPredictions(tx, [fixtureId])).get(fixtureId);
  if (!snapshot && !indexed?.length) return undefined;
  const receipt = revisionId && !indexed?.length ? await tx.predictionRefreshResult.findFirst({ where: { revisionId, fixtureId, outcome: "published" },
    select: { id: true }, orderBy: { at: "desc" } }) : null;
  const sealed = receipt ? await storedRefreshResult(tx, receipt.id) : null;
  const stored = indexed ?? (sealed?.forecastDecision ? fixturePickRowsFromDecision(sealed) : []);
  const keyed = new Map(stored.map((pick) => [`${pick.marketKey}~${pick.pickKey}`, pick]));
  const legacy = new Map(snapshot?.markets.map(({ market }) => [market.family, market.probabilities as Readonly<Record<string, number>>]));
  const goals = new Map(extended?.markets.filter(({ source }) => source !== "market-implied").map(({ key, selections }) =>
    [key, new Map(selections.map(({ key: selection, probability }) => [selection, probability]))]));
  const settle = await readExactPickSettlementEvaluator(tx, fixtureId, snapshot?.cycleId);
  return predictionPickCatalogue.map(({ marketKey, pickKey }): DetailPick => {
    const storedPick = keyed.get(`${marketKey}~${pickKey}`), alias = legacyForecastOutcome(marketKey, pickKey);
    const selection = { marketKey, pickKey, settlement: settle?.({ key: marketKey, selection: pickKey }).status ?? "pending",
      official: official?.marketKey === marketKey && official.selection === pickKey } as const;
    const historicalEstimate = alias ? legacy.get(alias.family)?.[alias.selection] : goals.get(marketKey)?.get(pickKey);
    const probability = storedPick ? storedPick.probability : historicalEstimate;
    return probability == null
      ? { ...selection, status: "unavailable", probability: null, confidence: null,
        unavailableReason: storedPick?.unavailableReason ?? "historical-pick-unavailable" }
      : { ...selection, status: "estimated", probability, confidence: storedPick?.confidence ?? null };
  });
}
