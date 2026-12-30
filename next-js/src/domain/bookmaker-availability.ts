import { z } from "zod";
import { slipOutcomeCatalogue } from "./slip-outcome-catalogue.ts";

// Version 2 identifies BTTS with the provider's dedicated full-time market.
export const availabilityVersion = 2;
export const availabilityStates = ["supported", "unsupported", "unverified"] as const;
export type Availability = typeof availabilityStates[number];
export const availabilityFilter = z.enum(availabilityStates);
export const availabilityLabels = { supported: "Supported", unsupported: "Unsupported", unverified: "Unverified" };
export const availabilityEvidence = z.object({
  status: availabilityFilter, bookmaker: z.string(), logoUrl: z.string().optional(), checkedAt: z.number().nullable(), price: z.string().nullable(),
});
export type AvailabilityEvidence = z.infer<typeof availabilityEvidence>;
export type AvailabilityIndex = Record<string, AvailabilityEvidence>;
export const targetSchema = z.strictObject({
  selectedAt: z.int().nonnegative().optional(), id: z.number().int().positive(), country: z.string().regex(/^(?:[A-Z]{2}|\*)$/u),
  providerKey: z.string().min(1).max(64), bookmakerId: z.uuid(), name: z.string().min(1).max(100),
  legLimit: z.number().int().min(1).max(50), evidence: z.string().regex(/^[a-f0-9]{64}$/u),
});
export type BookingTarget = z.infer<typeof targetSchema>;
export const bookingQuoteSchema = z.strictObject({
  targetId: z.number().int().positive(), version: z.number().int().positive(), eventKey: z.string().min(1).max(160),
  outcomeKey: z.string().min(1).max(512), checkedAt: z.number().int().positive(), expiresAt: z.number().int().positive(),
  price: z.string().regex(/^[1-9]\d{0,3}\.\d{2,4}$/u),
});
export type BookingQuote = z.infer<typeof bookingQuoteSchema>;

export const outcomeKey = (marketKey: string, pickKey: string) => marketKey + "/" + pickKey;
export const outcomeByKey = new Map(slipOutcomeCatalogue.map(item => [outcomeKey(item.marketKey, item.pickKey), item]));
export const outcomeBySelection = new Map(slipOutcomeCatalogue.map(item => [outcomeKey(item.marketFamily, item.outcome), item]));
export function canonicalAvailabilityKey(family: string, selection: string) {
  const key = outcomeKey(family, selection);
  const outcome = outcomeBySelection.get(key);
  return outcome ? outcomeKey(outcome.marketKey, outcome.pickKey) : key;
}

export function visibleBookingScope(scope: string | undefined, viewerCountry?: string | null) {
  return scope === undefined || scope === "*" || scope === viewerCountry;
}

/** Administrators can manage codes in any scope; other viewers retain their country restriction. */
export function canReadBookingScope(scope: string | undefined, viewerCountry: string | null | undefined, administrator: boolean) {
  return administrator || visibleBookingScope(scope, viewerCountry);
}

/** A guest gets locked cross-country previews; a confirmed administrator can browse every scope. */
export function allBookingScopes(access: { signedIn: boolean; tier: "full" | "free"; administrator?: boolean }) {
  return !access.signedIn && access.tier === "free" || access.signedIn && access.tier === "full" && access.administrator === true;
}
