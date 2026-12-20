import "server-only";
import { parsePhoneNumberFromString } from "libphonenumber-js/mobile";
import { isCanonicalPhone } from "../../domain/phone.ts";
import { cardCountries, directCharges, isCountry, markets, type Country } from "../../domain/payment-markets.ts";
import type { CheckoutPayerRoute } from "../../domain/checkout.ts";

export function memberCountry(phone?: string | null): Country | null {
  if (!isCanonicalPhone(phone)) return null;
  const parsed = parsePhoneNumberFromString("+" + phone);
  return parsed?.isValid() && parsed.number === "+" + phone && isCountry(parsed.country) ? parsed.country : null;
}

export { directCharges, cardCountries };
export type MarketConfig = { merchantId: string };
export type ProviderState = { routes: readonly string[]; shulekeeper: boolean; sms: boolean; flutterwave: boolean; config?: MarketConfig };
export function paymentProvider(country: Country | null, route: CheckoutPayerRoute, state: ProviderState) {
  if (!country || !state.routes.includes(country + ":" + route)) return null;
  if (country === "UG" && (route === "registered" || route === "alternate"))
    return state.shulekeeper && (route === "registered" || state.sms) ? "shulekeeper" : null;
  if (!state.flutterwave || !state.config || !/^[1-9]\d{0,19}$/u.test(state.config.merchantId)) return null;
  return (route === "card" ? cardCountries.has(country) : route === "registered" && directCharges[country]) ? "flutterwave" : null;
}
export function payerOptions(country: Country | null, state: ProviderState) {
  const registered = paymentProvider(country, "registered", state);
  const alternate = paymentProvider(country, "alternate", state);
  const card = paymentProvider(country, "card", state);
  return { country, currency: country ? markets[country].currency : null,
    registeredPayerAvailable: !!registered, alternatePayerAvailable: !!alternate, cardAvailable: !!card,
    shulekeeperAvailable: registered === "shulekeeper" || alternate === "shulekeeper", flutterwaveAvailable: registered === "flutterwave" || !!card };
}
