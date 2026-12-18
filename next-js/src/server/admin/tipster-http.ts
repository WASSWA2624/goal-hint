import "server-only";

import { z } from "zod";
import { authCopy } from "../../i18n/messages/auth.ts";
import { json, readCookie } from "../http/private-http.ts";
import type { AdminContext } from "./admin-http.ts";
import { readJsonBody } from "./admin-http.ts";
import { memberCookieName } from "../members/member-sessions.ts";
import { verifyMemberAdminSession } from "../members/member-admin-access.ts";
import { createTipsterService, TipsterError } from "../tipsters/tipster-service.ts";

const uuid = z.uuid();
const fail = (status: number, message: string) => json({ error: "tipster-action", message }, status);

export function createAdminTipsterHandlers({ verify = verifyMemberAdminSession } = {}) {
  async function run({ request, services }: AdminContext) {
    if (!services.database) return fail(503, "Tipster storage is unavailable.");
    try {
      const owner = await verify(services, readCookie(request, memberCookieName(services.config.production)));
      if (!owner?.accountId) return fail(403, authCopy.administratorLoginAgain);
      const tipsters = createTipsterService(services.database);
      if (request.method === "GET") {
        const query = new URL(request.url).searchParams;
        if ([...query.keys()].some((key) => !["scope", "status", "id", "q", "verified", "publication", "joinedSince", "page"].includes(key)
          || query.getAll(key).length !== 1)) return fail(400, "Invalid tipster query.");
        const scope = query.get("scope") ?? "applications", status = query.get("status") ?? "all";
        const page = Number(query.get("page") ?? 1), id = query.get("id"), search = query.get("q") ?? "";
        if (!Number.isSafeInteger(page) || page < 1 || page > 10_000 || id !== null && !uuid.safeParse(id).success) return fail(400, "Invalid tipster page.");
        if (scope === "applications" && ["all", "pending", "approved", "rejected", "suspended"].includes(status)) {
          const verified = query.get("verified"), publication = query.get("publication"), joinedSince = query.get("joinedSince");
          return json(await tipsters.readAdminApplications(status, { search, page, ...(verified && { verified }), ...(publication && { publication }),
            ...(joinedSince && { joinedSince }) }));
        }
        if (scope === "detail" && id) return json(await tipsters.readAdminDetail(id));
        if (scope === "slips" && ["all", "draft", "published", "hidden", "suspended"].includes(status))
          return json(await tipsters.readAdminSlips({ search, state: status, page, ...(id && { id }) }));
        if (scope === "payouts" && ["all", "open", "requested", "approved", "processing", "paid", "failed", "cancelled"].includes(status))
          return json({ payouts: await tipsters.readAdminPayouts(status) });
        if (scope === "settings" && !query.has("status")) return json({ settings: await tipsters.readSettings() });
        return fail(400, "Invalid tipster query.");
      }
      const read = await readJsonBody(request, 8_192);
      if ("refusal" in read) return read.refusal;
      const body = read.body;
      switch (body.action) {
        case "review-application": {
          if (!uuid.safeParse(body.id).success || !["approved", "rejected", "suspended", "verify-payout"].includes(String(body.status))) return fail(400, "Invalid application action.");
          const result = await tipsters.reviewApplication(owner.accountId, String(body.id), body.status as "approved" | "rejected" | "suspended" | "verify-payout",
            typeof body.reason === "string" ? body.reason : undefined);
          return json(result);
        }
        case "review-payout": {
          if (!uuid.safeParse(body.id).success || typeof body.status !== "string") return fail(400, "Invalid payout action.");
          return json(await tipsters.reviewPayout(owner.accountId, String(body.id), body.status,
            typeof body.reason === "string" ? body.reason : undefined, typeof body.transactionRef === "string" ? body.transactionRef : undefined));
        }
        case "moderate-slip": {
          if (typeof body.code !== "string" || !/^[A-Z0-9]{6,24}$/u.test(body.code) || !["published", "hidden", "suspended"].includes(String(body.status)))
            return fail(400, "Invalid slip moderation action.");
          return json(await tipsters.moderateSlip(owner.accountId, body.code, body.status as "published" | "hidden" | "suspended",
            typeof body.reason === "string" ? body.reason : undefined));
        }
        case "profile-control": {
          if (!uuid.safeParse(body.id).success || body.control !== "publication" && body.control !== "payouts" || typeof body.restricted !== "boolean")
            return fail(400, "Invalid tipster control.");
          return json(await tipsters.setProfileControl(owner.accountId, String(body.id), body.control, body.restricted, String(body.reason ?? "")));
        }
        case "erase-slips": {
          if (body.confirmation !== "DELETE" || body.scope !== "selected" && body.scope !== "all"
            || body.id !== undefined && !uuid.safeParse(body.id).success
            || !Array.isArray(body.codes) || body.codes.length > 50 || body.codes.some(code => typeof code !== "string" || !/^TS[A-F0-9]{16}$/u.test(code))
            || body.scope === "selected" && !body.codes.length)
            return fail(400, "Choose slips, enter a reason and type DELETE.");
          return json(await tipsters.eraseSlips(owner.accountId, body.scope, body.codes, String(body.reason ?? ""),
            typeof body.id === "string" ? body.id : undefined));
        }
        case "delete-profile": {
          if (body.confirmation !== "DELETE" || !uuid.safeParse(body.id).success) return fail(400, "Choose a profile, enter a reason and type DELETE.");
          return json(await tipsters.deleteProfile(owner.accountId, String(body.id), String(body.reason ?? "")));
        }
        case "moderate-slips": {
          const codes = z.array(z.string().regex(/^TS[A-F0-9]{16}$/u)).min(1).max(50).safeParse(body.codes);
          const status = z.enum(["published", "hidden", "suspended"]).safeParse(body.status);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          if (!codes.success || !status.success || !reason || reason.length > 500) return fail(400, "Choose slips and enter a reason.");
          const results = [];
          for (const code of new Set(codes.data)) {
            try { results.push(await tipsters.moderateSlip(owner.accountId, code, status.data, reason)); }
            catch (error) { results.push({ code, status: "blocked", message: error instanceof TipsterError ? error.message : "The slip could not be updated." }); }
          }
          return json({ results });
        }
        case "bookmaker-codes":
          return json(await tipsters.manageBookmakerCodes(owner.accountId, String(body.code ?? ""), body.codes, true));
        case "update-settings": return json({ settings: await tipsters.updateSettings(owner.accountId, body.settings) });
        default: return fail(400, "Unknown tipster action.");
      }
    } catch (error) {
      if (error instanceof TipsterError) return fail(error.code === "not-found" ? 404 : 409, error.message);
      if (error instanceof RangeError) return fail(400, "Invalid tipster filter.");
      return fail(503, "Tipster service is temporarily unavailable.");
    }
  }
  return { GET: run, POST: run };
}
