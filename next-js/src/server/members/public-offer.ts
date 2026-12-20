import "server-only";

import { cache } from "react";
import { cookies } from "next/headers.js";
import type { SubscriptionOffer } from "../../domain/subscription-offer.ts";
import { getMemberServices } from "./member-http.ts";
import { memberCookieName } from "./member-sessions.ts";

/** Never advertise an unrelated country's cheapest offer. */
export const readSubscriptionOffer = cache(async (): Promise<SubscriptionOffer | null> => {
  const services = await getMemberServices();
  const token = (await cookies()).get(memberCookieName(services.config.production))?.value;
  const member = token && await services.sessions?.verify(token);
  if (!member || member.blocked || !services.offer) return null;
  return services.offer(member.phone, member.paidAccessOverride);
});
