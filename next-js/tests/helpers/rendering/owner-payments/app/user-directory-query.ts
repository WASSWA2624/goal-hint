import type { Prisma } from "@/server/generated/prisma/client";
import type { FixtureState } from "./fixture";

export type UserDirectoryFixtureQuery = Prisma.MemberAccountFindManyArgs;
export type UserAccessFixtureGroup = Pick<Prisma.AccessCodeGroupByArgs, "where" | "_min" | "_max">;
type Row = Readonly<Record<string, unknown>>;
const object = (value: unknown): value is Row => value !== null && typeof value === "object" && !(value instanceof Date);
const conditions = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [value];
const comparable = (value: unknown): string | number | null => value instanceof Date ? +value
  : typeof value === "string" || typeof value === "number" ? value : null;

function scalarMatches(value: unknown, condition: unknown): boolean {
  if (condition === null) return value === null || value === undefined;
  if (!object(condition)) return value instanceof Date && condition instanceof Date ? +value === +condition : value === condition;
  return Object.entries(condition).every(([operator, target]) => {
    if (operator === "not") return !scalarMatches(value, target);
    if (operator === "equals") return scalarMatches(value, target);
    if (operator === "in") return Array.isArray(target) && target.some(item => scalarMatches(value, item));
    if (operator === "contains") return typeof value === "string" && typeof target === "string"
      && value.toLocaleLowerCase("en").includes(target.toLocaleLowerCase("en"));
    const left = comparable(value), right = comparable(target);
    if (left === null || right === null) return false;
    return operator === "gt" ? left > right : operator === "gte" ? left >= right
      : operator === "lt" ? left < right : operator === "lte" ? left <= right : false;
  });
}

function matches(row: Row, where: unknown): boolean {
  if (where === undefined) return true;
  if (!object(where)) return false;
  return Object.entries(where).every(([field, condition]) => {
    if (field === "AND") return conditions(condition).every(item => matches(row, item));
    if (field === "OR") return conditions(condition).some(item => matches(row, item));
    if (field === "NOT") return conditions(condition).every(item => !matches(row, item));
    if (field !== "codes" && field !== "submissions") return scalarMatches(row[field], condition);
    const related = row[field];
    return Array.isArray(related) && object(condition) && Object.entries(condition).every(([operator, terms]) => {
      const matching = related.some(item => object(item) && matches(item, terms));
      return operator === "some" ? matching : operator === "none" ? !matching
        : operator === "every" ? related.every(item => object(item) && matches(item, terms)) : false;
    });
  });
}

function ordered<T extends Row>(rows: T[], orderBy: unknown): T[] {
  if (!orderBy) return rows;
  return rows.sort((left, right) => {
    for (const order of conditions(orderBy)) {
      if (!object(order)) continue;
      for (const [field, direction] of Object.entries(order)) {
        const a = comparable(left[field]), b = comparable(right[field]);
        const difference = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
        if (difference) return difference * (direction === "desc" ? -1 : 1);
      }
    }
    return 0;
  });
}

function byAccount<T extends { accountId: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const existing = groups.get(row.accountId);
    if (existing) existing.push(row);
    else groups.set(row.accountId, [row]);
  }
  return groups;
}

function matchingAccounts(state: FixtureState, where: Prisma.MemberAccountWhereInput | undefined) {
  const codes = byAccount(state.codes), submissions = byAccount(state.payments);
  return state.accounts.map(row => ({ ...row, codes: codes.get(row.id) ?? [], submissions: submissions.get(row.id) ?? [] }))
    .filter(row => matches(row, where));
}

export function fixtureUserDirectoryCount(state: FixtureState, where: Prisma.MemberAccountWhereInput | undefined) {
  return matchingAccounts(state, where).length;
}

/** Exercise the real directory predicates and paging against isolated account, code and payment fixtures. */
export function fixtureUserDirectory(state: FixtureState, query: UserDirectoryFixtureQuery) {
  const rows = matchingAccounts(state, query.where), offset = query.skip ?? 0;
  return ordered(rows, query.orderBy).slice(offset, offset + (query.take ?? rows.length))
    .map(({ id, phone, blockedAt, erasedAt, lastSignInAt }) => ({ id, phone, blockedAt, erasedAt, lastSignInAt }));
}

export function fixtureUserAccessGroups(codes: readonly FixtureState["codes"][number][], query: UserAccessFixtureGroup) {
  const latest = query._max?.endsAt, groups = new Map<string, Date>();
  for (const code of codes) {
    if (!matches(code, query.where)) continue;
    const current = groups.get(code.accountId), candidate = latest ? code.endsAt : code.startsAt;
    if (!current || (latest ? candidate > current : candidate < current)) groups.set(code.accountId, candidate);
  }
  return Array.from(groups, ([accountId, date]) => latest
    ? { accountId, _max: { endsAt: date } }
    : { accountId, _min: { startsAt: date } });
}

export function fixtureUserExport(state: FixtureState, query: UserDirectoryFixtureQuery) {
  const rows = matchingAccounts(state, query.where);
  const sessionFilter = (query.select?._count as { select?: { sessions?: { where?: Prisma.MemberSessionWhereInput } } } | undefined)
    ?.select?.sessions?.where;
  const codeFilter = (query.select?.codes as Prisma.MemberAccount$codesArgs | undefined)?.where;
  return ordered(rows, query.orderBy).slice(0, query.take).map(row => ({
    ...row, createdAt: row.lastSignInAt, phoneVerifiedAt: null,
    _count: { sessions: state.devices.filter(device => device.accountId === row.id && device.unlocked
      && matches({ expiresAt: device.expiresAt }, sessionFilter?.expiresAt ? { expiresAt: sessionFilter.expiresAt } : undefined)).length },
    codes: ordered(row.codes.filter(code => matches(code, codeFilter)), [{ endsAt: "desc" }, { id: "desc" }]).slice(0, 1),
  }));
}
