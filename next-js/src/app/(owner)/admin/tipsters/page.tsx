import type { Metadata } from "next";
import { adminPageGate } from "@/server/admin/admin-http";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";
import { createTipsterService } from "@/server/tipsters/tipster-service";
import { TipstersEditor } from "@/components/admin/tipsters-editor";

export const metadata: Metadata = { title: "Tipsters · Admin · Goal Hint" };

export default async function AdminTipstersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await adminPageGate(searchParams);
  if (!page.owner) redirectToAccountLogin();
  if (!page.services.database) return <TipstersEditor initial={null} />;
  const tipsters = createTipsterService(page.services.database);
  const [applications, payouts, settings] = await Promise.all([
    tipsters.readAdminApplications("pending").catch(() => null), tipsters.readAdminPayouts("open").catch(() => null),
    tipsters.readSettings().catch(() => null),
  ]);
  return <TipstersEditor initial={applications && payouts && settings ? { applications, payouts, settings } : null} />;
}
