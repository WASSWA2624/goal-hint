import type { CheckoutRequest } from "../../domain/checkout.ts";
import { withProtectedAutomaticDialogs } from "../ui/automatic-modal-state.ts";

const checkoutUnavailable = "Couldn’t complete this action. Try again.";

export class CheckoutActionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function actionError(action: unknown, code: string, status: number, message: unknown) {
  switch (code) {
    case "invalid-code": return "This code is incorrect or expired. Check the code or request another one.";
    case "sms-rate-limit": return "Too many SMS attempts. Try again later or use your registered number.";
    case "sms-unavailable": return "Couldn’t send the SMS. Try again or use your registered number.";
    case "payer-unavailable": return "This number is unavailable for checkout. Check the number or choose another payment option.";
    case "provider-unavailable": return "Mobile Money is temporarily unavailable. Try again.";
    case "provider-pending": return "This Mobile Money payment is still opening. Try again in a moment.";
    case "provider-closed": return "Mobile Money couldn’t start this payment. Try again.";
    case "quote-changed":
    case "balance-changed": return "The amount changed. Check the new total and try again.";
  }
  if (status === 429) return "Too many attempts. Try again in a minute.";
  if (action === "check-flutterwave" || action === "check-shulekeeper") return "Couldn’t check payment status. Try again.";
  return typeof message === "string" ? message : checkoutUnavailable;
}

export async function readShulekeeperStatus(id: string, signal: AbortSignal): Promise<CheckoutRequest> {
  const query = new URLSearchParams({ scope: "shulekeeper-status", payment: id });
  const response = await fetch("/api/account/checkout?" + query, { cache: "no-store", credentials: "same-origin", signal });
  if (!response.ok) {
    throw new CheckoutActionError(String(response.status), "Couldn’t check payment status. Try again.");
  }
  const payment: CheckoutRequest = await response.json();
  if (payment?.id !== id || payment.checkoutProvider !== "shulekeeper" || !Number.isSafeInteger(payment.revision)) {
    throw new Error("Couldn’t check payment status. Try again.");
  }
  return payment;
}

export async function sendCheckout<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  return withProtectedAutomaticDialogs(async () => {
    const response = await fetch("/api/account/checkout", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), credentials: "same-origin", signal: signal ?? null })
      .catch(error => { throw signal?.aborted ? error : new Error(checkoutUnavailable); });
    const result = await response.json().catch(() => { throw new Error(checkoutUnavailable); });
    if (!response.ok) {
      const code = typeof result?.code === "string" ? result.code : "";
      throw new CheckoutActionError(code, actionError(body.action, code, response.status, result?.message));
    }
    return result;
  });
}
