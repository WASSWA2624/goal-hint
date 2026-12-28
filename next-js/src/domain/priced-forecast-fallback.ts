import { inspectExactLocalFeaturedQuote, localFeaturedQuoteScopeReason, representedSettlement, verifiedLocalFeaturedBinding,
  type FeaturedDecisionInput, type LocalFeaturedOutcome, type LocalFeaturedQuote } from "./local-featured-decision.ts";
import type { MarketSource } from "./markets.ts";
import { v9OfficialBestPickPolicy, officialBestPickQuoteIsCurrent } from "./official-best-pick.ts";

export type PricedFallbackOutcome = LocalFeaturedOutcome & Readonly<{ source: MarketSource; confidence?: number | undefined }>;
type FallbackInput = Omit<FeaturedDecisionInput, "outcomes"> & Readonly<{ outcomes: readonly PricedFallbackOutcome[] }>;
type Candidate = Readonly<{ pick: PricedFallbackOutcome; quote: LocalFeaturedQuote; scaledPrice: bigint }>;

const comparePrice = (left: bigint, right: bigint) => left > right ? -1 : Number(left < right);
const compareText = (left: string, right: string) => left < right ? -1 : Number(left > right);

/** Rank eligible Local Engine outcomes by exact win probability, then evidence support. */
export function rankPricedForecastFallback(input: FallbackInput): Candidate | null {
  const { outcomes, quotes, decisionAt } = input;
  if (!quotes || quotes.provenance !== "pre-match" && quotes.provenance !== "historical-pre-match" ||
    localFeaturedQuoteScopeReason(input)) return null;

  const bookmakerCounts = new Map<number, number>();
  for (const { bookmakerId } of quotes.bookmakers)
    bookmakerCounts.set(bookmakerId, (bookmakerCounts.get(bookmakerId) ?? 0) + 1);
  const bookmakers = quotes.bookmakers.filter(({ bookmakerId }) => bookmakerCounts.get(bookmakerId) === 1);
  const candidates = outcomes.flatMap((pick): Candidate[] => {
    if (pick.source !== "local-engine") return [];
    const binding = verifiedLocalFeaturedBinding(pick.marketKey, pick.selection);
    if (!binding || !representedSettlement(pick.settlementProbabilities, binding.terms, pick.unrepresentedProbability)) return [];
    const offers = bookmakers.flatMap((book) => {
      const offered = inspectExactLocalFeaturedQuote(book, binding, decisionAt);
      return offered && "quote" in offered && officialBestPickQuoteIsCurrent(offered.quote, decisionAt, v9OfficialBestPickPolicy)
        ? [offered] : [];
    }).sort((left, right) => comparePrice(left.price.scaled, right.price.scaled) || left.quote.bookmakerId - right.quote.bookmakerId);
    const best = offers[0];
    return best ? [{ pick, quote: best.quote, scaledPrice: best.price.scaled }] : [];
  });
  return candidates.sort((left, right) => right.pick.settlementProbabilities.win - left.pick.settlementProbabilities.win ||
    (right.pick.confidence ?? -1) - (left.pick.confidence ?? -1) ||
    compareText(left.pick.marketKey, right.pick.marketKey) || compareText(left.pick.selection, right.pick.selection))[0] ?? null;
}
