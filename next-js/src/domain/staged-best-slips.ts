import { automaticBestSlipOddsBands, scheduledBandReservations, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipPublicationIntervalMs, stagedBestSlipBandCapacity } from "./best-slip-publication-hour.ts";
import { automaticSelectionPrice, buildHourlyBestSlips, type AutomaticSlipEvidence } from "./best-slips.ts";
import type { PreMatchBatchWindow } from "./pre-match-batch.ts";
import type { BuiltSlip, SlipSelection } from "./slip-builder.ts";
import type { UtcInstant } from "./calendar.ts";
import { buildSuccessiveKickoffSlips, groupSlipKickoffs, slipKickoffWindowStart } from "./slip-kickoff-flow.ts";

type StagedSearch = AutomaticSlipEvidence & Readonly<{
  window: Pick<PreMatchBatchWindow, "date" | "firstKickoffAt" | "endKickoffExclusive">;
  asOf: UtcInstant;
  selections: readonly SlipSelection[];
  oddsBands?: readonly BestSlipOddsBand[];
  priorFixtures?: ReadonlyMap<BestSlipOddsBand, ReadonlySet<string>>;
  priorCombinations?: ReadonlyMap<BestSlipOddsBand, ReadonlySet<string>>;
  hasTime?: () => boolean;
  legacyRules?: boolean;
}>;
const bandIds = automaticBestSlipOddsBands.map(({ id }) => id);
const interval = bestSlipPublicationIntervalMs;
type BandSearch = ReturnType<typeof buildHourlyBestSlips>;
type BandResult = Readonly<{
  oddsBand: BestSlipOddsBand; selected: number; searchLimited: boolean;
  reason: "selected" | "no-eligible-offers" | "unreachable-band" | "no-eligible-slip" | "search-limited" | "deadline" | "search-failed";
  rejectedSelections?: number; search?: BandSearch["searchDiagnostics"];
}>;

/** Pre-v4 sealed plans allow a single slip per anchor and one adjacent borrowing window. */
function legacyBatch(window: StagedSearch["window"], asOf: UtcInstant, selections: readonly SlipSelection[], band: BestSlipOddsBand,
  priorFixtures: ReadonlySet<string>, priorCombinations: ReadonlySet<string>, hasTime: () => boolean) {
  const result = buildSuccessiveKickoffSlips<SlipSelection, BuiltSlip>(selections, {
    kickoffAt: ({ kickoffAt }) => kickoffAt,
    fixtureId: ({ fixtureId }) => fixtureId,
    origin: window.firstKickoffAt,
    initialUsedFixtures: priorFixtures,
    maximumSlips: stagedBestSlipBandCapacity,
    maximumSlipsPerAnchor: 1, maximumWindowCount: 2, hasTime,
    buildBest: (offers, start) => {
      const through = Math.min(start + interval, window.endKickoffExclusive) - 1;
      const found = buildHourlyBestSlips(window.date, band, 1, asOf, { selections: offers,
        preferFewerLaterLegs: true, rankSingleByLowerBound: true,
        shouldContinue: hasTime }, priorCombinations, through - asOf, { independentBands: true, scheduledBand: true });
      const slip = found.slips[0];
      return { ...(slip && { slip }), searchLimited: found.searchLimited, timedOut: !hasTime() };
    },
  });
  return { slips: result.slips.map(({ slip }) => slip), searchLimited: result.searchLimited || result.timedOut };
}

/** Plan a globally ranked disjoint batch per eligible band from the verified official offers. */
export function buildStagedBestSlips({ window, asOf, selections, oddsBands, priorFixtures, priorCombinations,
  hasTime, legacyRules = false, ...evidence }: StagedSearch) {
  const { date, firstKickoffAt, endKickoffExclusive } = window;
  const bands = bandIds.filter(id => !oddsBands || oddsBands.includes(id));
  const batches: { oddsBand: BestSlipOddsBand; slips: readonly BuiltSlip[]; searchLimited: boolean }[] = [];
  const bandSearchResults: BandResult[] = [];
  const windows: { startsAt: number; eligibleFixtures: number; slips: number; searchLimited: boolean }[] = [];
  let timedOut = false;
  const hasTimeRemaining = () => !(timedOut ||= hasTime?.() === false);
  const eligible = hasTimeRemaining() ? selections.filter(pick =>
    automaticSelectionPrice(pick, asOf, firstKickoffAt, endKickoffExclusive, 0.75) !== null) : [];
  const offersByWindow = groupSlipKickoffs(eligible, ({ kickoffAt }) => kickoffAt, firstKickoffAt);
  const reserved = new Map(bands.map(band => [band, scheduledBandReservations(priorFixtures, band)]));
  for (let startsAt: number = firstKickoffAt; !timedOut && startsAt < endKickoffExclusive; startsAt += interval) {
    const picks = offersByWindow.get(startsAt) ?? [];
    const available = picks.filter(({ fixtureId }) => bands.some(band => !reserved.get(band)!.has(fixtureId)));
    windows.push({ startsAt, eligibleFixtures: new Set(available.map(pick => pick.fixtureId)).size, slips: 0, searchLimited: false });
  }
  const windowStats = new Map(windows.map(value => [value.startsAt, value]));

  for (const oddsBand of bands) {
    if (!hasTimeRemaining()) {
      bandSearchResults.push({ oddsBand, selected: 0, searchLimited: true, reason: "deadline" });
      continue;
    }
    try {
      const fixtures = reserved.get(oddsBand)!, combinations = scheduledBandReservations(priorCombinations, oddsBand);
      const found = legacyRules ? legacyBatch(window, asOf, eligible, oddsBand, fixtures, combinations, hasTimeRemaining)
        : buildHourlyBestSlips(date, oddsBand, stagedBestSlipBandCapacity, asOf, {
          ...evidence, selections: eligible, priorFixtures: fixtures, shouldContinue: hasTimeRemaining,
        }, combinations, endKickoffExclusive - asOf, { scheduled: true });
      const { slips, searchLimited } = found;
      const search = "searchDiagnostics" in found ? found.searchDiagnostics : undefined;
      if (slips.length) batches.push({ oddsBand, slips, searchLimited });
      for (const slip of slips) {
        const anchor = slipKickoffWindowStart(slip.selections[0]!.kickoffAt, firstKickoffAt);
        const stats = windowStats.get(anchor);
        if (stats) {
          stats.slips++;
          stats.searchLimited ||= searchLimited;
        }
      }
      bandSearchResults.push({ oddsBand, selected: slips.length, searchLimited, ...(search && { search }),
        rejectedSelections: selections.length - eligible.length,
        reason: slips.length ? "selected" : !eligible.length ? "no-eligible-offers" : searchLimited ? "search-limited"
          : search?.unreachable ? "unreachable-band" : "no-eligible-slip" });
    } catch {
      bandSearchResults.push({ oddsBand, selected: 0, searchLimited: true, reason: "search-failed" });
    }
  }
  const searchLimited = bandSearchResults.some(result => result.searchLimited);
  return { batches, bandSearchResults, windows, timedOut: !hasTimeRemaining(),
    searchLimited: searchLimited || timedOut };
}
