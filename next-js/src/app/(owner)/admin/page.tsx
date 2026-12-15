import type { Metadata } from "next";
import { Suspense } from "react";
import { getShellInstant } from "@/app/_components/shell-time";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";
import { AdminOverviewLive, OverviewLoading } from "@/components/admin/owner-reports";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { Notice } from "@/components/analytics/dashboard/dashboard-styles";
import { adminPageGate } from "@/server/admin/admin-http";
import { getRuntimePolicy } from "@/server/config/runtime-policy";
import type { DatabaseRuntime } from "@/server/database/client";
import { LoadingTheme } from "@/styles/loading-theme";
import { readAdminOverview } from "@/server/admin/overview.ts";

export const metadata: Metadata = { title: "Admin · Goal Hint" };

/** Server-side gate: shared account login when signed out, the dashboard when signed in. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await adminPageGate(searchParams);
  if (!page.owner) redirectToAccountLogin();
  const { database } = page.services;
  return <>
    <VisuallyHidden as="h1">Overview</VisuallyHidden>
    <LoadingTheme>
      <Suspense fallback={<OverviewLoading />}>
        {database ? <OverviewMetrics database={database} /> : <Notice $tone="error">Member storage is unavailable.</Notice>}
      </Suspense>
    </LoadingTheme>
  </>;
}

async function OverviewMetrics({ database }: { database: DatabaseRuntime }) {
  const now = await getShellInstant();
  const snapshot = await readAdminOverview(database, now, getRuntimePolicy().choices.competitionIds ?? []);
  if (!snapshot) return <Notice $tone="error">Member storage is unavailable.</Notice>;
  return <AdminOverviewLive initial={snapshot} />;
}
