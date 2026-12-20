"use client";

import { useId, useState } from "react";
import { Notice } from "@/components/analytics/dashboard/dashboard-styles";
import Link from "@/components/navigation/navigation-link";
import { AlertIcon, CheckIcon, ChevronDownIcon, InfoIcon, ShieldIcon, UserIcon } from "@/components/ui/icons";
import { CriteriaDialogButton } from "@/components/ui/criteria-dialog";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import { ownerPaymentApi } from "@/domain/user-records";
import { formatInternationalPhone } from "@/domain/phone-countries";
import { formatMoney } from "@/domain/payment-markets";
import { type SubscriptionPlanView } from "@/domain/subscription-plans";
import type { OwnerPayment } from "@/domain/owner-members";
import { ActionButton, DangerButton, Hint } from "./admin-form";
import { ManualCodeForm, type CodeAction } from "./code-tools";
import { CopyTextButton } from "./copy-text-button";
import { PaymentScreenshotPreview } from "@/components/members/payment-image-preview";
import { PaymentReversalDialog } from "./payment-reversal-dialog";
import { PaymentActionDialog, PaymentDialogCancel } from "./payment-action-dialog";
import { PaymentAccountSummary, PaymentFacts } from "./payment-account-summary";
import { DrawerNote, TextAction, ZoneLabel } from "./desk-styles";
import { NetworkChip } from "./network-chip";
import { PaymentReviewScroll } from "./payment-balanced-styles";
import { PaymentPayerFacts } from "./payment-payer-tracking";
import { CheckList, CopyRow, PaymentReviewFooter, DecisionPanel, DecisionZone, ExpectedZone, PaymentWarnings,
  ProofZone, ReviewCard, ReviewHead, ReviewZones, ShieldMark,
  ZoneDrawer } from "./payment-styles";

export type PaymentRecovery = Readonly<{ reversed: boolean; recovery: boolean; carried: boolean }>;
const phoneLabel = (phone: string | null) => phone ? formatInternationalPhone(phone) : "Erased account";
export const paymentWarnings = (p: OwnerPayment) => [...new Set(p.checks.filter(check => check.tone === "warning").map(check => check.text))];

export function PaymentReview({ payment: p, plans, action, recovery, onStart, onRecovery, accountId }: {
  payment: OwnerPayment; plans: readonly SubscriptionPlanView[]; action: CodeAction; recovery: PaymentRecovery | undefined;
  onStart: () => void; onRecovery: (value: PaymentRecovery) => void; accountId?: string;
}) {
  const desktop = useDesktopLayout();
  const topUp = p.purpose === "topup", reversed = recovery?.reversed || p.status === "reversed";
  const [dialog, setDialog] = useState<"reverse" | "recovery" | null>(null), recoveryFormId = useId();
  const [shownId, setShownId] = useState(p.id);
  if (shownId !== p.id) {
    setShownId(p.id);
    setDialog(null);
  }
  const canReverse = !accountId && p.status === "approved" && !reversed;
  const canRecover = !accountId && !!recovery?.recovery && !topUp;
  const warnings = paymentWarnings(p);
  const checks = [...new Map(p.checks.filter(check => check.tone !== "warning" && !warnings.includes(check.text)).map(check => [check.text, check])).values()];
  const allClear = !warnings.length && checks.every(check => check.tone === "good");
  const reportedId = p.final?.transactionId || p.transactionId, receivedAmount = p.final?.amount;
  const shownNetwork = p.final?.network || p.network;
  const url = ownerPaymentApi(p.id, { accountId }), screenshot = ownerPaymentApi(p.id, { accountId, screenshot: true });
  const status = reversed ? "reversed" : p.status;
  const warningLabels = new Map(p.checks.filter(check => check.tone === "warning").map(check => [check.text, check.summary ?? check.text]));
  function closeDialog() { action.clearFeedback(); setDialog(null); }
  return <ReviewCard id={p.id} data-payment-review={p.id} data-review-layout="balanced">
    <PaymentReviewScroll data-payment-review-scroll tabIndex={0} aria-label="Payment details">
    <ReviewHead data-payment-head>
      <PaymentAccountSummary payment={p} status={status} busy={action.busy} />
      {!desktop && !accountId &&
        <TextAction as={Link} data-review-link href={`/admin/users?accountId=${encodeURIComponent(p.accountId)}`} prefetch={false}><UserIcon />View user</TextAction>
      }
    </ReviewHead>
    <ReviewZones data-payment-zones>
      <DecisionZone data-payment-zone="decision">
        <DecisionPanel>
          <ZoneLabel as="h3">Transaction details</ZoneLabel>
          <NetworkChip network={shownNetwork} labelled={shownNetwork !== p.payerNetwork} />
          <PaymentFacts>
            <PaymentPayerFacts payment={p} />
            <div><dt>{typeof receivedAmount === "number" ? "Amount deposited" : "Amount reported"}</dt><dd>{formatMoney(receivedAmount ?? p.amount, p.currency)}</dd></div>
            <div><dt>{p.final ? "Confirmed transaction ID" : "Reported transaction ID"}</dt><CopyRow><span data-payment-transaction>{reportedId || "Not provided"}</span>
              <CopyTextButton value={reportedId} compact /></CopyRow></div>
            {p.payerPhone && <div><dt>Sender number</dt><dd>{phoneLabel(p.payerPhone)}</dd></div>}
            {!topUp && <div><dt>Package price</dt><dd>{formatMoney(p.price, p.currency)}</dd></div>}
            {!topUp && p.durationDays !== null && <div><dt>Purchased days</dt><dd>{p.durationDays}</dd></div>}
            {p.status === "approved" && (topUp ? <div><dt>Wallet credit</dt><dd>Full deposit</dd></div>
              : typeof receivedAmount === "number" && receivedAmount > p.price && <div><dt>Wallet credit</dt><dd>{formatMoney(receivedAmount - p.price, p.currency)}</dd></div>)}
          </PaymentFacts>
          {recovery?.carried && <Notice $tone="warning">Other days moved with this payment. Restore any verified remaining access manually.</Notice>}
          {recovery?.recovery && p.purpose === "topup" && <Notice $tone="warning">This was a credit top-up. Add {formatMoney(p.final?.amount ?? p.amount, p.currency)} to the real payer&apos;s account
            with Users → Credit → Correct credit, noting {p.reference}.</Notice>}
        </DecisionPanel>
      </DecisionZone>
      {p.hasImage && <ProofZone aria-label="Payment evidence" data-payment-zone="proof">
        <ZoneLabel as="h3">Payment evidence</ZoneLabel>
        <PaymentScreenshotPreview url={screenshot} disabled={action.busy} />
      </ProofZone>}
      {(warnings.length > 0 || !desktop && checks.length > 0) && <ExpectedZone aria-label="Payment verification" data-payment-zone="checks">
        {warnings.length > 0 && <PaymentWarnings role="note" aria-label="Payment warnings">
          {warnings.map(text => <p key={text}><AlertIcon />{warningLabels.get(text)}</p>)}
        </PaymentWarnings>}
        {!desktop && checks.length > 0 && <ZoneDrawer data-payment-checks>
          <summary><ShieldMark $clear={allClear}><ShieldIcon /></ShieldMark>Automatic checks<DrawerNote>{allClear ? `all ${checks.length} clear` : `(${checks.length})`}</DrawerNote><ChevronDownIcon /></summary>
          <div><CheckList aria-label="Automatic checks">{checks.map(check => <li key={check.text} data-tone={check.tone}>{check.tone === "good" ? <CheckIcon /> : <InfoIcon />}{check.summary ?? check.text}</li>)}</CheckList></div>
        </ZoneDrawer>}
      </ExpectedZone>}
    </ReviewZones>
    </PaymentReviewScroll>
    {(canReverse || canRecover) && <PaymentReviewFooter data-decision-bar>
      {canReverse && <DangerButton type="button" aria-haspopup="dialog" disabled={action.busy} onClick={() => {
        action.clearFeedback(); setDialog("reverse");
      }}>Reverse payment</DangerButton>}
      {canRecover && <ActionButton type="button" aria-haspopup="dialog" disabled={action.busy} onClick={() => {
        action.clearFeedback(); setDialog("recovery");
      }}>Grant access to the real payer</ActionButton>}
    </PaymentReviewFooter>}
    {dialog === "reverse" && <PaymentReversalDialog busy={action.busy} error={action.message} topUp={topUp} onClose={closeDialog}
      onReverse={async ({ reasons, note }) => {
        onStart();
        const reply = await action.send(url, { action: "reverse", reasons, note, endAccess: true }, `Reversed ${p.reference}.`);
        if (reply.ok) {
          setDialog(null);
          onRecovery({ reversed: true, carried: reply.body.carriedOtherDays === true, recovery: reasons.includes("wrong-account") });
        }
      }} />}
    {dialog === "recovery" && <PaymentActionDialog title="Grant access to the real payer" busy={action.busy} onClose={closeDialog} footer={<>
      <PaymentDialogCancel type="button" variant="secondary" disabled={action.busy} onClick={closeDialog}>Cancel</PaymentDialogCancel>
      <CriteriaDialogButton type="submit" form={recoveryFormId} disabled={action.busy}>Grant access</CriteriaDialogButton>
    </>}>
      <Hint as="p">The original transaction ID stays with the reversed payment so it is counted once.</Hint>
      <ManualCodeForm compact withoutTransaction externalActions formId={recoveryFormId} plans={plans} action={action} onStart={onStart}
        onSaved={() => setDialog(null)} phone={p.payerPhone ?? ""} amount={p.final?.amount ?? p.amount} note={`for ${p.reference}`} />
      {action.message && <p role="alert">{action.message}</p>}
    </PaymentActionDialog>}
  </ReviewCard>;
}
