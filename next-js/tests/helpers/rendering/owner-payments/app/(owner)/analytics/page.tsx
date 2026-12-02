import RealPage from "@/app/(owner)/analytics/page";
import { seed } from "../../fixture";
import { analyticsServices } from "../../fixture-analytics";

export const dynamic = "force-dynamic";
export { metadata } from "@/app/(owner)/analytics/page";
export default async function Page({ searchParams }: Parameters<typeof RealPage>[0]) {
  Object.assign(seed(), { reporter: (await analyticsServices()).reporter });
  return <RealPage searchParams={searchParams} />;
}
