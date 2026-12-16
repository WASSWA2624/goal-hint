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
        if ([...query.keys()].some((key) => !["scope", "status"].includes(key) || query.getAll(key).length !== 1)) return fail(400, "Invalid tipster query.");
        const scope = query.get("scope") ?? "applications", status = query.get("status") ?? "pending";
        if (scope === "applications" && ["pending", "approved", "rejected", "suspended"].includes(status))
          return json({ applications: await tipsters.readAdminApplications(status) });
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
        case "update-settings": return json({ settings: await tipsters.updateSettings(owner.accountId, body.settings) });
        default: return fail(400, "Unknown tipster action.");
      }
    } catch (error) {
      if (error instanceof TipsterError) return fail(error.code === "not-found" ? 404 : 409, error.message);
      return fail(503, "Tipster service is temporarily unavailable.");
    }
  }
  return { GET: run, POST: run };
}
