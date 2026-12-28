import "server-only";

import { launchOddsGroup, launchOddsMapping } from "../../domain/odds-markets.ts";
import { recommendationPolicy, type RecommendationQuote } from "../../domain/recommendation.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { resolveReferenceOdds, type ReferenceOddsOffer } from "../../domain/reference-odds.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { EvidenceContext } from "../evidence/evidence-contract.ts";
import { freezeEvidence } from "../evidence/evidence-input.ts";
import { assertHistorySeal, historyJson } from "../predictions/history-read.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { storedOddsBatchSchema, frozenOffers, oddsValuesHash, type StoredOddsSnapshot } from "./odds-mysql-store.ts";
import type { OddsBatchBody } from "./odds-contract.ts";

type Sealed = Readonly<{ body: unknown; validIntegrity: unknown }>;
/** Pure conversion: only the currently observed bet manifest can make an older unchanged snapshot usable.
 * It never copies bookmaker-implied probabilities into a forecast and never renews the original source clocks. */
export function recommendationQuotesFromSnapshots(input: Readonly<{
  context: EvidenceContext; bookmakerId: number; freshnessMs: number; batch: OddsBatchBody;
  snapshots: readonly StoredOddsSnapshot[]; catalog: ReadonlyMap<number, string>; permitted: boolean;
}>): readonly RecommendationQuote[] {
  const { context, batch } = input, cutoff = context.cutoffAt;
  const entry = batch.fixtures.find((fixture) => fixture.externalId === context.externalFixtureId);
  const manifest = [entry?.quoteManifest, ...(entry?.additionalQuoteManifests ?? [])].find((book) => book?.bookmakerId === input.bookmakerId);
  if (!input.permitted || batch.kind !== "prices" || batch.receivedAt > cutoff || entry?.outcome !== "apply" ||
    !manifest || manifest.bookmakerId !== input.bookmakerId || manifest.kickoffAt !== context.kickoffAt || input.freshnessMs <= 0) return [];
  const quotes: RecommendationQuote[] = [];
  for (const mapping of launchOddsMapping) {
    const observed = manifest.bets.filter((bet) => bet.betId === mapping.betId);
    const snapshot = input.snapshots.find((row) => row.betId === mapping.betId);
    if (observed.length !== 1 || !snapshot || snapshot.fixtureId !== context.fixtureId || snapshot.bookmakerId !== input.bookmakerId ||
      snapshot.retrievedAt > cutoff || cutoff - snapshot.retrievedAt > Math.min(input.freshnessMs, recommendationPolicy.quoteMaxAgeMs) ||
      snapshot.retainUntil < cutoff || snapshot.providerUpdatedAt !== null && snapshot.providerUpdatedAt > snapshot.retrievedAt ||
      snapshot.valuesHash !== observed[0]!.valuesHash || snapshot.valuesHash !== oddsValuesHash(snapshot.values) ||
      snapshot.betName !== observed[0]!.betName) continue;
    const group = launchOddsGroup(mapping, { betId: snapshot.betId, betName: snapshot.betName, values: snapshot.values }, input.catalog.get(mapping.betId));
    if (!group) continue;
    for (const selection of group.selections) quotes.push({ fixtureId: context.fixtureId, fixtureVersion: String(context.fixtureVersion),
      homeTeamId: context.home.teamId, awayTeamId: context.away.teamId, family: mapping.family, selection: selection.selection,
      period: publicPolicy.matchPeriod, line: mapping.line === null ? null : Number(mapping.line), bookmakerId: snapshot.bookmakerId,
      decimal: selection.price.text, snapshotId: snapshot.id, observedAt: snapshot.retrievedAt, providerUpdatedAt: snapshot.providerUpdatedAt,
      observationReceiptId: batch.id,
      permitted: true, suspended: false });
  }
  return freezeEvidence(quotes);
}

/** Permitted internal read, independent of public odds display. No network request or mutable public price is used.
 * Changed state after the frozen evidence cutoff is conservatively unavailable; replay uses the sealed decision. */
export function createRecommendationQuoteLoader(database: DatabaseRuntime, options: Readonly<{
  bookmakerId: number; freshnessMs: number; expectedPolicyHash: string; verifyInternalUse(): boolean;
  fallbackBookmakerIds?: readonly number[];
}>) {
  return async (context: EvidenceContext): Promise<readonly RecommendationQuote[]> => {
    if (!provenTrue(options.verifyInternalUse)) return [];
    return database.query(async (tx) => {
      const fixture = await tx.footballFixture.findUnique({ where: { id: context.fixtureId },
        select: { provider: true, externalId: true, homeTeamId: true, awayTeamId: true, kickoff: true, dataVersion: true } });
      if (!fixture || fixture.provider !== context.provider || fixture.externalId !== BigInt(context.externalFixtureId) ||
        fixture.homeTeamId !== context.home.teamId || fixture.awayTeamId !== context.away.teamId || fixture.kickoff?.getTime() !== context.kickoffAt ||
        fixture.dataVersion < context.fixtureVersion) return [];
      const state = await tx.fixtureOddsState.findUnique({ where: { fixtureId: context.fixtureId } });
      if (!state || state.policyHash !== options.expectedPolicyHash || state.withdrawnAt !== null ||
        state.lastRetrievedAt.getTime() > context.cutoffAt || context.cutoffAt - state.lastRetrievedAt.getTime() > options.freshnessMs) return [];
      const catalogRow = (await tx.$queryRaw<Sealed[]>`SELECT body, integrity=SHA2(CAST(body AS CHAR),256) AS validIntegrity
        FROM OddsImportBatch WHERE scopeKey='bets' AND kind='bets' AND status='complete' AND receivedAt<=${new Date(context.cutoffAt)}
        ORDER BY receivedAt DESC,id DESC LIMIT 1`)[0];
      if (!catalogRow) return [];
      assertHistorySeal(catalogRow.validIntegrity);
      const catalog = storedOddsBatchSchema.parse(historyJson(catalogRow.body));
      const snapshots = (await frozenOffers(tx, [{ fixtureId: context.fixtureId, externalId: fixture.externalId,
        kickoff: fixture.kickoff }], context.cutoffAt, launchOddsMapping.map(mapping => mapping.betId))).get(context.fixtureId) ?? [];
      if (!provenTrue(options.verifyInternalUse)) return [];
      const catalogById = new Map(catalog.catalog.map(({ id, name }) => [id, name]));
      const comparable = new Map<string, (ReferenceOddsOffer & { quote: RecommendationQuote })[]>();
      for (const snapshot of snapshots) {
        const { batch, bookmakerId, primaryBookmakerId } = snapshot;
        if (batch.policyHash !== options.expectedPolicyHash || primaryBookmakerId !== options.bookmakerId) continue;
        const quotes = recommendationQuotesFromSnapshots({ context, bookmakerId, freshnessMs: options.freshnessMs,
          batch, snapshots: [snapshot], catalog: catalogById, permitted: true });
        for (const quote of quotes) {
          const mapping = launchOddsMapping.find(({ family }) => family === quote.family)!;
          const key = `${quote.family}:${quote.selection}`;
          const offers = comparable.get(key) ?? [];
          offers.push({ quote, fixtureId: context.fixtureId, period: "full-time", phase: "pre-match",
            marketId: mapping.betId, marketName: mapping.betName, label: quote.selection, line: mapping.line, playerId: null, teamId: null,
            sourceId: `api-football:bookmaker:${bookmakerId}`, bookmakerId, state: "open", price: quote.decimal,
            observedAt: quote.observedAt, checkedAt: quote.observedAt, providerUpdatedAt: quote.providerUpdatedAt });
          comparable.set(key, offers);
        }
      }
      return freezeEvidence([...comparable.values()].flatMap((offers) => {
        const resolved = resolveReferenceOdds(offers[0]!, offers, { preferredBookmakerId: options.bookmakerId,
          fallbackBookmakerIds: options.fallbackBookmakerIds ?? [], asOf: context.cutoffAt,
          freshnessMs: Math.min(options.freshnessMs, recommendationPolicy.quoteMaxAgeMs) });
        return resolved.state === "available" ? [resolved.offer.quote] : [];
      }));
    });
  };
}
