import { goalDefinitionsForLocalFirstProfile, SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE as profile } from "../../src/domain/goal-market-definitions.ts";
import { featuredNetReturnSchema, modeledFeaturedReturn, verifiedLocalFeaturedBinding } from "../../src/domain/local-featured-decision.ts";
import { marketRules, sourceGroups, validateMarketSnapshot } from "../../src/domain/markets.ts";
import { parseDecimalOdds } from "../../src/domain/odds.ts";
import { v9OfficialBestPickPolicy as policy } from "../../src/domain/official-best-pick.ts";
import { deriveCompleteLocalRegulationMarket, dixonColesRhoSchema, goalSelectionGradeAtScore,
  localPoissonRatesSchema } from "../../src/domain/score-distribution-markets.ts";
import { predictionEvidenceConfidence } from "../../src/server/predictions/fixture-pick-store.ts";
import { evaluateForecastMarkets } from "../../src/server/predictions/forecast-market-evaluator.ts";

const extensions = goalDefinitionsForLocalFirstProfile(profile);
const preferredPrice = parseDecimalOdds("1.10").scaled;
const lexical = (a, b) => a < b ? -1 : Number(a > b);
const byPrice = (a, b) => a.price.scaled > b.price.scaled ? -1 : Number(a.price.scaled < b.price.scaled);
const byMarket = (a, b) => lexical(a.definition.key, b.definition.key) || lexical(a.selection, b.selection);
const byProbability = (a, b) => b.probability - a.probability || byPrice(a, b) || b.books - a.books || byMarket(a, b);

// Input contains one best price and support count per already verified pre-match outcome.
function indexOffers(offers) {
  if (!Array.isArray(offers)) throw new Error("Expected aggregated offers");
  const prices = new Map();
  for (const entry of offers) {
    if (!Array.isArray(entry) || entry.length !== 4) throw new Error("Invalid offer shape");
    const [market, selection, decimal, books] = entry;
    const price = parseDecimalOdds(decimal);
    if (!price || typeof market !== "string" || typeof selection !== "string" || !Number.isSafeInteger(books) || books < 1)
      throw new Error("Invalid aggregated offer");
    if (verifiedLocalFeaturedBinding(market, selection)?.terms !== "binary") continue;
    if (!prices.has(market)) prices.set(market, new Map());
    const choices = prices.get(market);
    if (choices.has(selection)) throw new Error("Duplicate aggregated offer");
    choices.set(selection, { price, books });
  }
  return prices;
}

function candidatesFor(score, prices, independentExtensions) {
  // Historical publication applied rho to the core alone. Preserve the fitted
  // core in both comparisons and vary only the quoted extension projections.
  const rho = independentExtensions ? undefined : score.rho;
  const { markets: candidateMarkets } = validateMarketSnapshot(Object.fromEntries(sourceGroups.map(family => [family, {
    source: "local-engine", period: marketRules.period, probabilities: score.probabilities[family],
    ...(family === "total-goals" ? { line: marketRules.totalGoalsLine } : {}),
  }])));
  if (Object.values(candidateMarkets).some(group => !group.available)) return [];
  const publishedLocalMarkets = extensions.filter(definition => prices.has(definition.key)).map(definition => ({
    definition, derivation: deriveCompleteLocalRegulationMarket(score.expectedGoals, definition, rho),
  }));
  const { markets } = evaluateForecastMarkets({ candidateMarkets, localFirst: profile, publishedLocalMarkets });
  const candidates = [];
  for (const market of markets) {
    if (market.status !== "estimated") continue;
    const quotes = prices.get(market.marketKey);
    for (const { key, winProbability, outcomes } of market.selections) {
      const offer = quotes?.get(key);
      if (!offer || winProbability < policy.minimumWinProbability) continue;
      const value = modeledFeaturedReturn(outcomes, offer.price, "binary", market.unrepresentedProbability);
      if (!featuredNetReturnSchema.safeParse(value).success) continue;
      candidates.push({ definition: market.definition, selection: key, probability: winProbability, ...offer });
    }
  }
  return candidates;
}

// V9 ranking after quote verification. Evidence confidence is common to the fit.
function officialChoice(candidates) {
  const preferred = candidates.filter(row => row.price.scaled >= preferredPrice);
  const tier = preferred.length ? preferred : candidates;
  const top = Math.max(...tier.map(row => row.probability));
  return tier.filter(row => top - row.probability <= policy.probabilityTieTolerance + Number.EPSILON)
    .sort((a, b) => byPrice(a, b) || b.books - a.books || b.probability - a.probability || byMarket(a, b))[0];
}

/** Choose all three comparisons before reading the verified regulation result. */
export function scorePricedMarkets(score, offers, result, { independentExtensions = false } = {}) {
  if (typeof independentExtensions !== "boolean") throw new TypeError("Invalid historical projection option");
  if (score?.status !== "scored" || score.evidence?.usesSparsePrior !== false || score.evidence.connectedTeamHistory !== true ||
    !(predictionEvidenceConfidence(score.evidence) >= policy.minimumConfidence) ||
    !dixonColesRhoSchema.safeParse(score.rho).success || !localPoissonRatesSchema.safeParse(score.expectedGoals).success ||
    !score.probabilities) return null;
  const candidates = candidatesFor(score, indexOffers(offers), independentExtensions);
  if (!candidates.length) return null;
  const highest = candidates.sort(byProbability)[0];
  const shortest = candidates.reduce((best, row) => row.price.scaled < best.price.scaled ? row : best);
  const official = officialChoice(candidates);
  if (![result?.home, result?.away].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error("Invalid regulation score");
  function grade({ definition, selection, probability, price }) {
    const outcome = goalSelectionGradeAtScore(definition, selection, result);
    if (outcome !== "win" && outcome !== "loss") throw new Error("Expected a binary regulation outcome");
    return { market: `${definition.key}~${selection}`, probability, odds: price.text, won: outcome === "win" };
  }
  return { highest: grade(highest), shortest: grade(shortest), official: grade(official) };
}
