import type { Metadata } from "next";
import { adminPageGate } from "@/server/admin/admin-http";
import { redirectToAccountLogin } from "@/server/members/account-login-redirect";
import { BookmakersEditor } from "@/components/admin/bookmakers-editor";

export const metadata: Metadata = { title: "Bookmakers · Admin · Goal Hint" };

export default async function AdminBookmakersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await adminPageGate(searchParams);
  if (!page.owner) redirectToAccountLogin();
  return <BookmakersEditor />;
}
