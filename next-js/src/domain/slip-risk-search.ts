import type { SlipRiskRanking, SlipSelection } from "./slip-builder.ts";

const scale = 10_000n;
const width = 96;
const maximumWork = 150_000;

export function conflictsWithSelection(a: SlipSelection, b: SlipSelection) {
  return a.fixtureId === b.fixtureId || a.competition.id === b.competition.id ||
    a.homeTeam.id === b.homeTeam.id || a.homeTeam.id === b.awayTeam.id ||
    a.awayTeam.id === b.homeTeam.id || a.awayTeam.id === b.awayTeam.id ||
    !!a.bookingQuote && a.bookingQuote.eventKey === b.bookingQuote?.eventKey;
}

type Candidate = { selection: SlipSelection; scaledOdds: bigint };
type State<T> = { picks: T[]; probability: number; product: bigint };

/** Seed the normal ranked search with feasible combinations from across the whole pool.
 * For each leg count keep the trade-off between conservative probability and exact price.
 * This is a bounded heuristic: price ceilings, conflicts and exclusions still need the
 * ordinary search, and callers must validate each completed seed against their rules. */
export function riskSearchSeeds<T extends Candidate>(candidates: readonly T[], risk: SlipRiskRanking,
  minimum: number, maximum: number | undefined, exclusive: boolean, minLegs: number, maxLegs: number,
  shouldContinue?: () => boolean) {
  const groups = new Map<string, T[]>();
  for (const candidate of candidates) {
    const id = candidate.selection.competition.id;
    const group = groups.get(id);
    if (group) group.push(candidate);
    else groups.set(id, [candidate]);
  }
  const depth = Math.min(maxLegs, groups.size);
  const floor = 1 - risk.policy.maximumSlipRisk / 100;
  const bounds = Array.from({ length: depth + 1 }, (_, n) => {
    const denominator = scale ** BigInt(n);
    return { low: BigInt(minimum) * denominator, high: maximum === undefined ? null :
      BigInt(maximum) * denominator - BigInt(exclusive) };
  });
  const frontier: State<T>[][] = bounds.map(() => []);
  frontier[0]!.push({ picks: [], probability: 1, product: 1n });
  let work = 0, completed: State<T>[] = [], visited = 0;
  const byChance = (a: State<T>, b: State<T>) => b.probability - a.probability;
  const finish = () => completed.sort(byChance).slice(0, width);
  for (const group of groups.values()) {
    // Descend so that no partial path can consume a competition twice.
    for (let n = Math.min(++visited, depth); n > 0; n--) {
      const { low, high } = bounds[n]!;
      const next = frontier[n]!;
      for (const pick of group) {
        const chance = risk.assess(pick.selection).conservative;
        for (const state of frontier[n - 1]!) {
          if (++work > maximumWork || work % 128 === 1 && shouldContinue && !shouldContinue()) return finish();
          const probability = state.probability * chance;
          if (probability + 1e-14 < floor) break;
          const product = state.product * pick.scaledOdds;
          if (high !== null && product * 100n > high ||
            state.picks.some(other => conflictsWithSelection(other.selection, pick.selection))) continue;
          const entry = { picks: [...state.picks, pick], probability, product };
          if (n >= minLegs && product * 100n >= low) {
            completed.push(entry);
            if (completed.length >= width * 4) completed = finish();
          } else if (n < depth) next.push(entry);
        }
      }
      next.sort((a, b) => byChance(a, b) || Number(b.product > a.product) - Number(a.product > b.product));
      let best = 0n;
      const useful = next.filter(state => {
        if (state.product <= best) return false;
        best = state.product;
        return true;
      });
      // Preserve both extremes, including longer-priced paths needed to reach the band.
      frontier[n] = useful.length <= width ? useful : Array.from({ length: width }, (_, i) =>
        useful[Math.round(i * (useful.length - 1) / (width - 1))]!);
    }
  }
  return finish();
}
