import { feedMarketPickId, type FeedMarketPick } from "./feed-market-picks.ts";
import { canonicalSlipOutcome, slipMarketFamilies, slipMarketSelections, type SlipMarketFamily, type SlipMarketSelection } from "./slip-markets.ts";

/** Tipster picks use the same regulation outcomes already supported by slip settlement. */
const entries = slipMarketFamilies.flatMap(marketFamily => slipMarketSelections[marketFamily].flatMap(outcome => {
  const identity = canonicalSlipOutcome(marketFamily, outcome as SlipMarketSelection);
  const id = identity && feedMarketPickId(identity.marketKey, identity.pickKey);
  if (!id || !identity) return [];
  const line = /(?:totals:(?:total|home|away):)(\d+(?:\.\d+)?):binary$/u.exec(identity.marketKey);
  return [{ id, marketFamily, outcome: outcome as SlipMarketSelection, ...identity, line: line ? Number(line[1]) : null }];
}));

export const tipsterMarketCatalogue = Object.freeze(entries);
export const tipsterCatalogueByPick = new Map<FeedMarketPick, typeof entries[number]>(entries.map(entry => [entry.id, entry]));
export type TipsterMarketEntry = typeof entries[number];
export type { SlipMarketFamily };
