import type { Metadata } from "next";
import { AnalyticsDashboard } from "@/components/analytics/dashboard/analytics-dashboard";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";
import { getReportingDate, utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import { reportParameters } from "@/domain/analytics";
import { analyticsDashboardQuery, readAnalyticsDashboardState } from "@/domain/analytics-range";
import { adminPageGate } from "@/server/admin/admin-http";
import { readInitialAnalyticsReport } from "@/server/analytics/analytics-http";

export const metadata: Metadata = {
  title: "Analytics · Goal Hint",
  robots: { index: false, follow: false, nocache: true },
};

const currentReportingDate = () => getReportingDate(utcInstantFromEpochMilliseconds(Date.now()));

/** Server-side gate: the dashboard (and every reporting API) requires a valid signed-in session. */
export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await adminPageGate();
  if (!page.owner) redirectToAccountLogin();
  const today = currentReportingDate();
  const values = await searchParams;
  const state = readAnalyticsDashboardState(today, { get: key => {
    const value = values[key];
    return (Array.isArray(value) ? value[0] : value) ?? null;
  } });
  const parameters = reportParameters(analyticsDashboardQuery(state));
  return <AnalyticsDashboard today={today} initial={{ state, parameters: parameters.toString(),
    result: readInitialAnalyticsReport(page.services.reporter, parameters) }} />;
}
