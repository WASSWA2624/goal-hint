import { redirect } from "next/navigation";
import { CheckoutFlow } from "@/components/members/checkout-flow";
import { SubscribeLayout } from "@/components/members/subscribe-styles";
import { plans, legacyId, providerId, purchaseView, settings } from "../../fixture";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const parameters = await searchParams;
  if (parameters.receipt === legacyId) redirect(`/en/account?section=payments&payment=${legacyId}`);
  if (parameters.payment === providerId) redirect(`/en/account?section=payments&payment=${providerId}`);
  const scenario = parameters.scenario?.replace(/[^a-z0-9-]/giu, "").slice(0, 80);
  const current = { ...purchaseView(Number(parameters.wallet ?? 0), Number(parameters.earnedDays ?? 0)),
    ...(parameters.blocked === "yes" && { blockingHostedRequestId: providerId }) };
  current.registeredPayerAvailable = parameters.registered !== "off";
  current.alternatePayerAvailable = parameters.alternate !== "off";
  return <main><SubscribeLayout>
    <CheckoutFlow locale="en" plans={plans} account={{ id: "11111111-1111-4111-8111-111111111111",
      ...(scenario ? { draftScope: `checkout-preview-${scenario}` } : {}) }} initialView={current}
      topUp={parameters.add === "credit"} direct={parameters.direct === "yes"} salesOpen={parameters.sales !== "paused"}
      redeemDays={parameters.redeem === "days"} support={parameters.support === "call-only" ? { ...settings, whatsappPhone: null } : settings}
      returnTo="/en/builder" />
  </SubscribeLayout></main>;
}
