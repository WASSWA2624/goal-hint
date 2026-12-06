import type { Metadata } from "next";
import { CommunicationEditor } from "@/components/admin/communication-editor";
import { parseCommunicationQuery } from "@/components/admin/communication-admin-state";
import { adminPageGate } from "@/server/admin/admin-http";
import { uuid } from "@/server/admin/codes-http";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";

export const metadata: Metadata = { title: "Communication editor · Admin · Goal Hint" };

export default async function AdminCommunicationEditorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await adminPageGate(searchParams);
  if (!page.owner) redirectToAccountLogin();
  const params = await searchParams;
  const id = uuid(params.id) ? params.id : undefined;
  return <CommunicationEditor key={id ?? "new"} invalidId={params.id !== undefined && !id} returnQuery={parseCommunicationQuery(params)} {...(id ? { id } : {})} />;
}
