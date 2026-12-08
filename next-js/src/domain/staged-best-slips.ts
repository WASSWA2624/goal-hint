import { automaticBestSlipOddsBands, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipKickoffBufferMs, bestSlipPublicationIntervalMs } from "./best-slip-publication-hour.ts";
import { buildHourlyBestSlips } from "./best-slips.ts";
import type { PreMatchBatchWindow } from "./pre-match-batch.ts";
import type { BuiltSlip, SlipSelection } from "./slip-builder.ts";
import { groupSlipKickoffs } from "./slip-kickoff-flow.ts";
import { isEditorialSlipOfferFresh } from "./slip-quote.ts";

type StagedSearch = Readonly<{
  window: Pick<PreMatchBatchWindow, "date" | "firstKickoffAt" | "endKickoffExclusive">;
  asOf: number;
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

/** Plan one slip per eligible band and kickoff window from the batch's verified official offers. */
export function buildStagedBestSlips({ window, asOf, selections, oddsBands, priorFixtures, priorCombinations,
  hasTime, legacyRules = false }: StagedSearch) {
  const { date, firstKickoffAt, endKickoffExclusive } = window;
  const bands = bandIds.filter(id => !oddsBands || oddsBands.includes(id)).map(oddsBand => ({
    batch: { oddsBand, slips: [] as BuiltSlip[], searchLimited: false },
    usedFixtures: new Set(priorFixtures?.get(oddsBand)), combinations: priorCombinations?.get(oddsBand) ?? emptyCombinations,
  }));
  const windows: { startsAt: number; eligibleFixtures: number; slips: number; searchLimited: boolean }[] = [];
  let timedOut = false, searchLimited = false;
  const hasTimeRemaining = () => !(timedOut ||= hasTime?.() === false);

  const eligible = selections.filter(candidate => {
    const { kickoffAt, source, forecast, bookmaker, offer } = candidate;
    return source === "local-engine" && forecast && bookmaker && offer && candidate.oddsBasis === "bookmaker"
      && bookmaker.id === offer.bookmakerId && isEditorialSlipOfferFresh(offer, asOf)
      && kickoffAt >= firstKickoffAt && kickoffAt < endKickoffExclusive && kickoffAt - asOf >= bestSlipKickoffBufferMs;
  });
  const offersByWindow = groupSlipKickoffs(eligible, ({ kickoffAt }) => kickoffAt, firstKickoffAt);

  for (let startsAt: number = firstKickoffAt; startsAt < endKickoffExclusive && hasTimeRemaining(); startsAt += interval) {
    const current = offersByWindow.get(startsAt) ?? [];
    const windowState = { startsAt, eligibleFixtures: new Set(current.filter(({ fixtureId }) => bands.some(({ usedFixtures }) =>
      !usedFixtures.has(fixtureId))).map(({ fixtureId }) => fixtureId)).size, slips: 0, searchLimited: false };
    windows.push(windowState);
    if (!windowState.eligibleFixtures) continue;

    const latestFirstKickoffAt = Math.min(startsAt + interval, endKickoffExclusive) - 1;
    for (const { batch, usedFixtures, combinations } of bands) {
      if (!hasTimeRemaining()) break;
      const available = ({ fixtureId }: SlipSelection) => !usedFixtures.has(fixtureId);
      const offers = current.filter(available);
      if (!offers.length) continue;
      const through = legacyRules ? Math.min(startsAt + 2 * interval, endKickoffExclusive) : endKickoffExclusive;
      let remainingWork = maximumBandSearchNodes, slip: BuiltSlip | undefined;
      for (let start = startsAt; start < through && hasTimeRemaining(); start += interval) {
        if (start > startsAt) {
          const later = offersByWindow.get(start)?.filter(available);
          if (!later?.length) continue;
          for (const offer of later) offers.push(offer);
        }
        if (remainingWork === 0) {
          searchLimited = windowState.searchLimited = batch.searchLimited = true;
          break;
        }
        const result = buildHourlyBestSlips(date, batch.oddsBand, 1, asOf, { selections: offers,
          preferFewerLaterLegs: legacyRules && start > startsAt, rankSingleByLowerBound: true,
          maximumSearchNodes: remainingWork, recordSearchWork: (work) => { if (!legacyRules) remainingWork -= work; },
          shouldContinue: hasTimeRemaining }, combinations, latestFirstKickoffAt - asOf,
        { independentBands: true, allowMixedBookmakers: !legacyRules });
        if (result.searchLimited) searchLimited = windowState.searchLimited = batch.searchLimited = true;
        slip = result.slips[0];
        if (slip || result.searchLimited && !legacyRules) break;
      }
      if (!hasTimeRemaining()) break;
      if (!slip) continue;
      batch.slips.push(slip);
      windowState.slips++;
      for (const { fixtureId } of slip.selections) usedFixtures.add(fixtureId);
    }
  }

  const batches = bands.map(({ batch }) => batch);
  const bandSearchResults = batches.map(({ oddsBand, slips, searchLimited }) => ({
    oddsBand, selected: slips.length, searchLimited: searchLimited || timedOut,
  }));
  return { batches: batches.filter(({ slips }) => slips.length), bandSearchResults, windows, timedOut,
    searchLimited: searchLimited || timedOut };
}
