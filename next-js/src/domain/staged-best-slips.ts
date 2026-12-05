import { bestSlipOddsBands, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipKickoffBufferMs, bestSlipPublicationIntervalMs } from "./best-slip-publication-hour.ts";
import { automaticBestSlipPriority, buildHourlyBestSlips, compareAutomaticBestSlipQuality,
  compareAutomaticBestSlipTiming } from "./best-slips.ts";
import type { PreMatchBatchWindow } from "./pre-match-batch.ts";
import type { BuiltSlip, SlipSelection } from "./slip-builder.ts";
import { isEditorialSlipOfferFresh } from "./slip-quote.ts";

type StagedSearch = Readonly<{
  window: Pick<PreMatchBatchWindow, "date" | "firstKickoffAt" | "endKickoffExclusive">;
  asOf: number;
  selections: readonly SlipSelection[];
  oddsBands?: readonly BestSlipOddsBand[];
  priorFixtures?: ReadonlySet<string>;
  priorCombinations?: ReadonlySet<string>;
  hasTime?: () => boolean;
}>;
type RankedCandidate = Readonly<{ oddsBand: BestSlipOddsBand; slip: BuiltSlip; priority: ReturnType<typeof automaticBestSlipPriority> }>;

const bandIds = bestSlipOddsBands.map(({ id }) => id);
const interval = bestSlipPublicationIntervalMs;
const maximumBandSearchNodes = 15_000;
const usesFixture = (slip: BuiltSlip, fixtures: ReadonlySet<string>) => slip.selections.some(({ fixtureId }) => fixtures.has(fixtureId));

/** Plan one slip per eligible band and kickoff window from the batch's verified official offers. */
export function buildStagedBestSlips({ window, asOf, selections, oddsBands, priorFixtures, priorCombinations = new Set<string>(),
  hasTime }: StagedSearch) {
  const { date, firstKickoffAt, endKickoffExclusive } = window;
  const usedFixtures = new Set(priorFixtures);
  const bands = new Map(bandIds.filter(id => !oddsBands || oddsBands.includes(id))
    .map(oddsBand => [oddsBand, { oddsBand, slips: [] as BuiltSlip[], searchLimited: false }]));
  const windows: { startsAt: number; eligibleFixtures: number; slips: number; searchLimited: boolean }[] = [];
  const offersByWindow = new Map<number, SlipSelection[]>();
  let timedOut = false, searchLimited = false;
  const hasTimeRemaining = () => !(timedOut ||= hasTime?.() === false);

  for (const candidate of selections) {
    const { fixtureId, kickoffAt, source, forecast, bookmaker, offer } = candidate;
    if (source !== "local-engine" || !forecast || !bookmaker || !offer || candidate.oddsBasis !== "bookmaker"
      || bookmaker.id !== offer.bookmakerId || !isEditorialSlipOfferFresh(offer, asOf) || usedFixtures.has(fixtureId)
      || kickoffAt < firstKickoffAt || kickoffAt >= endKickoffExclusive || kickoffAt - asOf < bestSlipKickoffBufferMs) continue;
    const startsAt = firstKickoffAt + Math.floor((kickoffAt - firstKickoffAt) / interval) * interval;
    const offers = offersByWindow.get(startsAt);
    if (offers) offers.push(candidate);
    else offersByWindow.set(startsAt, [candidate]);
  }

  for (let startsAt: number = firstKickoffAt; startsAt < endKickoffExclusive && hasTimeRemaining(); startsAt += interval) {
    const current = offersByWindow.get(startsAt) ?? [];
    const following = offersByWindow.get(startsAt + interval) ?? [];
    const windowState = { startsAt, eligibleFixtures: new Set(current.filter(({ fixtureId }) => !usedFixtures.has(fixtureId))
      .map(({ fixtureId }) => fixtureId)).size, slips: 0, searchLimited: false };
    windows.push(windowState);
    if (!windowState.eligibleFixtures || !bands.size) continue;

    const pending = new Set(bands.keys());
    const latestFirstKickoffAt = Math.min(startsAt + interval, endKickoffExclusive) - 1;
    const rotation = Math.floor(startsAt / interval) % bandIds.length;
    const bandOrder = (id: BestSlipOddsBand) => (bandIds.indexOf(id) + bandIds.length - rotation) % bandIds.length;
    const compare = (a: RankedCandidate, b: RankedCandidate) => compareAutomaticBestSlipQuality(a.priority, b.priority)
      || compareAutomaticBestSlipTiming(a.priority, b.priority) || bandOrder(a.oddsBand) - bandOrder(b.oddsBand);

    function allocate(offers: readonly SlipSelection[], preferFewerLaterLegs: boolean) {
      function find(oddsBand: BestSlipOddsBand): RankedCandidate[] {
        if (!hasTimeRemaining() || !current.some(({ fixtureId }) => !usedFixtures.has(fixtureId))) return [];
        const result = buildHourlyBestSlips(date, oddsBand, 1, asOf, { selections: offers, priorFixtures: usedFixtures,
          preferFewerLaterLegs, rankSingleByLowerBound: true, maximumSearchNodes: maximumBandSearchNodes,
          shouldContinue: hasTimeRemaining }, priorCombinations, latestFirstKickoffAt - asOf);
        if (result.searchLimited) {
          searchLimited = windowState.searchLimited = bands.get(oddsBand)!.searchLimited = true;
        }
        return result.slips.map(slip => ({ oddsBand, slip, priority: automaticBestSlipPriority(slip) }));
      }

      let candidates = [...pending].flatMap(find);
      while (candidates.length && hasTimeRemaining()) {
        candidates.sort(compare);
        const { oddsBand, slip } = candidates.shift()!;
        pending.delete(oddsBand);
        bands.get(oddsBand)!.slips.push(slip);
        windowState.slips++;
        for (const { fixtureId } of slip.selections) usedFixtures.add(fixtureId);
        candidates = candidates.flatMap(candidate => usesFixture(candidate.slip, usedFixtures) ? find(candidate.oddsBand) : [candidate]);
      }
    }

    allocate(current, false);
    if (pending.size && following.some(({ fixtureId }) => !usedFixtures.has(fixtureId))) allocate([...current, ...following], true);
  }

  return { batches: [...bands.values()].filter(({ slips }) => slips.length), windows, timedOut, searchLimited: searchLimited || timedOut };
}
