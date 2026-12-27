import { scheduledBestSlipRange, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { slipCombinationIdentity, slipSelectionIdentity } from "./slip-builder.ts";
import { parseDecimalOdds } from "./odds.ts";
import type { BuiltSlip, SlipSelection } from "./slip-builder.ts";

const scale = 10_000n;
const maximumNodesPerSeed = 1_500;
const maximumNodesPerSlip = 15_000;

export function compareAutomaticPickPriority(left: SlipSelection, right: SlipSelection) {
  const a = parseDecimalOdds(left.odds)?.scaled ?? 0n, b = parseDecimalOdds(right.odds)?.scaled ?? 0n;
  return right.probability - left.probability || (a > b ? -1 : a < b ? 1 : 0)
    || left.kickoffAt - right.kickoffAt || slipSelectionIdentity(left).localeCompare(slipSelectionIdentity(right));
}

/** Prefer the strongest feasible seed, then expand to the closest kickoffs. */
export function selectAutomaticSlip(band: BestSlipOddsBand, priorityOrdered: readonly SlipSelection[], legLimit: number,
  excluded: ReadonlySet<string>, shouldContinue: () => boolean): { slip?: BuiltSlip; limited: boolean } {
  const range = scheduledBestSlipRange(band);
  const lower = BigInt(range.minimum), upper = range.maximum === undefined ? null : BigInt(range.maximum);
  const candidates = priorityOrdered.flatMap((pick, priority) => {
    const price = parseDecimalOdds(pick.odds)?.scaled;
    return price === undefined ? [] : [{ pick, price, priority }];
  });
  const maximumLegs = Math.min(50, legLimit);
  let nodes = 0, limited = false;
  for (const seed of candidates) {
    if (!shouldContinue() || nodes >= maximumNodesPerSlip) return { limited: true };
    const nearby = candidates.filter(item => item.pick.fixtureId !== seed.pick.fixtureId)
      .sort((a, b) => Math.abs(a.pick.kickoffAt - seed.pick.kickoffAt) - Math.abs(b.pick.kickoffAt - seed.pick.kickoffAt)
        || a.priority - b.priority);
    const selected = [seed.pick], fixtures = new Set([seed.pick.fixtureId]);
    const seedStart = nodes;
    function materialize(product: bigint, denominator: bigint): BuiltSlip | undefined {
      const scaled = product * 100n;
      if (scaled < lower * denominator || upper !== null && scaled >= upper * denominator) return;
      const id = slipCombinationIdentity(selected);
      if (excluded.has(id)) return;
      const selections = [...selected].sort((a, b) => a.kickoffAt - b.kickoffAt || a.fixtureId.localeCompare(b.fixtureId));
      const cents = (scaled * 2n + denominator) / (2n * denominator);
      return { id, selections, totalOdds: `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`,
        oddsBasis: "bookmaker", averageProbability: selections.reduce((sum, pick) => sum + pick.probability, 0) / selections.length };
    }
    const single = materialize(seed.price, scale);
    if (single) return { slip: single, limited };
    // Find the closest feasible neighborhood, then use the highest prices
    // inside it to avoid consuming unnecessary picks.
    const maxima = new Map<string, number>();
    for (let end = 0; end < nearby.length && shouldContinue(); end++) {
      const item = nearby[end]!, price = Number(item.price) / Number(scale);
      if (price <= (maxima.get(item.pick.fixtureId) ?? 0)) continue;
      maxima.set(item.pick.fixtureId, price);
      const optimistic = [...maxima.values()].sort((a, b) => b - a).slice(0, maximumLegs - 1)
        .reduce((value, next) => value * next, Number(seed.price) / Number(scale));
      if (optimistic * 100 * (1 + 1e-12) < range.minimum) continue;
      let product = seed.price, denominator = scale;
      const closest = nearby.slice(0, end + 1).sort((a, b) =>
        a.price > b.price ? -1 : a.price < b.price ? 1 : a.priority - b.priority);
      for (const candidate of closest) {
        if (selected.length >= maximumLegs) break;
        if (fixtures.has(candidate.pick.fixtureId)) continue;
        const next = product * candidate.price, nextDenominator = denominator * scale;
        if (upper !== null && next * 100n >= upper * nextDenominator) continue;
        selected.push(candidate.pick); fixtures.add(candidate.pick.fixtureId);
        product = next; denominator = nextDenominator;
        const slip = materialize(product, denominator);
        if (slip) return { slip, limited };
      }
      selected.splice(1); fixtures.clear(); fixtures.add(seed.pick.fixtureId);
    }
    // Try the nearest eligible legs first. A price-ordered pass handles bands
    // that need higher prices to fit within the bookmaker's leg limit.
    for (const ordered of [nearby, [...nearby].sort((a, b) => a.price > b.price ? -1 : a.price < b.price ? 1 : a.priority - b.priority)]) {
      let product = seed.price, denominator = scale;
      const initial = materialize(product, denominator);
      if (initial) return { slip: initial, limited };
      for (const candidate of ordered) {
        if (selected.length >= maximumLegs || !shouldContinue()) break;
        if (fixtures.has(candidate.pick.fixtureId)) continue;
        const next = product * candidate.price, nextDenominator = denominator * scale;
        if (upper !== null && next * 100n >= upper * nextDenominator) continue;
        selected.push(candidate.pick); fixtures.add(candidate.pick.fixtureId);
        product = next; denominator = nextDenominator;
        const slip = materialize(product, denominator);
        if (slip) return { slip, limited };
      }
      selected.splice(1); fixtures.clear(); fixtures.add(seed.pick.fixtureId);
    }
    function visit(start: number, product: bigint, denominator: bigint): BuiltSlip | undefined {
      const found = materialize(product, denominator);
      if (found) return found;
      if (selected.length >= maximumLegs) return;
      for (let index = start; index < nearby.length; index++) {
        if (nodes >= maximumNodesPerSlip || nodes - seedStart >= maximumNodesPerSeed || nodes % 128 === 0 && !shouldContinue()) {
          limited = true;
          return;
        }
        nodes++;
        const candidate = nearby[index]!;
        if (fixtures.has(candidate.pick.fixtureId)) continue;
        const next = product * candidate.price, nextDenominator = denominator * scale;
        if (upper !== null && next * 100n >= upper * nextDenominator) continue;
        fixtures.add(candidate.pick.fixtureId); selected.push(candidate.pick);
        const found = visit(index + 1, next, nextDenominator);
        selected.pop(); fixtures.delete(candidate.pick.fixtureId);
        if (found) return found;
      }
    }
    const slip = visit(0, seed.price, scale);
    if (slip) return { slip, limited };
  }
  return { limited };
}
