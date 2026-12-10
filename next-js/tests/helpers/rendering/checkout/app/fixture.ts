import type { CheckoutEvidenceCheck, CheckoutQuote, CheckoutRequest, CheckoutSelection, CheckoutView } from "@/domain/checkout";
import { fundingAmounts } from "@/domain/checkout";
import { transactionKey } from "@/domain/payment";
import { defaultSubscriptionSettings } from "@/domain/subscription-settings";
export const settings = { ...defaultSubscriptionSettings, paywallMode: "on" as const,
  mtnEnabled: true, mtnNumber: "256700000901", mtnName: "SYNTHETIC MTN PAYEE",
  airtelEnabled: true, airtelNumber: "256700000902", airtelName: "SYNTHETIC AIRTEL PAYEE", contactPhone: "256700000903", whatsappPhone: "256700000904" };
const packageFixtures = [["Daily", 1, 1000], ["Weekly", 7, 5000], ["Monthly", 30, 20000],
  ["Quarterly", 90, 50000], ["6 Months", 180, 90000], ["Annual", 365, 150000]] as const;
const reportedPackages = [["Starter", 2, 1100], ["Basic", 7, 2200], ["Pro", 30, 5500]] as const;
const fixturePlans = [...packageFixtures, ...reportedPackages].map(([name, durationDays, priceUgx], i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`,
  name, priceUgx, durationDays, active: true, sortOrder: i, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" }));
export const plans = fixturePlans.slice(0, packageFixtures.length);
export const reportedPlans = fixturePlans.slice(packageFixtures.length);
const state = globalThis as typeof globalThis & { checkoutFixture?: CheckoutView; checkoutFixtureImages?: Map<string, string> };
export function checkEvidence(input: { provider: string; transactionId: string; submissionId?: string | null; requestKey?: string | null; imageSha256?: string | null }): CheckoutEvidenceCheck {
  const own = view().requests.find(row => row.method === input.provider && row.receipts.some(receipt => transactionKey(receipt.transactionId) === transactionKey(input.transactionId)));
  return { reuse: own ? own.id === (input.submissionId ?? input.requestKey) ? "current" : "own" : ["999988887777", "DEMOREUSED001"].includes(transactionKey(input.transactionId)) ? "reported" : "available",
    imageRepeated: !!input.imageSha256 && [...state.checkoutFixtureImages ?? []].some(([id, hash]) => id !== input.submissionId && hash === input.imageSha256),
    ...(own ? { reference: own.reference } : {}) };
}
export function rememberImage(id: string, hash: string) { (state.checkoutFixtureImages ??= new Map()).set(id, hash); }
export function view(): CheckoutView { return state.checkoutFixture ??= { availableWalletUgx: 3000, availableReferralDays: 7, lastMethod: null, requests: [] }; }
export function quote(selection: CheckoutSelection): CheckoutQuote {
  const plan = fixturePlans.find(p => p.id === selection.planId) ?? plans[0]!;
  const priceUgx = selection.purpose === "referral" ? 0 : selection.purpose === "topup" ? selection.topUpUgx : plan.priceUgx;
  return { ...selection, planName: selection.purpose === "referral" ? "Referral days" : plan.name, priceUgx,
    durationDays: selection.purpose === "plan" ? plan.durationDays : 0, ...fundingAmounts(priceUgx, selection.walletUgx),
    availableWalletUgx: view().availableWalletUgx, availableReferralDays: view().availableReferralDays,
    recipient: selection.method === "mtn" ? settings.mtnNumber : selection.method === "airtel" ? settings.airtelNumber : null,
    recipientName: selection.method === "mtn" ? settings.mtnName : selection.method === "airtel" ? settings.airtelName : null,
    quoteKey: `synthetic:${JSON.stringify(selection)}` };
}
export function confirm(selection: CheckoutSelection, id: string, proof?: { transactionId: string; amountUgx: number; paidAt: string }): CheckoutRequest {
  const existing = view().requests.find(r => r.id === id || r.method === selection.method && proof && r.receipts.some(receipt => transactionKey(receipt.transactionId) === transactionKey(proof.transactionId))); if (existing) return existing;
  const q = quote(selection), external = q.amountToSend > 0;
  const row: CheckoutRequest = { ...q, id, reference: "PTEST", status: external ? "pending" : "approved", method: selection.method,
    reportedUgx: proof?.amountUgx ?? 0, verifiedUgx: 0, remainingUgx: q.amountToSend, excessUgx: 0,
    reservationUntil: external ? new Date(Date.now() + 48 * 3600000).toISOString() : null,
    endsAt: external ? null : new Date(Date.now() + (q.durationDays + q.referralDays) * 86400000).toISOString(), reason: null, revision: 0,
    receipts: proof ? [{ id: crypto.randomUUID(), transactionId: proof.transactionId, amountUgx: proof.amountUgx, paidAt: proof.paidAt, verified: false, disputed: false, withdrawn: false }] : [] };
  view().requests.unshift(row); view().availableWalletUgx -= q.walletUgx; view().availableReferralDays -= q.referralDays;
  return row;
}
