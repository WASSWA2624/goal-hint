import { automaticBestSlipOddsBands, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipKickoffBufferMs, bestSlipPublicationIntervalMs } from "./best-slip-publication-hour.ts";
import { buildHourlyBestSlips } from "./best-slips.ts";
import type { PreMatchBatchWindow } from "./pre-match-batch.ts";
import type { BuiltSlip, SlipSelection } from "./slip-builder.ts";
import { isEditorialSlipOfferFresh } from "./slip-quote.ts";

type StagedSearch = Readonly<{
  window: Pick<PreMatchBatchWindow, "date" | "firstKickoffAt" | "endKickoffExclusive">;
  asOf: number;
  selections: readonly SlipSelection[];
  oddsBands?: readonly BestSlipOddsBand[];
  priorFixtures?: ReadonlyMap<BestSlipOddsBand, ReadonlySet<string>>;
  priorCombinations?: ReadonlyMap<BestSlipOddsBand, ReadonlySet<string>>;
  hasTime?: () => boolean;
}>;
const bandIds = automaticBestSlipOddsBands.map(({ id }) => id);
const interval = bestSlipPublicationIntervalMs;
const maximumBandSearchNodes = 15_000;
const emptyCombinations: ReadonlySet<string> = new Set();

/** Plan one slip per eligible band and kickoff window from the batch's verified official offers. */
export function buildStagedBestSlips({ window, asOf, selections, oddsBands, priorFixtures, priorCombinations,
  hasTime }: StagedSearch) {
  const { date, firstKickoffAt, endKickoffExclusive } = window;
  const bands = bandIds.filter(id => !oddsBands || oddsBands.includes(id)).map(oddsBand => ({
    batch: { oddsBand, slips: [] as BuiltSlip[], searchLimited: false },
    usedFixtures: new Set(priorFixtures?.get(oddsBand)), combinations: priorCombinations?.get(oddsBand) ?? emptyCombinations,
  }));
  const windows: { startsAt: number; eligibleFixtures: number; slips: number; searchLimited: boolean }[] = [];
  const offersByWindow = new Map<number, SlipSelection[]>();
  let timedOut = false, searchLimited = false;
  const hasTimeRemaining = () => !(timedOut ||= hasTime?.() === false);

  for (const candidate of selections) {
    const { kickoffAt, source, forecast, bookmaker, offer } = candidate;
    if (source !== "local-engine" || !forecast || !bookmaker || !offer || candidate.oddsBasis !== "bookmaker"
      || bookmaker.id !== offer.bookmakerId || !isEditorialSlipOfferFresh(offer, asOf)
      || kickoffAt < firstKickoffAt || kickoffAt >= endKickoffExclusive || kickoffAt - asOf < bestSlipKickoffBufferMs) continue;
    const startsAt = firstKickoffAt + Math.floor((kickoffAt - firstKickoffAt) / interval) * interval;
    const offers = offersByWindow.get(startsAt);
    if (offers) offers.push(candidate);
    else offersByWindow.set(startsAt, [candidate]);
  }

  for (let startsAt: number = firstKickoffAt; startsAt < endKickoffExclusive && hasTimeRemaining(); startsAt += interval) {
    const current = offersByWindow.get(startsAt) ?? [];
    const following = offersByWindow.get(startsAt + interval) ?? [];
    const windowState = { startsAt, eligibleFixtures: new Set(current.filter(({ fixtureId }) => bands.some(({ usedFixtures }) =>
      !usedFixtures.has(fixtureId))).map(({ fixtureId }) => fixtureId)).size, slips: 0, searchLimited: false };
    windows.push(windowState);
    if (!windowState.eligibleFixtures) continue;

    const latestFirstKickoffAt = Math.min(startsAt + interval, endKickoffExclusive) - 1;
    for (const { batch, usedFixtures, combinations } of bands) {
      if (!hasTimeRemaining()) break;
      if (!current.some(({ fixtureId }) => !usedFixtures.has(fixtureId))) continue;
      const find = (offers: readonly SlipSelection[], preferFewerLaterLegs: boolean) => {
        const result = buildHourlyBestSlips(date, batch.oddsBand, 1, asOf, { selections: offers, priorFixtures: usedFixtures,
          preferFewerLaterLegs, rankSingleByLowerBound: true, maximumSearchNodes: maximumBandSearchNodes,
          shouldContinue: hasTimeRemaining }, combinations, latestFirstKickoffAt - asOf, { independentBands: true });
        if (result.searchLimited) searchLimited = windowState.searchLimited = batch.searchLimited = true;
        return result.slips[0];
      };
      let slip = find(current, false);
      if (!slip && following.some(({ fixtureId }) => !usedFixtures.has(fixtureId)) && hasTimeRemaining())
        slip = find([...current, ...following], true);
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
