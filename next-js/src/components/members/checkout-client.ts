import { withProtectedAutomaticDialogs } from "../ui/automatic-modal-state.ts";

const checkoutUnavailable = "Couldn’t complete this action. Try again.";

function providerActionError(action: string, code: unknown, status: number) {
  if (status === 429) return "Too many attempts. Try again in a minute.";
  if (action === "check-flutterwave") return "Couldn’t check payment status. Try again.";
  if (code === "provider-pending") return "Check your pending payment before trying again.";
  if (code === "provider-closed") return "This payment is closed. Check its status or start a new purchase.";
  if (code === "quote-changed" || code === "balance-changed") return "The amount changed. Check the new total and try again.";
  return "Couldn’t open payment. Try again.";
}

export async function sendCheckout<T>(body: Record<string, unknown>, image: Blob | null = null, signal?: AbortSignal): Promise<T> {
  return withProtectedAutomaticDialogs(async () => {
    const data = new FormData(); data.set("payload", JSON.stringify(body));
    if (image) data.set("image", image, "payment.jpg");
    const response = await fetch("/api/account/checkout", { method: "POST", body: data, credentials: "same-origin", signal: signal ?? null })
      .catch(error => { throw signal?.aborted ? error : new Error(checkoutUnavailable); });
    const result = await response.json().catch(() => { throw new Error(checkoutUnavailable); });
    if (!response.ok) {
      const action = body.action;
      const selection = body.selection;
      const registeredQuote = action === "quote" && typeof selection === "object" && selection !== null
        && "method" in selection && selection.method === "flw";
      if (action === "start-flutterwave" || action === "check-flutterwave" || registeredQuote) {
        throw new Error(providerActionError(action, result?.code, response.status));
      }
      throw new Error(typeof result?.message === "string" ? result.message : checkoutUnavailable);
    }
    return result;
  });
}
