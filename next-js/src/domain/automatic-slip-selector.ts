import { compareGoalLines, slipLineOrder } from "./goal-market-lines.ts";
import { sharedFixtures, type WorkerBand } from "./worker-settings.ts";
import { conflictsWithSelection, riskSearchSeeds } from "./slip-risk-search.ts";
import { scheduledBestSlipRange, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { slipCombinationIdentity, slipSelectionIdentity, type BuiltSlip, type SlipRiskRanking, type SlipSelection } from "./slip-builder.ts";
import { slipKickoffProximity } from "./slip-kickoff-flow.ts";
import { parseDecimalOdds } from "./odds.ts";
import { automaticSlipMinimumProbability } from "./best-slips.ts";

const scale = 10_000n;
const maximumNodesPerSlip = 15_000;

export function compareAutomaticPickPriority(left: SlipSelection, right: SlipSelection) {
  return right.probability - left.probability || (right.confidence ?? -1) - (left.confidence ?? -1)
    || left.kickoffAt - right.kickoffAt || slipSelectionIdentity(left).localeCompare(slipSelectionIdentity(right));
}

type Rank = ReturnType<typeof slipKickoffProximity> & {
  adviceRank: number; lineOrder: number; preferred: number; probability: number; weakest: number; confidence: number; successive: boolean; slip: BuiltSlip;
};

function compare(a: Rank, b: Rank) {
  return b.probability - a.probability || b.weakest - a.weakest || b.confidence - a.confidence
    || a.slip.selections.length - b.slip.selections.length || Number(b.successive) - Number(a.successive)
    || a.largestGap - b.largestGap || a.span - b.span || a.first - b.first || a.slip.id.localeCompare(b.slip.id);
}

export type AutomaticSearchOptions = {
  advice?: { rank: ReadonlyMap<string,number>; proposals: readonly string[][] } | undefined;
  band?: WorkerBand;
  tolerance?: number;
  overlap?: number | null;
  prior?: readonly string[][];
};

function comparePeers(a: Rank, b: Rank) {
  return b.confidence - a.confidence || a.slip.selections.length - b.slip.selections.length ||
    a.span - b.span || a.largestGap - b.largestGap || b.preferred - a.preferred || a.lineOrder - b.lineOrder ||
    Number(b.successive) - Number(a.successive) || a.first - b.first ||
    b.probability - a.probability || a.adviceRank - b.adviceRank || a.slip.id.localeCompare(b.slip.id);
}

/** Rank by the product of stored win probabilities as an independence proxy.
 * It is not a calibrated joint prediction. Prices only constrain feasibility. */
export function selectAutomaticSlip(band: BestSlipOddsBand, priorityOrdered: readonly SlipSelection[], legLimit: number,
  excluded: ReadonlySet<string>, shouldContinue: () => boolean, previousEnd = -Infinity,
  nodeLimit = maximumNodesPerSlip, risk?: SlipRiskRanking, options: AutomaticSearchOptions = {}): { slip?: BuiltSlip; limited: boolean } {
  const rule = options.band;
  if (rule && !rule.enabled) return { limited: false };
  const range = rule ? { minimum: rule.lower, maximum: rule.upper ?? undefined,
    exclusiveMaximum: !rule.includeUpper } : scheduledBestSlipRange(band);
  const tolerance = (options.tolerance ?? 0) / 100;
  const peers: Rank[] = [];
  let highest = 0;
  const lower = BigInt(range.minimum), upper = range.maximum === undefined ? null : BigInt(range.maximum);
  const tooHigh = (price: bigint, denominator: bigint) => upper !== null &&
    (range.exclusiveMaximum ? price >= upper * denominator : price > upper * denominator);
  const chanceOf = (pick: SlipSelection) => risk ? risk.assess(pick).conservative : pick.probability;
  const candidates = priorityOrdered.flatMap(pick => {
    if (!Number.isFinite(pick.probability) || pick.probability < automaticSlipMinimumProbability || pick.probability > 1) return [];
    if (risk && !risk.assess(pick).eligible) return [];
    const price = parseDecimalOdds(pick.odds)?.scaled;
    return price === undefined || tooHigh(price * 100n, scale) ? [] : [{ pick, price }];
  });
  if (risk) candidates.sort((a,b) => chanceOf(b.pick) - chanceOf(a.pick) ||
    (b.pick.confidence ?? 0) - (a.pick.confidence ?? 0) || compareGoalLines(a.pick,b.pick) || compareAutomaticPickPriority(a.pick,b.pick));
  const maximumLegs = Math.min(50, legLimit, risk?.policy.maximumLegs ?? Infinity);
  if (!candidates.length || maximumLegs < 1) return { limited: false };
  const selected: SlipSelection[] = [], fixtures = new Set<string>();
  const events = new Set<string>();
  let best: Rank | undefined, nodes = 0, limited = false;
  function consider(product: bigint, denominator: bigint, probability: number) {
    if (product < lower * denominator || rule && !rule.includeLower && product === lower * denominator) return false;
    if (tooHigh(product, denominator)) return true;
    if (best && probability < highest - tolerance - 1e-14) return true;
    // Multiply in one order even when the seed came from the price or time scan.
    probability = [...selected].sort(compareAutomaticPickPriority).reduce((value, pick) => value * chanceOf(pick), 1);
    const id = slipCombinationIdentity(selected);
    if (excluded.has(id)) return false;
    if (options.overlap != null && options.prior?.some(ids =>
      sharedFixtures(ids, selected.map(p => p.fixtureId)) > options.overlap!)) return true;
    const selections = [...selected].sort((a, b) => a.kickoffAt - b.kickoffAt || a.fixtureId.localeCompare(b.fixtureId));
    const clocks = slipKickoffProximity(selections);
    const cents = (product * 2n + denominator) / (2n * denominator);
    const slip: BuiltSlip = { id, selections, totalOdds: String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0"),
      oddsBasis: "bookmaker", averageProbability: selections.reduce((sum, pick) => sum + pick.probability, 0) / selections.length };
    if (risk && !risk.evaluate(slip).eligible) return true;
    const rank = { ...clocks, slip, probability, successive: options.band ? clocks.first >= previousEnd : clocks.first > previousEnd,
      adviceRank: options.advice ? selections.reduce((sum,p) => sum + (options.advice!.rank.get(slipSelectionIdentity(p)) ?? 4096),0) : 0,
      lineOrder: slipLineOrder(selections), preferred: risk?.evaluate(slip).preferred ?? 0,
      weakest: Math.min(...selections.map(pick => pick.probability)),
      confidence: selections.reduce((sum, pick) => sum + (pick.confidence ?? 0), 0) / selections.length };
    if (probability > highest) highest = probability;
    if (tolerance > 0) {
      // Anchor every tie to the best remaining product. Pairwise tolerances
      // can otherwise chain a sequence of increasingly unsafe choices.
      if (probability >= highest - tolerance) {
        peers.push(rank);
        if (!best || best.probability < highest - tolerance) {
          best = rank;
          for (const peer of peers) {
            if (peer.probability >= highest - tolerance && comparePeers(peer, best) < 0) best = peer;
          }
        } else if (comparePeers(rank, best) < 0) best = rank;
      }
    } else if (!best || (risk ? risk.compare(rank.slip, best.slip) || compare(rank, best) : compare(rank, best)) < 0) best = rank;
    return true;
  }

  // Full-day bounds and starting solutions precede the bounded search. A late
  // fixture can be indispensable even when thousands of earlier picks exist.
  const byPrice = [...candidates].sort((a, b) => Number(b.price - a.price));
  const maxima = [100n];
  for (const { pick, price } of byPrice) {
    if (fixtures.has(pick.fixtureId)) continue;
    fixtures.add(pick.fixtureId);
    maxima.push(maxima.at(-1)! * price);
    if (fixtures.size === maximumLegs) break;
  }
  const depth = maxima.length - 1;
  if (maxima[depth]! < lower * scale ** BigInt(depth)) return { limited: false };
  fixtures.clear();
  function seed(ordered: typeof candidates, start: number, end: number) {
    let product = 100n, denominator = 1n, probability = 1;
    for (let i = start; i < end; i++) {
      if (i % 64 === 0 && !shouldContinue()) return false;
      const { pick, price } = ordered[i]!;
      const event = pick.bookingQuote?.eventKey;
      if (fixtures.has(pick.fixtureId) || event && events.has(event) || tooHigh(product * price, denominator * scale)) continue;
      if (risk && selected.some(other => conflictsWithSelection(other, pick))) continue;
      selected.push(pick); fixtures.add(pick.fixtureId);
      if (event) events.add(event);
      product *= price; denominator *= scale; probability *= chanceOf(pick);
      if (consider(product, denominator, probability) || selected.length === depth) break;
    }
    selected.length = 0; fixtures.clear(); events.clear();
    return true;
  }
  const interrupted = () => best ? { slip: best.slip, limited: true } : { limited: true };
  const floor = risk ? 1 - risk.policy.maximumSlipRisk / 100 : 0;
  if (risk) {
    const pool = candidates.map(({ pick, price }) => ({ selection: pick, scaledOdds: price }));
    for (const path of riskSearchSeeds(pool, risk, range.minimum, range.maximum, range.exclusiveMaximum, 1, depth, shouldContinue)) {
      if (!shouldContinue()) return interrupted();
      selected.push(...path.picks.map(item => item.selection));
      consider(path.product * 100n, scale ** BigInt(selected.length), path.probability);
      selected.length = 0;
    }
  }
  if (!seed(candidates, 0, candidates.length) || !seed(byPrice, 0, byPrice.length)) return interrupted();

  // Give each kickoff an opportunity before the depth-first budget can
  // be spent on ties near the start. This scan does not constrain the search.
  const chronological = [...candidates].sort((a, b) => a.pick.kickoffAt - b.pick.kickoffAt);
  for (let start = 0; start < chronological.length; start++) {
    if (!seed(chronological, start, Math.min(start + 50, chronological.length))) return interrupted();
  }

  // Every extension can only reduce win probability. Bound the number of
  // additional legs optimistically, allowing even already-used maxima.
  function visit(start: number, product: bigint, denominator: bigint, probability: number) {
    const remaining = depth - selected.length;
    if (!remaining) return;
    let needed = 1, divisor = denominator * scale;
    while (needed <= remaining && product * maxima[needed]! < lower * divisor * 100n) {
      needed++; divisor *= scale;
    }
    if (needed > remaining) return;
    for (let i = start; i <= candidates.length - needed; i++) {
      if (++nodes > nodeLimit || nodes % 128 === 1 && !shouldContinue()) { limited = true; return; }
      const { pick, price } = candidates[i]!;
      const event = pick.bookingQuote?.eventKey;
      const chance = probability * chanceOf(pick);
      if (risk && chance + 1e-14 < floor) break;
      if (best && chance * chanceOf(pick) ** (needed - 1) < highest - tolerance - 1e-14) break;
      const next = product * price, divisor = denominator * scale;
      if (fixtures.has(pick.fixtureId) || event && events.has(event) || tooHigh(next, divisor)) continue;
      if (risk && selected.some(other => conflictsWithSelection(other, pick))) continue;
      selected.push(pick); fixtures.add(pick.fixtureId);
      if (event) events.add(event);
      if (!consider(next, divisor, chance)) visit(i + 1, next, divisor, chance);
      selected.pop(); fixtures.delete(pick.fixtureId);
      if (event) events.delete(event);
      if (limited) return;
    }
  }
  visit(0, 100n, 1n, 1);
  // Extra candidates never replace ordinary search. Rebuild from the remaining
  // verified pool and pass them through exactly the same checks.
  if (risk && options.advice && shouldContinue()) {
    const index = new Map(candidates.map(c => [slipSelectionIdentity(c.pick), c]));
    for (const group of options.advice.proposals) {
      if (!shouldContinue()) return interrupted();
      if (!group.length || group.length > depth) continue;
      let product = 100n, probability = 1;
      for (const key of group) {
        const entry = index.get(key);
        if (!entry || selected.some(p => conflictsWithSelection(p,entry.pick))) break;
        selected.push(entry.pick);
        product *= entry.price;
        probability *= chanceOf(entry.pick);
      }
      if (selected.length === group.length) consider(product, scale ** BigInt(group.length), probability);
      selected.length = 0;
    }
  }
  return best ? { slip: best.slip, limited } : { limited };
}
