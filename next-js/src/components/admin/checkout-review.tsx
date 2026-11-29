"use client";

import { useEffect, useState } from "react";
import type { ReceiptEvidenceValidation } from "@/domain/checkout-evidence";
import type { OwnerPayment } from "@/domain/owner-members";
import { startRequestDeadline } from "@/domain/request-deadline";
import { ownerPaymentApi } from "@/domain/user-records";
import { CheckoutReviewView } from "./checkout-review-view";

type Receipt = { id: string; provider: string; transactionId: string; verifiedAt: string | null; verifiedBy: string | null;
  amountUgx: number | null; disputed: boolean; senderPhone: string | null; recipient: string | null;
  allocatedSubmissionId: string | null; intendedSubmissionId: string | null; receivedAt: string | null;
  claims: { submissionId: string; submission: { reference: string; accountId: string } }[] };
export type CheckoutReviewDetail = { revision: number; status: string; walletUgx: number; referralDays: number; receivingNumber: string | null;
  reservationActive: boolean; reservationUntil: string | null; amountToSend: number; remainingUgx: number; excessUgx: number; verifiedUgx: number;
  events?: { id: string; action: string; actor: string; reason: string | null; createdAt: string }[];
  claims: { id: string; receipt: Receipt; amountUgx: number; payerPhone: string | null; paidAt: string; original: unknown; corrections: unknown; imageSha256: string | null; withdrawn: boolean; purgedAt: string | null;
    legacyImage: boolean; imageIsLegacy: boolean; validation: ReceiptEvidenceValidation;
    evidence: { id: string; createdAt: string }[] }[];
};

export function CheckoutReview({ payment, hasNext, busy, onBusyChange, onResolved, accountId, method, initialDetail, onConfirmed, onUnauthorized }: {
  payment: OwnerPayment; hasNext: boolean; busy: boolean; onBusyChange: (busy: boolean) => void; onResolved: (approved: boolean) => void;
  accountId?: string; method?: string; initialDetail?: CheckoutReviewDetail | null;
  onConfirmed?: (status: string) => void; onUnauthorized?: (() => void) | undefined;
}) {
  const url = ownerPaymentApi(payment.id, { accountId });
  const detailUrl = ownerPaymentApi(payment.id, { accountId, compact: !accountId });
  const [record, setRecord] = useState<{ url: string; detail: CheckoutReviewDetail | null }>(() => initialDetail ? { url: detailUrl, detail: initialDetail } : { url: "", detail: null });
  const [feedback, setFeedback] = useState({ url: "", error: "", notice: "" });
  const [shownPayment, setShownPayment] = useState(payment);
  const [stale, setStale] = useState(false);
  const current = record?.url === detailUrl;
  const detail = current ? record.detail : null;
  const { error, notice } = feedback.url === detailUrl ? feedback : { error: "", notice: "" };
  if (current && shownPayment !== payment) setShownPayment(payment);

  async function refresh() {
    const controller = new AbortController(), clear = startRequestDeadline(controller, 15_000);
    try {
      const response = await fetch(detailUrl, { cache: "no-store", signal: controller.signal });
      if (response.status === 401) onUnauthorized?.();
      if (!response.ok) throw new Error("Review is unavailable.");
      const latest: CheckoutReviewDetail = await response.json();
      setRecord({ url: detailUrl, detail: latest });
      setStale(false);
      return latest;
    } finally { clear(); }
  }
  useEffect(() => {
    if (initialDetail) return;
    const controller = new AbortController();
    void fetch(detailUrl, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Review unavailable.");
      const result = await response.json();
      if (!controller.signal.aborted) setRecord({ url: detailUrl, detail: result });
    }).catch(e => {
      if (!controller.signal.aborted) setFeedback({ url: detailUrl, error: e.message, notice: "" });
    });
    return () => controller.abort();
  }, [detailUrl, initialDetail]);
  async function act(body: Record<string, unknown>, advance = false) {
    if (busy || stale || !detail) return false;
    onBusyChange(true); setFeedback({ url: detailUrl, error: "", notice: "" });
    const controller = new AbortController(), clear = startRequestDeadline(controller, 15_000);
    try {
      const response = await fetch(url, { method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, revision: detail.revision }) });
      const result = await response.json();
      if (response.status === 401) onUnauthorized?.();
      if (response.ok && advance && !accountId) { onResolved(body.action === "approve-checkout"); return true; }
      const latest = await refresh().catch(error => {
        if (!response.ok) throw error;
        setStale(true);
        return null;
      });
      if (latest && (response.ok || result.code === "remaining" || latest.status !== detail.status)) onConfirmed?.(latest.status);
      if (result.code === "remaining") { setFeedback({ url: detailUrl, error: "", notice: result.message }); return false; }
      if (!response.ok) throw new Error(result.message ?? "Action could not be completed.");
      if (advance && latest) onResolved(body.action === "approve-checkout");
      setFeedback({ url: detailUrl, error: "", notice: latest ? "Saved." : "Saved. Reload the payment details to review the latest result." });
      return true;
    } catch (e) {
      const message = controller.signal.aborted ? "The decision could not be confirmed. Reload the payment details before retrying." : (e as Error).message;
      if (accountId && controller.signal.aborted) setStale(true);
      setFeedback({ url: detailUrl, error: message, notice: "" }); return false;
    } finally { clear(); onBusyChange(false); }
  }
  const changing = !current && !error;
  return <CheckoutReviewView payment={changing && record.detail ? shownPayment : payment}
    detail={changing ? record.detail : detail} busy={busy || !current || stale} loading={changing} isProviderManaged={method === "flw"}
    hasNext={hasNext} error={error} notice={notice} act={act} accountId={accountId}
    onReload={stale ? () => { void refresh().then(latest => { onConfirmed?.(latest.status); setFeedback({ url: detailUrl, error: "", notice: "" }); })
      .catch(() => setFeedback({ url: detailUrl, error: "Review is unavailable. Try again.", notice: "" })); } : undefined} />;
}
