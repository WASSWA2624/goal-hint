import "server-only";

import { BodyDeadlineError, clientAddress, json, readCookie, readLimitedBody } from "../http/private-http.ts";
import { memberRoute, getMemberServices, type MemberServicesSource } from "../members/member-http.ts";
import { memberCookieName } from "../members/member-sessions.ts";
import { flutterwaveCheckoutOrigin } from "../members/flutterwave-navigation.ts";
import { TipsterError } from "./tipster-service.ts";
import { viewerContentAccessFromRequest } from "../members/viewer-access.ts";

function errorResponse(error: unknown) {
  if (error instanceof TipsterError) return json({ error: error.code, message: error.message },
    error.code === "unavailable" ? 503 : error.code === "not-approved" || error.code === "not-entitled" ? 403
      : error.code === "not-found" ? 404 : error.code === "invalid-filter" ? 400 : 409);
  return json({ error: "unavailable", message: "Tipster services are temporarily unavailable." }, 503);
}

export function createTipsterAccountHandlers(services: MemberServicesSource = getMemberServices) {
  return {
    GET: memberRoute(async ({ request, services: resolved, member }) => {
      if (member!.blocked || !resolved.tipsters) return json({ message: "Tipster services are unavailable." }, 403);
      try {
        const scope = new URL(request.url).searchParams.get("scope");
        const query = new URL(request.url).searchParams;
        if (scope === "application") return json(await resolved.tipsters.readApplication(member!.accountId));
        if (scope === "purchases") return json({ purchases: await resolved.tipsters.purchasedSlips(member!) });
        if (scope === "draft") {
          const access = await viewerContentAccessFromRequest(request);
          return json(await resolved.tipsters.readDraft(member!, query.get("id") ?? "", access.tier === "full"));
        }
        return json(await resolved.tipsters.dashboard(member!));
      } catch (error) { return errorResponse(error); }
    }, { services, access: "account" }),
    POST: memberRoute(async ({ request, services: resolved, member }) => {
      if (member!.blocked || !resolved.tipsters) return json({ message: "Tipster services are unavailable." }, 403);
      let body: Record<string, unknown>;
      try {
        const bytes = await readLimitedBody(request, 32 * 1024, { deadlineMs: 5_000 });
        if (!bytes) return json({ message: "The request is too large." }, 413);
        const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        if (!value || typeof value !== "object" || Array.isArray(value)) return json({ message: "Send a JSON object." }, 400);
        body = value as Record<string, unknown>;
      } catch (error) {
        return json({ message: error instanceof BodyDeadlineError ? "The request timed out." : "Send a valid JSON object." },
          error instanceof BodyDeadlineError ? 408 : 400);
      }
      if (body.action === "buy-slip" && resolved.checkout && !await resolved.checkout.allow(member!, clientAddress(request.headers)))
        return json({ message: "Too many checkout attempts. Try later." }, 429);
      try {
        switch (body.action) {
          case "apply": return json(await resolved.tipsters.submitApplication(member!, body.application));
          case "save-draft": return json(await resolved.tipsters.saveDraft(member!, body.draft, typeof body.id === "string" ? body.id : undefined));
          case "publish": return json(await resolved.tipsters.publishDraft(member!, String(body.id ?? ""), body.confirmed === true));
          case "delete-draft": return json(await resolved.tipsters.deleteDraft(member!, String(body.id ?? "")));
          case "request-payout": return json(await resolved.tipsters.requestPayout(member!, body.amountUgx));
          case "check-purchase": return json(await resolved.tipsters.checkPurchase(member!, String(body.code ?? "")));
          case "buy-slip": return json(await resolved.tipsters.purchaseSlip(member!, { code: body.code, requestKey: body.requestKey,
            payerRoute: body.payerRoute, alternatePhone: body.alternatePhone, confirmed: body.confirmed === true,
            origin: flutterwaveCheckoutOrigin(request, resolved.checkout?.flutterwaveMode ?? null, resolved.checkout?.flutterwaveHostedOrigin) }));
          default: return json({ message: "Unknown tipster action." }, 400);
        }
      } catch (error) { return errorResponse(error); }
    }, { services, access: "account" }),
  };
}

export function createTipsterSlipFeedHandler(services: MemberServicesSource = getMemberServices) {
  return async (request: Request): Promise<Response> => {
    try {
      const { tipsters } = await services();
      if (!tipsters) return json({ message: "Tipster slips are unavailable." }, 503);
      const query = new URL(request.url).searchParams;
      const before = query.get("before");
      const page = await tipsters.publicFeed({ search: query.get("q") ?? "", periodDays: Number(query.get("period") ?? 30),
        sort: query.get("sort") ?? "recent", ...(before ? { cursor: before } : {}),
        ...(query.has("from") ? { from: query.get("from")! } : {}), ...(query.has("to") ? { to: query.get("to")! } : {}) });
      return json(page);
    } catch (error) { return errorResponse(error); }
  };
}

export function createTipsterFixtureSearchHandler(services: MemberServicesSource = getMemberServices) {
  return async (request: Request): Promise<Response> => {
    try {
      const { tipsters } = await services();
      if (!tipsters) return json({ message: "Fixture search is unavailable." }, 503);
      const query = new URL(request.url).searchParams;
      const id = query.get("id"), revisionId = query.get("revision"), cycleId = query.get("cycle");
      const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/iu;
      if ((id && !uuid.test(id)) || (revisionId && !uuid.test(revisionId)) || (cycleId && !uuid.test(cycleId)))
        return json({ message: "Invalid fixture reference." }, 400);
      const access = id ? await viewerContentAccessFromRequest(request) : null;
      return json({ fixtures: await tipsters.searchFixtures(query.get("q") ?? "", 20, id ?? undefined,
        access?.tier === "full" ? revisionId && cycleId ? { revisionId, cycleId } : "current" : undefined) });
    } catch (error) { return errorResponse(error); }
  };
}

export function createTipsterSlipReadHandler(services: MemberServicesSource = getMemberServices) {
  return async (request: Request, code: string): Promise<Response> => {
    try {
      const resolved = await services();
      if (!resolved.tipsters || !resolved.sessions) return json({ message: "Tipster slips are unavailable." }, 503);
      const member = await resolved.sessions.verify(readCookie(request, memberCookieName(resolved.config.production)));
      const query = new URL(request.url).searchParams, periodDays = Number(query.get("period") ?? 30);
      const slip = await resolved.tipsters.readSlip(code, member?.blocked ? null : member?.accountId ?? null, !!member && !member.blocked, periodDays,
        query.has("from") ? query.get("from")! : undefined, query.has("to") ? query.get("to")! : undefined);
      return json(slip);
    } catch (error) { return errorResponse(error); }
  };
}
