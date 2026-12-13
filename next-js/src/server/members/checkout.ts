import { authCopy } from "../../i18n/messages/auth.ts";
import "server-only";
import { reconcileReviewEvent } from "./payment-review-events.ts";

import { createHash, randomUUID } from "node:crypto";
import { checkoutEvidenceSchema, checkoutOpenStatuses, checkoutRules, checkoutSelectionSchema, duplicateReceiptMessage, fundingAmounts, receiptInputSchema,
  type CheckoutQuote, type CheckoutRequest, type CheckoutSelection, type CheckoutView, type ReceiptInput } from "../../domain/checkout.ts";
import { formatPaymentReference, parseTransactionId, transactionKey } from "../../domain/payment.ts";
import { paymentRequestId } from "../../domain/account-navigation.ts";
import { validMobilePhone, validUgandanMobilePhone } from "../../domain/phone-mobile.ts";
import { checkoutEvidenceWarnings, paymentEvidenceSourceIssue, paymentMessageSource, receiptEvidenceValidation } from "../../domain/checkout-evidence.ts";
import { checkoutNoticeKind } from "../../domain/account-notifications.ts";
import { termsNotice } from "../../domain/terms-notice.ts";
import { effectiveSubscriptionSettings, manualPaymentProvider, validBusinessReceiptEmail, type SubscriptionSettings } from "../../domain/subscription-settings.ts";
import { validTopUp } from "../../domain/wallet.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { MemberAccount, PaymentSubmission, Prisma } from "../generated/prisma/client.ts";
import { accessCodeTransaction, createAccessPeriod, lockMemberAccount, newReference } from "./access-codes.ts";
import type { MemberIdentity } from "./member-sessions.ts";
import { flutterwaveCheckoutPublished, subscriptionCheckoutPublished } from "./sales-readiness.ts";
import { lockCheckoutSettings, lockSettings, settingsServiceFor } from "./settings.ts";
import { appendWalletEntry, lockedCredit } from "./wallet.ts";
import { takeMemberLimit, memberRateRules } from "./rate-limit.ts";
import { flutterwaveReference, flutterwaveSessionMinutes, flutterwaveTransactionId, validFlutterwaveCheckoutUrl, type FlutterwaveClient } from "./flutterwave.ts";
import { flutterwaveReturnUrl } from "./flutterwave-navigation.ts";
import { flutterwaveNetwork, validFlutterwaveAuthorizationUrl, type FlutterwaveMode } from "../../domain/flutterwave-checkout.ts";
import { shulekeeperReference, shulekeeperTransactionId, type ShulekeeperClient, type ShulekeeperPayment } from "./shulekeeper.ts";

type Tx = Prisma.TransactionClient;
type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };
const fail = (message: string, code?: string): Result<never> => ({ ok: false, message, ...(code ? { code } : {}) });
const open = (status: string) => (checkoutOpenStatuses as readonly string[]).includes(status);
const claimsSelect = { id: true, amountUgx: true, paidAt: true, receipt: true, withdrawn: true } as const;
const hostedSessionMs = flutterwaveSessionMinutes * 60_000;
const hostedPending = "provider-pending";
type FlutterwaveCheckout = { client: FlutterwaveClient; checkoutReady: boolean; mode: "sandbox" | "live"; hostedOrigin?: string | null };
type ShulekeeperCheckout = { client: ShulekeeperClient; checkoutReady: boolean };
type RegisteredStart = { selection: unknown; requestKey: unknown; quoteKey: unknown; confirmed: boolean };
type FlutterwaveStart = RegisteredStart & { network: unknown; returnTo: unknown; origin: string | null };
type FlutterwavePreparation = { row: PaymentSubmission; lease: null } | { row: PaymentSubmission; lease: string; phone: string; receiptEmail: string };
const flutterwaveUnavailable = () => fail("Flutterwave is unavailable for this purchase.", "provider-unavailable");
const shulekeeperUnavailable = () => fail("Payment with your registered number is unavailable for this purchase.", "provider-unavailable");
const requestKeyConflict = () => fail("Start a new purchase for these payment choices.", "request-key-conflict");

function hostedLink(row: PaymentSubmission, at: Date, mode?: FlutterwaveMode): string | null {
  return row.method === "flw" && row.checkoutProvider !== "shulekeeper" && row.status !== "approved" && row.status !== "reversed"
    && row.checkoutUrl && row.checkoutUrlExpiresAt && row.checkoutUrlExpiresAt > at
    && validFlutterwaveCheckoutUrl(row.checkoutUrl, mode) ? row.checkoutUrl : null;
}

function hostedExpired(row: PaymentSubmission, at: Date): boolean {
  return row.method === "flw" && row.checkoutProvider !== "shulekeeper" && row.status === hostedPending
    && !hostedLink(row, at) && !(row.checkoutLeaseUntil && row.checkoutLeaseUntil > at);
}

export function activeHostedCheckoutWhere(accountId: string, at: Date): Prisma.PaymentSubmissionWhereInput {
  return { accountId, method: "flw", status: { in: [hostedPending, "cancelled", "rejected"] },
    OR: [{ checkoutProvider: "shulekeeper", status: hostedPending }, { checkoutUrlExpiresAt: { gt: at } }, { checkoutLeaseUntil: { gt: at } }] };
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
  const rows = await tx.paymentSubmission.findMany({ where: { accountId, reservationActive: true, reservationUntil: { lte: at } }, select: { id: true, status: true } });
  for (const row of rows) {
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false,
      ...(row.status === "disputed" ? {} : { status: "reconfirm" }), revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, "reservation_expired", "system", at);
  }
}

export async function checkoutBalances(tx: Tx, accountId: string) {
  const [credit, days, reserved] = await Promise.all([
    lockedCredit(tx, accountId), tx.referralCredit.aggregate({ where: { accountId }, _sum: { days: true } }),
    tx.paymentSubmission.aggregate({ where: { accountId, reservationActive: true }, _sum: { walletUgx: true, referralDays: true } }),
  ]);
  return { availableWalletUgx: Math.max(0, (credit ?? 0) - (reserved._sum.walletUgx ?? 0)),
    availableReferralDays: Math.max(0, (days._sum.days ?? 0) - (reserved._sum.referralDays ?? 0)) };
}

async function requestView(tx: Tx, row: PaymentSubmission, at = new Date(), hostedMode?: FlutterwaveMode): Promise<CheckoutRequest> {
  const claims = await tx.paymentReceiptClaim.findMany({ where: { submissionId: row.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: claimsSelect });
  const verifiedUgx = claims.reduce((sum, c) => sum + (!c.withdrawn && c.receipt.verifiedAt && !c.receipt.disputed
    && c.receipt.intendedSubmissionId === row.id ? c.receipt.amountUgx ?? 0 : 0), 0);
  const access = row.status === "approved" && row.purpose !== "topup" ? await tx.accessCode.findFirst({
    where: { accountId: row.accountId, revokedAt: null, paymentSubmissionId: row.id },
    orderBy: { endsAt: "desc" }, select: { endsAt: true },
  }) : null;
  const expired = hostedExpired(row, at);
  const decisionActor = row.method === "flw" ? "provider" : row.decidedBy === "member" ? "member"
    : row.decidedBy === "system" || row.decidedBy?.startsWith("system:") ? "system" : row.decidedBy ? "admin" : null;
  return { id: row.id, reference: formatPaymentReference(row.reference), status: expired ? "cancelled" : row.status, purpose: row.purpose, method: row.method ?? row.claimedNetwork,
    planId: row.planId, planName: row.planName, priceUgx: row.priceUgx, durationDays: row.durationDays ?? 0, walletUgx: row.walletUgx, referralDays: row.referralDays,
    reportedUgx: claims.reduce((sum, c) => sum + (c.withdrawn ? 0 : c.amountUgx), 0), verifiedUgx,
    ...fundingAmounts(row.priceUgx, row.walletUgx, verifiedUgx), endsAt: access?.endsAt.toISOString() ?? null,
    submittedAt: row.submittedAt.toISOString(), receivingNumber: row.receivingNumber, decisionActor,
    reservationUntil: row.reservationActive ? row.reservationUntil?.toISOString() ?? null : null,
    reason: row.method !== "flw" && (["rejected", "correction"].includes(row.status) || row.status === "cancelled" && decisionActor === "admin")
      ? row.rejectText : null,
    canReconfirmWithClosedSales: claims.some(c => !c.withdrawn && c.receipt.verifiedAt && !c.receipt.disputed
      && c.receipt.intendedSubmissionId === row.id && !c.receipt.allocatedSubmissionId),
    ...(row.checkoutProvider === "shulekeeper" ? { checkoutProvider: "shulekeeper" as const } : {}),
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

async function approveProviderPayment(tx: Tx, row: PaymentSubmission, account: MemberAccount | null, at: Date,
  payment: { provider: "flw" | "skp"; transactionId: string; paidAt: Date }) {
  if (!account?.phone || account.blockedAt || account.erasedAt || row.purpose !== "plan" || !row.durationDays) return false;
  const { provider, transactionId, paidAt } = payment;
  const actor = provider === "skp" ? "shulekeeper" : "flutterwave";
  // The receipt key column's collation folds case, so hash opaque ShuleKeeper IDs before claiming the slot.
  const transactionKey = provider === "skp" ? createHash("sha256").update(transactionId).digest("hex").slice(0, 40) : transactionId;
  const key = { provider, transactionKey };
  if (await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: key } })) return false;
  const receiptId = randomUUID();
  await tx.paymentReceipt.create({ data: { ...key, id: receiptId, transactionId, verifiedAt: at, verifiedBy: actor,
    amountUgx: row.priceUgx, receivedAt: paidAt, intendedSubmissionId: row.id, allocatedSubmissionId: row.id, allocatedAt: at } });
  await tx.paymentReceiptClaim.create({ data: { id: randomUUID(), submissionId: row.id, receiptId, amountUgx: row.priceUgx, paidAt, createdAt: at } });
  await createAccessPeriod(tx, account, { source: "payment", paymentSubmissionId: row.id, planId: row.planId,
    planName: row.planName, priceUgx: row.priceUgx, durationDays: row.durationDays, termsVersion: row.termsVersion }, actor, at, { appendAfterCurrent: true });
  await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: "approved", decidedAt: at, decidedBy: actor,
    network: "flw", transactionRef: transactionId, amountReceivedUgx: row.priceUgx, rejectReason: null, rejectText: null,
    ...(provider === "skp" ? { providerTransactionId: transactionId } : {}),
    checkoutUrl: null, checkoutUrlExpiresAt: null, checkoutLease: null, checkoutLeaseUntil: null, revision: { increment: 1 } } });
  await paymentEvent(tx, row.id, "approved", actor, at, undefined, receiptId, { receivedUgx: row.priceUgx });
  return true;
}

export function createCheckout({ database, config, flutterwave, shulekeeper, now = Date.now }: {
  database: DatabaseRuntime; config: Pick<AnalyticsConfig, "key"> & Partial<Pick<AnalyticsConfig, "production">>;
  flutterwave?: FlutterwaveCheckout; shulekeeper?: ShulekeeperCheckout; now?: () => number;
}) {
  const shulekeeperReady = shulekeeper?.checkoutReady ?? false;
  const registeredUnavailable = shulekeeperReady ? shulekeeperUnavailable : flutterwaveUnavailable;
  const run = <T>(fn: (tx: Tx, at: Date) => Promise<T>) => accessCodeTransaction(database, tx => fn(tx, new Date(now())));
  const effectiveSettings = (settings: SubscriptionSettings, paidAccessOverride: boolean) =>
    effectiveSubscriptionSettings(settingsServiceFor(database).withConfiguredSupport(settings), paidAccessOverride);
  const checkoutSettings = async (tx: Tx, at: Date, paidAccessOverride: boolean) =>
    effectiveSettings(await lockSettings(tx, "checkout", at), paidAccessOverride);
  const flutterwaveSettings = async (tx: Tx, at: Date, paidAccessOverride: boolean) => {
    const { settings, businessReceiptEmail } = await lockCheckoutSettings(tx, "checkout", at);
    return { settings: effectiveSettings(settings, paidAccessOverride), receiptEmail: businessReceiptEmail };
  };
  const newCheckoutOpen = (settings: SubscriptionSettings, purpose: string) => purpose === "referral"
    ? settings.paywallMode === "on" : subscriptionCheckoutPublished(settings, config.production === true);
  const hostedOpen = (settings: Parameters<typeof flutterwaveCheckoutPublished>[0], phone?: string | null) =>
    !!flutterwave?.checkoutReady && (phone === undefined || !!validUgandanMobilePhone(phone)) &&
    flutterwaveCheckoutPublished(settings, config.production === true && flutterwave.mode !== "sandbox");
  const shulekeeperOpen = (settings: SubscriptionSettings | null | undefined, phone?: string | null) =>
    shulekeeperReady && (phone === undefined || !!validUgandanMobilePhone(phone)) && flutterwaveCheckoutPublished(settings, false);
  async function quote(tx: Tx, selection: CheckoutSelection, settings: SubscriptionSettings, account: Pick<MemberAccount, "id" | "phone">,
    receiptEmailConfigured = false): Promise<Result<CheckoutQuote>> {
    const shulekeeperQuote = selection.method === "flw" && shulekeeperReady;
    if (selection.method === "flw" && !(shulekeeperQuote ? shulekeeperOpen(settings, account.phone)
      : receiptEmailConfigured && hostedOpen(settings, account.phone))) return registeredUnavailable();
    if (selection.method !== "flw" && !newCheckoutOpen(settings, selection.purpose)) return fail("Subscriptions are not open yet.");
    const accountId = account.id;
    const balances = await checkoutBalances(tx, accountId);
    const plan = selection.purpose === "plan" && selection.planId ? await tx.subscriptionPlan.findUnique({ where: { id: selection.planId } }) : null;
    if (selection.purpose === "plan" && (!plan?.active || selection.topUpUgx !== 0)
      || selection.purpose === "referral" && (selection.planId !== null || selection.method !== "referral" || selection.walletUgx !== 0 || selection.referralDays < 1)
      || selection.purpose === "topup" && (!validTopUp(selection.topUpUgx) || selection.planId !== null || selection.walletUgx !== 0 || selection.referralDays !== 0)
      || selection.purpose !== "plan" && selection.purpose !== "referral" && selection.method === "referral") return fail("Check the package and payment method.");
    const priceUgx = plan?.priceUgx ?? (selection.purpose === "topup" ? selection.topUpUgx : 0);
    if (selection.method === "flw" && (selection.purpose !== "plan" || selection.walletUgx !== 0 || selection.referralDays !== 0 || priceUgx < 1))
      return registeredUnavailable();
    if (selection.walletUgx > priceUgx || selection.walletUgx > balances.availableWalletUgx || selection.referralDays > balances.availableReferralDays)
      return fail("Your available balance changed. Check the funding breakdown and confirm again.", "balance-changed");
    const { amountToSend } = fundingAmounts(priceUgx, selection.walletUgx);
    if (selection.method === "wallet" && (selection.purpose !== "plan" || amountToSend !== 0)
      || selection.method === "referral" && selection.purpose !== "referral"
      || ["mtn", "airtel"].includes(selection.method) && amountToSend === 0) return fail("Choose a usable payment method.");
    const provider = selection.method === "mtn" || selection.method === "airtel" ? manualPaymentProvider(settings, selection.method) : null;
    if (provider?.reason) return fail(provider.reason, "provider-unavailable");
    const value = { ...selection, ...balances, priceUgx, durationDays: plan?.durationDays ?? 0,
      planName: plan?.name ?? (selection.purpose === "referral" ? "Referral days" : "Account credit"), amountToSend,
      recipient: provider?.number ?? null, recipientName: provider?.name ?? null };
    const quoteContents = shulekeeperQuote ? [accountId, value, "shulekeeper"] : [accountId, value];
    return { ok: true, value: { ...value, quoteKey: config.key("checkout-quote", JSON.stringify(quoteContents)) } };
  }

  async function reserveImage(tx: Tx, image: Buffer | null, at: Date) {
    if (!image) return true;
    const key = config.key("member-upload-site", "all"), start = new Date(Math.floor(+at / memberRateRules.dayMs) * memberRateRules.dayMs);
    const end = new Date(+start + memberRateRules.dayMs);
    await tx.$executeRaw`INSERT INTO RateLimitBucket (\`key\`, count, bytes, windowStartedAt, lockedUntil) VALUES (${key}, 0, 0, ${start}, ${end})
        ON DUPLICATE KEY UPDATE bytes = IF(windowStartedAt = ${start}, bytes, 0), count = IF(windowStartedAt = ${start}, count, 0), windowStartedAt = ${start}, lockedUntil = ${end}`;
    const reserved = await tx.rateLimitBucket.updateMany({ where: { key, bytes: { lte: 100_000_000 - image.length } }, data: { bytes: { increment: image.length }, count: { increment: 1 } } });
    return reserved.count === 1;
  }

  async function attach(tx: Tx, row: PaymentSubmission, input: ReceiptInput, image: Buffer | null, at: Date): Promise<Result<{ id: string; duplicate: boolean }>> {
    const messageSource = paymentMessageSource(input.original.extracted);
    const screenshotOcr = input.original.extracted.screenshotOcr;
    const screenshotText = image && typeof input.original.extracted.screenshotText === "string" ? input.original.extracted.screenshotText : "";
    const sourceIssue = paymentEvidenceSourceIssue({ messageSource, screenshotText, screenshotOcr, hasImage: !!image });
    if (sourceIssue) return fail(sourceIssue, "evidence-source");
    if (!image && !input.original.text.trim()) return fail("Add a transaction message or screenshot for this payment.");
    const transactionId = parseTransactionId(input.transactionId), payerPhone = validMobilePhone(input.payerPhone), paidAt = new Date(input.paidAt);
    if (!transactionId || !payerPhone || +paidAt > +at + 300_000 || !["mtn", "airtel"].includes(row.method ?? "")) return fail("Check the transaction details.");
    const provider = row.method!, key = transactionKey(transactionId);
    const settings = await lockSettings(tx, "checkout", at);
    const numbers = { mtn: settings.mtnNumber, airtel: settings.airtelNumber, [provider]: row.receivingNumber ?? (provider === "mtn" ? settings.mtnNumber : settings.airtelNumber) };
    const warnings = checkoutEvidenceWarnings({ text: input.original.text, screenshotText, screenshotOcr, messageSource, hasImage: !!image, transactionId, amountUgx: String(input.amountUgx) }, provider as "mtn" | "airtel", numbers);
    if (warnings.length && !input.warningsAccepted) return fail("Review the payment details and choose Confirm before submitting.", "evidence-warning");
    const fingerprint = createHash("sha256").update(JSON.stringify([provider, transactionId, input.amountUgx, payerPhone, input.paidAt, input.original.text, screenshotText, messageSource,
      ...(screenshotOcr === undefined ? [] : [screenshotOcr]),
      image ? createHash("sha256").update(image).digest("hex") : null, warnings])).digest("hex");
    const original = { ...input.original, extracted: { ...input.original.extracted, messageSource, validationVersion: 1, selectedProvider: provider,
      validationWarnings: JSON.stringify(warnings), validationFingerprint: fingerprint, validationAcknowledgedAt: warnings.length ? at.toISOString() : null } };
    let receipt = await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: { provider, transactionKey: key } } });
    if (!receipt) {
      // Legacy approvals made after migration also block reuse in this workflow.
      const historical = await tx.paymentSubmission.findUnique({ where: { approvedTxnKey: `${provider}:${key}` } });
      receipt = await tx.paymentReceipt.create({ data: { id: randomUUID(), provider, transactionKey: key, transactionId,
        ...(historical ? { verifiedAt: historical.decidedAt, verifiedBy: historical.decidedBy ?? "historical", amountUgx: historical.amountReceivedUgx,
          recipient: "historical", receivedAt: historical.submittedAt, allocatedSubmissionId: historical.id, allocatedAt: historical.decidedAt, intendedSubmissionId: historical.id } : {}) } });
    }
    const existing = await tx.paymentReceiptClaim.findUnique({ where: { submissionId_receiptId: { submissionId: row.id, receiptId: receipt.id } } });
    if (existing) {
      // A lost response/repeated attach must not create another revision, audit entry or review alert.
      const corrections = Array.isArray(existing.corrections) ? existing.corrections : [];
      const latest = corrections.length ? corrections[corrections.length - 1] : null;
      const evidence = latest && typeof latest === "object" && "evidence" in latest ? latest.evidence : existing.original;
      const extracted = evidence && typeof evidence === "object" && "extracted" in evidence ? evidence.extracted : null;
      if (!existing.withdrawn && row.status !== "correction" && extracted && typeof extracted === "object"
        && "validationFingerprint" in extracted && extracted.validationFingerprint === fingerprint) return { ok: true, value: { id: row.id, duplicate: true } };
      if (!await reserveImage(tx, image, at)) return fail("Screenshot storage is busy. Keep your draft and try later.");
      if (!receipt.verifiedAt && !receipt.allocatedSubmissionId) {
        const corrections = Array.isArray(existing.corrections) ? existing.corrections : existing.corrections ? [existing.corrections] : [];
        await tx.paymentReceiptClaim.update({ where: { id: existing.id }, data: { amountUgx: input.amountUgx, payerPhone, paidAt, withdrawn: false,
          corrections: [...corrections, { transactionId, amountUgx: input.amountUgx, payerPhone, paidAt: input.paidAt, evidence: original }],
          ...(!existing.image && image ? { image: new Uint8Array(image), imageSha256: createHash("sha256").update(image).digest("hex") } : {}) } });
        if (existing.image && image) {
          const imageSha256 = createHash("sha256").update(image).digest("hex");
          if (imageSha256 !== existing.imageSha256 && !await tx.paymentReceiptEvidence.findUnique({ where: { claimId_imageSha256: { claimId: existing.id, imageSha256 } } }))
            await tx.paymentReceiptEvidence.create({ data: { id: randomUUID(), claimId: existing.id, image: new Uint8Array(image), imageSha256, createdAt: at } });
        }
        await tx.paymentSubmission.update({ where: { id: row.id }, data: { revision: { increment: 1 }, ...(row.status === "disputed" ? {} : { status: "pending" }) } });
        await paymentEvent(tx, row.id, "receipt_corrected", "member", at, undefined, receipt.id);
      }
      return { ok: true, value: { id: row.id, duplicate: true } };
    }
    const others = await tx.paymentReceiptClaim.findMany({ where: { receiptId: receipt.id }, select: { submissionId: true, submission: { select: { accountId: true } } } });
    const sameAccount = others.find(c => c.submission.accountId === row.accountId);
    if (sameAccount) return { ok: true, value: { id: sameAccount.submissionId, duplicate: true } };
    const collision = others.some(c => c.submission.accountId !== row.accountId)
      || !!receipt.allocatedSubmissionId && receipt.allocatedSubmissionId !== row.id;
    const correction = { transactionId, amountUgx: input.amountUgx, payerPhone, paidAt: input.paidAt };
    if (!await reserveImage(tx, image, at)) return fail("Screenshot storage is busy. Keep your draft and try later, or submit manual details.");
    await tx.paymentReceiptClaim.create({ data: { id: randomUUID(), submissionId: row.id, receiptId: receipt.id, amountUgx: input.amountUgx,
      payerPhone, paidAt, original, corrections: correction, createdAt: at,
      ...(image ? { image: new Uint8Array(image), imageSha256: createHash("sha256").update(image).digest("hex") } : {}) } });
    if (collision) {
      await tx.paymentReceipt.update({ where: { id: receipt.id }, data: { disputed: true } });
      await tx.paymentSubmission.updateMany({ where: { id: { in: [row.id, ...others.map(c => c.submissionId)] }, status: { in: [...checkoutOpenStatuses] } },
        data: { status: "disputed", revision: { increment: 1 } } });
      await paymentEvent(tx, row.id, "competing_claim", "member", at, undefined, receipt.id);
    } else {
      await tx.paymentReceipt.update({ where: { id: receipt.id }, data: { intendedSubmissionId: row.id } });
      await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: "pending", revision: { increment: 1 } } });
    }
    await paymentEvent(tx, row.id, "receipt_attached", "member", at, undefined, receipt.id, { correctedFields: Object.keys(correction) });
    return { ok: true, value: { id: row.id, duplicate: collision } };
  }

  async function reconcileFlutterwave(reference: string, transactionId?: string): Promise<{ requestId: string; status: string } | null> {
    if (!flutterwave || !flutterwaveReference.safeParse(reference).success) return null;
    const candidate = await database.query(tx => tx.paymentSubmission.findUnique({ where: { id: reference } }));
    if (!candidate || candidate.method !== "flw" || candidate.workflowVersion !== 2 || candidate.checkoutProvider === "shulekeeper") return null;
    const current = { requestId: candidate.id, status: hostedExpired(candidate, new Date(now())) ? "cancelled" : candidate.status };
    if (candidate.status === "approved" || candidate.status === "reversed") return current;
    const verified = await flutterwave.client.verify(reference, transactionId);
    if (!verified || !flutterwaveTransactionId.safeParse(verified.id).success || verified.reference !== candidate.id || transactionId && verified.id !== transactionId || verified.currency !== "UGX"
      || verified.amountUgx !== candidate.priceUgx) return current;
    const verifiedStatus = verified.status.toLowerCase();
    const failureStatus = verifiedStatus === "failed" ? "rejected" : ["cancelled", "canceled"].includes(verifiedStatus) ? "cancelled" : null;
    if (verifiedStatus !== "successful" && !failureStatus) return current;
    return run(async (tx, at) => {
      const account = await lockMemberAccount(tx, candidate.accountId);
      const providerActor = "flutterwave";
      await lockSettings(tx, providerActor, at);
      const row = await tx.paymentSubmission.findUnique({ where: { id: candidate.id } });
      if (!row || row.method !== "flw" || row.accountId !== candidate.accountId || row.priceUgx !== verified.amountUgx
        || row.checkoutProvider === "shulekeeper") return null;
      const result = { requestId: row.id, status: row.status };
      if (row.status === "approved" || row.status === "reversed") return result;
      if (failureStatus) {
        if (row.status !== failureStatus) {
          const retryFromStart = !row.checkoutUrl || validFlutterwaveAuthorizationUrl(row.checkoutUrl, flutterwave.mode);
          await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: failureStatus, decidedAt: at, decidedBy: providerActor,
            rejectReason: failureStatus === "rejected" ? "other" : null,
            rejectText: failureStatus === "rejected" ? "Flutterwave reported that the payment failed." : "Flutterwave reported that the payment was cancelled.",
            ...(retryFromStart ? { checkoutUrl: null, checkoutUrlExpiresAt: null, checkoutLease: null, checkoutLeaseUntil: null } : {}),
            revision: { increment: 1 } } });
          await paymentEvent(tx, row.id, "provider_payment_closed", providerActor, at, failureStatus);
        }
        return { ...result, status: failureStatus };
      }
      const approved = await approveProviderPayment(tx, row, account, at, { provider: "flw", transactionId: verified.id, paidAt: verified.paidAt ?? at });
      return approved ? { ...result, status: "approved" } : result;
    });
  }

  async function reconcileShulekeeper(payment: ShulekeeperPayment): Promise<{ requestId: string; status: string } | null> {
    const phone = validUgandanMobilePhone(payment.phone);
    if (!phone || payment.currency !== "UGX" || !shulekeeperReference.safeParse(payment.reference).success
      || !shulekeeperTransactionId.safeParse(payment.id).success || !Number.isFinite(+payment.paidAt)) return null;
    const candidate = await database.query(tx => tx.paymentSubmission.findUnique({ where: { id: payment.reference }, select: { accountId: true, checkoutProvider: true } }));
    if (candidate?.checkoutProvider !== "shulekeeper") return null;
    return run(async (tx, at) => {
      const account = await lockMemberAccount(tx, candidate.accountId);
      await lockSettings(tx, "shulekeeper", at);
      const row = await tx.paymentSubmission.findUnique({ where: { id: payment.reference } });
      if (!row || row.accountId !== candidate.accountId || row.checkoutProvider !== "shulekeeper" || row.priceUgx !== payment.amountUgx
        || row.providerTransactionId && row.providerTransactionId !== payment.id || row.payerPhone && row.payerPhone !== phone) return null;
      const result = { requestId: row.id, status: row.status };
      if (row.status === "approved" || row.status === "reversed") return row.transactionRef === payment.id ? result : null;
      if (row.status !== hostedPending || row.payerPhone !== phone) return null;
      const bound = await tx.paymentSubmission.findFirst({ where: { checkoutProvider: "shulekeeper", providerTransactionId: payment.id }, select: { id: true } });
      if (bound && bound.id !== row.id) return null;
      const approved = await approveProviderPayment(tx, row, account, at, { provider: "skp", transactionId: payment.id, paidAt: payment.paidAt });
      return approved ? { ...result, status: "approved" } : null;
    });
  }

  return Object.freeze({
    flutterwaveMode: flutterwave?.mode ?? null,
    flutterwaveReady: !shulekeeperReady && (flutterwave?.checkoutReady ?? false),
    flutterwaveHostedOrigin: flutterwave?.hostedOrigin ?? null,
    shulekeeperReady,
    reconcileFlutterwave,
    reconcileShulekeeper,
    canStartShulekeeper: shulekeeperOpen,
    async canStartFlutterwave(settings: SubscriptionSettings | null | undefined, phone?: string | null): Promise<boolean> {
      return !shulekeeperReady && hostedOpen(settings, phone)
        && !!validBusinessReceiptEmail(await settingsServiceFor(database).readBusinessReceiptEmail().catch(() => null));
    },
    async startFlutterwave(member: MemberIdentity, input: FlutterwaveStart): Promise<Result<{ checkoutUrl: string; request: CheckoutRequest }>> {
      if (shulekeeperReady || !flutterwave?.checkoutReady || !input.origin) return fail("Flutterwave checkout is unavailable.", "provider-unavailable");
      const parsed = checkoutSelectionSchema.safeParse(input.selection);
      const requestKey = flutterwaveReference.safeParse(input.requestKey);
      const network = flutterwaveNetwork.safeParse(input.network);
      if (!network.success) return fail("Choose the Mobile Money network for your registered number.");
      if (!parsed.success || parsed.data.method !== "flw" || !requestKey.success || !input.confirmed) return fail("Check the package and terms.");
      const selection = parsed.data, origin = input.origin;
      const ready = await run(async (tx, at): Promise<Result<FlutterwavePreparation>> => {
        const account = await currentMember(tx, member, at);
        if (!account?.phone) return fail(authCopy.loginAgain);
        if (!await takeMemberLimit(tx, config, { purpose: "flutterwave-start", value: account.id, maximum: 6, windowMs: 60_000 }, at))
          return fail("Too many Flutterwave attempts. Try again in a minute.");
        const { settings, receiptEmail } = await flutterwaveSettings(tx, at, account.paidAccessOverride);
        if (!hostedOpen(settings, account.phone)) return flutterwaveUnavailable();
        const previous = await tx.paymentSubmission.findUnique({ where: { requestKey: requestKey.data } });
        if (previous) {
          if (previous.accountId !== account.id) return fail("Request unavailable.");
          if (previous.checkoutProvider === "shulekeeper" || previous.method !== selection.method || previous.purpose !== selection.purpose || previous.planId !== selection.planId
            || selection.walletUgx !== 0 || selection.referralDays !== 0 || selection.topUpUgx !== 0) return requestKeyConflict();
          const started = await tx.paymentEvent.findFirst({ where: { submissionId: previous.id, action: "provider_checkout_started" }, select: { details: true } });
          const details = started?.details;
          if (details && typeof details === "object" && "network" in details && details.network !== network.data) return requestKeyConflict();
          if (hostedLink(previous, at, flutterwave.mode)) return { ok: true, value: { row: previous, lease: null } };
          return previous.checkoutLeaseUntil && previous.checkoutLeaseUntil > at
            ? fail("Flutterwave is preparing this checkout. Check its status before trying again.", "provider-pending")
            : fail("This checkout is closed. Check payment status or start a new purchase.", "provider-closed");
        }
        if (!receiptEmail) return flutterwaveUnavailable();
        await expire(tx, account.id, at);
        const quoted = await quote(tx, selection, settings, account, true);
        if (!quoted.ok) return quoted;
        const q = quoted.value;
        if (q.quoteKey !== input.quoteKey) return fail("The payable amount or balances changed. Review the updated breakdown and confirm again.", "quote-changed");
        const lease = randomUUID();
        const row = await tx.paymentSubmission.create({ data: { id: randomUUID(), requestKey: requestKey.data, reference: newReference().slice(2),
          source: "checkout", workflowVersion: 2, accountId: account.id, purpose: "plan", planId: q.planId,
          planName: q.planName, priceUgx: q.priceUgx, durationDays: q.durationDays, method: "flw", claimedNetwork: "flw", claimedAmountUgx: q.priceUgx,
          status: hostedPending, submittedAt: at, submittedSessionHash: member.tokenHash, termsVersion: termsNotice.reviewedOn, acceptedAt: at,
          checkoutLease: lease, checkoutLeaseUntil: new Date(+at + hostedSessionMs) } });
        await paymentEvent(tx, row.id, "provider_checkout_started", "member", at, undefined, undefined, { network: network.data });
        return { ok: true, value: { row, phone: account.phone, receiptEmail, lease } };
      });
      if (!ready.ok) return ready;
      const { row, lease } = ready.value;
      let checkoutUrl = hostedLink(row, new Date(now()), flutterwave.mode);
      if (ready.value.lease) {
        try {
          checkoutUrl = await flutterwave.client.create({ reference: row.id, amountUgx: row.priceUgx,
            email: ready.value.receiptEmail, phone: ready.value.phone, network: network.data,
            redirectUrl: flutterwaveReturnUrl(origin, row.id, input.returnTo, config.key) });
        } catch { return fail("Flutterwave could not open checkout. Check its status or try another payment method.", "provider-pending"); }
        if (!validFlutterwaveCheckoutUrl(checkoutUrl, flutterwave.mode)) return fail("Flutterwave checkout is unavailable.", "provider-unavailable");
      }
      if (!checkoutUrl) return fail("This checkout session expired. Choose a package and try again.", "provider-closed");
      const link = checkoutUrl;
      return run(async (tx, at) => {
        const account = await currentMember(tx, member, at);
        if (!account) return fail(authCopy.loginAgain);
        if (lease) await tx.paymentSubmission.updateMany({ where: { id: row.id, checkoutLease: lease, status: hostedPending }, data: {
          checkoutUrl: link, checkoutUrlExpiresAt: new Date(+at + hostedSessionMs), checkoutLease: null, checkoutLeaseUntil: null,
        } });
        if (!hostedOpen(await checkoutSettings(tx, at, account.paidAccessOverride), account.phone)) {
          return flutterwaveUnavailable();
        }
        const saved = await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id } });
        const savedUrl = hostedLink(saved, at, flutterwave.mode);
        return savedUrl ? { ok: true, value: { checkoutUrl: savedUrl, request: await requestView(tx, saved, at, flutterwave.mode) } }
          : fail("This checkout is closed. Check your payment status.", "provider-closed");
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
    async startShulekeeper(member: MemberIdentity, input: RegisteredStart): Promise<Result<{ request: CheckoutRequest }>> {
      if (!shulekeeper?.checkoutReady) return shulekeeperUnavailable();
      const parsed = checkoutSelectionSchema.safeParse(input.selection);
      const requestKey = shulekeeperReference.safeParse(input.requestKey);
      if (!parsed.success || parsed.data.method !== "flw" || !requestKey.success || !input.confirmed) return fail("Check the package and terms.");
      const selection = parsed.data;
      type Preparation = { row: PaymentSubmission; phone: string | null };
      const ready = await run(async (tx, at): Promise<Result<Preparation>> => {
        const account = await currentMember(tx, member, at);
        if (!account?.phone) return fail(authCopy.loginAgain);
        const previous = await tx.paymentSubmission.findUnique({ where: { requestKey: requestKey.data } });
        if (previous) {
          if (previous.accountId !== account.id) return fail("Request unavailable.");
          if (previous.checkoutProvider !== "shulekeeper" || previous.purpose !== selection.purpose || previous.planId !== selection.planId
            || selection.walletUgx !== 0 || selection.referralDays !== 0 || selection.topUpUgx !== 0) return requestKeyConflict();
          return { ok: true, value: { row: previous, phone: null } };
        }
        const phone = validUgandanMobilePhone(account.phone);
        if (!phone) return shulekeeperUnavailable();
        if (!await takeMemberLimit(tx, config, { purpose: "shulekeeper-start", value: account.id, maximum: 6, windowMs: 60_000 }, at))
          return fail("Too many payment attempts. Try again in a minute.");
        const settings = await checkoutSettings(tx, at, account.paidAccessOverride);
        await expire(tx, account.id, at);
        const quoted = await quote(tx, selection, settings, account);
        if (!quoted.ok) return quoted;
        const q = quoted.value;
        if (q.quoteKey !== input.quoteKey) return fail("The payable amount or payment method changed. Review the updated breakdown and confirm again.", "quote-changed");
        const row = await tx.paymentSubmission.create({ data: { id: randomUUID(), requestKey: requestKey.data, reference: newReference().slice(2),
          source: "checkout", workflowVersion: 2, accountId: account.id, purpose: "plan", planId: q.planId, planName: q.planName,
          priceUgx: q.priceUgx, durationDays: q.durationDays, method: "flw", claimedNetwork: "flw", claimedAmountUgx: q.priceUgx,
          checkoutProvider: "shulekeeper", payerPhone: phone, status: hostedPending, submittedAt: at,
          submittedSessionHash: member.tokenHash, termsVersion: termsNotice.reviewedOn, acceptedAt: at } });
        await paymentEvent(tx, row.id, "provider_checkout_started", "member", at, undefined, undefined, { provider: "shulekeeper" });
        return { ok: true, value: { row, phone } };
      });
      if (!ready.ok) return ready;

      const { row, phone } = ready.value;
      let acceptedId: string | null = null;
      if (phone) {
        try {
          const transaction = shulekeeperTransactionId.safeParse(await shulekeeper.client.create({ reference: row.id, amountUgx: row.priceUgx, phone }));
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
            data: { providerTransactionId: acceptedId } });
        }
        const saved = await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id } });
        return { ok: true, value: { request: await requestView(tx, saved, at) } };
      });
    },
    async checkShulekeeper(member: MemberIdentity, id: string): Promise<Result<CheckoutRequest>> {
      if (!shulekeeperReference.safeParse(id).success) return fail("Request unavailable.");
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail("Request unavailable.");
        const row = await tx.paymentSubmission.findFirst({ where: { id, accountId: member.accountId, checkoutProvider: "shulekeeper" } });
        return row ? { ok: true, value: await requestView(tx, row, at) } : fail("Request unavailable.");
      });
    },
    async checkEvidence(member: MemberIdentity, input: unknown) {
      const parsed = checkoutEvidenceSchema.safeParse(input);
      if (!parsed.success || !parseTransactionId(parsed.data.transactionId)) return fail("Enter a valid transaction ID and payment provider.");
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail(authCopy.paymentLoginAgain);
        if (!await takeMemberLimit(tx, config, { purpose: "checkout-evidence", value: member.accountId, maximum: 30, windowMs: 60_000 }, at))
          return fail("Too many payment checks. Wait a minute and try again.");
        const { provider, transactionId, submissionId, requestKey, imageSha256 } = parsed.data;
        const receipt = await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: { provider, transactionKey: transactionKey(transactionId) } },
          select: { id: true, allocatedSubmissionId: true } });
        const own = receipt ? await tx.paymentReceiptClaim.findFirst({ where: { receiptId: receipt.id, submission: { accountId: member.accountId } },
          select: { submissionId: true, submission: { select: { reference: true, requestKey: true } } } }) : null;
        const allocation = !own && receipt?.allocatedSubmissionId ? await tx.paymentSubmission.findFirst({
          where: { id: receipt.allocatedSubmissionId, accountId: member.accountId }, select: { id: true, reference: true } }) : null;
        const ownId = own?.submissionId ?? allocation?.id, reference = own?.submission.reference ?? allocation?.reference;
        const currentId = submissionId ?? (requestKey && own?.submission.requestKey === requestKey ? ownId : null);
        const current = !!ownId && ownId === currentId;
        // Only this member's image history is checked; never disclose another member's evidence or identity.
        const repeated = imageSha256 ? await tx.paymentSubmission.findFirst({ where: { accountId: member.accountId, id: { not: currentId ?? "" }, OR: [
          { imageSha256 }, { receiptClaims: { some: { OR: [{ imageSha256 }, { evidence: { some: { imageSha256 } } }] } } },
        ] }, select: { id: true } }) : null;
        const reuse = current ? "current" as const : ownId ? "own" as const : receipt ? "reported" as const : "available" as const;
        return { ok: true as const, value: { reuse, imageRepeated: !!repeated, ...(reference ? { reference: formatPaymentReference(reference) } : {}) } };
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
      const state = flutterwave?.checkoutReady || shulekeeperReady ? await settingsServiceFor(database).currentCheckout() : null;
      return run(async (tx, at) => {
        const account = await currentMember(tx, member, at);
        if (!account) return null;
        const settings = state ? effectiveSubscriptionSettings(state.settings, account.paidAccessOverride) : null;
        const hostedAvailable = hostedOpen(settings, account.phone);
        const flutterwaveAvailable = !shulekeeperReady && hostedAvailable && state?.businessReceiptEmailConfigured;
        const shulekeeperAvailable = shulekeeperOpen(settings, account.phone);
        await expire(tx, member.accountId, at);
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
        return { ...await checkoutBalances(tx, member.accountId), lastMethod: last?.method ?? last?.network ?? null,
          ...(flutterwaveAvailable ? { flutterwaveAvailable } : {}),
          ...(shulekeeperAvailable ? { shulekeeperAvailable } : {}),
          requests: await Promise.all(rows.map(row => requestView(tx, row, at, hostedAvailable ? flutterwave?.mode : undefined))) };
      });
    },
    async quote(member: MemberIdentity, input: unknown): Promise<Result<CheckoutQuote>> {
      const parsed = checkoutSelectionSchema.safeParse(input); if (!parsed.success) return fail("Check the payment choices.");
      return run(async (tx, at) => {
        const account = await currentMember(tx, member, at);
        if (!account) return fail(authCopy.loginAgain);
        await expire(tx, account.id, at);
        if (parsed.data.method === "flw" && !shulekeeperReady) {
          const { settings, receiptEmail } = await flutterwaveSettings(tx, at, account.paidAccessOverride);
          return quote(tx, parsed.data, settings, account, !!receiptEmail);
        }
        return quote(tx, parsed.data, await checkoutSettings(tx, at, account.paidAccessOverride), account);
      });
    },
    async confirm(member: MemberIdentity, input: unknown, requestKey: string, quoteKey: string, confirmed: boolean, proof?: unknown, image: Buffer | null = null): Promise<Result<CheckoutRequest>> {
      const parsed = checkoutSelectionSchema.safeParse(input), receipt = proof === undefined ? null : receiptInputSchema.safeParse(proof);
      if (!parsed.success || parsed.data.method === "flw" || !confirmed || !/^[a-f0-9-]{36}$/iu.test(requestKey) || receipt && !receipt.success) return fail("Confirm the payment details and terms.");
      const selection = parsed.data;
      const receiptKey = receipt?.success ? transactionKey(receipt.data.transactionId) : null;
      return accessCodeTransaction(database, async (tx, rollback) => {
        const at = new Date(now()), account = await currentMember(tx, member, at);
        if (!account) return rollback(fail(authCopy.loginAgain));
        const previous = await tx.paymentSubmission.findUnique({ where: { requestKey } });
        if (previous) {
          if (previous.accountId !== account.id) return fail("Request unavailable.");
          if (previous.purpose !== selection.purpose || previous.method !== selection.method || previous.planId !== selection.planId
            || previous.claimedTxnKey !== receiptKey || selection.purpose === "topup" && previous.priceUgx !== selection.topUpUgx) return requestKeyConflict();
          return { ok: true, value: await requestView(tx, previous) };
        }
        await expire(tx, account.id, at);
        const quoted = await quote(tx, selection, await checkoutSettings(tx, at, account.paidAccessOverride), account);
        if (!quoted.ok) return quoted;
        const q = quoted.value;
        if (q.quoteKey !== quoteKey) return fail("The payable amount or balances changed. Review the updated breakdown and confirm again.", "quote-changed");
        if (q.amountToSend > 0 && !receipt?.success) return fail("Add transaction details for review.");
        // A new submission cannot use a transaction already linked to another request from this member.
        if (receiptKey) {
          const prior = await tx.paymentReceiptClaim.findFirst({ where: { receipt: { provider: q.method, transactionKey: receiptKey }, submission: { accountId: account.id } },
            select: { id: true } });
          if (prior) return fail(duplicateReceiptMessage, "duplicate-receipt");
        }
        const row = await tx.paymentSubmission.create({ data: { id: randomUUID(), requestKey, reference: newReference().slice(2), source: "checkout", workflowVersion: 2,
          accountId: account.id, purpose: q.purpose, planId: q.purpose === "plan" ? q.planId : null, planName: q.planName,
          priceUgx: q.priceUgx, durationDays: q.purpose === "topup" ? null : q.durationDays, method: q.method, receivingNumber: q.recipient,
          walletUgx: q.walletUgx, referralDays: q.referralDays, claimedNetwork: q.method, claimedAmountUgx: q.priceUgx,
          payerPhone: receipt?.success ? validMobilePhone(receipt.data.payerPhone) : null,
          claimedTxnRef: receipt?.success ? parseTransactionId(receipt.data.transactionId) : null,
          claimedTxnKey: receiptKey,
          status: "pending", submittedAt: at, submittedSessionHash: member.tokenHash, termsVersion: termsNotice.reviewedOn, acceptedAt: at,
          reservationActive: true, reservationUntil: new Date(+at + checkoutRules.reservationMs) } });
        await paymentEvent(tx, row.id, "submitted", "member", at, undefined, undefined, { walletUgx: q.walletUgx, referralDays: q.referralDays });
        if (q.amountToSend > 0 && receipt?.success) {
          const result = await attach(tx, row, receipt.data, image, at);
          if (!result.ok) return rollback(result);
        } else {
          const result = await allocateCheckout(tx, row, at, "member");
          if (!result.ok) return rollback(result);
        }
        return { ok: true, value: await requestView(tx, await tx.paymentSubmission.findUniqueOrThrow({ where: { id: row.id } })) };
      });
    },
    async attach(member: MemberIdentity, id: string, proof: unknown, image: Buffer | null = null): Promise<Result<CheckoutRequest>> {
      const parsed = receiptInputSchema.safeParse(proof); if (!parsed.success) return fail("Check the transaction details.");
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail(authCopy.loginAgain);
        await lockSettings(tx, "checkout", at);
        await expire(tx, member.accountId, at);
        const row = await tx.paymentSubmission.findUnique({ where: { id } });
        if (!row || row.accountId !== member.accountId || row.workflowVersion !== 2 || row.method === "flw" || !open(row.status)) return fail("This request is closed.");
        if (!row.reservationActive) return fail("Review your funding and confirm again before attaching payment.", "reconfirm");
        const result = await attach(tx, row, parsed.data, image, at);
        if (!result.ok) return result;
        return { ok: true, value: await requestView(tx, await tx.paymentSubmission.findUniqueOrThrow({ where: { id: result.value.id } })) };
      });
    },
    async reconfirm(member: MemberIdentity, id: string, walletUgx: number, referralDays: number, amountToSend: number, confirmed: boolean): Promise<Result<CheckoutRequest>> {
      if (!confirmed || ![walletUgx, referralDays, amountToSend].every(v => Number.isSafeInteger(v) && v >= 0)) return fail("Confirm your funding choices.");
      return run(async (tx, at) => {
        const account = await currentMember(tx, member, at);
        if (!account) return fail(authCopy.loginAgain);
        const settings = await checkoutSettings(tx, at, account.paidAccessOverride);
        await expire(tx, member.accountId, at);
        const row = await tx.paymentSubmission.findUnique({ where: { id } });
        if (!row || row.workflowVersion !== 2 || row.accountId !== member.accountId || row.method === "flw" || ![...checkoutOpenStatuses, "rejected", "cancelled", "superseded"].includes(row.status) || row.reservationActive) return fail("This request cannot be reconfirmed.");
        if (!open(row.status) && !newCheckoutOpen(settings, row.purpose) && !await tx.paymentReceiptClaim.findFirst({
          where: { submissionId: row.id, withdrawn: false, receipt: { verifiedAt: { not: null }, disputed: false,
            intendedSubmissionId: row.id, allocatedSubmissionId: null } },
          select: { id: true },
        })) return fail("Subscriptions are not open yet.");
        const balances = await checkoutBalances(tx, member.accountId);
        if (walletUgx > balances.availableWalletUgx || walletUgx > row.priceUgx || referralDays > Math.min(365, balances.availableReferralDays)
          || row.priceUgx - walletUgx !== amountToSend || row.purpose === "referral" && (walletUgx !== 0 || referralDays < 1)
          || row.method === "wallet" && walletUgx !== row.priceUgx) return fail("The payable amount changed. Review and confirm again.", "quote-changed");
        const updated = await tx.paymentSubmission.update({ where: { id }, data: { walletUgx, referralDays, reservationActive: true,
          reservationUntil: new Date(+at + checkoutRules.reservationMs), status: row.status === "disputed" ? "disputed" : "pending", revision: { increment: 1 } } });
        await paymentEvent(tx, id, "reconfirmed", "member", at, undefined, undefined, { walletUgx, referralDays, amountToSend });
        return { ok: true, value: await requestView(tx, updated) };
      });
    },
    async cancel(member: MemberIdentity, id: string): Promise<Result<CheckoutRequest>> {
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail(authCopy.loginAgain);
        await lockSettings(tx, "checkout", at);
        const row = await tx.paymentSubmission.findUnique({ where: { id } });
        if (!row || row.accountId !== member.accountId || row.workflowVersion !== 2 || row.method === "flw") return fail("Request unavailable.");
        if (row.status === "cancelled") return { ok: true, value: await requestView(tx, row) };
        if (!open(row.status)) return fail("This request is closed.");
        const updated = await tx.paymentSubmission.update({ where: { id }, data: { status: "cancelled", reservationActive: false, decidedAt: at, decidedBy: "member", revision: { increment: 1 } } });
        await paymentEvent(tx, id, "cancelled", "member", at);
        return { ok: true, value: await requestView(tx, updated) };
      });
    },
    async withdraw(member: MemberIdentity, id: string, claimId: string): Promise<Result<CheckoutRequest>> {
      return run(async (tx, at) => {
        if (!await currentMember(tx, member, at)) return fail(authCopy.loginAgain);
        await lockSettings(tx, "checkout", at);
        const row = await tx.paymentSubmission.findUnique({ where: { id } });
        const claim = await tx.paymentReceiptClaim.findFirst({ where: { id: claimId, submissionId: id }, include: { receipt: true } });
        if (!row || row.accountId !== member.accountId || row.method === "flw" || !open(row.status) || !claim || claim.receipt.verifiedAt || claim.receipt.allocatedSubmissionId)
          return fail("Only unverified evidence can be withdrawn. Verified money stays for reconciliation.");
        if (claim.withdrawn) return { ok: true, value: await requestView(tx, row, at) };
        await tx.paymentReceiptClaim.update({ where: { id: claimId }, data: { withdrawn: true } });
        const updated = await tx.paymentSubmission.update({ where: { id }, data: { revision: { increment: 1 } } });
        await paymentEvent(tx, id, "evidence_withdrawn", "member", at, undefined, claim.receiptId);
        return { ok: true, value: await requestView(tx, updated, at) };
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
  const reserved = await tx.paymentSubmission.aggregate({ where: { accountId: row.accountId, reservationActive: true }, _sum: { walletUgx: true, referralDays: true } });
  const days = await tx.referralCredit.aggregate({ where: { accountId: row.accountId }, _sum: { days: true } });
  if (account.creditUgx < (reserved._sum.walletUgx ?? 0) || (days._sum.days ?? 0) < (reserved._sum.referralDays ?? 0)) {
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false, status: "reconfirm", revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, "funding_changed", actor, at);
    return fail("Available funding changed. The customer must check and confirm the new payable amount.", "reconfirm");
  }
  const claims = await tx.paymentReceiptClaim.findMany({ where: { submissionId: row.id, withdrawn: false }, select: { receipt: true, original: true, corrections: true } });
  if (claims.some(claim => !receiptEvidenceValidation(claim.original, claim.corrections).reviewed))
    return fail("Review the evidence discrepancies and record the admin's findings before approval.", "evidence-review");
  if (claims.some(c => c.receipt.disputed)) return fail("Resolve ownership before approval.");
  const receipts = claims.map(c => c.receipt).filter(r => r.verifiedAt && r.intendedSubmissionId === row.id);
  if (claims.some(c => !c.receipt.verifiedAt)) return fail("Verify each attached receipt or request correction of unverified evidence before approval.");
  if (receipts.some(r => r.allocatedSubmissionId && r.allocatedSubmissionId !== row.id)) return fail("A receipt is already allocated. Mark the ownership dispute.");
  const received = receipts.reduce((sum, r) => sum + (r.amountUgx ?? 0), 0);
  const amounts = fundingAmounts(row.priceUgx, row.walletUgx, received);
  const added = row.purpose === "topup" ? received : amounts.excessUgx;
  if (added > checkoutRules.maximumUgx || account.creditUgx - row.walletUgx + added > checkoutRules.maximumUgx)
    return fail("Verified funds remain unallocated for reconciliation because the resulting wallet would exceed the supported integer balance.");
  if (amounts.remainingUgx > 0) {
    await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: "remaining", revision: { increment: 1 } } });
    await paymentEvent(tx, row.id, "awaiting_remaining", actor, at, undefined, undefined, { remainingUgx: amounts.remainingUgx });
    return fail(`UGX ${amounts.remainingUgx.toLocaleString("en-UG")} remains. Verify another receipt before approval.`, "remaining");
  }
  await lockSettings(tx, actor, at);
  // Release this request's reservation before its ledger debit. Other reservations still constrain spending.
  await tx.paymentSubmission.update({ where: { id: row.id }, data: { reservationActive: false } });
  const grant = row.purpose !== "topup" ? await createAccessPeriod(tx, account, { source: "payment", paymentSubmissionId: row.id, planId: row.planId,
    planName: row.planName, priceUgx: row.priceUgx, durationDays: row.durationDays || row.referralDays,
    extensionDays: row.durationDays ? row.referralDays : 0, termsVersion: row.termsVersion }, actor, at,
    { appendAfterCurrent: true }) : null;
  if (row.walletUgx) await appendWalletEntry(tx, row.accountId, { kind: "purchase", amountUgx: -row.walletUgx, actor: "member", at,
    accessCodeId: grant!.id, requestKey: `checkout:${row.id}` });
  if (row.referralDays) {
    const balances = await checkoutBalances(tx, row.accountId);
    if (balances.availableReferralDays < row.referralDays) throw new Error("Reserved referral balance is unavailable.");
    await tx.referralCredit.create({ data: { id: randomUUID(), accountId: row.accountId, requestKey: `checkout:${row.id}`, days: -row.referralDays, kind: "redeem", createdAt: at } });
  }
  const credit = row.purpose === "topup" ? received : amounts.excessUgx;
  if (row.purpose === "topup") await appendWalletEntry(tx, row.accountId, { kind: "topup", amountUgx: row.priceUgx,
    actor: "admin", at, paymentSubmissionId: row.id, requestKey: `checkout-topup:${row.id}` });
  if (amounts.excessUgx) await appendWalletEntry(tx, row.accountId, { kind: "overpayment", amountUgx: amounts.excessUgx,
    actor: "admin", at, paymentSubmissionId: row.id, requestKey: `checkout-credit:${row.id}` });
  for (const receipt of receipts) await tx.paymentReceipt.update({ where: { id: receipt.id }, data: { allocatedSubmissionId: row.id, allocatedAt: at } });
  await tx.paymentSubmission.update({ where: { id: row.id }, data: { status: "approved", amountReceivedUgx: received, decidedAt: at, decidedBy: actor,
    rejectReason: null, rejectText: null, revision: { increment: 1 } } });
  await paymentEvent(tx, row.id, "approved", actor, at, undefined, undefined, { receivedUgx: received, walletUgx: row.walletUgx, referralDays: row.referralDays, creditUgx: credit });
  const last = await tx.accessCode.findFirst({ where: { accountId: row.accountId, revokedAt: null }, orderBy: { endsAt: "desc" }, select: { endsAt: true } });
  return { ok: true, value: { endsAt: last?.endsAt.toISOString() ?? null } };
}

export type Checkout = ReturnType<typeof createCheckout>;
export { duplicateReceiptMessage };
