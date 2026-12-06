import "server-only";

import { normalizeFreeText } from "../../domain/analytics-classify.ts";
import type { AnalyticsConfig } from "./analytics-config.ts";
import { timeZoneCountries } from "./analytics-timezones.ts";

export type EdgeLocation = Readonly<{ country: string | null; city: string | null }> | null;

export function edgeLocation(config: AnalyticsConfig, headers: Headers) {
  const decode = (value: string | null) => { try { return value ? decodeURIComponent(value) : null; } catch { return null; } };
  if (config.geoSource === "cloudflare") return { country: headers.get("cf-ipcountry"), city: decode(headers.get("cf-ipcity")) };
  if (config.geoSource === "vercel") return { country: headers.get("x-vercel-ip-country"), city: decode(headers.get("x-vercel-ip-city")) };
  return null;
}

/** Approximate location: a trusted edge header when configured, otherwise the browser's IANA time zone. */
export function resolveLocation(timeZone: string | undefined, edge: EdgeLocation) {
  const country = edge?.country?.toUpperCase();
  if (country && /^[A-Z]{2}$/.test(country) && !["XX", "T1"].includes(country)) {
    return { country, city: edge?.city ? normalizeFreeText(edge.city, 96) || null : null, geoSource: "edge" };
  }
  const zoneCountry = timeZone ? timeZoneCountries[timeZone] : undefined;
  if (!zoneCountry || !timeZone) return { country: null, city: null, geoSource: "unknown" };
  return { country: zoneCountry, city: (timeZone.split("/").pop() ?? "").replace(/_/g, " ").slice(0, 96) || null, geoSource: "timezone" };
}
