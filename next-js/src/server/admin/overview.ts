import "server-only";

import { getReportingDate, utcInstantFromEpochMilliseconds, type UtcInstant } from "../../domain/calendar.ts";
import type { AdminOverviewSnapshot } from "../../domain/admin-overview.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { createPaymentNoticeAdmin } from "./payment-notices.ts";
import { readFootballCoverage } from "./football-coverage.ts";
import { createUsers, revenueBounds } from "./users.ts";

export async function readAdminOverview(database: DatabaseRuntime, now: UtcInstant,
  competitionIds: readonly number[]): Promise<AdminOverviewSnapshot | null> {
  const [value, noticeCount, coverage] = await Promise.all([
    createUsers(database, () => now).overview().catch(() => null),
    createPaymentNoticeAdmin(database, () => now).attentionCount().catch(() => null),
    readFootballCoverage(database, now, competitionIds),
  ]);
  if (!value) return null;
  const dates = revenueBounds(now);
  const auditQuery = new URLSearchParams({ action: "uploads_busy", period: "custom",
    startDate: getReportingDate(utcInstantFromEpochMilliseconds(+dates.week)),
    endDate: getReportingDate(now) });
  return { overview: value, noticeCount, uploadAlertsHref: `/admin/audit?${auditQuery}`, coverage };
}
