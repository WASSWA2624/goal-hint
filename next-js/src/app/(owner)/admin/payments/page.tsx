import type { Metadata } from "next";
import { PaymentsEditor } from "@/components/admin/payments-editor";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";
import { Notice } from "@/components/analytics/dashboard/dashboard-styles";
import { PaymentUnavailable } from "@/components/admin/payment-styles";
import { adminPageGate } from "@/server/admin/admin-http";
import { createPaymentReview } from "@/server/admin/payment-review";
import { plansServiceFor } from "@/server/members/plans";
import { uuid } from "@/server/admin/codes-http";
import { readPaymentFilters } from "@/domain/payment-queue-filters";
import { readPaymentSort } from "@/components/admin/payment-order";
export const metadata: Metadata = { title: "Payments · Admin · Goal Hint" };
export default async function AdminPaymentsPage({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const page = await adminPageGate(searchParams);
  if (!page.owner) redirectToAccountLogin();
  const params = await searchParams;
  const filters = readPaymentFilters(params.status, params.provider, params.tab, params.payerRoute);
  const paymentId = uuid(params.paymentId) ? params.paymentId : undefined;
  const invalidTarget = params.paymentId !== undefined && !paymentId;
  const db = page.services.database;
  const [data, plans] = db ? await Promise.all([
    createPaymentReview(db).list(undefined, paymentId, { filters, appendable: true, page: Number(params.page ?? 1), search: typeof params.search === "string" ? params.search : "",
      ...(uuid(params.focus) ? { focus: params.focus } : {}) }).catch(() => null),
    plansServiceFor(db).list().catch(() => []),
  ]) : [null, []] as const;
  const resolvedFilters = data?.tab ? readPaymentFilters(data.tab, undefined) : filters;
  const selectedId = paymentId ?? data?.focusId;
  return invalidTarget || data?.targetFound === false
    ? <PaymentUnavailable><h1>Payments</h1><Notice $tone="error">This payment is unavailable. It may have been removed.</Notice></PaymentUnavailable>
    : data ? <PaymentsEditor key={paymentId ?? ""} queue={data} filters={resolvedFilters} sort={readPaymentSort(params.sort)} plans={plans} {...(selectedId ? { initialPaymentId: selectedId } : {})} />
      : <PaymentUnavailable><h1>Payments</h1><Notice $tone="error">Member storage is unavailable.</Notice></PaymentUnavailable>;
}
