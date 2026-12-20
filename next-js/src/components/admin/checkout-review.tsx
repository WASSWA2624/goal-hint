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
export type CheckoutReviewDetail = { currency?: string; method?: string | null; revision: number; status: string; walletUgx: number; referralDays: number; receivingNumber: string | null;
  reservationActive: boolean; reservationUntil: string | null; amountToSend: number; remainingUgx: number; excessUgx: number; verifiedUgx: number;
  events?: { id: string; action: string; actor: string; reason: string | null; createdAt: string }[];
  claims: { id: string; receipt: Receipt; amountUgx: number; payerPhone: string | null; paidAt: string; original: unknown; corrections: unknown; imageSha256: string | null; withdrawn: boolean; purgedAt: string | null;
    legacyImage: boolean; imageIsLegacy: boolean; validation: ReceiptEvidenceValidation;
    evidence: { id: string; createdAt: string }[] }[];
};

export function CheckoutReview({ payment, accountId, initialDetail, onUnauthorized }: {
  payment: OwnerPayment; accountId?: string; initialDetail?: CheckoutReviewDetail | null;
  onUnauthorized?: (() => void) | undefined;
}) {
  const url = ownerPaymentApi(payment.id, { accountId, compact: !accountId });
  const [record, setRecord] = useState<{ url: string; payment: OwnerPayment; detail: CheckoutReviewDetail | null }>();
  const [failure, setFailure] = useState<string>();
  const [retry, setRetry] = useState(0);
  const current = record?.url === url;
  const error = failure === url ? "Payment details are unavailable." : "";
  useEffect(() => {
    if (initialDetail) return;
    const controller = new AbortController();
    const clear = startRequestDeadline(controller, 15_000);
    let active = true;
    void fetch(url, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 401) onUnauthorized?.();
      if (!response.ok) throw new Error();
      const detail: CheckoutReviewDetail | null = await response.json();
      if (active) setRecord({ url, payment, detail });
    }).catch(() => {
      if (active) setFailure(url);
    }).finally(clear);
    return () => { active = false; clear(); controller.abort(); };
  }, [initialDetail, onUnauthorized, payment, retry, url]);
  const loading = !initialDetail && !current && !error;
  const shown = initialDetail ?? (current || loading ? record?.detail : null) ?? null;
  return <CheckoutReviewView payment={loading && record ? record.payment : payment}
    detail={shown} loading={loading} error={error} isProviderManaged={shown?.method === "flw"}
    accountId={accountId} onReload={() => { setFailure(undefined); setRetry(value => value + 1); }} />;
}
