import "server-only";

import { z } from "zod";
import { communicationPages, type CommunicationAudience } from "../../domain/communications.ts";
import { getAnalyticsServices } from "../analytics/analytics-http.ts";
import { edgeLocation, resolveLocation } from "../analytics/analytics-location.ts";
import { empty, isSameOrigin, json, readCookie, readLimitedBody } from "../http/private-http.ts";
import { createMemberSessions, memberCookieName, type MemberIdentity } from "../members/member-sessions.ts";
import { paidSubscriptionOrigins } from "../members/access-codes.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { communicationDeliveryFor, type CommunicationViewer } from "./delivery.ts";
import { communicationImageResponse } from "./image.ts";

const locationInput = {
  page: z.enum(communicationPages).nullable(),
  timeZone: z.string().max(100).optional(),
};
const requestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list"), ...locationInput, visibleToken: z.uuid().optional() }),
  z.strictObject({ action: z.literal("claim"), id: z.uuid(), slot: z.string().min(1).max(160), ...locationInput }),
  z.strictObject({ action: z.literal("event"), token: z.uuid(), kind: z.enum(["impression", "dismiss", "acknowledge", "click", "release"]) }),
]);
const imageRequestSchema = z.object({ id: z.uuid(), token: z.uuid() });
const maxRequestBytes = 1024;

async function authenticatedMember(services: Awaited<ReturnType<typeof getAnalyticsServices>>, request: Request) {
  if (!services.database) return null;
  const { config, database } = services;
  return createMemberSessions({ database, config }).verify(readCookie(request, memberCookieName(config.production)), { touch: false });
}

async function subscriptionCategories(tx: Prisma.TransactionClient, member: MemberIdentity): Promise<readonly CommunicationAudience[]> {
  const at = new Date();
  const latest = await tx.accessCode.findFirst({
    where: { accountId: member.accountId, revokedAt: null, startsAt: { lte: at }, ...paidSubscriptionOrigins },
    orderBy: { endsAt: "desc" }, select: { endsAt: true },
  });
  if (latest && latest.endsAt > at) return ["active-subscriber"];
  return latest ? ["without-paid-access", "expired-subscriber"] : ["without-paid-access"];
}

/** All traffic is same-origin and each claim repeats the live targeting and account checks. */
export function communicationPost(source = getAnalyticsServices) {
  return async (request: Request) => {
    if (!isSameOrigin(request)) return empty(403);
    if (!/^application\/json\s*(;|$)/iu.test(request.headers.get("content-type") ?? "")) return empty(415);
    if (Number(request.headers.get("content-length") ?? 0) > maxRequestBytes) return empty(413);
    let parsed: ReturnType<typeof requestSchema.safeParse>;
    try {
      const body = await readLimitedBody(request, maxRequestBytes, { deadlineMs: 3000 });
      if (!body) return empty(413);
      parsed = requestSchema.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
    } catch { return empty(400); }
    if (!parsed.success) return empty(400);
    try {
      const services = await source();
      const database = services.database;
      if (!database) return empty(503);
      const member = await authenticatedMember(services, request);
      if (member?.blocked) return empty(403);
      const input = parsed.data;
      const delivery = communicationDeliveryFor(database);
      const viewer: CommunicationViewer = {
        member,
        categories: [member ? "registered" : "guest"],
        country: input.action === "event" ? null : resolveLocation(input.timeZone, edgeLocation(services.config, request.headers)).country,
        page: input.action === "event" ? null : input.page,
        ...(member && input.action !== "event" ? { subscriptionCategories: (tx?: Prisma.TransactionClient) =>
          tx ? subscriptionCategories(tx, member) : database.query(client => subscriptionCategories(client, member)) } : {}),
      };
      if (input.action === "event") return empty(await delivery.event(viewer, input) ? 204 : 404);
      if (input.action === "claim") {
        const claim = await delivery.claim(viewer, { id: input.id, slot: input.slot });
        return claim ? json(claim) : empty(409);
      }
      const [result, visible] = await Promise.all([delivery.list(viewer),
        input.visibleToken ? delivery.visible(member, input.visibleToken) : undefined]);
      // Unclaimed candidates expose scheduling metadata only. Content is read in the claim transaction.
      return json({ ...result, registered: !!member, ...(visible === undefined ? {} : { visible }),
        candidates: result.candidates.map(({ id, slot, type, priority, deadline, expiresAt, frequency }) =>
          ({ id, slot, type, priority, deadline, expiresAt, frequency })) });
    } catch { return empty(503); }
  };
}

export function publicCommunicationImage(source = getAnalyticsServices) {
  return async (request: Request) => {
    if (request.headers.get("sec-fetch-site") === "cross-site") return empty(404);
    const params = new URL(request.url).searchParams;
    const input = imageRequestSchema.safeParse({ id: params.get("id"), token: params.get("token") });
    if (!input.success) return empty(404);
    try {
      const services = await source();
      if (!services.database) return empty(503);
      const member = await authenticatedMember(services, request);
      if (member?.blocked) return empty(404);
      const bytes = await communicationDeliveryFor(services.database).image(member, input.data);
      return bytes ? communicationImageResponse(bytes) : empty(404);
    } catch { return empty(503); }
  };
}
