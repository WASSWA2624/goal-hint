import type { Metadata } from "next";
import { CommunicationWorkspace } from "@/components/admin/communication-workspace";
import { parseCommunicationQuery } from "@/components/admin/communication-admin-state";
import { adminPageGate } from "@/server/admin/admin-http";
import { uuid } from "@/server/admin/codes-http";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";

export const metadata: Metadata = { title: "Communications · Admin · Goal Hint" };

export default async function AdminCommunicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await adminPageGate(searchParams);
  if (!page.owner) redirectToAccountLogin();
  const params = await searchParams;
  return <CommunicationWorkspace initialQuery={parseCommunicationQuery(params)} {...(uuid(params.id) ? { initialId: params.id } : {})} />;
}
