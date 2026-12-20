import "server-only";
import { parsePhoneNumberFromString } from "libphonenumber-js/mobile";
import { isCanonicalPhone } from "../../domain/phone.ts";
import { isCountry, markets, type Country } from "../../domain/payment-markets.ts";
import type { CheckoutPayerRoute } from "../../domain/checkout.ts";

export function memberCountry(phone?: string | null): Country | null {
  if (!isCanonicalPhone(phone)) return null;
  const parsed = parsePhoneNumberFromString("+" + phone);
  return parsed?.isValid() && parsed.number === "+" + phone && isCountry(parsed.country) ? parsed.country : null;
}

// Positive v3 capability list. Direct charges only for registered-number collections.
// Routes needing a mandatory network selection are unavailable without an explicit network.
export const directCharges: Partial<Record<Country, string>> = {
  KE: "mpesa", RW: "mobile_money_rwanda", TZ: "mobile_money_tanzania",
  CM: "mobile_money_franco", SN: "mobile_money_franco",
};
export const cardCountries = new Set<Country>(["UG", "ZA", "NG", "GH", "KE", "TZ", "RW", "CM", "SN", "EG"]);
export type MarketConfig = { merchantId: string; enabled: readonly string[] };
export type ProviderState = { shulekeeper: boolean; sms: boolean; flutterwave: boolean; config?: MarketConfig };
export function paymentProvider(country: Country | null, route: CheckoutPayerRoute, state: ProviderState) {
  if (!country) return null;
  if (country === "UG" && (route === "registered" || route === "alternate"))
    return state.shulekeeper && (route === "registered" || state.sms) ? "shulekeeper" : null;
  if (!state.flutterwave || !state.config || !/^[1-9]\d{0,19}$/u.test(state.config.merchantId)
    || !state.config.enabled.includes(country + ":" + route)) return null;
  return (route === "card" ? cardCountries.has(country) : route === "registered" && directCharges[country]) ? "flutterwave" : null;
}
export function payerOptions(country: Country | null, state: ProviderState) {
  const registered = paymentProvider(country, "registered", state);
  const alternate = paymentProvider(country, "alternate", state);
  const card = paymentProvider(country, "card", state);
  return { country, currency: country ? markets[country].currency : null,
    registeredPayerAvailable: !!registered, alternatePayerAvailable: !!alternate, cardAvailable: !!card,
    shulekeeperAvailable: registered === "shulekeeper", flutterwaveAvailable: registered === "flutterwave" || !!card };
}
