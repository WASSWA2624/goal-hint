import { z } from "zod";

export const markets = {
  UG: { name: "Uganda", currency: "UGX", region: "East Africa", decimals: 0 },
  ZA: { name: "South Africa", currency: "ZAR", region: "Southern Africa", decimals: 2 },
  NG: { name: "Nigeria", currency: "NGN", region: "West Africa", decimals: 2 },
  GH: { name: "Ghana", currency: "GHS", region: "West Africa", decimals: 2 },
  KE: { name: "Kenya", currency: "KES", region: "East Africa", decimals: 2 },
  TZ: { name: "Tanzania", currency: "TZS", region: "East Africa", decimals: 2 },
  RW: { name: "Rwanda", currency: "RWF", region: "East Africa", decimals: 0 },
  CM: { name: "Cameroon", currency: "XAF", region: "Central Africa", decimals: 0 },
  SN: { name: "Senegal", currency: "XOF", region: "West Africa", decimals: 0 },
  ZM: { name: "Zambia", currency: "ZMW", region: "Southern Africa", decimals: 2 },
  EG: { name: "Egypt", currency: "EGP", region: "North Africa", decimals: 2 },
  CD: { name: "DR Congo", currency: "CDF", region: "Central Africa", decimals: 2 },
} as const;
export type Country = keyof typeof markets;
export const countries = Object.keys(markets) as Country[];
export const regions = [...new Set(countries.map(country => markets[country].region))];
export const isCountry = (value: unknown): value is Country => typeof value === "string" && Object.hasOwn(markets, value);
// Positive v3 capability list. Direct charges only for registered-number collections.
// Routes needing a mandatory network selection are unavailable without an explicit network.
export const directCharges: Partial<Record<Country, string>> = {
  KE: "mpesa", RW: "mobile_money_rwanda", TZ: "mobile_money_tanzania",
  CM: "mobile_money_franco", SN: "mobile_money_franco",
};
export const cardCountries = new Set<Country>(["UG", "ZA", "NG", "GH", "KE", "TZ", "RW", "CM", "SN", "EG"]);

export const defaultPaymentRoutes: readonly string[] = Object.freeze(["UG:registered", "UG:alternate"]);
export const supportedPaymentRoutes = countries.flatMap(country => [
  ...(country === "UG" ? defaultPaymentRoutes : directCharges[country] ? [country + ":registered"] : []),
  ...(cardCountries.has(country) ? [country + ":card"] : []),
]);
export const paymentRoutesSchema = z.array(z.string()).max(supportedPaymentRoutes.length)
  .refine(routes => new Set(routes).size === routes.length && routes.every(route => supportedPaymentRoutes.includes(route)))
  .transform(routes => supportedPaymentRoutes.filter(route => routes.includes(route)));

export const audienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("global") }).strict(),
  z.object({ kind: z.literal("countries"), values: z.array(z.enum(countries)).min(1).max(countries.length) }).strict(),
  z.object({ kind: z.literal("regions"), values: z.array(z.enum(regions)).min(1).max(regions.length) }).strict(),
]);
export type Audience = z.infer<typeof audienceSchema>;
export function visibleTo(item: { enabled: boolean; audience?: Audience | undefined }, country: Country | null): boolean {
  const { audience } = item;
  if (!item.enabled) return false;
  if (!audience || audience.kind === "global") return true;
  return !!country && (audience.kind === "countries" ? audience.values.includes(country) : audience.values.includes(markets[country].region));
}

const precision = new Map<string, number>(Object.values(markets).map(m => [m.currency, m.decimals]));
/** Convert decimal text exactly. Never round a provider amount or multiply a float. */
export function minorUnits(value: string, currency: string): number | null {
  const places = precision.get(currency);
  if (places === undefined || !/^\d{1,12}(?:\.\d{1,2})?$/u.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > places) return null;
  const units = Number(whole + fraction.padEnd(places, "0"));
  return Number.isSafeInteger(units) ? units : null;
}
/** Registered international mobile charges use whole major units. */
export function wholeAmount(units: number, currency: string): boolean {
  const scale = precision.get(currency);
  return scale !== undefined && Number.isSafeInteger(units) && units % (10 ** scale) === 0;
}
export function decimalAmount(units: number, currency = "UGX"): string {
  const places = precision.get(currency);
  if (places === undefined || !Number.isSafeInteger(units)) throw new Error("Invalid monetary amount");
  const digits = String(Math.abs(units)).padStart(places + 1, "0");
  return (units < 0 ? "-" : "") + (places ? digits.slice(0, -places) + "." + digits.slice(-places) : digits);
}
export function formatMoney(units: number, currency = "UGX"): string {
  return currency + " " + decimalAmount(units, currency).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
}
