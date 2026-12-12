import { AccountPayments } from "@/components/members/account-payments";
import { paymentRequestId } from "@/domain/account-navigation";
import { legacyId, payerPhone, plans, providerId, quote, settings, shulekeeperId, view } from "../../fixture";

const overdueSubmittedAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const parameters = await searchParams;
  const checkout = view();
  const baseline = { ...quote({ purpose: "plan", planId: plans[1]!.id, method: "flw", walletUgx: 0, referralDays: 0, topUpUgx: 0 }),
    submittedAt: overdueSubmittedAt, endsAt: null, reason: null, revision: 0, reservationUntil: null, reportedUgx: 0,
    verifiedUgx: 0, remainingUgx: 0, excessUgx: 0 };
  checkout.requests = [
    { ...baseline, id: legacyId, reference: "PMAN2", method: "mtn", status: "cancelled", reportedUgx: 2500,
      receipts: [{ id: "02b62828-0281-45b3-bef9-2275622d5128", transactionId: "SYNTHETICRECEIPT", amountUgx: 2500,
        paidAt: baseline.submittedAt, verified: false, disputed: false, withdrawn: false }] },
    { ...baseline, id: providerId, reference: "PMAN3", status: "provider-pending", receipts: [], maskedPayerPhone: payerPhone,
      checkoutUrl: "https://checkout-v2.dev-flutterwave.com/captcha/verify/synthetic",
      ...(parameters.support === "fresh" && { submittedAt: new Date().toISOString() }),
      ...(parameters.support === "missing" && { status: "approved", verifiedUgx: 2200 }),
      ...(parameters.support === "complete" && { status: "approved", verifiedUgx: 2200, endsAt: "2026-12-09T08:00:00.000Z" }), },
  ];
  const selected = paymentRequestId(parameters.payment);
  if (selected === shulekeeperId) checkout.requests.push({ ...baseline, id: shulekeeperId, reference: "PTEST-SKP",
    checkoutProvider: "shulekeeper", status: "provider-pending", receipts: [], checkoutUrl: null });
  return <main><h1>Account payments preview</h1><AccountPayments key={selected} locale="en" reports={[]} dashboard={null}
    contact={settings} returnTo={null} checkout={checkout} paymentId={selected} /></main>;
}
