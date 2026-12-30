import "server-only";
import { availabilityVersion } from "../../domain/bookmaker-availability.ts";

export const countryPricingEnabled = () => process.env.GOAL_HINT_COUNTRY_PRICING === "true";
export const activeMappingVersion = () => countryPricingEnabled() ? 3 : availabilityVersion;
export const workerSettingsEnabled = () => process.env.GOAL_HINT_WORKER_SETTINGS === "true";
export function contextMode() {
  const mode = process.env.GOAL_HINT_CONTEXT_RISK;
  return mode === "enforce" || mode === "shadow" ? mode : "off";
}
