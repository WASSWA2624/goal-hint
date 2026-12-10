import type { OwnerPayment } from "@/domain/owner-members";
import { paymentPayerRouteLabels } from "@/domain/payment-queue-filters";

type PayerTracking = Readonly<{ number: string | null; network: string | null }>;
const mobileNetworkNames = { mtn: "MTN", airtel: "Airtel" } as const;

export function paymentPayerTracking(payment: OwnerPayment): PayerTracking | null {
  if (payment.method === "wallet" || payment.method === "referral") return null;
  if (payment.method !== "flw" && !payment.payerRoute && !payment.payerNetwork) return null;
  return {
    number: payment.payerRoute ? paymentPayerRouteLabels[payment.payerRoute] : null,
    network: payment.payerNetwork ? mobileNetworkNames[payment.payerNetwork] : null,
  };
}

export function paymentPayerTrackingLabel({ number, network }: PayerTracking) {
  if (!number && !network) return "Paying number and network unavailable";
  return `${number ?? "Paying number unavailable"} · ${network ?? "Network unavailable"}`;
}

export function PaymentPayerFacts({ payment }: { payment: OwnerPayment }) {
  const tracking = paymentPayerTracking(payment);
  if (!tracking) return null;
  return <>
    <div><dt>Paying number</dt><dd>{tracking.number ?? "Unavailable"}</dd></div>
    <div><dt>Mobile Money network</dt><dd>{tracking.network ?? "Unavailable"}</dd></div>
  </>;
}
