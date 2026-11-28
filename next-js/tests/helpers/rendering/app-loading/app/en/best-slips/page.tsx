import { cookies } from "next/headers";
import { createBestSlipsRoute } from "@/app/_components/best-slips-route";
import { getReportingDate, utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import { emptySlipBrowsePage } from "@/domain/slip-browse-window";
import { pageMetadata } from "@/server/seo/metadata";
import { archiveFixture } from "../../archive-fixture";

export const dynamic = "force-dynamic";
export const metadata = pageMetadata({ title: "Synthetic Best Slips loading", description: "Synthetic Best Slips", path: "/en/best-slips" });
const route = createBestSlipsRoute({ access: async () => ({ tier: "free", signedIn: false, mode: "off" }),
  read: async query => {
    await new Promise(resolve => setTimeout(resolve, 1_800));
    const day = getReportingDate(utcInstantFromEpochMilliseconds(Date.now()));
    const profile = await cookies();
    if (profile.get("synthetic-best-slips-unavailable")?.value === "1") {
      return emptySlipBrowsePage(day, query, "data-unavailable");
    }
    return archiveFixture(query, profile.get("synthetic-best-slips-epoch")?.value);
  } });

export default function Page(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return route.Page({ ...props, params: Promise.resolve({ locale: "en" }) });
}
