import { alternatePayerPackageFeeUgx, fundingAmounts, type CheckoutPurchaseView, type CheckoutQuote, type CheckoutSelection, type CheckoutView } from "@/domain/checkout";
import { defaultSubscriptionSettings } from "@/domain/subscription-settings";

export const settings = { ...defaultSubscriptionSettings, paywallMode: "on" as const,
  contactPhone: "256700000903", whatsappPhone: "256700000904", supportEmail: "example@example.test" };
const packageFixtures = [["Starter", 1, 1100], ["Basic", 7, 2200], ["Pro", 30, 5500]] as const;
export const plans = packageFixtures.map(([name, durationDays, priceUgx], i) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  name, priceUgx, durationDays, active: true, sortOrder: i, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z",
}));
export const payerPhone = "+256 ••• ••• 101";
export const legacyId = "404fd35c-82bf-43b5-adaa-2d19d94d9245";
export const providerId = "60c76c13-e2c5-4082-a98b-0ccb0d67eecc";

export function purchaseView(wallet = 0, earnedDays = 0, blockingHostedRequestId: string | null = null): CheckoutPurchaseView {
  return { availableWalletUgx: wallet, availableReferralDays: earnedDays, blockingHostedRequestId,
    flutterwaveAvailable: true, registeredPayerAvailable: true, alternatePayerAvailable: true };
}
export function view(): CheckoutView {
  return { ...purchaseView(), lastMethod: null, requests: [], maskedRegisteredPhone: payerPhone };
}
export function quote(selection: CheckoutSelection): CheckoutQuote {
  const plan = plans.find(p => p.id === selection.planId) ?? plans[0]!;
  const priceUgx = selection.purpose === "referral" ? 0 : selection.purpose === "topup" ? selection.topUpUgx : plan.priceUgx;
  const totalUgx = priceUgx + (selection.purpose === "plan" && selection.method === "flw" && selection.payerRoute === "alternate" ? alternatePayerPackageFeeUgx : 0);
  return { ...selection, planName: selection.purpose === "referral" ? "Earned days" : selection.purpose === "topup" ? "Wallet top-up" : plan.name,
    priceUgx, totalUgx, durationDays: selection.purpose === "plan" ? plan.durationDays : 0, amountToSend: fundingAmounts(totalUgx, selection.walletUgx).amountToSend,
    availableWalletUgx: selection.walletUgx, availableReferralDays: selection.referralDays, recipient: null, recipientName: null,
    quoteKey: `synthetic:${JSON.stringify(selection)}` };
}
