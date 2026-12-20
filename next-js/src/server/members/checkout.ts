import { authCopy } from "../../i18n/messages/auth.ts";
import "server-only";
import { markets, wholeAmount } from "../../domain/payment-markets.ts";
import { memberCountry, paymentProvider, payerOptions, type MarketConfig } from "./payment-markets.ts";
import { reconcileReviewEvent } from "./payment-review-events.ts";

import { createHash, randomUUID } from "node:crypto";
import { alternatePayerPackageFeeUgx, checkoutOpenStatuses, checkoutRules, checkoutSelectionSchema, duplicateReceiptMessage, fundingAmounts,
  type CheckoutPurchaseView, type CheckoutQuote, type CheckoutRequest, type CheckoutSelection, type CheckoutView } from "../../domain/checkout.ts";
import { formatPaymentReference } from "../../domain/payment.ts";
import { paymentRequestId } from "../../domain/account-navigation.ts";
import { validUgandanMobilePhone } from "../../domain/phone-mobile.ts";
import { receiptEvidenceValidation } from "../../domain/checkout-evidence.ts";
import { checkoutNoticeKind } from "../../domain/account-notifications.ts";
import { termsNotice } from "../../domain/terms-notice.ts";
import { effectiveSubscriptionSettings, validBusinessReceiptEmail, type SubscriptionSettings } from "../../domain/subscription-settings.ts";
import { validTopUp, walletRules } from "../../domain/wallet.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { CheckoutPayerChallenge, MemberAccount, PaymentSubmission, Prisma } from "../generated/prisma/client.ts";
import { accessCodeTransaction, createAccessPeriod, lockMemberAccount, newReference } from "./access-codes.ts";
import type { MemberIdentity } from "./member-sessions.ts";
import { flutterwaveCheckoutPublished, subscriptionCheckoutPublished } from "./sales-readiness.ts";
import { lockCheckoutSettings, lockSettings, settingsServiceFor } from "./settings.ts";
import { appendWalletEntry, lockedCredit } from "./wallet.ts";
import { takeMemberLimit, memberRateRules } from "./rate-limit.ts";
import { matchesFlutterwaveIntent, FlutterwaveStartRefused, flutterwaveReference, flutterwaveSessionMinutes, flutterwaveTransactionId, validFlutterwaveCheckoutUrl, type FlutterwaveClient } from "./flutterwave.ts";
import { hostedPending } from "./hosted-checkout.ts";
import { flutterwaveReturnUrl } from "./flutterwave-navigation.ts";
import { flutterwaveNetwork, validFlutterwaveAuthorizationUrl, type FlutterwaveMode, type FlutterwaveNetwork } from "../../domain/flutterwave-checkout.ts";
import { maskPhone } from "../../domain/phone.ts";
import { newVerificationCode, verificationAttemptLimit, verificationCodeMatches } from "./verification-codes.ts";
import type { SmsMessaging } from "./yoola-messaging.ts";
import { shulekeeperReference, shulekeeperTransactionId, type ShulekeeperClient, type ShulekeeperPayment } from "./shulekeeper.ts";

type Tx = Prisma.TransactionClient;
type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };
const fail = (message: string, code?: string): Result<never> => ({ ok: false, message, ...(code ? { code } : {}) });
const open = (status: string) => (checkoutOpenStatuses as readonly string[]).includes(status);
const claimsSelect = { id: true, amountUgx: true, paidAt: true, receipt: true, withdrawn: true } as const;
const hostedSessionMs = flutterwaveSessionMinutes * 60_000;
const providerActor = "flutterwave";
const clearHandoff = { checkoutUrl: null, checkoutUrlExpiresAt: null, checkoutLease: null, checkoutLeaseUntil: null };
const pendingCodeLifetimeMs = 5 * 60_000;
const codeLifetimeHours = 24;
const codeLifetimeMs = codeLifetimeHours * 3_600_000;
const resendDelayMs = 60_000;
const verificationFailed = () => fail("The SMS code is invalid or expired. Check the code or request a new one.", "invalid-code");
const quoteChanged = () => fail("The payable amount or balances changed. Review the updated breakdown and confirm again.", "quote-changed");
type FlutterwaveCheckout = { markets?: MarketConfig; client: FlutterwaveClient; checkoutReady: boolean; mode: "sandbox" | "live"; hostedOrigin?: string | null };
type ShulekeeperCheckout = { client: ShulekeeperClient; checkoutReady: boolean; mode: "sandbox" | "live" };
type ShulekeeperStart = { selection: unknown; requestKey: unknown; quoteKey: unknown; confirmed: boolean };
type FlutterwaveAttempt = { selection: unknown; requestKey: unknown; quoteKey: unknown; network?: unknown; origin: string | null };
type FlutterwaveStart = FlutterwaveAttempt & { confirmed: boolean; returnTo: unknown };
type PayerProof = { challengeId: unknown; code: unknown };
type CheckoutChallenge = { challengeId: string; maskedPhone: string; issuedAt: string; expiresAt: string; resendAt: string };
type FlutterwavePreparation = { row: PaymentSubmission; lease: null } | { row: PaymentSubmission; lease: string; phone: string; receiptEmail: string };
const flutterwaveUnavailable = () => fail("Flutterwave is unavailable for this purchase.", "provider-unavailable");
const shulekeeperUnavailable = () => fail("Payment with your registered number is unavailable for this purchase.", "provider-unavailable");

function hostedLink(row: PaymentSubmission, at: Date, mode?: FlutterwaveMode): string | null {
  return row.method === "flw" && row.status !== "approved" && row.status !== "reversed" && row.checkoutUrl && row.checkoutUrlExpiresAt && row.checkoutUrlExpiresAt > at
    && validFlutterwaveCheckoutUrl(row.checkoutUrl, mode) ? row.checkoutUrl : null;
}

function hostedExpired(row: PaymentSubmission, at: Date): boolean {
  return row.method === "flw" && row.checkoutProvider !== "shulekeeper" && row.payerRoute === null && row.status === hostedPending && !row.reservationActive
    && !row.amountReceivedUgx && !hostedLink(row, at) && !(row.checkoutLeaseUntil && row.checkoutLeaseUntil > at);
}

export function shulekeeperReceiptKey(id: string) {
  return { provider: "skp", transactionKey: createHash("sha256").update(id).digest("hex").slice(0, 40) };
}

export async function paymentEvent(tx: Tx, submissionId: string, action: string, actor: string, at: Date,
  reason?: string, receiptId?: string, details?: Prisma.InputJsonObject) {
  const id = randomUUID();
  await tx.paymentEvent.create({ data: { id, submissionId, action, actor, createdAt: at,
    reason: reason ?? null, receiptId: receiptId ?? null, ...(details ? { details } : {}) } });
  await reconcileReviewEvent(tx, submissionId, action, at);
  if (!checkoutNoticeKind(action, reason)) return;
  const row = await tx.paymentSubmission.findUnique({ where: { id: submissionId }, select: { accountId: true } });
  // The inbox projects member-facing copy from the audit event within the existing stored kind.
  if (row) await tx.memberNotification.create({ data: { id: randomUUID(), accountId: row.accountId,
    eventKey: `payment-event:${id}`, kind: "payment-updated", occurredAt: at, createdAt: at } });
}

/** Callers hold the account lock. Expiration releases only reservations, never verified money. */
async function expire(tx: Tx, accountId: string, at: Date) {
  const rows = await tx.paymentSubmission.findMany({ where: { accountId, reservationActive: true, reservationUntil: { lte: at }, OR: [{ method: { not: "flw" } }, { method: null }] }, select: { id: true, status: true } });
  for (const row of rows) {
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false,
      ...(row.status === "disputed" ? {} : { status: "reconfirm" }), revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, "reservation_expired", "system", at);
  }
}

export async function checkoutBalances(tx: Tx, accountId: string, currency = "UGX") {
  const [credit, days, reserved, heldDays] = await Promise.all([
    lockedCredit(tx, accountId, currency), tx.referralCredit.aggregate({ where: { accountId }, _sum: { days: true } }),
    tx.paymentSubmission.aggregate({ where: { accountId, currency, reservationActive: true }, _sum: { walletUgx: true } }),
    tx.paymentSubmission.aggregate({ where: { accountId, reservationActive: true }, _sum: { referralDays: true } }),
  ]);
  return { availableWalletUgx: Math.max(0, (credit ?? 0) - (reserved._sum.walletUgx ?? 0)),
    availableReferralDays: Math.max(0, (days._sum.days ?? 0) - (heldDays._sum.referralDays ?? 0)) };
}

async function requestView(tx: Tx, row: PaymentSubmission, at = new Date(), hostedMode?: FlutterwaveMode): Promise<CheckoutRequest> {
  const claims = await tx.paymentReceiptClaim.findMany({ where: { submissionId: row.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: claimsSelect });
  const verifiedUgx = claims.reduce((sum, c) => sum + (!c.withdrawn && c.receipt.verifiedAt && !c.receipt.disputed
    && c.receipt.intendedSubmissionId === row.id ? c.receipt.amountUgx ?? 0 : 0), 0);
  const access = row.status === "approved" && row.purpose !== "topup" ? await tx.accessCode.findFirst({
    where: { accountId: row.accountId, paymentSubmissionId: row.id },
    select: { endsAt: true, revokedAt: true },
  }) : null;
  const expired = hostedExpired(row, at);
  const totalUgx = row.method === "flw" ? row.claimedAmountUgx + row.walletUgx : row.priceUgx;
  const decisionActor = row.method === "flw" && row.decidedBy !== "system" ? "provider" : row.decidedBy === "member" ? "member"
    : row.decidedBy === "system" || row.decidedBy?.startsWith("system:") ? "system" : row.decidedBy ? "admin" : null;
  return { id: row.id, country: row.country, currency: row.currency, payerRoute: row.payerRoute, reference: formatPaymentReference(row.reference), status: expired ? "cancelled" : row.status, purpose: row.purpose, method: row.method ?? row.claimedNetwork,
    planId: row.planId, planName: row.planName, priceUgx: row.priceUgx, durationDays: row.durationDays ?? 0, walletUgx: row.walletUgx, referralDays: row.referralDays,
    reportedUgx: claims.reduce((sum, c) => sum + (c.withdrawn ? 0 : c.amountUgx), 0), verifiedUgx,
    ...fundingAmounts(totalUgx, row.walletUgx, verifiedUgx), totalUgx,
    endsAt: access && !access.revokedAt ? access.endsAt.toISOString() : null,
    ...(row.status === "approved" && row.purpose === "plan" ? { subscriptionGranted: !!access } : {}),
    submittedAt: row.submittedAt.toISOString(), receivingNumber: row.receivingNumber, decisionActor,
    ...(row.method === "flw" ? { maskedPayerPhone: row.payerPhone ? maskPhone(row.payerPhone) : null, payerNetwork: row.payerNetwork } : {}),
    reservationUntil: row.reservationActive ? row.reservationUntil?.toISOString() ?? null : null,
    reason: row.method !== "flw" && (["rejected", "correction"].includes(row.status) || row.status === "cancelled" && decisionActor === "admin")
      ? row.rejectText : null,
    canReconfirmWithClosedSales: claims.some(c => !c.withdrawn && c.receipt.verifiedAt && !c.receipt.disputed
      && c.receipt.intendedSubmissionId === row.id && !c.receipt.allocatedSubmissionId),
    ...(row.checkoutProvider === "shulekeeper"
      ? { checkoutProvider: "shulekeeper" as const, providerAccepted: !!row.providerTransactionId } : {}),
    ...(row.method === "flw" ? { checkoutUrl: hostedMode ? hostedLink(row, at, hostedMode) : null } : {}), revision: row.revision,
    receipts: claims.map(c => ({ id: c.id, transactionId: c.receipt.transactionId,
      amountUgx: c.amountUgx, paidAt: c.paidAt.toISOString(), verified: !!c.receipt.verifiedAt,
      disputed: c.receipt.disputed || !!c.receipt.intendedSubmissionId && c.receipt.intendedSubmissionId !== row.id, withdrawn: c.withdrawn,
      canWithdraw: row.method !== "flw" && open(row.status) && !c.withdrawn && !c.receipt.verifiedAt && !c.receipt.allocatedSubmissionId })) };
}

async function currentMember(tx: Tx, member: MemberIdentity, at: Date) {
  const account = await lockMemberAccount(tx, member.accountId);
  const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash } });
  return account?.phone && !account.blockedAt && !account.erasedAt && session?.accountId === account.id
    && session.authenticatedAt && !session.passwordResetAt && session.expiresAt > at && !member.administrator ? account : null;
}

async function recordHostedReceipt(tx: Tx, row: PaymentSubmission, identity: { provider: string; transactionKey: string; transactionId: string },
  actor: string, amountUgx: number, paidAt: Date, at: Date): Promise<string> {
  const { id: submissionId, country, currency } = row;
  const receiptId = randomUUID();
  await tx.paymentReceipt.create({ data: { ...identity, country, currency, id: receiptId, verifiedAt: at, verifiedBy: actor,
    amountUgx, receivedAt: paidAt, intendedSubmissionId: submissionId } });
  await tx.paymentReceiptClaim.create({ data: { id: randomUUID(), submissionId, receiptId, amountUgx, paidAt, createdAt: at } });
  return receiptId;
}

export function createCheckout({ database, config, flutterwave, shulekeeper, sms, now = Date.now }: {
  database: DatabaseRuntime; config: Pick<AnalyticsConfig, "key"> & Partial<Pick<AnalyticsConfig, "production">>;
  flutterwave?: FlutterwaveCheckout; shulekeeper?: ShulekeeperCheckout; sms?: SmsMessaging; now?: () => number;
}) {
  const shulekeeperReady = shulekeeper?.checkoutReady ?? false;
  const run = <T>(fn: (tx: Tx, at: Date) => Promise<T>) => accessCodeTransaction(database, tx => fn(tx, new Date(now())));
  const effectiveSettings = (settings: SubscriptionSettings, paidAccessOverride: boolean) =>
    effectiveSubscriptionSettings(settingsServiceFor(database).withConfiguredSupport(settings), paidAccessOverride);
  const checkoutSettings = async (tx: Tx, at: Date, paidAccessOverride: boolean) =>
    effectiveSettings(await lockSettings(tx, "checkout", at), paidAccessOverride);
  const flutterwaveSettings = async (tx: Tx, at: Date, paidAccessOverride: boolean) => {
    const { settings, businessReceiptEmail } = await lockCheckoutSettings(tx, "checkout", at);
    return { settings: effectiveSettings(settings, paidAccessOverride), receiptEmail: businessReceiptEmail };
  };
  const newCheckoutOpen = (settings: SubscriptionSettings, purpose: string, phone: string | null) => purpose === "referral"
    ? settings.paywallMode === "on" : subscriptionCheckoutPublished(settings, config.production === true, memberCountry(phone));
  const hostedOpen = (settings: Parameters<typeof flutterwaveCheckoutPublished>[0], phone?: string | null) => !!flutterwave?.checkoutReady
    && flutterwaveCheckoutPublished(settings, config.production === true && flutterwave.mode !== "sandbox", memberCountry(phone));
  const shulekeeperOpen = (settings: SubscriptionSettings | null | undefined, phone?: string | null) =>
    shulekeeperReady && (phone === undefined || !!validUgandanMobilePhone(phone)) && flutterwaveCheckoutPublished(settings, shulekeeper?.mode === "live", "UG");
  const providerState = (settings: SubscriptionSettings | null | undefined, phone?: string | null, email = true) => {
    return { routes: settings?.paymentRoutes ?? [], shulekeeper: shulekeeperOpen(settings, phone), sms: smsReady(), flutterwave: email && hostedOpen(settings, phone),
      ...(flutterwave?.markets && { config: flutterwave.markets }) };
  };
  const smsReady = () => !!sms && (sms.configured?.() ?? true);
  async function availableRoutes(settings: SubscriptionSettings | null | undefined, phone?: string | null) {
    const country = memberCountry(phone), state = providerState(settings, phone);
    const options = payerOptions(country, state);
    if (!options.flutterwaveAvailable || validBusinessReceiptEmail(await settingsServiceFor(database).readBusinessReceiptEmail().catch(() => null)))
      return options;
    return payerOptions(country, { ...state, flutterwave: false });
  }
  async function readCheckout<T>(member: MemberIdentity, read: (context: {
    tx: Tx; at: Date; phone: string; hostedAvailable: boolean; funding: CheckoutPurchaseView;
  }) => Promise<T>): Promise<T | null> {
    const state = flutterwave?.checkoutReady || shulekeeperReady ? await settingsServiceFor(database).currentCheckout() : null;
    return run(async (tx, at) => {
      const account = await currentMember(tx, member, at);
      if (!account?.phone) return null;
      const settings = state ? effectiveSubscriptionSettings(state.settings, account.paidAccessOverride) : null;
      const hostedAvailable = providerState(settings, account.phone).flutterwave;
      const country = memberCountry(account.phone);
      const routes = payerOptions(country, providerState(settings, account.phone, !!state?.businessReceiptEmailConfigured));
      await expire(tx, account.id, at);
      const funding = { ...await checkoutBalances(tx, account.id, routes.currency ?? "UGX"), ...routes };
      return read({ tx, at, phone: account.phone, hostedAvailable, funding });
    });
  }
  const challengeDigest = (binding: { id: string; accountId: string; sessionHash: string; requestKey: string; phone: string;
    quoteKey: string; network: string | null }, code: string) => config.key("checkout-payer-code",
    JSON.stringify([binding.id, binding.accountId, binding.sessionHash, binding.requestKey, binding.phone, binding.quoteKey, binding.network, code]));
  async function quote(tx: Tx, selection: CheckoutSelection, settings: SubscriptionSettings, account: Pick<MemberAccount, "id" | "phone" | "creditUgx">,
    receiptEmailConfigured = false): Promise<Result<CheckoutQuote>> {
    if (selection.method === "mtn" || selection.method === "airtel") return fail("Choose an automatic payment method.", "payment-retired");
    const route = selection.payerRoute ?? "registered";
    const country = memberCountry(account.phone);
    if (!country && selection.purpose !== "referral") return fail("Payments are unavailable for this registered number.", "payer-unavailable");
    const currency = country ? markets[country].currency : "UGX";
    const provider = selection.method === "flw" ? paymentProvider(country, route, providerState(settings, account.phone, receiptEmailConfigured)) : null;
    const shulekeeperQuote = provider === "shulekeeper";
    if (selection.method === "flw" && !provider && route === "card") return flutterwaveUnavailable();
    if (selection.method === "flw" && !provider && country === "UG" && route === "registered") return shulekeeperUnavailable();
    if (selection.method === "flw" && !provider)
      return fail("This payment option is unavailable for your registered number.", "payer-unavailable");
    if (selection.method !== "flw" && !newCheckoutOpen(settings, selection.purpose, account.phone)) return fail("Subscriptions are not open yet.");
    const accountId = account.id;
    const balances = await checkoutBalances(tx, accountId, currency);
    const plan = selection.purpose === "plan" && selection.planId ? await tx.subscriptionPlan.findUnique({ where: { id: selection.planId } }) : null;
    if (selection.purpose === "plan" && (!plan?.active || plan.country !== country || plan.currency !== currency || selection.topUpUgx !== 0)
      || selection.purpose === "referral" && (selection.planId !== null || selection.method !== "referral" || selection.walletUgx !== 0 || selection.referralDays < 1)
      || selection.purpose === "topup" && (!validTopUp(selection.topUpUgx) || selection.planId !== null || selection.walletUgx !== 0 || selection.referralDays !== 0)
      || selection.purpose !== "plan" && selection.purpose !== "referral" && selection.method === "referral") return fail("Check the package and payment method.");
    const priceUgx = plan?.priceUgx ?? (selection.purpose === "topup" ? selection.topUpUgx : 0);
    const totalUgx = priceUgx + (selection.method === "flw" && route === "alternate" && selection.purpose === "plan" ? alternatePayerPackageFeeUgx : 0);
    if (selection.method === "flw" && (priceUgx < 1 || totalUgx > checkoutRules.maximumUgx || selection.walletUgx >= priceUgx))
      return fail("Choose a usable Mobile Money amount.");
    if (selection.walletUgx > priceUgx || selection.walletUgx > balances.availableWalletUgx || selection.referralDays > balances.availableReferralDays)
      return fail("Your available balance changed. Check the funding breakdown and confirm again.", "balance-changed");
    const { amountToSend } = fundingAmounts(totalUgx, selection.walletUgx);
    if (selection.method === "wallet" && (selection.purpose !== "plan" || amountToSend !== 0)
      || selection.method === "referral" && selection.purpose !== "referral") return fail("Choose a usable payment method.");
    if (provider === "flutterwave" && route === "registered" && !wholeAmount(amountToSend, currency))
      return fail("Mobile Money requires a whole amount. Choose a different payment option.", "payer-unavailable");
    if (selection.purpose === "topup" && (await lockedCredit(tx, accountId, currency) ?? 0) + priceUgx > checkoutRules.maximumUgx)
      return fail("This amount would exceed the wallet balance limit.", "balance-changed");
    const value = { ...selection, ...(country && { country, currency }), payerRoute: selection.method === "flw" ? route : undefined, ...balances, priceUgx, totalUgx,
      durationDays: plan?.durationDays ?? 0, planName: plan?.name ?? (selection.purpose === "referral" ? "Referral days" : "Account credit"),
      amountToSend, recipient: null, recipientName: null };
    const quoteContents = [accountId, account.phone, termsNotice.reviewedOn, value, provider, provider === "flutterwave" ? flutterwave?.markets?.merchantId : null];
    return { ok: true, value: { ...value, ...(shulekeeperQuote ? { checkoutProvider: "shulekeeper" as const } : {}),
      quoteKey: config.key("checkout-quote", JSON.stringify(quoteContents)) } };
  }

  async function closeUnstartedFlutterwave(row: PaymentSubmission, lease: string, evidence: "refused" | "missing", checkedAt?: Date) {
    const status = evidence === "refused" ? "rejected" : "cancelled";
    const actor = evidence === "refused" ? providerActor : "system";
    return run(async (tx, at) => {
      await lockMemberAccount(tx, row.accountId);
      const closed = await tx.paymentSubmission.updateMany({ where: {
        id: row.id, accountId: row.accountId, method: "flw", status: hostedPending, checkoutLease: lease,
        checkoutUrl: null, transactionRef: null, amountReceivedUgx: null,
        ...(checkedAt ? { checkoutLeaseUntil: { lte: checkedAt } } : {}),
      }, data: { ...clearHandoff, status, decidedAt: at, decidedBy: actor, reservationActive: false, reservationUntil: null,
        rejectReason: evidence === "refused" ? "other" : null,
        rejectText: evidence === "refused" ? "Flutterwave refused to start this payment." : "Flutterwave reported no transaction for this payment before authorization.",
        revision: { increment: 1 } } });
      if (closed.count) await paymentEvent(tx, row.id, "provider_payment_closed", actor, at, status, undefined, { startOutcome: evidence });
      const current = await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id }, select: { status: true } });
      return { requestId: row.id, status: current.status };
    });
  }

  async function settleHostedSuccess(tx: Tx, at: Date, account: MemberAccount | null, row: PaymentSubmission,
    existing: { id: string } | null, identity: { provider: string; transactionKey: string; transactionId: string },
    actor: string, amountUgx: number, paidAt: Date) {
    const providerBinding = row.checkoutProvider === "shulekeeper" ? { providerTransactionId: identity.transactionId } : {};
    const result = { requestId: row.id, status: row.status };
    const receiptId = existing?.id ?? await recordHostedReceipt(tx, row, identity, actor, amountUgx, paidAt, at);
    if (row.reservationActive) await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false, reservationUntil: null } });
    const available = await checkoutBalances(tx, row.accountId, row.currency);
    const creditOnly = row.purpose === "plan" && (available.availableWalletUgx < row.walletUgx || available.availableReferralDays < row.referralDays);
    if (!account?.phone || account.blockedAt || account.erasedAt
      || (creditOnly || row.purpose === "topup") && (await lockedCredit(tx, row.accountId, row.currency) ?? 0) + amountUgx > checkoutRules.maximumUgx) {
      if (!existing) {
        await tx.paymentSubmission.update({ where: { id: row.id }, data: { ...clearHandoff, status: hostedPending,
          transactionRef: identity.transactionId, ...providerBinding, amountReceivedUgx: amountUgx, revision: { increment: 1 } } });
        await paymentEvent(tx, row.id, "provider_funds_unallocated", actor, at, undefined, receiptId, { receivedUgx: amountUgx });
      }
      return { ...result, status: hostedPending };
    }
    if (row.purpose === "topup" || creditOnly) {
      await appendWalletEntry(tx, row.accountId, { currency: row.currency, kind: row.purpose === "topup" ? "topup" : "overpayment", amountUgx: amountUgx,
        actor: "system", at, paymentSubmissionId: row.id, requestKey: `checkout-topup:${row.id}`,
        ...(creditOnly ? { note: "Verified cash credited after reserved package funding became unavailable." } : {}) });
    } else {
      const grant = await createAccessPeriod(tx, account, { country: row.country, currency: row.currency, source: "payment", paymentSubmissionId: row.id, planId: row.planId,
        planName: row.planName, priceUgx: row.priceUgx, durationDays: row.durationDays!, extensionDays: row.referralDays,
        termsVersion: row.termsVersion }, actor, at, { appendAfterCurrent: true });
      if (row.walletUgx) await appendWalletEntry(tx, row.accountId, { currency: row.currency, kind: "purchase", amountUgx: -row.walletUgx, actor: "member",
        at, accessCodeId: grant.id, requestKey: `checkout:${row.id}` });
      if (row.referralDays) await tx.referralCredit.create({ data: { id: randomUUID(), accountId: row.accountId, requestKey: `checkout:${row.id}`,
        days: -row.referralDays, kind: "redeem", createdAt: at } });
    }
    const status = creditOnly ? "provider-credit" : "approved";
    await tx.paymentReceipt.update({ where: { id: receiptId }, data: { allocatedSubmissionId: row.id, allocatedAt: at } });
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { ...clearHandoff, status, decidedAt: at, decidedBy: actor, network: "flw",
      transactionRef: identity.transactionId, ...providerBinding, amountReceivedUgx: amountUgx, rejectReason: null, rejectText: null, revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, creditOnly ? "provider_cash_credited" : "approved", actor, at, undefined, receiptId,
      { receivedUgx: amountUgx, walletUgx: creditOnly ? 0 : row.walletUgx, referralDays: creditOnly ? 0 : row.referralDays });
    return { ...result, status };
  }

  async function reconcileFlutterwave(reference: string, transactionId?: string): Promise<{ requestId: string; status: string } | null> {
    if (!flutterwave || !flutterwaveReference.safeParse(reference).success) return null;
    const candidate = await database.query(tx => tx.paymentSubmission.findUnique({ where: { id: reference } }));
    if (!candidate || candidate.method !== "flw" || candidate.workflowVersion !== 2 || candidate.checkoutProvider === "shulekeeper") return null;
    const checkedAt = new Date(now());
    const current = { requestId: candidate.id, status: hostedExpired(candidate, checkedAt) ? "cancelled" : candidate.status };
    const settled = (status: string) => ["approved", "reversed", "provider-credit"].includes(status);
    if (settled(candidate.status)) return current;
    const lookup = await flutterwave.client.lookup(reference, transactionId);
    if (lookup.kind !== "found") {
      // With no link ever issued, a provider reference miss after our full handoff window can end the local hold.
      // The request remains eligible for exact late settlement under its original reference.
      if (!candidate.merchantId && lookup.kind === "missing" && !transactionId && candidate.payerRoute && candidate.checkoutLease
        && candidate.checkoutLeaseUntil && candidate.checkoutLeaseUntil <= checkedAt && !candidate.transactionRef)
        return closeUnstartedFlutterwave(candidate, candidate.checkoutLease, "missing", checkedAt);
      return current;
    }
    const verified = lookup.transaction;
    if (!flutterwaveTransactionId.safeParse(verified.id).success || verified.reference !== candidate.id || transactionId && verified.id !== transactionId)
      return current;
    if (!matchesFlutterwaveIntent(candidate, verified)) return current;
    const verifiedStatus = verified.status.toLowerCase();
    const failureStatus = verifiedStatus === "failed" ? "rejected" : ["cancelled", "canceled"].includes(verifiedStatus) ? "cancelled" : null;
    const cashMatches = failureStatus !== null || verified.chargedAmountUgx === candidate.claimedAmountUgx
      || candidate.payerRoute === null && verified.chargedAmountUgx === undefined;
    const exact = verified.amountUgx === candidate.claimedAmountUgx && cashMatches;
    if (!exact || verifiedStatus !== "successful" && !failureStatus) {
      if (!candidate.merchantId && candidate.payerRoute && candidate.checkoutLease && !candidate.transactionRef) await run(async (tx) => {
        await lockMemberAccount(tx, candidate.accountId);
        await tx.paymentSubmission.updateMany({ where: { id: candidate.id, checkoutLease: candidate.checkoutLease,
          status: hostedPending, transactionRef: null }, data: { transactionRef: verified.id } });
      });
      return current;
    }
    return run(async (tx, at) => {
      const account = await lockMemberAccount(tx, candidate.accountId);
      await lockSettings(tx, providerActor, at);
      const row = await tx.paymentSubmission.findUnique({ where: { id: candidate.id } });
      if (!row || row.method !== "flw" || row.accountId !== candidate.accountId || row.claimedAmountUgx !== verified.amountUgx
        || row.checkoutProvider === "shulekeeper" || !matchesFlutterwaveIntent(row, verified)) return null;
      const result = { requestId: row.id, status: row.status };
      if (settled(row.status)) return result;
      const key = { provider: "flw", transactionKey: verified.id };
      const existing = await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: key } });
      if (existing && existing.intendedSubmissionId !== row.id || row.transactionRef && row.transactionRef !== verified.id) return result;
      if (failureStatus) {
        if (row.amountReceivedUgx) return result;
        if (row.status !== failureStatus) {
          const retryFromStart = !!row.merchantId || !row.checkoutUrl || validFlutterwaveAuthorizationUrl(row.checkoutUrl, flutterwave.mode);
          await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: failureStatus, decidedAt: at, decidedBy: providerActor,
            reservationActive: false, reservationUntil: null, rejectReason: failureStatus === "rejected" ? "other" : null,
            rejectText: failureStatus === "rejected" ? "Flutterwave reported that the payment failed." : "Flutterwave reported that the payment was cancelled.",
            ...(retryFromStart ? { checkoutUrl: null, checkoutUrlExpiresAt: null, checkoutLease: null, checkoutLeaseUntil: null } : {}),
            revision: { increment: 1 } } });
          await paymentEvent(tx, row.id, "provider_payment_closed", providerActor, at, failureStatus);
        }
        return { ...result, status: failureStatus };
      }
      if (row.purpose !== "topup" && (row.purpose !== "plan" || !row.durationDays)) return result;
      return settleHostedSuccess(tx, at, account, row, existing, { ...key, transactionId: verified.id },
        providerActor, verified.amountUgx, verified.paidAt ?? at);
    });
  }

  async function reconcileShulekeeper(payment: ShulekeeperPayment): Promise<{ requestId: string; status: string } | null> {
    const phone = validUgandanMobilePhone(payment.phone);
    if (!phone || payment.currency !== "UGX" || !shulekeeperReference.safeParse(payment.reference).success
      || !shulekeeperTransactionId.safeParse(payment.id).success || !Number.isFinite(+payment.paidAt)) return null;
    const candidate = await database.query(tx => tx.paymentSubmission.findUnique({ where: { id: payment.reference },
      select: { accountId: true, checkoutProvider: true } }));
    if (candidate?.checkoutProvider !== "shulekeeper") return null;
    return run(async (tx, at) => {
      const account = await lockMemberAccount(tx, candidate.accountId);
      const actor = "shulekeeper";
      await lockSettings(tx, actor, at);
      const row = await tx.paymentSubmission.findUnique({ where: { id: payment.reference } });
      if (!row || row.accountId !== candidate.accountId || row.checkoutProvider !== "shulekeeper" || row.claimedAmountUgx !== payment.amountUgx
        || row.providerTransactionId && row.providerTransactionId !== payment.id || row.payerPhone && row.payerPhone !== phone) return null;
      const result = { requestId: row.id, status: row.status };
      if (["approved", "reversed", "provider-credit"].includes(row.status)) return row.transactionRef === payment.id ? result : null;
      if (row.status !== hostedPending || row.payerPhone !== phone || row.currency !== "UGX" || row.country !== "UG"
        || row.purpose !== "topup" && (row.purpose !== "plan" || !row.durationDays)) return null;
      const bound = await tx.paymentSubmission.findFirst({ where: { checkoutProvider: "shulekeeper", providerTransactionId: payment.id },
        select: { id: true } });
      if (bound && bound.id !== row.id) return null;
      // The receipt key column's collation folds case, so hash opaque ShuleKeeper IDs before claiming the slot.
      const key = shulekeeperReceiptKey(payment.id);
      const existing = await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: key } });
      if (existing && existing.intendedSubmissionId !== row.id) return null;
      return settleHostedSuccess(tx, at, account, row, existing, { ...key, transactionId: payment.id }, actor,
        payment.amountUgx, payment.paidAt);
    });
  }

  function parseHostedInput(input: ShulekeeperStart | FlutterwaveAttempt) {
    const selection = checkoutSelectionSchema.safeParse(input.selection);
    const requestKey = flutterwaveReference.safeParse(input.requestKey);
    if (!selection.success || selection.data.method !== "flw" || !requestKey.success)
      return fail("Check your payment choices.");
    const network = selection.data.purpose === "topup" && "network" in input && input.network ? flutterwaveNetwork.safeParse(input.network) : null;
    if (network && !network.success) return fail("Choose the Mobile Money network for the payer number.");
    return { ok: true as const, value: { selection: selection.data, requestKey: requestKey.data, network: network?.data ?? null } };
  }

  async function verifiedPayer(tx: Tx, account: MemberAccount, member: MemberIdentity, requestKey: string,
    input: { quoteKey: unknown }, network: FlutterwaveNetwork | null, proof: PayerProof | undefined, at: Date):
    Promise<Result<{ phone: string; challenge: CheckoutPayerChallenge | null; network: FlutterwaveNetwork | null }>> {
    if (!proof) {
      const phone = memberCountry(account.phone) ? account.phone : null;
      return phone ? { ok: true, value: { phone, challenge: null, network } }
        : fail("Choose an eligible Uganda Mobile Money number.", "payer-unavailable");
    }
    const id = flutterwaveReference.safeParse(proof.challengeId);
    const challenge = id.success ? await tx.checkoutPayerChallenge.findFirst({ where: {
      id: id.data, requestKey, accountId: account.id, sessionHash: member.tokenHash,
    } }) : null;
    if (!challenge?.sentAt || challenge.expiresAt <= at || challenge.attempts >= verificationAttemptLimit
      || network !== null && challenge.network !== network || challenge.quoteKey !== input.quoteKey) return verificationFailed();
    if (!await takeMemberLimit(tx, config, { purpose: "checkout-payer-guesses", value: account.id, maximum: 15, windowMs: 15 * 60_000 }, at))
      return verificationFailed();
    if (!verificationCodeMatches(challenge.codeHash, proof.code, code => challengeDigest(challenge, code))) {
      await tx.checkoutPayerChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
      return verificationFailed();
    }
    const previousNetwork = flutterwaveNetwork.safeParse(challenge.network);
    return { ok: true, value: { phone: challenge.phone, challenge, network: previousNetwork.success ? previousNetwork.data : null } };
  }

  async function consumePayerChallenge(tx: Tx, requestKey: string, member: MemberIdentity, challenge: CheckoutPayerChallenge | null) {
    const attempt = { requestKey, accountId: member.accountId, sessionHash: member.tokenHash };
    // Recheck expiry after pricing. Consuming the proof and creating its payment request commit together.
    const claimed = await tx.checkoutPayerChallenge.deleteMany({ where: challenge
      ? { ...attempt, id: challenge.id, sentAt: { not: null }, expiresAt: { gt: new Date(now()) } } : attempt });
    return !challenge || claimed.count === 1;
  }

  async function startFlutterwave(member: MemberIdentity, input: FlutterwaveStart, proof?: PayerProof):
    Promise<Result<{ checkoutUrl: string | null; request: CheckoutRequest }>> {
    if (!flutterwave?.checkoutReady || !input.origin) return flutterwaveUnavailable();
    const parsed = parseHostedInput(input);
    if (!parsed.ok) return parsed;
    if (input.confirmed !== true) return fail("Confirm the payment choices and terms.");
    const { selection, requestKey, network } = parsed.value, origin = input.origin;
    const route = selection.payerRoute ?? "registered";
    if ((route === "alternate") !== !!proof) return verificationFailed();
    const ready = await run(async (tx, at): Promise<Result<FlutterwavePreparation>> => {
      const account = await currentMember(tx, member, at);
      if (!account?.phone) return fail(authCopy.loginAgain);
      const { settings, receiptEmail } = await flutterwaveSettings(tx, at, account.paidAccessOverride);
      const previous = await tx.paymentSubmission.findUnique({ where: { requestKey } });
      if (previous) {
        if (previous.accountId !== account.id || previous.submittedSessionHash !== member.tokenHash || previous.method !== "flw" || previous.checkoutProvider === "shulekeeper"
          || previous.planId !== selection.planId || previous.purpose !== selection.purpose || (previous.payerRoute ?? "registered") !== route
          || previous.walletUgx !== selection.walletUgx || previous.referralDays !== selection.referralDays
          || previous.purpose === "topup" && previous.priceUgx !== selection.topUpUgx
          || network !== null && previous.payerNetwork && previous.payerNetwork !== network) return fail("Request unavailable.");
        return { ok: true, value: { row: previous, lease: null } };
      }
      if (paymentProvider(memberCountry(account.phone), route, providerState(settings, account.phone)) !== "flutterwave")
        return route === "card" ? flutterwaveUnavailable() : quoteChanged();
      if (!receiptEmail || !providerState(settings, account.phone).flutterwave) return flutterwaveUnavailable();
      if (!await takeMemberLimit(tx, config, { purpose: "flutterwave-start", value: account.id, maximum: 12, windowMs: 60_000 }, at))
        return fail("Too many checkout attempts. Try again in a minute.");
      const payer = await verifiedPayer(tx, account, member, requestKey, input, network, proof, at);
      if (!payer.ok) return payer;
      const { phone, challenge } = payer.value;
      await expire(tx, account.id, at);
      const quoted = await quote(tx, selection, settings, account, true);
      if (!quoted.ok || quoted.value.quoteKey !== input.quoteKey) {
        if (challenge) await tx.checkoutPayerChallenge.deleteMany({ where: { id: challenge.id } });
        return quoted.ok || challenge && !quoted.code ? quoteChanged() : quoted;
      }
      const q = quoted.value, lease = randomUUID(), reservationActive = q.walletUgx > 0 || q.referralDays > 0;
      if (!await consumePayerChallenge(tx, requestKey, member, challenge)) return verificationFailed();
      const row = await tx.paymentSubmission.create({ data: { id: randomUUID(), requestKey, reference: newReference().slice(2),
        source: "checkout", workflowVersion: 2, accountId: account.id, purpose: q.purpose, planId: q.planId,
        country: q.country!, currency: q.currency!, merchantId: flutterwave.markets!.merchantId,
        planName: q.planName, priceUgx: q.priceUgx, durationDays: q.purpose === "plan" ? q.durationDays : null, method: "flw",
        claimedNetwork: "flw", claimedAmountUgx: q.amountToSend, payerPhone: phone, payerRoute: route,
        walletUgx: q.walletUgx, referralDays: q.referralDays, reservationActive,
        reservationUntil: reservationActive ? new Date(+at + hostedSessionMs) : null,
        status: hostedPending, submittedAt: at, submittedSessionHash: member.tokenHash, termsVersion: termsNotice.reviewedOn, acceptedAt: at,
        checkoutLease: lease, checkoutLeaseUntil: new Date(+at + hostedSessionMs) } });
      await paymentEvent(tx, row.id, "provider_checkout_started", "member", at);
      return { ok: true, value: { row, phone, receiptEmail, lease } };
    });
    if (!ready.ok) return ready;
    const { row, lease } = ready.value;
    let checkoutUrl = hostedLink(row, new Date(now()), flutterwave.mode);
    if (ready.value.lease) {
      if (row.checkoutLeaseUntil && +row.checkoutLeaseUntil <= now())
        return fail("Flutterwave could not open checkout. Check payment status before retrying.", "provider-pending");
      try {
        checkoutUrl = await flutterwave.client.create({ reference: row.id, amountUgx: row.claimedAmountUgx,
          country: row.country, payerRoute: row.payerRoute, email: ready.value.receiptEmail, phone: ready.value.phone,
          redirectUrl: flutterwaveReturnUrl(origin, row.id, input.returnTo, config.key, row.purpose === "topup") });
      } catch (error) {
        if (error instanceof FlutterwaveStartRefused) {
          const closed = await closeUnstartedFlutterwave(row, ready.value.lease, "refused");
          if (closed.status === "rejected") return fail(error.message, "provider-closed");
        }
        // A timed-out POST may already have opened a charge. Keep its reference for verification and never POST it again.
        return fail("Flutterwave could not open checkout. Check payment status before retrying.", "provider-pending");
      }
      if (checkoutUrl && !validFlutterwaveCheckoutUrl(checkoutUrl, flutterwave.mode)) return flutterwaveUnavailable();
    }
    const link = checkoutUrl;
    return run(async (tx, at) => {
      const account = await currentMember(tx, member, at);
      if (!account) return fail(authCopy.loginAgain);
      if (lease && !link) await tx.paymentSubmission.updateMany({ where: { id: row.id, checkoutLease: lease, status: hostedPending },
        data: { checkoutLease: null, checkoutLeaseUntil: null } });
      if (lease && link) await tx.paymentSubmission.updateMany({ where: { id: row.id, checkoutLease: lease, checkoutLeaseUntil: { gt: at }, status: hostedPending }, data: {
        checkoutUrl: link, checkoutUrlExpiresAt: new Date(+at + hostedSessionMs), checkoutLease: null, checkoutLeaseUntil: null,
      } });
      const saved = await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id } });
      const available = providerState(await checkoutSettings(tx, at, account.paidAccessOverride), account.phone).flutterwave;
      const request = await requestView(tx, saved, at, available ? flutterwave.mode : undefined);
      if (saved.checkoutLeaseUntil && saved.checkoutLeaseUntil > at && !request.checkoutUrl)
        return fail("Flutterwave is preparing this checkout. Check its status before trying again.", "provider-pending");
      return { ok: true, value: { checkoutUrl: request.checkoutUrl ?? null, request } };
    });
  }

  async function startShulekeeper(member: MemberIdentity, input: ShulekeeperStart, proof?: PayerProof):
    Promise<Result<{ checkoutUrl: null; request: CheckoutRequest }>> {
    if (!shulekeeper?.checkoutReady) return shulekeeperUnavailable();
    const parsed = parseHostedInput(input);
    if (!parsed.ok) return parsed;
    if (input.confirmed !== true) return fail("Check the package and terms.");
    const { selection, requestKey, network } = parsed.value;
    const route = selection.payerRoute ?? "registered";
    if ((route === "alternate") !== !!proof) return verificationFailed();
    type Preparation = { row: PaymentSubmission; phone: string | null };
    const ready = await run(async (tx, at): Promise<Result<Preparation>> => {
      const account = await currentMember(tx, member, at);
      if (!account?.phone) return fail(authCopy.loginAgain);
      const previous = await tx.paymentSubmission.findUnique({ where: { requestKey } });
      if (previous) {
        if (previous.accountId !== account.id || previous.submittedSessionHash !== member.tokenHash) return fail("Request unavailable.");
        if (previous.checkoutProvider !== "shulekeeper" || previous.purpose !== selection.purpose || previous.planId !== selection.planId
          || (previous.payerRoute ?? "registered") !== route || previous.walletUgx !== selection.walletUgx
          || previous.referralDays !== selection.referralDays || selection.topUpUgx !== (previous.purpose === "topup" ? previous.priceUgx : 0)) return fail("Request unavailable.");
        return { ok: true, value: { row: previous, phone: null } };
      }
      if (memberCountry(account.phone) !== "UG" || route === "card") return shulekeeperUnavailable();
      if (!await takeMemberLimit(tx, config, { purpose: "shulekeeper-start", value: account.id, maximum: 6, windowMs: 60_000 }, at))
        return fail("Too many payment attempts. Try again in a minute.");
      const payer = await verifiedPayer(tx, account, member, requestKey, input, network, proof, at);
      if (!payer.ok) return payer;
      const { phone, challenge } = payer.value;
      const settings = await checkoutSettings(tx, at, account.paidAccessOverride);
      await expire(tx, account.id, at);
      const quoted = await quote(tx, selection, settings, account);
      if (!quoted.ok || quoted.value.quoteKey !== input.quoteKey) {
        if (challenge) await tx.checkoutPayerChallenge.deleteMany({ where: { id: challenge.id } });
        return quoted.ok || challenge && !quoted.code ? quoteChanged() : quoted;
      }
      const q = quoted.value, reservationActive = q.walletUgx > 0 || q.referralDays > 0;
      if (!await consumePayerChallenge(tx, requestKey, member, challenge)) return verificationFailed();
      const row = await tx.paymentSubmission.create({ data: { id: randomUUID(), requestKey, reference: newReference().slice(2),
        source: "checkout", workflowVersion: 2, accountId: account.id, purpose: q.purpose, planId: q.planId, planName: q.planName,
        priceUgx: q.priceUgx, durationDays: q.purpose === "topup" ? null : q.durationDays, method: "flw", claimedNetwork: "flw", claimedAmountUgx: q.amountToSend,
        checkoutProvider: "shulekeeper", payerPhone: phone, payerRoute: route, payerNetwork: network, walletUgx: q.walletUgx, referralDays: q.referralDays,
        reservationActive, reservationUntil: reservationActive ? new Date(+at + hostedSessionMs) : null,
        status: hostedPending, submittedAt: at,
        submittedSessionHash: member.tokenHash, termsVersion: termsNotice.reviewedOn, acceptedAt: at } });
      await paymentEvent(tx, row.id, "provider_checkout_started", "member", at, undefined, undefined, { provider: "shulekeeper" });
      return { ok: true, value: { row, phone } };
    });
    if (!ready.ok) return ready;

    const { row, phone } = ready.value;
    let acceptedId: string | null = null;
    if (phone) {
      try {
        const transaction = shulekeeperTransactionId.safeParse(await shulekeeper.client.create({ reference: row.id, amountUgx: row.claimedAmountUgx, phone }));
        if (transaction.success) acceptedId = transaction.data;
      } catch { /* The charge may have reached the provider. Keep the saved attempt pending for its callback. */ }
    }
    return run(async (tx, at) => {
      const account = await lockMemberAccount(tx, row.accountId);
      if (!account) return fail("Request unavailable.");
      if (acceptedId) {
        await lockSettings(tx, "shulekeeper", at);
        const bound = await tx.paymentSubmission.findFirst({ where: { checkoutProvider: "shulekeeper", providerTransactionId: acceptedId }, select: { id: true } });
        if (!bound) await tx.paymentSubmission.updateMany({ where: { id: row.id, checkoutProvider: "shulekeeper", providerTransactionId: null },
          data: { providerTransactionId: acceptedId, revision: { increment: 1 } } });
      }
      const saved = await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id } });
      return { ok: true, value: { checkoutUrl: null, request: await requestView(tx, saved, at) } };
    });
  }

  async function checkShulekeeper(member: MemberIdentity, id: string): Promise<Result<CheckoutRequest>> {
    if (!shulekeeperReference.safeParse(id).success) return fail("Request unavailable.");
    return run(async (tx, at) => {
      if (!await currentMember(tx, member, at)) return fail("Request unavailable.");
      const row = await tx.paymentSubmission.findFirst({ where: { id, accountId: member.accountId, checkoutProvider: "shulekeeper" } });
      return row ? { ok: true, value: await requestView(tx, row, at) } : fail("Request unavailable.");
    });
  }

  async function issueCode(member: MemberIdentity, requestKey: string, phone: string, network: FlutterwaveNetwork | null,
    validate: (tx: Tx, at: Date, account: MemberAccount) => Promise<Result<{ quoteKey: string }>>): Promise<Result<CheckoutChallenge>> {
    if (!sms || !smsReady() || !shulekeeperReady) return shulekeeperUnavailable();
    const prepared = await run(async (tx, at) => {
      const account = await currentMember(tx, member, at);
      if (!account) return fail(authCopy.loginAgain);
      if (phone === validUgandanMobilePhone(account.phone)) return fail("Use the registered-number option for your account number.");
      const existing = await tx.paymentSubmission.findUnique({ where: { requestKey }, select: { accountId: true, submittedSessionHash: true } });
      if (existing) return existing.accountId === account.id && existing.submittedSessionHash === member.tokenHash
        ? fail("This payment attempt has already been submitted.", "provider-pending") : fail("Request unavailable.");
      if (memberCountry(account.phone) !== "UG") return shulekeeperUnavailable();
      const quoted = await validate(tx, at, account);
      if (!quoted.ok) return quoted;
      const previous = await tx.checkoutPayerChallenge.findUnique({ where: { requestKey } });
      if (previous && (previous.accountId !== account.id || previous.sessionHash !== member.tokenHash)) return fail("Request unavailable.");
      if (previous && +previous.createdAt + resendDelayMs > +at)
        return fail("Wait a minute before requesting another code.", "sms-rate-limit");
      if (!await takeMemberLimit(tx, config, { purpose: "checkout-sms-account", value: account.id, maximum: 5, windowMs: 60 * 60_000 }, at)
        || !await takeMemberLimit(tx, config, { purpose: "checkout-sms-number", value: phone, maximum: 5, windowMs: 60 * 60_000 }, at)
        || !await takeMemberLimit(tx, config, { purpose: "checkout-sms-cooldown", value: account.id, maximum: 1, windowMs: resendDelayMs }, at))
        return fail("Too many codes requested. Wait before trying again.", "sms-rate-limit");
      const code = newVerificationCode();
      const binding = { id: randomUUID(), requestKey, accountId: account.id, sessionHash: member.tokenHash, phone, quoteKey: quoted.value.quoteKey, network };
      if (previous) await tx.checkoutPayerChallenge.delete({ where: { id: previous.id } });
      const challenge = await tx.checkoutPayerChallenge.create({ data: { ...binding, codeHash: challengeDigest(binding, code),
        createdAt: at, expiresAt: new Date(+at + pendingCodeLifetimeMs) } });
      return { ok: true as const, value: { challenge, code } };
    });
    if (!prepared.ok) return prepared;
    const { challenge, code } = prepared.value;
    try {
      await sms.sendSms({ phone, message: `Your Goal Hint payment code is ${code}. It expires in ${codeLifetimeHours} hours. Never share this code.` });
    } catch { return fail("The SMS could not be sent. Request another code shortly or use a different payment option.", "sms-unavailable"); }
    return run(async (tx, at) => {
      if (!await currentMember(tx, member, at)) return fail(authCopy.loginAgain);
      const issuedAt = new Date(now()), expiresAt = new Date(+issuedAt + codeLifetimeMs);
      const updated = await tx.checkoutPayerChallenge.updateMany({
        where: { id: challenge.id, sentAt: null, expiresAt: { gt: issuedAt } },
        data: { sentAt: issuedAt, expiresAt },
      });
      if (updated.count !== 1) return verificationFailed();
      return { ok: true, value: { challengeId: challenge.id, maskedPhone: maskPhone(phone), issuedAt: issuedAt.toISOString(),
        expiresAt: expiresAt.toISOString(), resendAt: new Date(+challenge.createdAt + resendDelayMs).toISOString() } };
    });
  }

  const slipQuote = (accountId: string, slipId: string, price: number) =>
    config.key("checkout-quote", JSON.stringify(["slip", accountId, slipId, price, termsNotice.reviewedOn]));

  return Object.freeze({
    async sendSlipCode(member: MemberIdentity, requestKey: string, code: string, payerPhone: unknown) {
      const phone = validUgandanMobilePhone(payerPhone);
      if (!phone || !flutterwaveReference.safeParse(requestKey).success) return verificationFailed();
      return issueCode(member, requestKey, phone, null, async (tx, at, account) => {
        const settings = await lockSettings(tx, "checkout", at);
        if (!settings.paymentRoutes.includes("UG:alternate")) return shulekeeperUnavailable();
        const slip = await tx.tipsterSlip.findUnique({ where: { code }, include: { publication: true, profile: true } });
        if (slip?.status !== "published" || !slip.publication?.priceUgx || slip.profile.accountId === account.id
          || await tx.tipsterSlipPurchase.findFirst({ where: { accountId: account.id, slipId: slip.id, status: { in: ["pending", "confirmed"] } } }))
          return fail("This slip is unavailable for purchase.");
        return { ok: true, value: { quoteKey: slipQuote(account.id, slip.id, slip.publication.priceUgx) } };
      });
    },
    async verifySlipCode(tx: Tx, account: MemberAccount, member: MemberIdentity, requestKey: string,
      slipId: string, price: number, proof: PayerProof, at: Date) {
      const result = await verifiedPayer(tx, account, member, requestKey, { quoteKey: slipQuote(account.id, slipId, price) }, null, proof, at);
      if (!result.ok || !result.value.challenge || !await consumePayerChallenge(tx, requestKey, member, result.value.challenge)) return null;
      return result.value.phone;
    },
    smsReady,
    flutterwaveMode: flutterwave?.mode ?? null,
    flutterwaveReady: flutterwave?.checkoutReady ?? false,
    flutterwaveHostedOrigin: flutterwave?.hostedOrigin ?? null,
    shulekeeperReady,
    reconcileFlutterwave,
    reconcileShulekeeper,
    startShulekeeper,
    checkShulekeeper,
    canStartShulekeeper: shulekeeperOpen,
    availableRoutes,
    async canStartExternal(settings: SubscriptionSettings | null | undefined, phone?: string | null): Promise<boolean> {
      const options = await availableRoutes(settings, phone);
      return options.shulekeeperAvailable || options.flutterwaveAvailable;
    },
    startFlutterwave: (member: MemberIdentity, input: FlutterwaveStart) => startFlutterwave(member, input),
    verifyFlutterwaveCode(member: MemberIdentity, input: FlutterwaveStart, proof: PayerProof) {
      return startShulekeeper(member, input, proof);
    },
    async sendFlutterwaveCode(member: MemberIdentity, input: FlutterwaveAttempt, payerPhone: unknown): Promise<Result<CheckoutChallenge>> {
      if (!sms || !smsReady()) return flutterwaveUnavailable();
      const parsed = parseHostedInput(input);
      if (!parsed.ok) return parsed;
      const { selection, requestKey, network } = parsed.value;
      if (!shulekeeperReady) return shulekeeperUnavailable();
      const phone = validUgandanMobilePhone(payerPhone);
      if (selection.payerRoute !== "alternate" || !phone) return fail("Enter an eligible Uganda Mobile Money number.");
      return issueCode(member, requestKey, phone, network, async (tx, at, account) => {
        const settings = await checkoutSettings(tx, at, account.paidAccessOverride);
        await expire(tx, account.id, at);
        const quoted = await quote(tx, selection, settings, account);
        return quoted.ok && quoted.value.quoteKey !== input.quoteKey ? quoteChanged() : quoted;
      });
    },
    async changeFlutterwaveNumber(member: MemberIdentity, requestKey: unknown): Promise<Result<{ changed: true }>> {
      const key = flutterwaveReference.safeParse(requestKey);
      if (!key.success) return fail("Request unavailable.");
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail(authCopy.loginAgain);
        await tx.checkoutPayerChallenge.deleteMany({ where: { accountId: member.accountId, sessionHash: member.tokenHash, requestKey: key.data } });
        return { ok: true, value: { changed: true } };
      });
    },
    async checkFlutterwave(member: MemberIdentity, id: string): Promise<Result<CheckoutRequest>> {
      if (!flutterwave || !flutterwaveReference.safeParse(id).success) return fail("Flutterwave request unavailable.");
      const owned = await run(async (tx, at) => !!await currentMember(tx, member, at) && !!await tx.paymentSubmission.findFirst({
        where: { id, accountId: member.accountId, method: "flw", checkoutProvider: null }, select: { id: true },
      }) && await takeMemberLimit(tx, config, { purpose: "flutterwave-check", value: member.accountId, maximum: 12, windowMs: 60_000 }, at));
      if (!owned) return fail("Flutterwave request unavailable.");
      try { await reconcileFlutterwave(id); }
      catch { return fail("Flutterwave could not check payment status. Try again shortly.", "provider-unavailable"); }
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail(authCopy.loginAgain);
        const row = await tx.paymentSubmission.findUnique({ where: { id } });
        if (!row || row.accountId !== member.accountId) return fail("Flutterwave request unavailable.");
        return { ok: true, value: await requestView(tx, row, at) };
      });
    },
    async allow(member: MemberIdentity, address: string): Promise<boolean> {
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return false;
        return await takeMemberLimit(tx, config, { purpose: "checkout-minute", value: member.tokenHash, maximum: 120, windowMs: 60_000 }, at)
          && await takeMemberLimit(tx, config, { purpose: "checkout-day", value: member.accountId, maximum: 1000, windowMs: memberRateRules.dayMs }, at)
          && await takeMemberLimit(tx, config, { purpose: "checkout-ip", value: address, maximum: 5000, windowMs: memberRateRules.hourMs }, at);
      });
    },
    async read(member: MemberIdentity, paymentId?: string): Promise<CheckoutView | null> {
      return readCheckout(member, async ({ tx, at, phone, hostedAvailable, funding }) => {
        const rows = await tx.paymentSubmission.findMany({ where: { accountId: member.accountId, workflowVersion: 2 }, orderBy: [{ submittedAt: "desc" }, { id: "desc" }], take: 20 });
        const exactId = paymentRequestId(paymentId);
        if (exactId && !rows.some(row => row.id === exactId)) {
          const request = await tx.paymentSubmission.findFirst({ where: { id: exactId, accountId: member.accountId, workflowVersion: 2 } });
          if (request) rows.push(request);
        }
        const last = await tx.paymentSubmission.findFirst({
          where: { accountId: member.accountId, purpose: "plan", status: "approved", reversedAt: null,
            OR: [{ method: { in: ["mtn", "airtel"] } }, { method: null, network: { in: ["mtn", "airtel"] } }] },
          orderBy: [{ decidedAt: "desc" }, { submittedAt: "desc" }, { id: "desc" }], select: { method: true, network: true },
        });
        return { ...funding, lastMethod: last?.method ?? last?.network ?? null, maskedRegisteredPhone: maskPhone(phone),
          requests: await Promise.all(rows.map(row => requestView(tx, row, at, hostedAvailable ? flutterwave?.mode : undefined))) };
      });
    },
    async readPurchase(member: MemberIdentity): Promise<CheckoutPurchaseView | null> {
      return readCheckout(member, async ({ funding }) => funding);
    },
    async quote(member: MemberIdentity, input: unknown): Promise<Result<CheckoutQuote>> {
      const parsed = checkoutSelectionSchema.safeParse(input); if (!parsed.success) return fail("Check the payment choices.");
      return run(async (tx, at) => {
        const account = await currentMember(tx, member, at);
        if (!account) return fail(authCopy.loginAgain);
        await expire(tx, account.id, at);
        if (parsed.data.method === "flw") {
          const { settings, receiptEmail } = await flutterwaveSettings(tx, at, account.paidAccessOverride);
          return quote(tx, parsed.data, settings, account, !!receiptEmail);
        }
        return quote(tx, parsed.data, await checkoutSettings(tx, at, account.paidAccessOverride), account);
      });
    },
    async confirm(member: MemberIdentity, input: unknown, requestKey: string, quoteKey: string, confirmed: boolean): Promise<Result<CheckoutRequest>> {
      const parsed = checkoutSelectionSchema.safeParse(input);
      if (parsed.success && (parsed.data.method === "mtn" || parsed.data.method === "airtel"))
        return fail("Choose an automatic payment method.", "payment-retired");
      if (!parsed.success || !["wallet", "referral"].includes(parsed.data.method) || confirmed !== true || !flutterwaveReference.safeParse(requestKey).success)
        return fail("Confirm the payment details and terms.");
      return accessCodeTransaction(database, async (tx, rollback) => {
        const at = new Date(now()), account = await currentMember(tx, member, at);
        if (!account) return rollback(fail(authCopy.loginAgain));
        const previous = await tx.paymentSubmission.findUnique({ where: { requestKey } });
        if (previous) return previous.accountId === account.id && previous.method === parsed.data.method
          ? { ok: true, value: await requestView(tx, previous) } : fail("Request unavailable.");
        await expire(tx, account.id, at);
        const quoted = await quote(tx, parsed.data, await checkoutSettings(tx, at, account.paidAccessOverride), account);
        if (!quoted.ok) return quoted;
        const q = quoted.value;
        if (q.quoteKey !== quoteKey) return quoteChanged();
        const row = await tx.paymentSubmission.create({ data: { id: randomUUID(), requestKey, reference: newReference().slice(2), source: "checkout",
          workflowVersion: 2, accountId: account.id, ...(q.country && q.currency && { country: q.country, currency: q.currency }),
          purpose: q.purpose, planId: q.planId, planName: q.planName, priceUgx: q.priceUgx,
          durationDays: q.durationDays, method: q.method, walletUgx: q.walletUgx, referralDays: q.referralDays, claimedNetwork: q.method,
          claimedAmountUgx: q.priceUgx, status: "pending", submittedAt: at, submittedSessionHash: member.tokenHash,
          termsVersion: termsNotice.reviewedOn, acceptedAt: at, reservationActive: true, reservationUntil: new Date(+at + checkoutRules.reservationMs) } });
        await paymentEvent(tx, row.id, "submitted", "member", at, undefined, undefined, { walletUgx: q.walletUgx, referralDays: q.referralDays });
        const result = await allocateCheckout(tx, row, at, "member");
        if (!result.ok) return rollback(result);
        return { ok: true, value: await requestView(tx, await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id } })) };
      });
    },
  });
}

/** The account and settings locks cover every receipt verification/allocation path. */
export async function allocateCheckout(tx: Tx, row: PaymentSubmission, at: Date, actor: string): Promise<Result<{ endsAt: string | null }>> {
  if (row.method === "flw") return fail("Flutterwave payment status is verified by the provider.");
  if (row.status === "approved") return { ok: true, value: { endsAt: (await requestView(tx, row)).endsAt } };
  if (!open(row.status) || row.status === "disputed") return fail("Resolve ownership before approval.");
  if (!row.reservationActive || !row.reservationUntil || row.reservationUntil <= at) return fail("The customer must reconfirm expired funding choices.", "reconfirm");
  const account = await tx.memberAccount.findUniqueOrThrow({ where: { id: row.accountId } });
  if (!account.phone || account.blockedAt || account.erasedAt) return fail("This account cannot receive access.");
  const credit = await lockedCredit(tx, row.accountId, row.currency) ?? 0;
  const reserved = await tx.paymentSubmission.aggregate({ where: { accountId: row.accountId, currency: row.currency, reservationActive: true }, _sum: { walletUgx: true } });
  const heldDays = await tx.paymentSubmission.aggregate({ where: { accountId: row.accountId, reservationActive: true }, _sum: { referralDays: true } });
  const days = await tx.referralCredit.aggregate({ where: { accountId: row.accountId }, _sum: { days: true } });
  if (credit < (reserved._sum.walletUgx ?? 0) || (days._sum.days ?? 0) < (heldDays._sum.referralDays ?? 0)) {
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false, status: "reconfirm", revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, "funding_changed", actor, at);
    return fail("Available funding changed. The customer must check and confirm the new payable amount.", "reconfirm");
  }
  const claims = await tx.paymentReceiptClaim.findMany({ where: { submissionId: row.id, withdrawn: false }, select: { receipt: true, original: true, corrections: true } });
  if (claims.some(claim => !receiptEvidenceValidation(claim.original, claim.corrections).reviewed))
    return fail("Review the evidence discrepancies and record the admin's findings before approval.", "evidence-review");
  if (claims.some(c => c.receipt.currency !== row.currency)) return fail("Receipt currency mismatch.");
  if (claims.some(c => c.receipt.disputed)) return fail("Resolve ownership before approval.");
  const receipts = claims.map(c => c.receipt).filter(r => r.verifiedAt && r.intendedSubmissionId === row.id);
  if (claims.some(c => !c.receipt.verifiedAt)) return fail("Verify each attached receipt or request correction of unverified evidence before approval.");
  if (receipts.some(r => r.allocatedSubmissionId && r.allocatedSubmissionId !== row.id)) return fail("A receipt is already allocated. Mark the ownership dispute.");
  const received = receipts.reduce((sum, r) => sum + (r.amountUgx ?? 0), 0);
  const amounts = fundingAmounts(row.priceUgx, row.walletUgx, received);
  const added = row.purpose === "topup" ? received : amounts.excessUgx;
  if (amounts.excessUgx > walletRules.excessMaxUgx || added > checkoutRules.maximumUgx
    || credit - row.walletUgx + added > checkoutRules.maximumUgx)
    return fail("Verified funds remain unallocated for reconciliation because the resulting wallet would exceed the supported integer balance.");
  if (amounts.remainingUgx > 0) {
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: "remaining", revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, "awaiting_remaining", actor, at, undefined, undefined, { remainingUgx: amounts.remainingUgx });
    return fail(`UGX ${amounts.remainingUgx.toLocaleString("en-UG")} remains. Verify another receipt before approval.`, "remaining");
  }
  await lockSettings(tx, actor, at);
  // Release this request's reservation before its ledger debit. Other reservations still constrain spending.
  await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false } });
  const grant = row.purpose !== "topup" ? await createAccessPeriod(tx, account, { country: row.country, currency: row.currency, source: "payment", paymentSubmissionId: row.id, planId: row.planId,
    planName: row.planName, priceUgx: row.priceUgx, durationDays: row.durationDays || row.referralDays,
    extensionDays: row.durationDays ? row.referralDays : 0, termsVersion: row.termsVersion }, actor, at,
    { appendAfterCurrent: true }) : null;
  if (row.walletUgx) await appendWalletEntry(tx, row.accountId, { currency: row.currency, kind: "purchase", amountUgx: -row.walletUgx, actor: "member", at,
    accessCodeId: grant!.id, requestKey: `checkout:${row.id}` });
  if (row.referralDays) {
    const balances = await checkoutBalances(tx, row.accountId, row.currency);
    if (balances.availableReferralDays < row.referralDays) throw new Error("Reserved referral balance is unavailable.");
    await tx.referralCredit.create({ data: { id: randomUUID(), accountId: row.accountId, requestKey: `checkout:${row.id}`, days: -row.referralDays, kind: "redeem", createdAt: at } });
  }
  const topUp = row.purpose === "topup" ? Math.min(received, walletRules.topUpMaxUgx) : 0;
  const extra = row.purpose === "topup" ? received - topUp : amounts.excessUgx;
  if (topUp) await appendWalletEntry(tx, row.accountId, { currency: row.currency, kind: "topup", amountUgx: topUp,
    actor: "admin", at, paymentSubmissionId: row.id, requestKey: `checkout-topup:${row.id}` });
  if (extra) await appendWalletEntry(tx, row.accountId, { currency: row.currency, kind: "overpayment", amountUgx: extra,
    actor: "admin", at, paymentSubmissionId: row.id, requestKey: `checkout-credit:${row.id}` });
  for (const receipt of receipts) await tx.paymentReceipt.update({ where: { id: receipt.id }, data: { allocatedSubmissionId: row.id, allocatedAt: at } });
  await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: "approved", amountReceivedUgx: received, decidedAt: at, decidedBy: actor,
    rejectReason: null, rejectText: null, revision: { increment: 1 } } });
  await paymentEvent(tx, row.id, "approved", actor, at, undefined, undefined, { receivedUgx: received, walletUgx: row.walletUgx, referralDays: row.referralDays, creditUgx: added });
  const last = await tx.accessCode.findFirst({ where: { accountId: row.accountId, revokedAt: null }, orderBy: { endsAt: "desc" }, select: { endsAt: true } });
  return { ok: true, value: { endsAt: last?.endsAt.toISOString() ?? null } };
}

export type Checkout = ReturnType<typeof createCheckout>;
export { duplicateReceiptMessage };
