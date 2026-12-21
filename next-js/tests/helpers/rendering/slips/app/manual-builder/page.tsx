import { BuilderAccess } from "@/components/slips/tipster-builder-actions";
import { TipsterManualBuilder } from "@/components/slips/tipster-manual-builder";
import { PublicShell } from "@/app/_components/public-shell";
import { today } from "../stored";
import { parseFeedQuery } from "@/domain/feed-query";

export default async function ManualBuilderRenderingFixture({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { draft } = await searchParams;
  const initialQuery = parseFeedQuery(new URLSearchParams({ date: today, status: "scheduled", picks: "all", futureOnly: "1",
    sort: "kickoff", dir: "asc" }), { today, locale: "en" });
  return <PublicShell locale="en" today={today} current="slips" app compact>
    <h1>Builder · Manual Build</h1>
    <BuilderAccess manualSelected>
      <TipsterManualBuilder providerOdds {...(draft ? { draftId: draft } : {})} locale="en" today={today} initialQuery={initialQuery} initialFeed={{ data: null, error: null }} />
    </BuilderAccess>
  </PublicShell>;
}
