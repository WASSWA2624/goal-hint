import "server-only";

import { emptyUserDirectoryQuery, userDirectoryPageSize, userSearchTerms, type UserDirectoryAccount, type UserDirectoryCursor,
  type UserDirectoryPage, type UserDirectoryQuery } from "../../domain/user-directory.ts";
import { normalizePhone } from "../../domain/phone.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { isMemberAdminPhone } from "../members/member-admin.ts";

const currentAccess = (at: Date) => ({ revokedAt: null, endsAt: { gt: at } }) satisfies Prisma.AccessCodeWhereInput;
const activeAccess = (at: Date) => ({ ...currentAccess(at), startsAt: { lte: at } }) satisfies Prisma.AccessCodeWhereInput;
const activeTrialAccess = (at: Date) => ({ ...activeAccess(at), source: "trial" }) satisfies Prisma.AccessCodeWhereInput;

/** SQL predicates compose before counting and paging. */
export function userDirectoryWhere(query: UserDirectoryQuery, at: Date): Prisma.MemberAccountWhereInput {
  const current = currentAccess(at);
  const active = activeAccess(at);
  const queued: Prisma.AccessCodeWhereInput = { ...current, startsAt: { gt: at } };
  const conditions: Prisma.MemberAccountWhereInput[] = [];
  if (query.status === "open") conditions.push({ erasedAt: null, blockedAt: null });
  else if (query.status === "blocked") conditions.push({ erasedAt: null, blockedAt: { not: null } });
  else if (query.status === "erased") conditions.push({ erasedAt: { not: null } });
  if (query.access === "active") conditions.push({ codes: { some: active } });
  else if (query.access === "active-trial") conditions.push({ codes: { some: activeTrialAccess(at) } });
  else if (query.access === "queued") conditions.push({ codes: { none: active, some: queued } });
  else if (query.access === "none") conditions.push({ codes: { none: current } });
  if (query.plan === "none") conditions.push({ codes: { none: { ...current, planId: { not: null } } } });
  else if (query.plan !== "all") {
    const packageFilter = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(query.plan)
      ? { planId: query.plan } : { planName: query.plan };
    conditions.push({ codes: { some: { ...current, ...packageFilter } } });
  }
  if (query.recent !== "all") conditions.push({ lastSignInAt: { gte: new Date(+at - Number(query.recent) * 86_400_000), lte: at } });
  for (const term of userSearchTerms(query.search)) {
    const reference = term.replace(/^[CP]-/iu, "");
    const alternatives: Prisma.MemberAccountWhereInput[] = [
      { phone: { contains: term } }, { id: { contains: term } }, { ownerNote: { contains: term } },
      { codes: { some: { OR: [{ reference: { contains: reference } }, { planName: { contains: term } }] } } },
      { submissions: { some: { reference: { contains: reference } } } },
    ];
    switch (term.toLowerCase()) {
      case "open": alternatives.push({ erasedAt: null, blockedAt: null }); break;
      case "blocked": alternatives.push({ erasedAt: null, blockedAt: { not: null } }); break;
      case "erased": alternatives.push({ erasedAt: { not: null } }); break;
      case "active": alternatives.push({ codes: { some: active } }); break;
      case "queued": alternatives.push({ codes: { none: active, some: queued } }); break;
    }
    conditions.push({ OR: alternatives });
  }
  return conditions.length ? { AND: conditions } : {};
}

/** Count and page in the same snapshot, fetching only the fields needed for the directory. */
export async function readUserDirectory(database: DatabaseRuntime, query: UserDirectoryQuery = emptyUserDirectoryQuery,
  requestedPage = 1, now: (() => number) | number = Date.now, after?: UserDirectoryCursor):
  Promise<UserDirectoryPage & Readonly<{ adminPhone?: string }>> {
  const at = new Date(typeof now === "function" ? now() : now), where = userDirectoryWhere(query, at);
  const trialsOnly = query.access === "active-trial";
  return timedRequestPhase("users-directory-transaction", () => database.transaction(async client => {
    const total = await timedRequestPhase("users-directory-count", () => client.memberAccount.count({ where }));
    const pages = Math.max(1, Math.ceil(total / userDirectoryPageSize));
    const page = Math.min(requestedPage, pages);
    const lastSignInAt = after ? new Date(after.lastSignInAt) : undefined;
    const window = after && lastSignInAt ? { AND: [where, { OR: [
      { lastSignInAt: { lt: lastSignInAt } }, { lastSignInAt, id: { gt: after.id } },
    ] }] } : where;
    const rows = total === 0 ? [] : await timedRequestPhase("users-directory-page", () => client.memberAccount.findMany({ where: window,
      orderBy: [{ lastSignInAt: "desc" }, { id: "asc" }], skip: after ? 0 : (page - 1) * userDirectoryPageSize,
      take: userDirectoryPageSize + Number(Boolean(after)),
      select: { id: true, phone: true, blockedAt: true, erasedAt: true, lastSignInAt: true } }));
    const hasMore = rows.length > userDirectoryPageSize;
    if (hasMore) rows.pop();
    // The earliest current period distinguishes active from queued with one result per account.
    const accountId = { in: rows.map(row => row.id) };
    const periods = rows.length && !trialsOnly ? await timedRequestPhase("users-directory-access", () => client.accessCode.groupBy({ by: ["accountId"],
      where: { ...currentAccess(at), accountId }, _min: { startsAt: true } })) : [];
    const trials = rows.length && trialsOnly
      ? await timedRequestPhase("users-directory-trials", () => client.accessCode.groupBy({ by: ["accountId"],
        where: { ...activeTrialAccess(at), accountId }, _max: { endsAt: true } })) : [];
    const firstStart = new Map(periods.map(period => [period.accountId, period._min.startsAt]));
    const trialEnd = new Map(trials.map(trial => [trial.accountId, trial._max.endsAt]));
    const accounts = rows.map<UserDirectoryAccount>(row => {
      const startsAt = firstStart.get(row.id);
      const trialEndsAt = trialEnd.get(row.id)?.toISOString();
      return { id: row.id, phone: row.phone, status: row.erasedAt ? "erased" : row.blockedAt ? "blocked" : "open",
        lastSignInAt: row.lastSignInAt.toISOString(), access: trialsOnly || (startsAt && startsAt <= at) ? "active" : startsAt ? "queued" : "none",
        ...(trialEndsAt ? { trialEndsAt } : {}) };
    });
    const phone = !accounts.length && query.search ? normalizePhone(query.search) : null;
    return { accounts, page, pages, total, asOf: at.toISOString(), ...(after ? { hasMore } : {}),
      ...(phone && isMemberAdminPhone(phone) ? { adminPhone: phone } : {}) };
  }, { isolationLevel: "RepeatableRead" }));
}
