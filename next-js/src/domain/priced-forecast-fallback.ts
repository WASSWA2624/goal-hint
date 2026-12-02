import { inspectExactLocalFeaturedQuote, localFeaturedQuoteScopeReason, representedSettlement, verifiedLocalFeaturedBinding,
  type FeaturedDecisionInput, type LocalFeaturedOutcome, type LocalFeaturedQuote } from "./local-featured-decision.ts";
import type { MarketSource } from "./markets.ts";
import { defaultOfficialBestPickPolicy, officialBestPickQuoteIsCurrent } from "./official-best-pick.ts";
import { parseDecimalOdds } from "./odds.ts";

export type PricedFallbackOutcome = LocalFeaturedOutcome & Readonly<{ source: MarketSource; confidence?: number | undefined }>;
type FallbackInput = Omit<FeaturedDecisionInput, "outcomes"> & Readonly<{ outcomes: readonly PricedFallbackOutcome[] }>;
type Candidate = Readonly<{ pick: PricedFallbackOutcome; quote: LocalFeaturedQuote; scaledPrice: bigint }>;

const preferredPrice = parseDecimalOdds("1.10")!.scaled;
const comparePrice = (left: bigint, right: bigint) => left > right ? -1 : Number(left < right);
const compareText = (left: string, right: string) => left < right ? -1 : Number(left > right);

/** Price tier first. Evidence scores compare only candidates with equivalent Local Engine sample support. */
export function rankPricedForecastFallback(input: FallbackInput): Candidate | null {
  const { outcomes, quotes, decisionAt } = input;
  if (!quotes || quotes.provenance !== "pre-match" && quotes.provenance !== "historical-pre-match" ||
    localFeaturedQuoteScopeReason(input)) return null;

  const bookmakerCounts = new Map<number, number>();
  for (const { bookmakerId } of quotes.bookmakers)
    bookmakerCounts.set(bookmakerId, (bookmakerCounts.get(bookmakerId) ?? 0) + 1);
  const bookmakers = quotes.bookmakers.filter(({ bookmakerId }) => bookmakerCounts.get(bookmakerId) === 1);
  const candidates = outcomes.flatMap((pick): Candidate[] => {
    const binding = verifiedLocalFeaturedBinding(pick.marketKey, pick.selection);
    if (!binding || !representedSettlement(pick.settlementProbabilities, binding.terms, pick.unrepresentedProbability)) return [];
    const offers = bookmakers.flatMap((book) => {
      const offered = inspectExactLocalFeaturedQuote(book, binding, decisionAt);
      return offered && "quote" in offered && officialBestPickQuoteIsCurrent(offered.quote, decisionAt, defaultOfficialBestPickPolicy)
        ? [offered] : [];
    }).sort((left, right) => comparePrice(left.price.scaled, right.price.scaled) || left.quote.bookmakerId - right.quote.bookmakerId);
    const best = offers[0];
    return best ? [{ pick, quote: best.quote, scaledPrice: best.price.scaled }] : [];
  });
  if (!candidates.length) return null;

  const preferred = candidates.filter(({ scaledPrice }) => scaledPrice > preferredPrice);
  const tier = preferred.length ? preferred : candidates;
  const highest = Math.max(...tier.map(({ pick }) => pick.settlementProbabilities.win));
  const band = tier.filter(({ pick }) => highest - pick.settlementProbabilities.win <=
    defaultOfficialBestPickPolicy.probabilityTieTolerance + Number.EPSILON);
  const knownConfidence = ({ pick }: Candidate) => pick.source === "local-engine" ? pick.confidence : undefined;
  const strongest = Math.max(...band.map((candidate) => knownConfidence(candidate) ?? -1));
  return band.filter((candidate) => knownConfidence(candidate) === undefined || knownConfidence(candidate) === strongest)
    .sort((left, right) => comparePrice(left.scaledPrice, right.scaledPrice) ||
      right.pick.settlementProbabilities.win - left.pick.settlementProbabilities.win ||
      compareText(left.pick.marketKey, right.pick.marketKey) || compareText(left.pick.selection, right.pick.selection))[0] ?? null;
}
