import { z } from "zod";
import { parseReportingDate } from "./calendar.ts";
import { storedMatchFeedRecordSchema } from "./match-feed.ts";
import { refineSlipPricePools, slipPricePageRules, slipSelectionPriceSchema, slipSelectionPricesSchema } from "./slip-price-page.ts";
import { additionalSlipGoalMarket, additionalSlipGoalMarkets, isSlipMarketSelection, matchesSlipForecast, slipMarketFamilies, slipMarketFamilySchema,
  type AdditionalSlipGoalMarketKey, type SlipAdditionalGoalForecast, type SlipMarketSelection, type SlipTotal15Forecast } from "./slip-markets.ts";
import { slipForecastReferenceSchema } from "./slip-forecast-reference.ts";
import { slipSelectionSnapshotSchema } from "./slip-snapshot.ts";
import type { SlipSelection } from "./slip-builder.ts";

export const slipCohortRules = Object.freeze({ maximumRecords: 500, hydrationBatchSize: 10 });
const date = z.string().refine((value) => { try { parseReportingDate(value); return true; } catch { return false; } });
const instant = z.number().int();
const probability = z.number().finite().min(0).max(1);
const automaticPicks = z.array(z.strictObject({
  family: slipMarketFamilySchema,
  selection: z.custom<SlipMarketSelection>((selection) => typeof selection === "string"),
  probability,
  prices: z.array(slipSelectionPriceSchema).min(1).max(slipPricePageRules.maximumBookmakersPerFixture),
}).refine(({ family, selection, prices }) => isSlipMarketSelection(family, selection) &&
  prices.every((price) => price.family === family && price.selection === selection && price.bookmaker && !price.recovery) &&
  new Set(prices.map((price) => price.bookmaker!.id)).size === prices.length)).max(slipMarketFamilies.length + 1);
const source = z.enum(["ai-score-distribution", "local-poisson"]);
export const slipTotal15ForecastSchema = z.strictObject({
  reference: slipForecastReferenceSchema,
  source,
  probabilities: z.strictObject({ "over-1.5": probability, "under-1.5": probability }),
}).refine(({ probabilities }) => Math.abs(probabilities["over-1.5"] + probabilities["under-1.5"] - 1) <= 1e-9) satisfies z.ZodType<SlipTotal15Forecast>;

export const slipAdditionalGoalForecastSchema = z.strictObject({
  reference: slipForecastReferenceSchema,
  markets: z.array(z.strictObject({
    key: z.custom<AdditionalSlipGoalMarketKey>((key) => typeof key === "string" && !!additionalSlipGoalMarket(key)),
    source,
    probabilities: z.strictObject({ over: probability, under: probability })
      .refine(({ over, under }) => Math.abs(over + under - 1) <= 1e-9),
  })).min(1).max(additionalSlipGoalMarkets.length)
    .refine((markets) => new Set(markets.map(({ key }) => key)).size === markets.length),
}) satisfies z.ZodType<SlipAdditionalGoalForecast>;

/** A bounded decision cohort, not a paginated public-feed response or an estimated total. */
export const slipCohortSchema = z.strictObject({
  records: z.array(storedMatchFeedRecordSchema).max(slipCohortRules.maximumRecords),
  selectionPrices: slipSelectionPricesSchema,
  automaticPicks: z.record(z.uuid(), automaticPicks).optional(),
  total15Forecasts: z.record(z.uuid(), slipTotal15ForecastSchema).optional(),
  additionalGoalForecasts: z.record(z.uuid(), slipAdditionalGoalForecastSchema).optional(),
  featuredSelections: z.array(slipSelectionSnapshotSchema.transform(value => value as SlipSelection)).max(
    slipCohortRules.maximumRecords * slipPricePageRules.maximumBookmakersPerFixture).optional(),
  asOf: instant, today: date,
  range: z.strictObject({ from: date, to: date, startInclusive: instant, endExclusive: instant }),
  searchLimited: z.boolean(), partialCoverage: z.boolean(),
}).superRefine((value, context) => {
  if (new Set(value.records.map((record) => record.fixtureId)).size !== value.records.length
    || value.searchLimited && value.records.length !== slipCohortRules.maximumRecords) {
    context.addIssue({ code: "custom", message: "Incoherent bounded slip cohort." });
  }
  const byFixture = new Map(value.records.map((record) => [record.fixtureId, record]));
  for (const [fixtureId, picks] of Object.entries(value.automaticPicks ?? {})) {
    const record = byFixture.get(fixtureId);
    const groups = picks.map(({ family, selection }) => family === "team-goals" ? selection.split("-", 1)[0] : family);
    if (!record?.forecast || !record.cycleId || new Set(groups).size !== picks.length || picks.some(({ prices }) =>
      prices.some(({ retrievedAt, providerUpdatedAt }) => retrievedAt > value.asOf || providerUpdatedAt !== null && providerUpdatedAt > value.asOf))) {
      context.addIssue({ code: "custom", path: ["automaticPicks", fixtureId], message: "Automatic picks must match this fixture and observation." });
    }
  }
  const featured = new Map<string, { original: SlipSelection; books: Set<number> }>();
  for (const [index, selection] of (value.featuredSelections ?? []).entries()) {
    const { fixtureId, bookmaker, forecast, offer } = selection, record = byFixture.get(fixtureId);
    const group = featured.get(fixtureId);
    if (!record?.forecast || !record.cycleId || !forecast || !bookmaker || !offer || selection.kickoffAt !== record.kickoffAt ||
      !matchesSlipForecast(forecast, { cycleId: record.cycleId, revisionId: record.forecast.revisionId, publishedAt: record.forecast.publishedAt }) ||
      group && (group.books.has(bookmaker.id) || group.books.size >= slipPricePageRules.maximumBookmakersPerFixture ||
        group.original.family !== selection.family || group.original.selection !== selection.selection ||
        group.original.probability !== selection.probability || group.original.source !== selection.source)) {
      context.addIssue({ code: "custom", path: ["featuredSelections", index], message: "Featured offers must share the same original pick." });
      continue;
    }
    if (group) group.books.add(bookmaker.id);
    else featured.set(fixtureId, { original: selection, books: new Set([bookmaker.id]) });
  }
  for (const [fixtureId, total15] of Object.entries(value.total15Forecasts ?? {})) {
    const record = byFixture.get(fixtureId);
    if (!record?.forecast || !record.cycleId || !matchesSlipForecast(total15.reference, {
      cycleId: record.cycleId, revisionId: record.forecast.revisionId, publishedAt: record.forecast.publishedAt,
    })) context.addIssue({ code: "custom", path: ["total15Forecasts", fixtureId], message: "Total goals forecast must match this publication." });
  }
  for (const [fixtureId, goals] of Object.entries(value.additionalGoalForecasts ?? {})) {
    const record = byFixture.get(fixtureId);
    if (!record?.forecast || !record.cycleId || !matchesSlipForecast(goals.reference, {
      cycleId: record.cycleId, revisionId: record.forecast.revisionId, publishedAt: record.forecast.publishedAt,
    })) context.addIssue({ code: "custom", path: ["additionalGoalForecasts", fixtureId], message: "Goals forecast must match this publication." });
  }
  refineSlipPricePools(value.records, value.selectionPrices, value.asOf, context, value.total15Forecasts, value.additionalGoalForecasts);
});

export type SlipCohort = z.infer<typeof slipCohortSchema>;
