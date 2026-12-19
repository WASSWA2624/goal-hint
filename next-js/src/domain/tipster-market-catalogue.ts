import type { FeedMarketPick } from "./feed-market-picks.ts";
import { slipOutcomeCatalogue } from "./slip-outcome-catalogue.ts";

export const tipsterMarketCatalogue = slipOutcomeCatalogue;
export type TipsterMarketEntry = typeof tipsterMarketCatalogue[number];
export const tipsterCatalogueByPick = new Map<FeedMarketPick, TipsterMarketEntry>(tipsterMarketCatalogue.map(entry => [entry.id, entry]));
export type { SlipMarketFamily } from "./slip-markets.ts";
