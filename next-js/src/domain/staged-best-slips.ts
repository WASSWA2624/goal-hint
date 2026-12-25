import { automaticBestSlipOddsBands, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipKickoffBufferMs, bestSlipPublicationIntervalMs, stagedBestSlipBandCapacity } from "./best-slip-publication-hour.ts";
import { automaticSlipMinimumProbability, buildHourlyBestSlips } from "./best-slips.ts";
import type { PreMatchBatchWindow } from "./pre-match-batch.ts";
import type { BuiltSlip, SlipSelection } from "./slip-builder.ts";
import type { UtcInstant } from "./calendar.ts";
import { buildSuccessiveKickoffSlips, groupSlipKickoffs, slipKickoffWindowStart } from "./slip-kickoff-flow.ts";
import { isEditorialSlipOfferFresh } from "./slip-quote.ts";

type StagedSearch = Readonly<{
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
const maximumBandSearchNodes = 15_000;
const emptyCombinations: ReadonlySet<string> = new Set();
const persistedBands = (band: BestSlipOddsBand): readonly BestSlipOddsBand[] =>
  band === "50-100" ? ["50-100", "100-200"] : [band];

/** Plan a globally ranked disjoint batch per eligible band from the verified official offers. */
export function buildStagedBestSlips({ window, asOf, selections, oddsBands, priorFixtures, priorCombinations,
  hasTime, legacyRules = false }: StagedSearch) {
  const { date, firstKickoffAt, endKickoffExclusive } = window;
  const bands = bandIds.filter(id => !oddsBands || oddsBands.includes(id)).map(oddsBand => {
    const backingBands = persistedBands(oddsBand);
    return { batch: { oddsBand, slips: [] as BuiltSlip[], searchLimited: false },
      usedFixtures: new Set(backingBands.flatMap(id => [...(priorFixtures?.get(id) ?? [])])),
      combinations: new Set(backingBands.flatMap(id => [...(priorCombinations?.get(id) ?? emptyCombinations)])) };
  });
  const windows: { startsAt: number; eligibleFixtures: number; slips: number; searchLimited: boolean }[] = [];
  let timedOut = false, searchLimited = false;
  const hasTimeRemaining = () => !(timedOut ||= hasTime?.() === false);

  if (!hasTimeRemaining()) {
    const batches = bands.map(({ batch }) => ({ ...batch, searchLimited: true }));
    return { batches: [], bandSearchResults: batches.map(({ oddsBand }) => ({ oddsBand, selected: 0, searchLimited: true })),
      windows, timedOut: true, searchLimited: true };
  }

  const eligible = selections.filter(candidate => {
    const { kickoffAt, source, forecast, bookmaker, offer } = candidate;
    return source === "local-engine" && forecast && bookmaker && offer && candidate.oddsBasis === "bookmaker"
      && bookmaker.id === offer.bookmakerId && isEditorialSlipOfferFresh(offer, asOf)
      && candidate.probability >= automaticSlipMinimumProbability && candidate.probability <= 1
      && kickoffAt >= firstKickoffAt && kickoffAt < endKickoffExclusive && kickoffAt - asOf >= bestSlipKickoffBufferMs;
  });
  const offersByWindow = groupSlipKickoffs(eligible, ({ kickoffAt }) => kickoffAt, firstKickoffAt);
  const availableByWindow = new Map<number, number>();
  for (let startsAt: number = firstKickoffAt; startsAt < endKickoffExclusive; startsAt += interval) {
    const current = offersByWindow.get(startsAt) ?? [];
    availableByWindow.set(startsAt, new Set(current.filter(({ fixtureId }) => bands.some(({ usedFixtures }) =>
      !usedFixtures.has(fixtureId))).map(({ fixtureId }) => fixtureId)).size);
    windows.push({ startsAt, eligibleFixtures: availableByWindow.get(startsAt)!, slips: 0, searchLimited: false });
  }
  const windowStats = new Map(windows.map(value => [value.startsAt, value]));

  for (const { batch, usedFixtures, combinations } of bands) {
    if (!hasTimeRemaining()) break;
    if (!legacyRules) {
      // Score every successive kickoff window together so a weaker early slip cannot outrank a stronger later one.
      const found = buildHourlyBestSlips(date, batch.oddsBand, stagedBestSlipBandCapacity, asOf, {
        selections: eligible, priorFixtures: usedFixtures,
        maximumSearchNodes: maximumBandSearchNodes, shouldContinue: hasTimeRemaining,
      }, combinations, endKickoffExclusive - asOf, { independentBands: true, allowMixedBookmakers: true, scheduledBand: true });
      batch.slips.push(...found.slips);
      batch.searchLimited ||= found.searchLimited;
      searchLimited ||= found.searchLimited;
      for (const slip of found.slips) {
        for (const { fixtureId } of slip.selections) usedFixtures.add(fixtureId);
        const anchor = slipKickoffWindowStart(slip.selections[0]!.kickoffAt, firstKickoffAt);
        const stats = windowStats.get(anchor);
        if (stats) stats.slips++;
      }
      if (!hasTimeRemaining()) timedOut = true;
      continue;
    }
    let remainingWork = maximumBandSearchNodes;
    const result = buildSuccessiveKickoffSlips<SlipSelection, BuiltSlip>(eligible, {
      kickoffAt: ({ kickoffAt }) => kickoffAt,
      fixtureId: ({ fixtureId }) => fixtureId,
      origin: firstKickoffAt,
      initialUsedFixtures: usedFixtures,
      maximumSlips: stagedBestSlipBandCapacity,
      ...(legacyRules && { maximumSlipsPerAnchor: 1, maximumWindowCount: 2 }),
      hasTime: hasTimeRemaining,
      buildBest: (offers, anchorStart) => {
        if (remainingWork <= 0) {
          searchLimited = batch.searchLimited = true;
          return { searchLimited: true, stop: true };
        }
        const latestFirstKickoffAt = Math.min(anchorStart + interval, endKickoffExclusive) - 1;
        const found = buildHourlyBestSlips(date, batch.oddsBand, 1, asOf, { selections: offers,
          preferFewerLaterLegs: legacyRules, rankSingleByLowerBound: true,
          maximumSearchNodes: remainingWork, recordSearchWork: work => { if (!legacyRules) remainingWork -= work; },
          shouldContinue: hasTimeRemaining }, combinations, latestFirstKickoffAt - asOf,
        { independentBands: true, allowMixedBookmakers: !legacyRules, scheduledBand: true });
        if (found.searchLimited) searchLimited = batch.searchLimited = true;
        const slip = found.slips[0];
        if (slip) windowStats.get(anchorStart)!.slips++;
        return { ...(slip ? { slip } : {}), searchLimited: found.searchLimited,
          timedOut: !hasTimeRemaining(), stop: !slip && found.searchLimited && !legacyRules };
      },
    });
    searchLimited ||= result.searchLimited;
    if (result.timedOut) timedOut = true;
    batch.searchLimited ||= result.searchLimited || result.timedOut;
    batch.slips.push(...result.slips.map(({ slip }) => slip));
    result.usedFixtures.forEach(fixtureId => usedFixtures.add(fixtureId));
  }

  const batches = bands.map(({ batch }) => batch);
  const bandSearchResults = batches.map(({ oddsBand, slips, searchLimited }) => ({
    oddsBand, selected: slips.length, searchLimited: searchLimited || timedOut,
  }));
  return { batches: batches.filter(({ slips }) => slips.length), bandSearchResults, windows, timedOut,
    searchLimited: searchLimited || timedOut };
}
