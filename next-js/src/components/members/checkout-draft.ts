import type { CheckoutSelection } from "@/domain/checkout";
import { checkoutProviderStep } from "../navigation/workflow-history.ts";
import { decodeDraftProgress, readDraftProgress, writeDraftProgress } from "./draft-storage.ts";

export type PayerRoute = "" | "registered" | "alternate" | "card";
type CheckoutDraftKind = "plan" | "topup" | "referral";
export type CheckoutDraft = {
  requestKey: string;
  attempted: boolean;
  step: 0 | 1 | typeof checkoutProviderStep;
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
  const automatic = stored.route === "" || stored.route === "card" || stored.route === "alternate" || stored.route === "registered";
  return {
    // Keep the previous key only for automatic attempts that may already have a provider request.
    requestKey: automatic || stored.method === "flw" ? stored.requestKey : initial.requestKey,
    planId: stored.planId,
    purpose: kind === "topup" ? "topup" : kind === "referral" || stored.purpose === "referral" ? "referral" : "plan",
    attempted: stored.attempted === true || automatic && stored.attempted === undefined && stored.step === 1,
    step: automatic && stored.step === checkoutProviderStep ? checkoutProviderStep
      : stored.step === 1 || stored.step === 2 || stored.step === 3 || stored.step === checkoutProviderStep ? 1 : 0,
    route: stored.route === "card" ? "card" : stored.route === "alternate" ? "alternate" : stored.route === "registered" ? "registered" : "",
    useWallet: stored.useWallet === true,
    referralDays: savedAmount(stored.referralDays),
    topUpUgx: typeof stored.topUpUgx === "string" && /^\d{1,9}(?:\.\d{0,2})?$/u.test(stored.topUpUgx) ? stored.topUpUgx : "",
  };
}

export function saveCheckoutDraft(scope: string, kind: CheckoutDraftKind, draft: CheckoutDraft) {
  const { requestKey, attempted, step, purpose, planId, route, useWallet, referralDays, topUpUgx } = draft;
  writeDraftProgress(scope, kind, { requestKey, attempted, step, purpose, planId, route, useWallet, referralDays, topUpUgx });
}
