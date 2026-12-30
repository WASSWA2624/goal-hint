import { parseDecimalOdds } from "./odds.ts";
import type { AvailabilityEvidence } from "./bookmaker-availability.ts";

/** Inputs are already scoped to the configured target, occurrence, mapping and
 * canonical outcome by the availability reader. Never compare the two prices. */
export function countryPrice(reference: string | null, evidence?: AvailabilityEvidence) {
  const verified = evidence?.status === "supported" && evidence.checkedAt && evidence.price &&
    parseDecimalOdds(evidence.price) ? evidence.price : null;
  const fallback = reference && parseDecimalOdds(reference) ? reference : null;
  return { display: verified ?? fallback, automatic: verified,
    source: verified ? evidence!.bookmaker : fallback ? "API-Football · reference" : "Unpriced" };
}
