import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckoutFlow } from "@/components/members/checkout-flow";
import { MobileMoneyApproval } from "@/components/members/mobile-money-approval";
import { SubscribeLayout } from "@/components/members/subscribe-styles";
import { plans, legacyId, payerPhone, providerId, purchaseView, quote, settings, shulekeeperId } from "../../fixture";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const parameters = await searchParams;
  if (parameters.receipt === legacyId) redirect("/en/account?section=payments&payment=" + legacyId);
  if (parameters.payment === providerId) redirect("/en/account?section=payments&payment=" + providerId);
  if (parameters.approval === shulekeeperId) {
    const payment = quote({ purpose: "plan", planId: plans[1]!.id, method: "flw", walletUgx: 0,
      referralDays: 0, topUpUgx: 0, payerRoute: "registered" });
    // Fixed timestamps keep the fixture deterministic and cover both deadline states without render-time clock reads.
    const submittedAt = parameters.approvalState === "overdue" ? "2000-01-01T00:00:00.000Z" : "2099-01-01T00:00:00.000Z";
    return <main><Link href="/en/account">Account</Link><SubscribeLayout>
      <MobileMoneyApproval locale="en" contact={settings} initialRequest={{ ...payment, id: shulekeeperId,
        reference: "PTEST-SKP", status: "provider-pending", checkoutProvider: "shulekeeper", providerAccepted: true,
        maskedPayerPhone: payerPhone, submittedAt, endsAt: null, reason: null, revision: 0, reservationUntil: null,
        reportedUgx: 0, verifiedUgx: 0, remainingUgx: payment.amountToSend, excessUgx: 0, receipts: [] }} />
    </SubscribeLayout></main>;
  }
  const scenario = parameters.scenario?.replace(/[^a-z0-9-]/giu, "").slice(0, 80);
  const market = parameters.country === "KE" ? { country: "KE" as const, currency: "KES" } : { country: "UG" as const, currency: "UGX" };
  const current = { ...market, cardAvailable: parameters.card === "yes", ...purchaseView(Number(parameters.wallet ?? 0), Number(parameters.earnedDays ?? 0)),
    ...(parameters.shulekeeper === "yes" && { shulekeeperAvailable: true }),
    ...(parameters.blocked === "yes" && { blockingHostedRequestId: providerId }) };
  current.registeredPayerAvailable = parameters.registered !== "off";
  current.alternatePayerAvailable = parameters.alternate !== "off";
  return <main><SubscribeLayout>
    <CheckoutFlow locale="en" plans={plans.map(plan => ({ ...plan, ...market }))} account={{ id: "11111111-1111-4111-8111-111111111111",
      ...(scenario ? { draftScope: "checkout-preview-" + scenario } : {}) }} initialView={current}
      topUp={parameters.add === "credit"} direct={parameters.direct === "yes"} salesOpen={parameters.sales !== "paused"}
      redeemDays={parameters.redeem === "days"}
      returnTo="/en/builder" />
  </SubscribeLayout></main>;
}
