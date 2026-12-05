import "server-only";

import { inspectExactLocalFeaturedQuote, localFeaturedQuoteScopeReason, verifiedLocalFeaturedBinding,
  type FeaturedDecisionInput } from "../../domain/local-featured-decision.ts";
import { officialBestPickQuoteIsEligible, type OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { predictionPickCatalogue } from "../../domain/prediction-pick-catalogue.ts";

const pickBindings = predictionPickCatalogue.flatMap(({ marketKey, pickKey }) => {
  const binding = verifiedLocalFeaturedBinding(marketKey, pickKey);
  return binding ? [binding] : [];
});

/** Price preparation and forecast intake require the same verified exact quote. */
export function hasVerifiedPreMatchQuote(input: Pick<FeaturedDecisionInput,
  "fixtureId" | "kickoffAt" | "decisionAt" | "quotes" | "quotesPermitted">, policy: OfficialBestPickPolicy): boolean {
  const { quotes, decisionAt } = input;
  if (!quotes || localFeaturedQuoteScopeReason(input)) return false;
  return quotes.bookmakers.some((book) => pickBindings.some((binding) => {
    const inspected = inspectExactLocalFeaturedQuote(book, binding, decisionAt);
    return inspected && "quote" in inspected && officialBestPickQuoteIsEligible(inspected.quote, decisionAt, policy);
  }));
}
