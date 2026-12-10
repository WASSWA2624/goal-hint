import { AccountReferrals } from "@/components/members/account-referrals";
import { AccountPayments } from "@/components/members/account-payments";
import { ButtonLink } from "@/components/ui/controls";
import { paymentRequestId } from "@/domain/account-navigation";
import { fundingAmounts } from "@/domain/checkout";
import { subscriptionReturnPath } from "@/domain/member-navigation";
import { plans, quote, settings, view } from "../../fixture";

const firstId = "fc0b6c86-9128-48ce-98c9-cea85c7c9420";
const managedId = "404fd35c-82bf-43b5-adaa-2d19d94d9245";
const providerId = "60c76c13-e2c5-4082-a98b-0ccb0d67eecc";
const now = "2026-12-01T08:00:00.000Z";

function seedPaymentManagement() {
  const checkout = view();
  if (checkout.requests.some(request => request.id === managedId)) return;
  const planned = quote({ purpose: "plan", planId: plans[1]!.id, method: "mtn", walletUgx: 500, referralDays: 0, topUpUgx: 0 });
  const baseline = { ...planned, ...fundingAmounts(planned.priceUgx, planned.walletUgx), submittedAt: now,
    receivingNumber: planned.recipient, endsAt: null, reason: null, revision: 0 };
  checkout.requests.push(
    { ...baseline, id: firstId, reference: "PMAN1", status: "cancelled", decisionActor: "member", reservationUntil: null,
      reportedUgx: 0, verifiedUgx: 0, receipts: [] },
    { ...baseline, id: managedId, reference: "PMAN2", status: "pending", reservationUntil: "2030-12-03T08:00:00.000Z", reportedUgx: 2500, verifiedUgx: 0,
      receipts: [{ id: "02b62828-0281-45b3-bef9-2275622d5128", transactionId: "SYNTHETICRECEIPT", amountUgx: 2500, paidAt: now,
        verified: false, disputed: false, withdrawn: false, canWithdraw: true }] },
    { ...baseline, id: providerId, reference: "PMAN3", method: "flw", status: "provider-pending", reservationUntil: null,
      reportedUgx: 0, verifiedUgx: 0, receipts: [], checkoutUrl: "https://checkout.flutterwave.com/v3/hosted/pay/synthetic" });
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const parameters = await searchParams;
  if (parameters.section === "payments") {
    if (parameters.preview === "management") seedPaymentManagement();
    const selected = paymentRequestId(parameters.payment);
    return <main><h1>Account payments preview</h1><AccountPayments key={selected} locale="en" reports={[]} dashboard={null}
      contact={{ ...settings, supportEmail: null }} phone="256700000101" returnTo={subscriptionReturnPath(parameters.return)}
      checkout={view()} paymentId={selected} direct={parameters.checkout === "1"} fromCheckout={parameters.from === "checkout"}
      draftScope="checkout-preview-management" salesOpen referralsOpen /></main>;
  }
  if (parameters.section !== "referrals") return <main><h1>Account preview</h1>
    <ButtonLink href="/en/subscribe" prefetch={false}>Payment preview</ButtonLink>
  </main>;
  const availableDays = parameters.preview === "redemption" ? 3 : 0;
  return <main><h1>Referral sharing preview</h1><p>Synthetic invitation. Share controls use the existing referral flow.</p>
    <AccountReferrals locale="en" redemptionOpen={availableDays > 0}
      summary={{ code: "a".repeat(32), verified: availableDays, earnedDays: availableDays, remainingMs: 0, availableDays, history: [] }} />
  </main>;
}
