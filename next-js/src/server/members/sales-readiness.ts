import "server-only";

import { wholeAmount, type Country } from "../../domain/payment-markets.ts";

import { privacyNotice } from "../../domain/privacy-notice.ts";
import { hasPublicPhoneSupport, supportContactsOf } from "../../domain/support-contacts.ts";
import type { SubscriptionSettings } from "../../domain/subscription-settings.ts";
import type { SubscriptionPlanView } from "../../domain/subscription-plans.ts";
import { termsNotice } from "../../domain/terms-notice.ts";

/** Published notices and a support contact are required for new production purchases. */
export function subscriptionCheckoutPublished(settings: SubscriptionSettings | null | undefined, production: boolean, country: Country | null = null): boolean {
  return settings?.paywallMode === "on"
    && (!production || privacyNotice.releaseReady && termsNotice.releaseReady && supportContactsOf(settings, country).length > 0);
}

export function flutterwaveCheckoutPublished(settings: SubscriptionSettings | null | undefined, production: boolean, country: Country | null = null): boolean {
  return !!settings && subscriptionCheckoutPublished(settings, production, country)
    && (!production || hasPublicPhoneSupport(settings, country));
}

/** Every visible package must have a usable payment method. */
export function payableCheckoutPlans(plans: readonly SubscriptionPlanView[], availableWalletUgx: number,
  externalAvailable = false, cardAvailable = false): readonly SubscriptionPlanView[] {
  return plans.filter(plan => plan.active && (plan.priceUgx <= availableWalletUgx
    || externalAvailable && (cardAvailable || wholeAmount(plan.priceUgx, plan.currency ?? "UGX"))));
}
