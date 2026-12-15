import type { FootballCoverage } from "./football-coverage.ts";
import type { OwnerOverview } from "./owner-members.ts";

export const adminOverviewApi = "/api/admin/overview";

export type AdminOverviewSnapshot = Readonly<{
  overview: OwnerOverview;
  noticeCount: number | null;
  uploadAlertsHref: string;
  coverage: FootballCoverage;
}>;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function ownerOverview(value: unknown): value is OwnerOverview {
  if (!record(value) || !integer(value.pending) || !integer(value.active) || !integer(value.trials) ||
    !integer(value.busy) || !number(value.creditHeld) || !number(value.creditOwed) || !record(value.subscriptionSummary)) return false;
  const subscriptionSummary = value.subscriptionSummary;
  return ["today", "week", "month"].every((period) => {
    const summary = subscriptionSummary[period];
    return record(summary) && integer(summary.subscribers) && number(summary.revenue);
  });
}

function footballCoverage(value: unknown): value is FootballCoverage {
  if (!record(value) || !Array.isArray(value.archive) || !record(value.fixtures) ||
    !(value.odds === null || Array.isArray(value.odds))) return false;
  return value.archive.every((item) => record(item) && typeof item.phase === "string" && typeof item.status === "string") &&
    typeof value.fixtures.date === "string" && typeof value.fixtures.attemptFailed === "boolean";
}

export function parseAdminOverviewSnapshot(value: unknown): AdminOverviewSnapshot | null {
  if (!record(value) || !ownerOverview(value.overview) || !(value.noticeCount === null || integer(value.noticeCount)) ||
    typeof value.uploadAlertsHref !== "string" || !footballCoverage(value.coverage)) return null;
  return { overview: value.overview, noticeCount: value.noticeCount,
    uploadAlertsHref: value.uploadAlertsHref, coverage: value.coverage };
}
