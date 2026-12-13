import { CheckoutFlow } from "@/components/members/checkout-flow";
import { SubscribeLayout } from "@/components/members/subscribe-styles";
import { plans, quote, reportedPlans, settings, view } from "../../fixture";
import type { CheckoutRequest } from "@/domain/checkout";
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const parameters = await searchParams;
  const amount = (value: string | undefined, maximum: number, fallback: number) => value !== undefined && /^\d+$/u.test(value)
    ? Math.min(maximum, Number(value)) : fallback;
  const current = view(), scenario = parameters.scenario?.replace(/[^a-z0-9-]/giu, "").slice(0, 80);
  const receipt = current.requests.find(request => request.id === parameters.receipt);
  const cancelled = current.requests.find(request => request.id === parameters.cancelled && request.status === "cancelled");
  const flutterwaveAvailable = parameters.flutterwave === "1" && parameters.receipt !== "missing";
  const providerStatus = parameters.providerStatus;
  const providerPayment: CheckoutRequest | null = providerStatus && ["provider-pending", "cancelled", "rejected"].includes(providerStatus)
    ? { ...quote({ purpose: "plan", planId: plans[1]!.id, method: "flw", walletUgx: 0, referralDays: 0, topUpUgx: 0 }),
      id: "a930e909-dea3-4248-b565-476e1a2c063d", reference: "PTEST-FLW", status: providerStatus,
      reportedUgx: 0, verifiedUgx: 0, remainingUgx: 5000, excessUgx: 0, endsAt: null, reservationUntil: null,
      reason: providerStatus === "rejected" ? "Synthetic provider failure detail" : null,
      revision: 0, receipts: [], checkoutUrl: providerStatus === "provider-pending" ? "https://checkout.flutterwave.com/v3/hosted/pay/synthetic" : null }
    : null;
  const initialView = { ...current,
    availableWalletUgx: amount(parameters.wallet, 2_000_000_000, current.availableWalletUgx),
    availableReferralDays: amount(parameters.earnedDays, 365, current.availableReferralDays),
    lastMethod: parameters.lastProvider === "mtn" || parameters.lastProvider === "airtel" ? parameters.lastProvider : current.lastMethod,
    flutterwaveAvailable,
    shulekeeperAvailable: parameters.shulekeeper === "1",
    ...(scenario ? { requests: providerPayment ? [providerPayment] : [] } : {}) };
  const scenarioSettings = { ...settings,
    mtnEnabled: settings.mtnEnabled && parameters.disabledProvider !== "mtn" && parameters.disabledProvider !== "both",
    airtelEnabled: settings.airtelEnabled && parameters.disabledProvider !== "airtel" && parameters.disabledProvider !== "both",
    contactPhone: !parameters.support || parameters.support === "call-only" ? settings.contactPhone : null,
    whatsappPhone: parameters.support === "none" || parameters.support === "call-only" ? null : settings.whatsappPhone,
    supportEmail: parameters.support === "email-fallback" ? "support@example.test" : null };
  const offers = parameters.packages === "empty" ? [] : parameters.packages === "long"
    ? plans.slice(0, 3).map(plan => ({ ...plan, name: "Full season international football access", priceUgx: 10000000 }))
    : parameters.packages === "reported" ? reportedPlans : parameters.packages === "standard" ? plans.slice(0, 3) : plans;
  return <main><h1>Goal Hint · payment acceptance</h1><p>Synthetic fixture. Never send money.</p><SubscribeLayout>
    <CheckoutFlow locale="en" settings={scenarioSettings} plans={offers} account={{ id: "11111111-1111-4111-8111-111111111111",
      ...(scenario ? { draftScope: `checkout-preview-${scenario}` } : {}) }} initialView={initialView}
      topUp={parameters.add === "credit"} salesOpen={parameters.sales !== "paused"}
      ordinarySalesOpen={parameters.ordinarySales !== "paused"} returnTo="/en/builder"
      direct={parameters.direct === "1"} redeemDays={parameters.redeem === "days"}
      receiptId={receipt?.id ?? null} cancelledId={cancelled?.id ?? null} fromCheckout={parameters.from === "checkout"}
      paymentId={parameters.newPurchase === "1" ? null : providerPayment?.id ?? null} paymentCancelled={parameters.closed === "1"}
      noticeBeforeCheckout={<p data-checkout-notice>Existing trial notice outside Package and Pay.</p>} />
  </SubscribeLayout><details><summary>Sample screenshots for testing</summary>
    <p>Download an example, then choose it or copy and paste it into the screenshot box.</p>
    <ul>{[["valid-payment", "Clear MTN payment"], ["airtel-payment", "Clear Airtel payment"], ["wrong-recipient", "Airtel label with wrong receiving number"], ["another-payment", "Different payment (replacement)"], ["reported-payment", "Already-reported transaction"], ["not-payment", "Wrong image"]].map(([file, label]) => <li key={file}><a href={`/checkout-samples/${file}.png`} download>{label}</a></li>)}</ul>
  </details></main>;
}
