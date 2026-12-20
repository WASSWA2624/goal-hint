"use client";

import styled from "styled-components";
import { Button } from "@/components/ui/controls";
import { PaymentScreenshotPreview } from "@/components/members/payment-image-preview";
import { localDateTimeValue } from "@/domain/date-time";
import type { OwnerPayment } from "@/domain/owner-members";
import { paymentDateNotExtracted } from "@/domain/payment-evidence-date";
import { formatInternationalPhone } from "@/domain/phone-countries";
import { formatMoney } from "@/domain/payment-markets";
import { formatPeriodEnd } from "@/domain/subscription-period";
import { ownerPaymentApi } from "@/domain/user-records";
import { media } from "@/styles/theme";
import type { CheckoutReviewDetail } from "./checkout-review";
import { CopyTextButton } from "./copy-text-button";
import { NetworkChip } from "./network-chip";
import { PaymentAccountSummary, PaymentFacts } from "./payment-account-summary";
import { PaymentReviewScroll } from "./payment-balanced-styles";
import { PaymentPayerFacts } from "./payment-payer-tracking";
import { ReviewHead } from "./payment-styles";
import { RecordBody, RecordCard } from "./record-workspace";

type Claim = CheckoutReviewDetail["claims"][number];
const zone = "Africa/Kampala";
const phone = (value: string | null) => value?.startsWith("ending ") ? value : value ? formatInternationalPhone(value) : "";

const Body = styled(RecordBody)`
  h3, p { margin: 0; }
  h3 { font-size: var(--gh-font-section); font-weight: var(--gh-weight-medium); }
  ${media.belowDesktop} { padding-inline: ${({ theme }) => theme.layout.sectionPadding}; }
`;
const Identity = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--gh-spacing-2); min-inline-size: 0;
  > span, > strong { min-inline-size: 0; overflow-wrap: anywhere; }
  > strong { font-weight: var(--gh-weight-medium); }
`;
const Receipt = styled.section`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
  padding-block-start: var(--gh-spacing-3);
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  details > summary { cursor: pointer; }
`;
const Transactions = styled.section`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
`;
const Previews = styled.div`
  display: flex; flex-wrap: wrap; align-items: start; gap: var(--gh-spacing-2);
`;
const Muted = styled.p`color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);`;

function TransactionId({ claim, busy }: { claim: Claim; busy: boolean }) {
  return <Identity><NetworkChip network={claim.receipt.provider} labelled />
    <strong>{claim.receipt.transactionId}</strong>
    <CopyTextButton value={claim.receipt.transactionId} compact disabled={busy} />
  </Identity>;
}

function ReceiptDetails({ claim, detail, paymentId, accountId, showLegacy, busy }: {
  claim: Claim; detail: CheckoutReviewDetail; paymentId: string; accountId?: string | undefined; showLegacy: boolean; busy: boolean;
}) {
  const received = claim.receipt.receivedAt ?? (paymentDateNotExtracted(claim.original) ? null : claim.paidAt);
  const sender = claim.receipt.senderPhone ?? (claim.receipt.verifiedAt ? null : claim.payerPhone);
  const recipient = claim.receipt.recipient ?? detail.receivingNumber;
  const originalText = claim.original && typeof claim.original === "object" && "text" in claim.original
    && typeof claim.original.text === "string" ? claim.original.text : "";
  const extracted = claim.original && typeof claim.original === "object" && "extracted" in claim.original
    && claim.original.extracted && typeof claim.original.extracted === "object" ? claim.original.extracted : null;
  const imageMessage = extracted && "messageSource" in extracted && extracted.messageSource === "image";
  const rawImageText = extracted && "screenshotText" in extracted && typeof extracted.screenshotText === "string" ? extracted.screenshotText : "";
  const images = claim.purgedAt ? [] : [
    ...(claim.imageSha256 && !claim.imageIsLegacy ? [ownerPaymentApi(paymentId, { accountId, screenshot: true, claimId: claim.id })] : []),
    ...(claim.legacyImage && showLegacy ? [ownerPaymentApi(paymentId, { accountId, screenshot: true })] : []),
    ...claim.evidence.map(item => ownerPaymentApi(paymentId, { accountId, screenshot: true, evidenceId: item.id })),
  ];
  return <Receipt aria-label="Receipt">
    <TransactionId claim={claim} busy={busy} />
    {claim.receipt.verifiedAt && <Muted>Receipt verified</Muted>}
      <PaymentFacts>
        <div><dt>Amount deposited</dt><dd>{formatMoney(claim.receipt.amountUgx ?? claim.amountUgx, detail.currency)}</dd></div>
        {recipient && <div><dt>Receiving number</dt><dd>{phone(recipient)}</dd></div>}
        <div><dt>Sender number</dt><dd>{phone(sender) || "Unavailable"}</dd></div>
        {received && <div><dt>Payment date and time</dt><dd>{localDateTimeValue(Date.parse(received), zone).replace("T", " · ")} EAT</dd></div>}
      </PaymentFacts>
    {claim.receipt.senderPhone && claim.payerPhone && claim.receipt.senderPhone !== claim.payerPhone &&
      <Muted role="note">The reported payer, {phone(claim.payerPhone)}, differs from the verified sender.</Muted>}
    {images.length > 0 && <Previews aria-label="Payment screenshots">
      {images.map((image, index) => <PaymentScreenshotPreview key={image} url={image}
        {...(images.length > 1 ? { label: `Preview payment screenshot ${index + 1}` } : {})} />)}
    </Previews>}
    {!claim.validation.reviewed && claim.validation.warnings.length > 0 && <details open>
      <summary>Evidence discrepancies</summary>
      <ul>{claim.validation.warnings.map(warning => <li key={warning.id}>{warning.message}</li>)}</ul>
      {originalText && <details><summary>{imageMessage ? "Image text submitted by member" : "Original payment message"}</summary><Muted>{originalText}</Muted></details>}
      {rawImageText && rawImageText.trim() !== originalText.trim() && <details><summary>Original text extracted from image</summary><Muted>{rawImageText}</Muted></details>}
    </details>}
    {claim.receipt.disputed && <Muted role="note">Receipt ownership disputed. Check the reconciliation record.</Muted>}
  </Receipt>;
}

export function CheckoutReviewView({ payment, detail, loading, error, accountId, isProviderManaged, onReload }: {
  payment: OwnerPayment; detail: CheckoutReviewDetail | null; loading: boolean; error: string;
  accountId?: string | undefined; isProviderManaged: boolean; onReload: () => void;
}) {
  const claims = detail?.claims.filter(claim => !claim.withdrawn) ?? [];
  const legacyImageClaim = claims.find(claim => claim.imageIsLegacy) ?? claims[0];
  const topUp = payment.purpose === "topup";
  const walletCredit = isProviderManaged ? 0 : detail?.excessUgx ?? 0;
  return <RecordCard data-checkout-review data-compact-checkout-review aria-busy={loading || undefined}>
    <PaymentReviewScroll data-payment-review-scroll tabIndex={0} aria-label="Payment details">
      <ReviewHead data-payment-head><PaymentAccountSummary payment={payment} status={detail?.status ?? payment.status} busy={loading} /></ReviewHead>
      <Body>
        {error && <><p role="alert">{error}</p><Button type="button" variant="secondary" onClick={onReload}>Retry payment details</Button></>}
        {isProviderManaged && <Muted>{payment.checkoutProvider === "shulekeeper" ? "ShuleKeeper" : "Flutterwave"} verifies and settles this payment.</Muted>}
        {detail &&
        <Transactions aria-label="Transaction details"><h3>Transaction details</h3>
        <PaymentFacts aria-label="Payment method, funding and days">
          <PaymentPayerFacts payment={payment} />
          {accountId && typeof payment.final?.amount === "number" && <div><dt>Confirmed amount</dt><dd>{formatMoney(payment.final.amount, detail.currency)}</dd></div>}
          {accountId && !payment.final && claims.length > 0 && <div><dt>Verified amount</dt><dd>{formatMoney(detail.verifiedUgx, detail.currency)}</dd></div>}
          {!topUp && payment.planId && <div><dt>Package price</dt><dd>{formatMoney(payment.price, detail.currency)}</dd></div>}
          {isProviderManaged && <div><dt>Cash total</dt><dd>{formatMoney(detail.amountToSend, detail.currency)}</dd></div>}
          {detail.walletUgx > 0 && <div><dt>{detail.status === "approved" ? "Wallet used" : "Wallet contribution"}</dt><dd>{formatMoney(detail.walletUgx, detail.currency)}</dd></div>}
          {topUp ? <div><dt>Wallet credit</dt><dd>Full deposit</dd></div> : walletCredit > 0 && <div>
            <dt>{detail.status === "approved" ? "Wallet credit" : "Wallet credit on approval"}</dt><dd>{formatMoney(walletCredit, detail.currency)}</dd>
          </div>}
          {!!payment.durationDays && <div><dt>Purchased days</dt><dd>{payment.durationDays}</dd></div>}
          {detail.referralDays > 0 && <div><dt>Referral days</dt><dd>{detail.referralDays}</dd></div>}
        </PaymentFacts>
        {claims.map(claim => <ReceiptDetails key={`${claim.id}:${detail.revision}`} claim={claim} detail={detail} paymentId={payment.id} accountId={accountId} showLegacy={claim === legacyImageClaim}
          busy={loading} />)}
        </Transactions>}
        {!!detail?.events?.length && <details><summary>Review history</summary>
          <ol>{detail.events.map(event => <li key={event.id}>
            {event.action.replaceAll("_", " ")} · {event.actor} · <time dateTime={event.createdAt}>{formatPeriodEnd(new Date(event.createdAt))} EAT</time>
            {event.reason && <Muted>{event.reason}</Muted>}
          </li>)}</ol>
        </details>}
      </Body>
    </PaymentReviewScroll>
  </RecordCard>;
}
