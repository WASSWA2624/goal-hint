import "server-only";

import { inspectExactLocalFeaturedQuote, localFeaturedQuoteScopeReason, verifiedLocalFeaturedBinding,
  type FeaturedDecisionInput } from "../../domain/local-featured-decision.ts";
import { officialBestPickQuoteIsEligible, type OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { predictionPickCatalogue } from "../../domain/prediction-pick-catalogue.ts";
import { slipOutcomeCatalogue } from "../../domain/slip-outcome-catalogue.ts";

const pickBindings = predictionPickCatalogue.flatMap(({ marketKey, pickKey }) => {
  const binding = verifiedLocalFeaturedBinding(marketKey, pickKey);
  return binding ? [binding] : [];
});

const slipBindings = slipOutcomeCatalogue.flatMap(({ marketKey, pickKey }) => {
  const binding = verifiedLocalFeaturedBinding(marketKey, pickKey);
  return binding ? [binding] : [];
});

/** A price on an unrelated market cannot complete the automatic slip batch. */
export function hasVerifiedPreMatchQuote(input: Pick<FeaturedDecisionInput,
  "fixtureId" | "kickoffAt" | "decisionAt" | "quotes" | "quotesPermitted">, policy: OfficialBestPickPolicy, scope: "all" | "slips" = "all"): boolean {
  const { quotes, decisionAt } = input;
  if (!quotes || localFeaturedQuoteScopeReason(input)) return false;
  const bindings = scope === "slips" ? slipBindings : pickBindings;
  return quotes.bookmakers.some((book) => bindings.some((binding) => {
    const inspected = inspectExactLocalFeaturedQuote(book, binding, decisionAt);
    return inspected && "quote" in inspected && officialBestPickQuoteIsEligible(inspected.quote, decisionAt, policy);
  }));
}
