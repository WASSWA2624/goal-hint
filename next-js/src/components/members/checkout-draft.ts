import type { CheckoutSelection } from "@/domain/checkout";
import { decodeDraftProgress, readDraftProgress, writeDraftProgress } from "./draft-storage.ts";

export type PayerRoute = "" | "registered" | "alternate";
type CheckoutDraftKind = "plan" | "topup";
export type CheckoutDraft = {
  requestKey: string;
  step: 0 | 1;
  purpose: CheckoutSelection["purpose"];
  planId: string;
  route: PayerRoute;
  useWallet: boolean;
  referralDays: string;
  topUpUgx: string;
};

const savedAmount = (value: unknown) => typeof value === "string" && /^\d{0,9}$/u.test(value) ? value : "";

export function loadCheckoutDraft(scope: string, kind: CheckoutDraftKind, initial: CheckoutDraft): CheckoutDraft {
  const stored = decodeDraftProgress(readDraftProgress(scope, kind));
  if (!stored || typeof stored.requestKey !== "string" || !/^[a-f0-9-]{36}$/u.test(stored.requestKey)
    || typeof stored.planId !== "string" || stored.planId.length > 64) return initial;
  const automatic = stored.route === "" || stored.route === "alternate" || stored.route === "registered";
  return {
    // Keep the previous key only for automatic attempts that may already have a provider request.
    requestKey: automatic || stored.method === "flw" ? stored.requestKey : initial.requestKey,
    planId: stored.planId,
    purpose: kind === "topup" ? "topup" : stored.purpose === "referral" ? "referral" : "plan",
    step: stored.step === 1 || stored.step === 2 || stored.step === 3 || stored.step === 4 ? 1 : 0,
    route: stored.route === "alternate" ? "alternate" : stored.route === "registered" ? "registered" : "",
    useWallet: stored.useWallet === true,
    referralDays: savedAmount(stored.referralDays),
    topUpUgx: savedAmount(stored.topUpUgx),
  };
}

export function saveCheckoutDraft(scope: string, kind: CheckoutDraftKind, draft: CheckoutDraft) {
  const { requestKey, step, purpose, planId, route, useWallet, referralDays, topUpUgx } = draft;
  writeDraftProgress(scope, kind, { requestKey, step, purpose, planId, route, useWallet, referralDays, topUpUgx });
}
