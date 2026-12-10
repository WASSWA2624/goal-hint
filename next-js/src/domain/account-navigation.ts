import { resolveLocale } from "../i18n/locales.ts";
import { memberReturnPath, subscriptionReturnPath } from "./member-navigation.ts";

export const accountSections = ["overview", "subscription", "wallet", "referrals", "payments", "phone", "password", "devices", "notifications", "activity"] as const;
export type AccountSection = typeof accountSections[number];
export function accountSection(value: unknown): AccountSection {
  return accountSections.find(section => section === value) ?? "overview";
}
export function accountSectionHref(locale: string, section: AccountSection = "overview", returnTo?: string | null): string {
  const parameters = new URLSearchParams();
  if (section !== "overview") parameters.set("section", section);
  const safeReturn = memberReturnPath(returnTo);
  if (safeReturn) parameters.set("return", safeReturn);
  return `/${resolveLocale(locale)}/account${parameters.size ? `?${parameters}` : ""}`;
}

export function paymentRequestId(value: unknown): string | null {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value) ? value.toLowerCase() : null;
}

function carryPurchaseOrigin(parameters: URLSearchParams, returnTo: string | null | undefined, direct: boolean) {
  const safeReturn = direct ? subscriptionReturnPath(returnTo) : memberReturnPath(returnTo);
  if (safeReturn) {
    parameters.set("return", safeReturn);
    if (direct) parameters.set("checkout", "1");
  }
}

export function accountPaymentHref(locale: string, id: string, returnTo?: string | null, direct = false, fromCheckout = false): string {
  const parameters = new URLSearchParams({ section: "payments" });
  const payment = paymentRequestId(id);
  if (payment) {
    parameters.set("payment", payment);
    carryPurchaseOrigin(parameters, returnTo, direct);
    if (fromCheckout) parameters.set("from", "checkout");
  }
  return `/${resolveLocale(locale)}/account?${parameters}`;
}

export function checkoutReceiptHref(locale: string, request: { id: string; purpose: string }, returnTo?: string | null,
  direct = false, fromCheckout = false): string {
  const parameters = new URLSearchParams();
  const receipt = paymentRequestId(request.id);
  if (request.purpose === "topup") parameters.set("add", "credit");
  if (receipt) {
    parameters.set("receipt", receipt);
    carryPurchaseOrigin(parameters, returnTo, direct);
    if (fromCheckout) parameters.set("from", "checkout");
  }
  return `/${resolveLocale(locale)}/subscribe${parameters.size ? `?${parameters}` : ""}`;
}

export function walletTopUpHref(locale: string, returnTo?: string | null): string {
  const parameters = new URLSearchParams({ add: "credit" });
  const safeReturn = memberReturnPath(returnTo);
  if (safeReturn) parameters.set("return", safeReturn);
  return `/${resolveLocale(locale)}/subscribe?${parameters}#plans`;
}

export function referralRedemptionHref(locale: string, returnTo?: string | null): string {
  const parameters = new URLSearchParams({ redeem: "days" });
  const safeReturn = memberReturnPath(returnTo);
  if (safeReturn) parameters.set("return", safeReturn);
  return `/${resolveLocale(locale)}/subscribe?${parameters}`;
}
