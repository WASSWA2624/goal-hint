import "server-only";
import { availabilityCondition, availabilityJoin } from "../slips/availability-store.ts";

import { feedAutomaticMarketGroups, feedMarketPickId, feedMarketPickIdentity, feedPicksForMarketGroup } from "../../domain/feed-market-picks.ts";
import { filtersPublishedFeedOutcomes, isAnyMarkets, isAnyProbability, probabilityFraction, type FeedQuery } from "../../domain/feed-query.ts";
import { isSupportedRegulationGoalMarket, registeredForecastGoalMarkets } from "../../domain/goal-market-definitions.ts";
import { supportedPredictionPicks } from "../../domain/prediction-pick-catalogue.ts";
import { legacyGoalMarketIdentities } from "../../domain/legacy-goal-market-identities.ts";
import { LOCAL_FIRST_MARKET_REGISTRY_VERSION, SCORE_LOCAL_FIRST_MARKET_REGISTRY_VERSION } from "../../domain/market-registry.ts";
import { isMarketFamily, marketSelections, type MarketSource } from "../../domain/markets.ts";
import { LOCAL_FIRST_FORECAST_CASCADE, SCORE_LOCAL_FIRST_FORECAST_CASCADE } from "../fallback/fallback-contract.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { activeNovemberReplaySql } from "../intelligence/november-replay-store.ts";
import { minimumFixturePrice } from "../odds/odds-read.ts";
import { preMatchReferenceOddsFreshMs } from "../../domain/reference-odds.ts";
import type { FeedAutomaticPick } from "./feed-automatic-picks.ts";
import type { FeedBaselinePick } from "./matches-baseline.ts";
import type { FeedManualQuote } from "./feed-manual-quotes.ts";

const launch = Object.entries(legacyGoalMarketIdentities);
const canonicalMarket = Prisma.sql`CASE mp.family ${Prisma.join(launch.map(([family, { key }]) => Prisma.sql`WHEN ${family} THEN ${key}`), " ")} END`;
const canonicalSelection = Prisma.sql`CASE mp.selection ${Prisma.join(launch.flatMap(([, { choices }]) =>
  Object.entries(choices).filter(([canonical, previous]) => canonical !== previous)
    .map(([canonical, previous]) => Prisma.sql`WHEN ${previous} THEN ${canonical}`)), " ")} ELSE mp.selection END`;
const decisionMarket = Prisma.sql`REPLACE(JSON_UNQUOTE(JSON_SEARCH(receipt.resultJson,'one',${canonicalMarket},
  NULL,'$.forecastDecision.markets[*].marketKey')),'.marketKey','')`;
const decisionAttribute = (attribute: string) => Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(receipt.resultJson,CONCAT(${decisionMarket},${attribute})))`;

/** Exact forecast sources. Aliases are mp/ep for picks and f for the owning occurrence. */
export const exactLegacyFeedPickSource = Prisma.sql`mp.available=TRUE AND (mp.source IN ('ai','local-engine') OR
  (mp.source='api-football' AND EXISTS (
    SELECT 1 FROM PredictionSet accepted JOIN PredictionRefreshResult receipt
      ON receipt.fixtureId=f.id AND receipt.cycleId=f.activeCycleId AND receipt.revisionId=accepted.id
      AND receipt.at=accepted.publishedAt AND receipt.outcome='published' AND receipt.reason='accepted'
    WHERE accepted.id=mp.setId AND accepted.fixtureId=f.id AND accepted.cycleId=f.activeCycleId
      AND receipt.integrity=SHA2(CAST(receipt.resultJson AS CHAR),256)
      AND (JSON_UNQUOTE(JSON_EXTRACT(accepted.candidateJson,'$.audit.sourceCascade')),
        JSON_UNQUOTE(JSON_EXTRACT(receipt.resultJson,'$.forecastDecision.registryVersion'))) IN (
        (${LOCAL_FIRST_FORECAST_CASCADE},${LOCAL_FIRST_MARKET_REGISTRY_VERSION}),
        (${SCORE_LOCAL_FIRST_FORECAST_CASCADE},${SCORE_LOCAL_FIRST_MARKET_REGISTRY_VERSION}))
      AND JSON_UNQUOTE(JSON_EXTRACT(mp.payloadJson,'$.provenance.kind'))='api-football'
      AND JSON_UNQUOTE(JSON_EXTRACT(mp.payloadJson,'$.provenance.source.provider'))='api-football'
      AND JSON_UNQUOTE(JSON_EXTRACT(mp.payloadJson,'$.provenance.source.endpoint'))='predictions'
      AND JSON_UNQUOTE(JSON_EXTRACT(mp.payloadJson,'$.provenance.source.externalFixtureId'))=CAST(f.externalId AS CHAR)
      AND JSON_UNQUOTE(JSON_EXTRACT(receipt.resultJson,'$.forecastDecision.version'))='prematch-forecast-decision-v2'
      AND JSON_UNQUOTE(JSON_EXTRACT(receipt.resultJson,'$.forecastDecision.status'))='estimated'
      AND ${decisionAttribute(".source")}='api-football'
      AND ${decisionAttribute(".confidence.status")}='provider-trusted'
      AND ${decisionAttribute(".recommendation.selection")}=${canonicalSelection}
  )))`;
export const exactExtendedFeedPickSource = Prisma.sql`ep.source IN ('ai-score-distribution','local-poisson')
  AND ep.marketKey NOT IN (${Prisma.join(launch.map(([, { key }]) => key))})`;

const registry = registeredForecastGoalMarkets(true);
// Each compact, sealed replay contains at most 256 markets. Only active replay rows expand this small ordinal relation.
const digits = Prisma.join(Array.from({ length: 16 }, (_, number) => Prisma.sql`SELECT ${number} AS ordinal`), " UNION ALL ");
const ordinals = Prisma.sql`(SELECT lo.ordinal+16*hi.ordinal AS ordinal FROM (${digits}) lo CROSS JOIN (${digits}) hi)`;
export function exactFeedPicks(query: FeedQuery, independent = false) {
  const all = isAnyMarkets(query.markets);
  const ids = new Set([...(query.marketPicks ?? []), ...(query.marketAll ?? []).flatMap(feedPicksForMarketGroup)]);
  if (independent) {
    if (filtersPublishedFeedOutcomes(query)) {
      for (const group of feedAutomaticMarketGroups(query)) {
        for (const id of feedPicksForMarketGroup(group)) {
          const pick = feedMarketPickIdentity(id);
          if (pick && isSupportedRegulationGoalMarket(pick.marketKey)) ids.add(id);
        }
      }
    } else {
      for (const { marketKey, pickKey } of supportedPredictionPicks) {
        const id = feedMarketPickId(marketKey, pickKey);
        if (id) ids.add(id);
      }
    }
  }
  return [...ids].flatMap((id) => {
    const pick = feedMarketPickIdentity(id);
    return pick && (all || query.markets.some((family) => family === pick.family)) ? [pick] : [];
  });
}

function requestedOutcomes(market: Prisma.Sql, selection: Prisma.Sql,
  manual: readonly Readonly<{ marketKey: string; selection: string }>[]): Prisma.Sql {
  return manual.length ? Prisma.sql`(${market},${selection}) IN (${Prisma.join(manual.map(({ marketKey, selection: pick }) =>
    Prisma.sql`(${marketKey},${pick})`))})` : Prisma.sql`FALSE`;
}

export type FeedSelectedPick = Readonly<{
  marketKey: string; selection: string; probability: number; source: MarketSource; priceHundredths: number | null;
  confidence?: number | null; exactPrice?: string | undefined;
}>;
export const selectedFeedPickColumns = Prisma.sql`feedPick.marketKey,feedPick.selection,feedPick.probability,
  feedPick.source,feedPick.priceHundredths,feedPick.confidence,feedPick.exactPrice`;

/** A stored public price still belongs to a verified observation of the current kickoff. */
export function verifiedProjectedOdds(price: Prisma.Sql, fixture: Prisma.Sql, asOf: number | undefined) {
  if (asOf === undefined) return Prisma.empty;
  const at = new Date(asOf), fresh = preMatchReferenceOddsFreshMs * 1000;
  return Prisma.sql`AND ${price}.basis='bookmaker' AND ${price}.snapshotId IS NOT NULL
    AND ${price}.retrievedAt<${fixture}.kickoff AND ${price}.retrievedAt<=${at}
    AND (${price}.providerUpdatedAt IS NULL OR ${price}.providerUpdatedAt<=${price}.retrievedAt)
    AND NOT EXISTS (SELECT 1 FROM FixtureLifecycleState started WHERE started.fixtureId=${fixture}.id
      AND started.actualStartedAt<=${price}.retrievedAt)
    AND LEAST(${price}.retrievedAt,COALESCE(${price}.providerUpdatedAt,${price}.retrievedAt))>=
      DATE_SUB(LEAST(${fixture}.kickoff,${at}),INTERVAL ${fresh} MICROSECOND)
    AND EXISTS (SELECT 1 FROM FixtureOddsState priceState
      JOIN OddsImportBatch priceReceipt ON priceReceipt.id=priceState.latestBatchId AND priceReceipt.policyHash=priceState.policyHash
      JOIN ProviderOddsSnapshot priceSnapshot ON priceSnapshot.fixtureId=priceState.fixtureId
      JOIN JSON_TABLE(priceReceipt.body,'$.fixtures[*]' COLUMNS (externalId BIGINT PATH '$.externalId',
        kickoffEpoch BIGINT PATH '$.quoteManifest.kickoffAt', outcome VARCHAR(16) PATH '$.outcome')) observation ON TRUE
      WHERE priceState.fixtureId=${fixture}.id AND priceState.withdrawnAt IS NULL
        AND priceReceipt.kind='prices' AND priceReceipt.status<>'failed' AND priceReceipt.receivedAt<=${at}
        AND priceReceipt.integrity=SHA2(CAST(priceReceipt.body AS CHAR),256)
        AND observation.externalId=${fixture}.externalId AND observation.outcome='apply'
        AND observation.kickoffEpoch=TIMESTAMPDIFF(MICROSECOND,'1970-01-01',${fixture}.kickoff) DIV 1000
        AND priceSnapshot.id=${price}.snapshotId AND priceSnapshot.retainUntil>=${at}
        AND priceSnapshot.bookmakerExternalId=${price}.bookmakerExternalId)`;
}

const canonicalOddsKey = Prisma.sql`CASE p.marketKey
  ${Prisma.join(launch.map(([family, { key }]) => Prisma.sql`WHEN ${key} THEN ${family}`), " ")}
  ELSE p.marketKey END`;
const canonicalOddsSelection = Prisma.sql`CASE
  ${Prisma.join(launch.flatMap(([, { key, choices }]) => Object.entries(choices).filter(([pick, stored]) => pick !== stored)
    .map(([pick, stored]) => Prisma.sql`WHEN p.marketKey=${key} AND p.pickKey=${pick} THEN ${stored}`)), " ")}
  ELSE p.pickKey END`;
const priorCoreOutcomes = Prisma.join(launch.flatMap(([family, { key, choices }]) => isMarketFamily(family)
  ? Object.entries(choices).map(([pick, stored]) => Prisma.sql`SELECT ${family} AS family,${key} AS marketKey,${pick} AS pickKey,
    ${stored} AS selection,${(marketSelections[family] as readonly string[]).indexOf(stored) + 1} AS slot`) : []), " UNION ALL ");
const withoutIndexedPicks = Prisma.sql`NOT EXISTS (SELECT 1 FROM FixturePickPrediction existing WHERE existing.revisionId=f.displayRevision)`;
const withoutIndexedOutcome = (marketKey: Prisma.Sql, selection: Prisma.Sql) => Prisma.sql`NOT EXISTS (
  SELECT 1 FROM FixturePickPrediction existing WHERE existing.revisionId=f.displayRevision
    AND existing.marketKey=${marketKey} AND existing.pickKey=${selection})`;

/** A date-scoped one-row lookup keeps filtering, ranking and the public card on one exact selection. */
export function feedSelectedPickJoin(query: FeedQuery, displayedSet: Prisma.Sql, replayScope: boolean, providerOdds: boolean, explore = false,
  automaticPicks: readonly FeedAutomaticPick[] = [], manualQuotes: readonly FeedManualQuote[] = [], quoteAsOf?: number,
  supplementalSource?: "indexed" | "legacy", independent = false, baselinePicks: readonly FeedBaselinePick[] = []) {
  const exact = filtersPublishedFeedOutcomes(query) || independent;
  const localForecast = query.picks === "forecast";
  const options = exactFeedPicks(query, independent);
  if (localForecast) for (const group of feedAutomaticMarketGroups(query)) for (const id of feedPicksForMarketGroup(group)) {
    const pick = feedMarketPickIdentity(id);
    if (pick) options.push(pick);
  }
  const recent = replayScope ? Prisma.sql`replay.revisionId IS NOT NULL` : Prisma.sql`FALSE`;
  const rows: Prisma.Sql[] = [];
  const legacy = options.flatMap(({ legacy }) => legacy ? [{ marketKey: legacy.family, selection: legacy.selection }] : []);
  if (supplementalSource !== "indexed" && (legacy.length || !exact && explore)) rows.push(Prisma.sql`SELECT ${localForecast ? Prisma.sql`STRAIGHT_JOIN` : Prisma.empty}
    f.id AS fixtureId,exact.marketKey,exact.pickKey AS selection,
    CASE exact.slot WHEN 1 THEN mp.probability1 WHEN 2 THEN mp.probability2 ELSE mp.probability3 END AS probability,
    mp.source,mp.family AS oddsKey,exact.selection AS oddsSelection,NULL AS replayPrice
    FROM FeedPickScope f JOIN MarketPrediction mp ON mp.setId=f.displayRevision
    JOIN (${priorCoreOutcomes}) exact ON exact.family=mp.family
    WHERE f.replayBody IS NULL AND ${supplementalSource === "legacy" ? Prisma.sql`TRUE`
      : independent ? withoutIndexedOutcome(Prisma.sql`exact.marketKey`, Prisma.sql`exact.pickKey`) : withoutIndexedPicks}
      AND ${localForecast ? Prisma.sql`mp.available=TRUE AND mp.source='local-engine'` : exactLegacyFeedPickSource}
      AND ${exact ? requestedOutcomes(Prisma.sql`mp.family`, Prisma.sql`exact.selection`, legacy)
        : Prisma.sql`mp.family IN (${Prisma.join(query.markets)})`}`);
  if (supplementalSource !== "indexed" && (options.length || !exact && explore)) {
    const wanted = exact ? requestedOutcomes(Prisma.sql`exact.marketKey`, Prisma.sql`exact.selection`, options)
      : isAnyMarkets(query.markets) ? Prisma.sql`TRUE` : Prisma.sql`exact.marketKey IN (${Prisma.join(registry.filter(({ family }) =>
        query.markets.some((market) => market === family)).map(({ definition }) => definition.key))})`;
    // Expand the sealed markets once per revision, then match the requested outcomes to their published keys.
    rows.push(Prisma.sql`SELECT STRAIGHT_JOIN f.id AS fixtureId,ep.marketKey,exact.selection,exact.probability,
      CASE ep.source WHEN 'local-poisson' THEN 'local-engine' ELSE 'ai' END AS source,ep.marketKey AS oddsKey,exact.selection AS oddsSelection,NULL AS replayPrice
      FROM FeedPickScope f JOIN GoalMarketExtension goal FORCE INDEX (PRIMARY)
        ON goal.revisionId=f.displayRevision AND goal.integrity=SHA2(CAST(goal.body AS CHAR),256)
      JOIN JSON_TABLE(goal.body,'$.markets[*]' COLUMNS (
        marketKey VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$.definition.key',
        NESTED PATH '$.derivation.market.selections[*]' COLUMNS (
          selection VARCHAR(64) PATH '$.key', probability DOUBLE PATH '$.winProbability'
        )
      )) exact ON ${wanted}
      JOIN ExtendedMarketPublishedPick ep FORCE INDEX (PRIMARY) ON ep.revisionId=goal.revisionId AND ep.marketKey=exact.marketKey
        AND CAST(exact.marketKey AS BINARY)=CAST(ep.marketKey AS BINARY)
      WHERE f.replayBody IS NULL AND ${supplementalSource === "legacy" ? Prisma.sql`TRUE` : withoutIndexedPicks} AND ${exactExtendedFeedPickSource}
        ${localForecast ? Prisma.sql`AND ep.source='local-poisson'` : Prisma.empty}`);
  }

  if (replayScope && (!exact || options.length)) {
    const sealed = Prisma.sql`JSON_CONTAINS_PATH(f.replayBody,'one','$.featuredDecision')`;
    const selected = (field: string) => Prisma.sql`NULLIF(JSON_UNQUOTE(JSON_EXTRACT(f.replayBody,${`$.selected.${field}`})), 'null')`;
    const replayPrice = (marketKey: Prisma.Sql, selection: Prisma.Sql) => Prisma.sql`CASE
      WHEN ${selected("marketKey")}=${marketKey} AND ${selected("selection")}=${selection} THEN
      ROUND(CAST(JSON_UNQUOTE(JSON_EXTRACT(f.replayBody,'$.featuredDecision.quote.decimal')) AS DECIMAL(9,4))*100) END`;
    if (exact) {
      const marketKey = Prisma.sql`rp.marketKey`;
      const selection = Prisma.sql`rp.selection`;
      const fields = Prisma.sql`f.id AS fixtureId,rp.marketKey,rp.selection,rp.probability,'local-engine' AS source,
        NULL AS oddsKey,NULL AS oddsSelection,${replayPrice(marketKey, selection)} AS replayPrice`;
      const wanted = requestedOutcomes(marketKey, selection, options);
      // Start from the dated fixtures and expand only each fixture's stored arrays.
      rows.push(Prisma.sql`SELECT STRAIGHT_JOIN ${fields}
        FROM FeedPickScope f JOIN JSON_TABLE(f.replayBody,'$.markets[*]' COLUMNS (
          marketKey VARCHAR(128) PATH '$.definition.key',
          selection VARCHAR(64) PATH '$.selected.selection', probability DOUBLE PATH '$.selected.probability',
          hasSelections INTEGER EXISTS PATH '$.selections'
        )) rp ON TRUE
        WHERE f.replayBody IS NOT NULL AND (NOT ${sealed} OR rp.hasSelections=0) AND ${wanted}`);
      rows.push(Prisma.sql`SELECT STRAIGHT_JOIN ${fields}
        FROM FeedPickScope f JOIN JSON_TABLE(f.replayBody,'$.markets[*]' COLUMNS (
          marketKey VARCHAR(128) PATH '$.definition.key',
          NESTED PATH '$.selections[*]' COLUMNS (
            selection VARCHAR(64) PATH '$.key', probability DOUBLE PATH '$.outcomes.win'
          )
        )) rp ON TRUE
        WHERE ${sealed} AND rp.probability IS NOT NULL AND ${wanted}`);
    } else {
      const keys = isAnyMarkets(query.markets) ? null : registry.filter(({ family }) => query.markets.some((item) => item === family))
        .map(({ definition }) => definition.key);
      const market = (field: string) => Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(f.replayBody,CONCAT('$.markets[',slot.ordinal,'].',${field})))`;
      const marketKey = market("definition.key");
      const selection = market("selected.selection");
      if (keys === null) rows.push(Prisma.sql`SELECT f.id AS fixtureId,${selected("marketKey")} AS marketKey,
        ${selected("selection")} AS selection,${selected("probability")}+0e0 AS probability,'local-engine' AS source,
        NULL AS oddsKey,NULL AS oddsSelection,${replayPrice(selected("marketKey"), selected("selection"))} AS replayPrice
        FROM FeedPickScope f WHERE ${sealed} AND ${selected("marketKey")} IS NOT NULL`);
      rows.push(Prisma.sql`SELECT rp.fixtureId,rp.marketKey,rp.selection,rp.probability,'local-engine' AS source,
        NULL AS oddsKey,NULL AS oddsSelection,rp.replayPrice
        FROM (SELECT f.id AS fixtureId,${marketKey} AS marketKey,${selection} AS selection,
          ${market("selected.probability")}+0e0 AS probability,${replayPrice(marketKey, selection)} AS replayPrice
          FROM FeedPickScope f JOIN ${ordinals} slot ON slot.ordinal<JSON_LENGTH(f.replayBody,'$.markets')
          WHERE f.replayBody IS NOT NULL AND NOT ${sealed}) rp WHERE rp.marketKey IS NOT NULL
          ${keys?.length ? Prisma.sql`AND rp.marketKey IN (${Prisma.join(keys)})` : keys ? Prisma.sql`AND FALSE` : Prisma.empty}`);
      if (keys?.length) rows.push(Prisma.sql`SELECT f.id AS fixtureId,${marketKey} AS marketKey,
        ${selection} AS selection,${market("selected.probability")}+0e0 AS probability,'local-engine' AS source,
        NULL AS oddsKey,NULL AS oddsSelection,${replayPrice(marketKey, selection)} AS replayPrice
        FROM FeedPickScope f JOIN ${ordinals} slot ON slot.ordinal<JSON_LENGTH(f.replayBody,'$.markets')
        WHERE ${sealed} AND ${marketKey} IN (${Prisma.join(keys)})`);
    }
  }
  const legacySource = rows.length ? Prisma.sql`${Prisma.join(rows, " UNION ALL ")}` : Prisma.sql`
    SELECT NULL AS fixtureId,NULL AS marketKey,NULL AS selection,NULL AS probability,NULL AS source,NULL AS oddsKey,NULL AS oddsSelection,NULL AS replayPrice WHERE FALSE`;
  const canonicalScope = exact ? requestedOutcomes(Prisma.sql`p.marketKey`, Prisma.sql`p.pickKey`, options)
    : isAnyMarkets(query.markets) ? Prisma.sql`TRUE` : Prisma.sql`p.family IN (${Prisma.join(query.markets)})`;
  const sources: Prisma.Sql[] = [];
  if (supplementalSource !== "indexed") sources.push(Prisma.sql`SELECT archived.*,NULL AS confidence FROM (${legacySource}) archived
    ${explore && supplementalSource === undefined ? Prisma.sql`JOIN FeedPickScope f ON f.id=archived.fixtureId
      WHERE ${independent ? Prisma.sql`(f.replayBody IS NULL OR ${withoutIndexedPicks})` : withoutIndexedPicks}` : Prisma.empty}`);
  if (explore && supplementalSource !== "legacy") sources.push(Prisma.sql`
    SELECT ${localForecast ? Prisma.sql`STRAIGHT_JOIN` : Prisma.empty} f.id AS fixtureId,p.marketKey,p.pickKey AS selection,p.probability,
      CASE p.source WHEN 'api-football' THEN 'api-football' WHEN 'ai-score-distribution' THEN 'ai'
      WHEN 'ai' THEN 'ai' ELSE 'local-engine' END AS source,
      ${canonicalOddsKey} AS oddsKey,${canonicalOddsSelection} AS oddsSelection,NULL AS replayPrice,p.confidence
    FROM FeedPickScope f JOIN FixturePickPrediction p ${localForecast ? Prisma.sql`FORCE INDEX (FixturePickPrediction_revision_key)` : Prisma.empty}
      ON p.revisionId=f.displayRevision AND p.fixtureId=f.id
    WHERE p.status='estimated' AND ${canonicalScope} ${localForecast ? Prisma.sql`AND p.source='local-engine'` : Prisma.empty}`);
  if (explore && automaticPicks.length) sources.push(Prisma.sql`
      SELECT f.id,a.marketKey,a.selection,a.probability,'local-engine',NULL,NULL,a.priceHundredths,a.confidence
      FROM JSON_TABLE(${JSON.stringify(automaticPicks)},'$[*]' COLUMNS (
        fixtureId VARCHAR(36) PATH '$.fixtureId', marketKey VARCHAR(128) PATH '$.marketKey',
        selection VARCHAR(64) PATH '$.selection', probability DOUBLE PATH '$.probability',
        priceHundredths INTEGER PATH '$.priceHundredths', confidence INTEGER PATH '$.confidence'
      )) a JOIN FeedPickScope f ON CAST(f.id AS BINARY)=CAST(a.fixtureId AS BINARY)`);

  if (explore && baselinePicks.length) sources.push(Prisma.sql`
    SELECT f.id,b.marketKey,b.selection,b.probability,'local-baseline',NULL,NULL,b.priceHundredths,NULL
    FROM JSON_TABLE(${JSON.stringify(baselinePicks.map(({ fixtureId, marketKey, selection, priceHundredths, projection }) =>
    [fixtureId, marketKey, selection, projection.pick.probability, priceHundredths]))},'$[*]' COLUMNS (
      fixtureId VARCHAR(36) PATH '$[0]',marketKey VARCHAR(128) PATH '$[1]',selection VARCHAR(64) PATH '$[2]',
      probability DOUBLE PATH '$[3]',priceHundredths INTEGER PATH '$[4]'
    )) b JOIN FeedPickScope f ON CAST(f.id AS BINARY)=CAST(b.fixtureId AS BINARY)
    WHERE f.displayRevision IS NULL AND f.replayBody IS NULL`);
  const source = Prisma.join(sources, " UNION ALL ");
  const hasManualQuotes = providerOdds && manualQuotes.length > 0;
  const manualPrice = hasManualQuotes ? Prisma.sql`manualQuote.priceHundredths,` : Prisma.empty;
  const useTargetQuote = query.availability === "supported" && !query.bookmakers?.length && query.futureOnly && providerOdds;
  const price = useTargetQuote ? Prisma.sql`ROUND(CAST(av.price AS DECIMAL(10,4)) * 100)` : providerOdds ? Prisma.sql`COALESCE(pick.replayPrice,${manualPrice}quote.displayHundredths)` : Prisma.sql`NULL`;
  const decimal = hasManualQuotes ? Prisma.sql`COALESCE(manualQuote.priceDecimal, quote.priceDecimal)` : Prisma.sql`quote.priceDecimal`;
  const exactPrice = useTargetQuote ? Prisma.sql`av.price` : providerOdds
    ? Prisma.sql`CASE WHEN pick.replayPrice IS NULL THEN CAST(${decimal} AS CHAR) END`
    : Prisma.sql`NULL`;
  const comparablePrice = Prisma.sql`COALESCE(CAST(${exactPrice} AS DECIMAL(10,4)) * 100, ${price})`;
  const availability = query.availability ? availabilityJoin(query.bookmakerCountry ?? query.viewerCountry, Prisma.sql`priceFixture`,
    Prisma.sql`pick.marketKey`, Prisma.sql`pick.selection`, new Date(quoteAsOf ?? Date.now()), query.bookmakers) : Prisma.empty;
  const quoteFixture = quoteAsOf === undefined && !query.availability ? Prisma.empty : Prisma.sql`JOIN FeedPickScope priceFixture ON priceFixture.id=pick.fixtureId`;
  const verifiedPrice = verifiedProjectedOdds(Prisma.sql`quote`, Prisma.sql`priceFixture`, quoteAsOf);
  const quoteJoin = providerOdds ? Prisma.sql`LEFT JOIN FixtureOddsPrice quote ON quote.fixtureId=pick.fixtureId
    AND quote.marketKey=pick.oddsKey AND quote.selection=pick.oddsSelection
    AND quote.stale=FALSE AND quote.priceDecimal>=${minimumFixturePrice} ${verifiedPrice}` : Prisma.empty;
  const manualQuoteJoin = hasManualQuotes ? Prisma.sql`LEFT JOIN JSON_TABLE(${JSON.stringify(manualQuotes.map(
    ({ fixtureId, marketKey, selection, priceHundredths, priceDecimal }) => [fixtureId, marketKey, selection, priceHundredths, priceDecimal]))},'$[*]' COLUMNS (
    fixtureId VARCHAR(36) PATH '$[0]', marketKey VARCHAR(128) PATH '$[1]', selection VARCHAR(64) PATH '$[2]',
    priceHundredths INTEGER PATH '$[3]', priceDecimal VARCHAR(16) PATH '$[4]'
  )) manualQuote ON CAST(manualQuote.fixtureId AS BINARY)=CAST(pick.fixtureId AS BINARY)
    AND CAST(manualQuote.marketKey AS BINARY)=CAST(pick.marketKey AS BINARY)
    AND CAST(manualQuote.selection AS BINARY)=CAST(pick.selection AS BINARY)` : Prisma.empty;
  const criteria: Prisma.Sql[] = [Prisma.sql`pick.probability IS NOT NULL`];
  if (query.availability) criteria.push(availabilityCondition(query.availability));
  if (localForecast) criteria.push(Prisma.sql`pick.source='local-engine'`);
  if (explore && !isAnyProbability(query.probability)) criteria.push(Prisma.sql`pick.probability
    ${query.probability.minExclusive ? Prisma.sql`>` : Prisma.sql`>=`} ${probabilityFraction(query.probability.min)}
    AND pick.probability<=${probabilityFraction(query.probability.max)}`);
  if (explore && query.minimumConfidence !== undefined)
    criteria.push(Prisma.sql`pick.confidence>=${query.minimumConfidence}`);
  if (explore && (query.oddsRequired || query.pricedFixturesOnly)) criteria.push(Prisma.sql`${price} IS NOT NULL`);
  if (explore && query.odds && providerOdds)
    criteria.push(Prisma.sql`${comparablePrice} BETWEEN ${query.odds.min} AND ${query.odds.max}`);
  const replayJoin = replayScope ? Prisma.sql`LEFT JOIN ${activeNovemberReplaySql} replay ON replay.fixtureId=f.id` : Prisma.empty;
  return { replayActive: recent, join(cohort: Prisma.Sql, where: Prisma.Sql) {
    const replayBody = replayScope ? Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(replay.body,'$.canonicalBody'))` : Prisma.sql`NULL`;
    return Prisma.sql`${explore ? Prisma.empty : replayJoin}
      LEFT JOIN (
        WITH FeedPickScope AS (SELECT ${localForecast ? Prisma.sql`DISTINCT STRAIGHT_JOIN` : Prisma.empty}
          f.id,f.kickoff,f.activeCycleId,f.externalId,${displayedSet} AS displayRevision,${replayBody} AS replayBody
          ${cohort} ${replayJoin} WHERE ${where} ${localForecast ? Prisma.sql`AND ${displayedSet} IS NOT NULL` : Prisma.empty})
        SELECT pick.fixtureId,pick.marketKey,pick.selection,pick.probability,pick.source,${price} AS priceHundredths,pick.confidence,${exactPrice} AS exactPrice,
          ROW_NUMBER() OVER (PARTITION BY pick.fixtureId ORDER BY pick.probability DESC,
            pick.confidence DESC,
            CASE pick.source WHEN 'local-engine' THEN 2 ELSE 1 END DESC,
            ${comparablePrice} DESC, CAST(pick.marketKey AS BINARY), CAST(pick.selection AS BINARY)) AS choice
        FROM (${source}) pick ${quoteFixture} ${availability} ${quoteJoin} ${manualQuoteJoin} WHERE ${Prisma.join(criteria, " AND ")}
      ) feedPick ON feedPick.fixtureId=f.id AND feedPick.choice=1`;
  } };
}
