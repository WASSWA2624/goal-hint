import "server-only";
import { z } from "zod";
import { createAccessCodes } from "../members/access-codes.ts";
import { createPasswordRecovery } from "../members/password-recovery.ts";
import { normalizePhone } from "../../domain/phone.ts";
import { handleUserAccessAction, handleUserAccessHistory } from "./user-access.ts";
import { readUserRecordSection } from "./user-records.ts";
import { json } from "../http/private-http.ts";
import { authCopy } from "../../i18n/messages/auth.ts";
import { readJsonBody, type AdminContext } from "./admin-http.ts";
import { createUsers } from "./users.ts";
import { parseUserDirectoryCursor, parseUserDirectoryPage, parseUserDirectoryQuery, userDirectoryBackgroundRefreshHeader,
  userDirectoryPageSize } from "../../domain/user-directory.ts";
import { readUserDirectory } from "./user-directory.ts";
import { codeAnswer, invalidAction, readManualGrant, storageUnavailable, uuid } from "./codes-http.ts";
import { auditTextErrors } from "./audit.ts";
import { requireOwner } from "./owner-auth.ts";

const accessActions = new Set(["grant-access", "manage-trial", "extend-access-period", "revoke-access-period"]);
const userActions = new Set(["grant", "password-reset", "change-number", "edit-login", "credit-adjust", "sign-out-selected", "sign-out-all", "auto-renew-off", "block", "unblock", "erase", "delete", ...accessActions]);
const editLoginInput = z.strictObject({
  action: z.literal("edit-login"), confirmed: z.literal(true), expectedPhone: z.string().max(25), resetPassword: z.boolean(),
  change: z.strictObject({ newPhone: z.string().max(40), verifiedBy: z.enum(["old-number", "payment-details"]), requestId: z.uuid() }).optional(),
}).refine(input => input.change !== undefined || input.resetPassword);

async function editLogin({ owner, services }: AdminContext, id: string, body: Record<string, unknown>) {
  const parsed = editLoginInput.safeParse(body);
  if (!parsed.success || !services.database) return invalidAction();
  const { change, resetPassword } = parsed.data;
  const expectedPhone = normalizePhone(parsed.data.expectedPhone);
  if (!expectedPhone) return invalidAction();
  if (resetPassword && !owner.memberAccountId) return json({ message: authCopy.passwordRequestAdminRequired }, 401);
  let targetId = id, targetPhone = expectedPhone;
  if (change) {
    const proposed = normalizePhone(change.newPhone);
    if (!proposed || proposed === expectedPhone) return invalidAction();
    const result = await createAccessCodes({ database: services.database, config: services.config }).changeNumber(id, {
      newPhone: proposed, verifiedBy: change.verifiedBy, loginChange: { expectedPhone, requestId: change.requestId.toLowerCase() },
    }, owner.username);
    if (!result.destinationAccountId) return codeAnswer(result);
    targetId = result.destinationAccountId;
    targetPhone = proposed;
  }
  if (resetPassword && owner.memberAccountId) {
    const recovery = createPasswordRecovery({ database: services.database, config: services.config });
    try {
      const result = await recovery.openForUser(targetId, owner.memberAccountId, targetPhone);
      if (result.status === "ok") return json({ status: "saved", phoneChanged: !!change, requestId: result.requestId });
      if (!change) return json({ message: result.message }, 409);
      return json({ status: "saved", phoneChanged: true, recoveryError: "The destination account is ineligible for password recovery. A new number without a password must complete the existing registration flow." });
    } catch (error) {
      if (!change) throw error;
      return json({ status: "saved", phoneChanged: true, recoveryRetry: true, recoveryError: "Password Requests is temporarily unavailable. You can retry this request safely." });
    }
  }
  return json({ status: "saved", phoneChanged: true });
}
const userId = (request: Request) => new URL(request.url).pathname.match(/\/users\/([^/]+)$/u)?.[1];

/** A background directory read verifies the current session without renewing it. */
export const isBackgroundUserDirectoryRefresh = (request: Request) => request.headers.get(userDirectoryBackgroundRefreshHeader) === "background";

export function createUserHandlers() {
  return {
    async GET(context: AdminContext) {
      const { request, services } = context;
      const id = userId(request);
      if (!uuid(id)) return invalidAction();
      if (!services.database) return storageUnavailable();
      try {
        const params = new URL(request.url).searchParams;
        const section = params.get("section");
        if (section === "access-history") return await handleUserAccessHistory(context, id.toLowerCase());
        if (section !== null) return await readUserRecordSection(services.database, id.toLowerCase(), params);
        const detail = await createUsers(services.database).detail(id.toLowerCase(), { workspace: params.get("view") === "workspace" });
        return detail ? json({ detail }) : json({ message: "This user could not be found." }, 404);
      } catch { return storageUnavailable(); }
    },
    async POST(context: AdminContext) {
      const { services, owner, request } = context;
      const read = await readJsonBody(request); if ("refusal" in read) return read.refusal;
      const body = read.body, id = userId(request);
      if (id === undefined ? body.action !== undefined : !uuid(id) || typeof body.action !== "string" || !userActions.has(body.action)) return invalidAction();
      if (!services.database) return storageUnavailable();
      try {
        if (id === undefined) {
          const { page: requestedPage, after, ...filters } = body;
          const query = parseUserDirectoryQuery(filters), page = parseUserDirectoryPage(requestedPage);
          const cursor = parseUserDirectoryCursor(after);
          if (!query || page === null || (after !== undefined && !cursor)) return invalidAction();
          return json(await readUserDirectory(services.database, query, page, Date.now, cursor ?? undefined));
        }
        if (typeof body.action === "string" && accessActions.has(body.action)) return await handleUserAccessAction(context, id.toLowerCase(), body);
        if (body.action === "edit-login") return await editLogin(context, id.toLowerCase(), body);
        if (body.action === "grant") {
          const grant = readManualGrant(body);
          if (!grant) return invalidAction();
          return codeAnswer(await createAccessCodes({ database: services.database, config: services.config }).manual({ accountId: id, ...grant }, owner.username));
        }
        if (body.action === "password-reset") {
          if (Object.keys(body).length !== 1) return invalidAction();
          if (!owner.memberAccountId) return json({ message: authCopy.passwordRequestAdminRequired }, 401);
          const recovery = createPasswordRecovery({ database: services.database, config: services.config });
          const result = await recovery.openForUser(id.toLowerCase(), owner.memberAccountId);
          return result.status === "ok" ? json({ status: "saved", requestId: result.requestId }) : json({ message: result.message }, 409);
        }
        if (body.action === "change-number") {
          if (body.confirmed !== true || typeof body.newPhone !== "string" || !["old-number", "payment-details"].includes(String(body.verifiedBy))) return invalidAction();
          return codeAnswer(await createAccessCodes({ database: services.database, config: services.config }).changeNumber(id, { newPhone: body.newPhone, verifiedBy: body.verifiedBy as "old-number" | "payment-details" }, owner.username));
        }
        // A credit correction names its signed amount and can record a reason in the member's ledger.
        if (body.action === "credit-adjust") {
          if (body.confirmed !== true || typeof body.amount !== "number" || body.note !== undefined && typeof body.note !== "string") return invalidAction();
          if (body.requestId !== undefined && !uuid(body.requestId) || body.expectedBalanceUgx !== undefined && !Number.isSafeInteger(body.expectedBalanceUgx)) return invalidAction();
          return codeAnswer(await createAccessCodes({ database: services.database, config: services.config }).adjustCredit(id.toLowerCase(), body.amount, typeof body.note === "string" ? body.note : "", owner.username, {
            ...(typeof body.requestId === "string" ? { requestId: body.requestId.toLowerCase() } : {}),
            ...(typeof body.expectedBalanceUgx === "number" ? { expectedBalanceUgx: body.expectedBalanceUgx } : {}),
          }));
        }
        if (typeof body.action !== "string" || ["erase", "delete"].includes(body.action) && body.confirmed !== true) return invalidAction();
        return codeAnswer(await createUsers(services.database, Date.now, services.config).action(id, body.action, body.value, owner.username));
      } catch { return storageUnavailable(); }
    },
  };
}

const batchSelection = {
  accountIds: z.array(z.uuid().transform(id => id.toLowerCase())).min(1).max(userDirectoryPageSize),
  confirmed: z.literal(true),
  count: z.int().min(1).max(userDirectoryPageSize),
};
const bulkAction = z.union([
  z.strictObject({ ...batchSelection, action: z.literal("grant"), requestId: z.uuid().transform(id => id.toLowerCase()),
    note: z.string().trim().min(1).max(200), planId: z.uuid().optional(), days: z.int().min(1).max(366).optional() }),
  z.strictObject({ ...batchSelection, action: z.enum(["block", "unblock"]), value: z.string().trim().min(1).max(200) }),
  z.strictObject({ ...batchSelection, action: z.enum(["sign-out-all", "erase", "delete"]) }),
]);

type BulkResult = Readonly<{ accountId: string; status: "saved" }> | Readonly<{ accountId: string; status: "failed"; message: string }>;

/** Each account repeats the administrator check and has an independent target transaction. */
export function createUserBulkHandler({ authorize = requireOwner } = {}) {
  return async ({ request, services, owner }: AdminContext): Promise<Response> => {
    if (!services.database) return storageUnavailable();
    if (!owner.memberAccountId) return json({ message: authCopy.manageUsersAdminRequired }, 401);
    const read = await readJsonBody(request);
    if ("refusal" in read) return read.refusal;
    const parsed = bulkAction.safeParse(read.body);
    if (!parsed.success) return invalidAction();
    const input = parsed.data;
    if (input.accountIds.length !== input.count || new Set(input.accountIds).size !== input.count
      || input.action === "grant" && !!input.days === !!input.planId) return invalidAction();
    if ("value" in input && auditTextErrors({ reason: input.value })) {
      return json({ message: "Use a reason without phone numbers or access codes." }, 400);
    }

    const users = createUsers(services.database, Date.now, services.config);
    const codes = createAccessCodes({ database: services.database, config: services.config });
    const results: BulkResult[] = [];
    for (const accountId of input.accountIds) {
      try {
        const administrator = await authorize(services, request);
        if (administrator?.memberAccountId !== owner.memberAccountId) {
          results.push({ accountId, status: "failed", message: authCopy.administratorSessionEnded });
          continue;
        }
        const outcome = input.action === "grant"
          ? await codes.manual({ accountId, requestId: input.requestId, note: input.note, amountReceivedUgx: 0,
            ...(input.planId ? { planId: input.planId } : { durationDays: input.days! }) }, owner.username)
          : await users.action(accountId, input.action, "value" in input ? input.value : undefined, owner.username, owner.memberAccountId);
        results.push("message" in outcome ? { accountId, status: "failed", message: outcome.message } : { accountId, status: "saved" });
      } catch {
        results.push({ accountId, status: "failed", message: "The change could not be confirmed for this account. Refresh before trying again." });
      }
    }
    const succeeded = results.filter(result => result.status === "saved").length;
    return json({ status: "completed", results, succeeded, failed: results.length - succeeded });
  };
}
