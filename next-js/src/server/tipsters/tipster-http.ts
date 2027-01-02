import { memberCountry } from "../members/payment-markets.ts";
import "server-only";

import { prefersWonFirst } from "../../domain/paywall.ts";
import { tipsterFiltersMaximumLength } from "../../domain/tipster-feed.ts";
import { BodyDeadlineError, clientAddress, json, readCookie, readLimitedBody } from "../http/private-http.ts";
import { memberRoute, getMemberServices, type MemberServicesSource } from "../members/member-http.ts";
import { memberCookieName } from "../members/member-sessions.ts";
import { flutterwaveCheckoutOrigin } from "../members/flutterwave-navigation.ts";
import { TipsterError } from "./tipster-service.ts";
import { viewerContentAccessFromRequest } from "../members/viewer-access.ts";
import { isMemberAdminPhone } from "../members/member-admin.ts";

function errorResponse(error: unknown) {
  if (TipsterError.is(error)) return json({ error: error.code, message: error.message },
    error.code === "unavailable" || error.code === "booking-failed" ? 503 : error.code === "insufficient-credit" ? 402
      : error.code === "not-approved" || error.code === "not-entitled" ? 403
      : error.code === "not-found" ? 404 : error.code === "invalid-filter" ? 400 : 409);
  return json({ error: "unavailable", message: "Tipster services are temporarily unavailable." }, 503);
}

export function createTipsterAccountHandlers(services: MemberServicesSource = getMemberServices) {
  return {
    GET: memberRoute(async ({ request, services: resolved, member }) => {
      if (member!.blocked || !resolved.tipsters) return json({ message: "Tipster services are unavailable." }, 403);
      try {
        const administrator = member!.administrator === true && isMemberAdminPhone(member!.phone);
        const scope = new URL(request.url).searchParams.get("scope");
        const query = new URL(request.url).searchParams;
        if (scope === "payment-options") return json(await resolved.tipsters.paymentOptions(member!));
        if (scope === "builder") return json(await resolved.tipsters.builderAccess(member!.accountId, administrator));
        if (scope === "application") return json(await resolved.tipsters.readApplication(member!.accountId, administrator));
        if (scope === "purchases") return json({ purchases: await resolved.tipsters.purchasedSlips(member!) });
        if (scope === "bookmakers") return json({ items: await resolved.tipsters.searchBookmakers(member!.accountId, query.get("q") ?? "", administrator) });
        if (scope === "draft") {
          const access = await viewerContentAccessFromRequest(request);
          return json(await resolved.tipsters.readDraft(member!, query.get("id") ?? "", access.tier === "full", administrator));
        }
        return json(await resolved.tipsters.dashboard(member!, administrator));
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
      if ((body.action === "buy-slip" || body.action === "slip-code") && resolved.checkout && !await resolved.checkout.allow(member!, clientAddress(request.headers)))
        return json({ message: "Too many checkout attempts. Try later." }, 429);
      try {
        const administrator = member!.administrator === true && isMemberAdminPhone(member!.phone);
        switch (body.action) {
          case "apply": return json(await resolved.tipsters.submitApplication(member!, body.application));
          case "save-draft": return json(await resolved.tipsters.saveDraft(member!, body.draft, typeof body.id === "string" ? body.id : undefined, body.codes, administrator));
          case "publish": {
            const access = await viewerContentAccessFromRequest(request);
            return json(await resolved.tipsters.publishDraft(member!, String(body.id ?? ""), body.confirmed === true, access.tier === "full", administrator));
          }
          case "bookmaker-codes": return json(await resolved.tipsters.manageBookmakerCodes(member!.accountId, String(body.code ?? ""), body.codes,
            administrator));
          case "generate-booking-code": {
            if (!administrator) return json({ message: "Automatic code generation is available to administrators only." }, 403);
            const input = { ...body };
            delete input.action;
            return json(await resolved.tipsters.generateBookingCode(member!, input, async () => {
              const current = await resolved.sessions?.verify(readCookie(request, memberCookieName(resolved.config.production)), { touch: false });
              return current?.accountId === member!.accountId && !current.blocked && current.administrator === true && isMemberAdminPhone(current.phone);
            }));
          }
          case "delete-draft": return json(await resolved.tipsters.deleteDraft(member!, String(body.id ?? ""), administrator));
          case "copy-slip-to-draft": return json(await resolved.tipsters.forkPublishedSlip(member!, String(body.code ?? ""), administrator));
          case "unpublish-slip": return json(await resolved.tipsters.unpublishOwnedSlip(member!, String(body.code ?? ""), administrator));
          case "delete-slip": return json(await resolved.tipsters.deleteOwnedSlip(member!, String(body.code ?? ""), administrator));
          case "request-payout": return json(await resolved.tipsters.requestPayout(member!, body.amountUgx, administrator));
          case "check-purchase": return json(await resolved.tipsters.checkPurchase(member!, String(body.code ?? "")));
          case "slip-code": {
            if (!resolved.checkout || typeof body.code !== "string" || typeof body.requestKey !== "string"
              || !(await resolved.tipsters.paymentOptions(member!)).alternatePayerAvailable) return json({ message: "Invalid request." }, 400);
            const result = await resolved.checkout.sendSlipCode(member!, body.requestKey, body.code, body.alternatePhone);
            return result.ok ? json(result.value) : json({ message: result.message }, 400);
          }
          case "buy-slip": return json(await resolved.tipsters.purchaseSlip(member!, { code: body.code, requestKey: body.requestKey,
            payerRoute: body.payerRoute, challengeId: body.challengeId, otp: body.otp, confirmed: body.confirmed === true,
            origin: flutterwaveCheckoutOrigin(request, resolved.checkout?.flutterwaveMode ?? null, resolved.checkout?.flutterwaveHostedOrigin) }));
          default: return json({ message: "Unknown tipster action." }, 400);
        }
      } catch (error) { return errorResponse(error); }
    }, { services, access: "account", anonymousStatus: async request => {
      try {
        const bytes = await readLimitedBody(request, 32 * 1024, { deadlineMs: 5_000 });
        if (bytes && JSON.parse(new TextDecoder().decode(bytes))?.action === "generate-booking-code") return 401;
      } catch { /* Keep the existing refusal for all other actions. */ }
      return 403;
    } }),
  };
}

export function createPrivateSlipHandlers(services: MemberServicesSource = getMemberServices) {
  return {
    GET: memberRoute(async ({ request, services: resolved, member }) => {
      if (member!.blocked || !resolved.tipsters) return json({ message: "Private slips are unavailable." }, 403);
      try {
        const id = new URL(request.url).searchParams.get("id");
        if (id) return json(await resolved.tipsters.readPrivateSlip(member!, id));
        return json({ slips: await resolved.tipsters.privateSlips(member!.accountId, memberCountry(member!.phone)) });
      }
      catch (error) { return errorResponse(error); }
    }, { services, access: "account" }),
    POST: memberRoute(async ({ request, services: resolved, member }) => {
      if (member!.blocked || !resolved.tipsters) return json({ message: "Private slips are unavailable." }, 403);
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
      try {
        if (body.action === "save") return json(await resolved.tipsters.savePrivateSlip(member!, body.selections,
          typeof body.id === "string" ? body.id : undefined, body.codes));
        if (body.action === "delete") return json(await resolved.tipsters.deletePrivateSlip(member!, String(body.id ?? "")));
        if (body.action === "publish" || body.action === "sell")
          return json({ message: "Private slips cannot be published or sold." }, 403);
        return json({ message: "Unknown private-slip action." }, 400);
      } catch (error) { return errorResponse(error); }
    }, { services, access: "account" }),
  };
}

export function createTipsterSlipFeedHandler(services: MemberServicesSource = getMemberServices, access = viewerContentAccessFromRequest) {
  return async (request: Request): Promise<Response> => {
    try {
      const { tipsters, sessions, config } = await services();
      if (!tipsters) return json({ message: "Tipster slips are unavailable." }, 503);
      const query = new URL(request.url).searchParams;
      const before = query.get("before"), rawFilters = query.get("filters");
      if (rawFilters && rawFilters.length > tipsterFiltersMaximumLength) return json({ message: "Invalid tipster filters." }, 400);
      let filters: unknown;
      try { filters = rawFilters ? JSON.parse(rawFilters) : {}; }
      catch { return json({ message: "Invalid tipster filters." }, 400); }
      const member = await sessions?.verify(readCookie(request, memberCookieName(config.production)), { touch: false });
      const viewer = member && !member.blocked ? member : null;
      const contentAccess = await access(request);
      const wonFirst = prefersWonFirst(contentAccess);
      const page = await tipsters.publicFeed({ wonFirst, allDates: query.get("period") === "all", search: query.get("q") ?? "", status: query.get("status") ?? "all", filters,
        accountId: viewer?.accountId ?? null, signedIn: viewer !== null, fullAccess: contentAccess.tier === "full",
        admin: !!viewer?.administrator && isMemberAdminPhone(viewer.phone),
        sort: query.get("sort") ?? "live-first", ...(query.has("limit") && { limit: Number(query.get("limit")) }), ...(before ? { cursor: before } : {}),
        ...(query.has("from") ? { from: query.get("from")! } : {}), ...(query.has("to") ? { to: query.get("to")! } : {}),
        ...(query.has("start") ? { start: query.get("start")! } : {}), ...(query.has("end") ? { end: query.get("end")! } : {}) });
      return json({ ...page, signedIn: viewer !== null });
    } catch (error) { return errorResponse(error); }
  };
}

export function createTipsterFixtureSearchHandler(services: MemberServicesSource = getMemberServices) {
  return async (request: Request): Promise<Response> => {
    try {
      const { tipsters, sessions, config } = await services();
      if (!tipsters) return json({ message: "Fixture search is unavailable." }, 503);
      const member = await sessions?.verify(readCookie(request, memberCookieName(config.production)), { touch: false });
      if (!member || member.blocked) return json({ message: "Sign in to use Manual Build." }, 403);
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

export function createTipsterSlipReadHandler(services: MemberServicesSource = getMemberServices,
  access = viewerContentAccessFromRequest) {
  return async (request: Request, code: string): Promise<Response> => {
    try {
      const resolved = await services();
      if (!resolved.tipsters || !resolved.sessions) return json({ message: "Tipster slips are unavailable." }, 503);
      const member = await resolved.sessions.verify(readCookie(request, memberCookieName(resolved.config.production)));
      const viewer = member && !member.blocked ? member : null;
      const contentAccess = await access(request);
      const slip = await resolved.tipsters.readSlip(code, viewer?.accountId ?? null, contentAccess.tier === "full",
        !!viewer?.administrator && isMemberAdminPhone(viewer.phone), new URL(request.url).searchParams.get("summary") === "1");
      return json(slip);
    } catch (error) { return errorResponse(error); }
  };
}
