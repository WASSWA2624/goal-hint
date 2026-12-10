import type { MarketDisplayContext } from "./prediction-label.ts";
import { additionalSlipGoalSelection, slipCombinationMarket, type SlipMarketFamily } from "./slip-markets.ts";

/** Resolve the full market and outcome from a saved slip selection. */
export function slipMarketDisplayContext(family: SlipMarketFamily, selection: string): MarketDisplayContext {
  const combination = slipCombinationMarket(family);
  if (combination) {
    const pick = combination.definition.selections.find(({ key }) => key === selection);
    return { market: family, marketKey: combination.key, marketLabel: combination.definition.label, ...(pick ? { label: pick.label, rule: pick.rule } : {}) };
  }
  const market = additionalSlipGoalSelection(selection);
  return market?.family === family ? { market: family, marketKey: market.key, line: market.line } : { market: family };
}
