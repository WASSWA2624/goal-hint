import "server-only";
import { bestSlipPublicationOpen, rollingPublicationOpen } from "../../domain/best-slip-publication-hour.ts";
import type { ReportingDate } from "../../domain/calendar.ts";
import { countryPricingEnabled, workerSettingsEnabled } from "../risk/rollout.ts";

export function rollingCadence() {
  const hours = process.env.GOAL_HINT_ROLLING_PUBLICATION_HOURS;
  return countryPricingEnabled() && workerSettingsEnabled() && (hours === "1" || hours === "3") ? Number(hours) : 0;
}
export function publicationAuthorized(day: ReportingDate, at: number, slot?: number) {
  if (slot === undefined) return bestSlipPublicationOpen(day, at);
  const cadence = rollingCadence();
  return !!cadence && rollingPublicationOpen(day, at, slot) && slot % (cadence * 3_600_000) === 0;
}
