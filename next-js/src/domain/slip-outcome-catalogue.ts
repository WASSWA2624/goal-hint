import { exactOddsBinding } from "./odds-markets.ts";
import { legacyForecastOutcome } from "./legacy-goal-market-identities.ts";
import { feedMarketPickId } from "./feed-market-picks.ts";
import { canonicalSlipOutcome, slipMarketFamilies, slipMarketSelections, type SlipMarketSelection } from "./slip-markets.ts";

/** One identity for every regulation outcome supported by slip settlement. */
export const slipOutcomeCatalogue = Object.freeze(slipMarketFamilies.flatMap(marketFamily => slipMarketSelections[marketFamily].flatMap(outcome => {
  const identity = canonicalSlipOutcome(marketFamily, outcome as SlipMarketSelection);
  const id = identity && feedMarketPickId(identity.marketKey, identity.pickKey);
  if (!id || !identity) return [];
  const line = /(?:totals:(?:total|home|away):)(\d+(?:\.\d+)?):binary$/u.exec(identity.marketKey);
  return [{ id, marketFamily, outcome: outcome as SlipMarketSelection, ...identity,
    legacy: legacyForecastOutcome(identity.marketKey, identity.pickKey),
    binding: exactOddsBinding(identity.marketKey, identity.pickKey), line: line ? Number(line[1]) : null }];
})));
