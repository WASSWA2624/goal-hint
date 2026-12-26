import "server-only";

import { parseReportingDate } from "../../domain/calendar.ts";
import { modelIndependentSlip } from "../../domain/slip-builder.ts";
import { sharedSlipRules, shareSlipSourceSchema } from "../../domain/shared-slips.ts";
import { getAnalyticsServices } from "../analytics/analytics-http.ts";
import { clientAddress, isSameOrigin, json, readLimitedBody } from "../http/private-http.ts";
import { getMemberServices } from "../members/member-http.ts";
import { createMemberRateLimit, memberRateRules } from "../members/rate-limit.ts";
import { viewerAccessFromRequest } from "../members/viewer-access.ts";
import { createPublishedSlips } from "./published-slips.ts";
import { readSharedSlip } from "./shared-slips.ts";
import { publicBestSlipPath } from "../../domain/public-best-slip.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { readWithSlipAccess } from "./slip-access.ts";
import { slipNumberFingerprint } from "../../domain/readable-code.ts";
import { ensureSlipNumber } from "./slip-numbers.ts";
import { supportContactsOf } from "../../domain/support-contacts.ts";
import { timedRequestPhase } from "../http/request-timing.ts";

/** The browser submits only a server selection identity and its bounded source, never a claimed snapshot. */
export function createShareSlipHandler({ members = getMemberServices, services = getAnalyticsServices,
  access = viewerAccessFromRequest,
  published = (database: Parameters<typeof createPublishedSlips>[0], country?: string | null) => createPublishedSlips(database, { viewerCountry: country ?? null }) } = {}) {
  return async (request: Request): Promise<Response> => {
    if (!isSameOrigin(request)) return json({ error: "forbidden" }, 403);
    try {
      let input;
      try {
        if (!/^application\/json(?:;|$)/iu.test(request.headers.get("content-type") ?? "")) return json({ error: "invalid-request" }, 400);
        const bytes = await readLimitedBody(request, sharedSlipRules.maximumRequestBytes, { deadlineMs: 15_000 });
        if (!bytes) return json({ error: "invalid-request" }, 400);
        input = shareSlipSourceSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
      } catch { return json({ error: "invalid-request" }, 400); }
      let day;
      try { day = parseReportingDate(input.day); } catch { return json({ error: "invalid-request" }, 400); }
      const viewer = await timedRequestPhase("access", () => access(request));
      const { database, config } = await services();
      if (!database) return json({ error: "unavailable" }, 503);
      if (viewer.tier === "free" && !viewer.signedIn && !await createMemberRateLimit(database, config)({ purpose: "slip-share-address",
        value: clientAddress(request.headers), maximum: 120, windowMs: memberRateRules.hourMs })) return json({ error: "limited" }, 429);
      const result = await timedRequestPhase("publication", () => published(database, viewer.country).day(day, viewer.tier === "free", undefined, input.slipId));
      const view = result?.slips.find(candidate => candidate.slip?.id === input.slipId);
      if (!view?.slip || !view.id || !view.publishedAt) return viewer.tier === "full"
        ? json({ error: "changed" }, 409) : json({ error: "subscription-required" }, 403);
      const checked = () => timedRequestPhase("access", () => access(request));
      if (!view.completed && (viewer.tier !== "full" || (await checked()).tier !== "full")) return json({ error: "subscription-required" }, 403);
      const number = await timedRequestPhase("number", () => database.transaction(async tx => ensureSlipNumber(tx, await slipNumberFingerprint(view.slip!))));
      const resolved = await members();
      const final = await checked();
      if (final.country !== viewer.country || !view.completed && final.tier !== "full") return json({ error: "subscription-required" }, 403);
      const contacts = resolved.settings.settings ? supportContactsOf(resolved.settings.settings).slice(0, 2).map(contact => `${contact.label}: +${contact.phone}`) : [];
      return json({ id: view.id.slice(0, 32), number, contacts, status: view.status,
        selectionScores: Object.fromEntries((view.matchStates ?? []).flatMap(leg => leg.score ? [[leg.fixtureId, leg.score]] : [])),
        createdAt: new Date(view.publishedAt).toISOString(),
        url: new URL(publicBestSlipPath("en", day, view.rank), publicPolicy.origin).toString(), slip: modelIndependentSlip(view.slip) });
    } catch { return json({ error: "unavailable" }, 503); }
  };
}

export function createReadSharedSlipHandler({ read = readSharedSlip, access = viewerAccessFromRequest } = {}) {
  return async (request: Request, id: string): Promise<Response> => {
    try {
      const shared = await readWithSlipAccess((viewer) => read(id, viewer), () => access(request));
      return shared ? json(shared) : json({ error: "not-found" }, 404);
    }
    catch { return json({ error: "unavailable" }, 503); }
  };
}
