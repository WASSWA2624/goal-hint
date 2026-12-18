import { syntheticFeed, syntheticRecord, now } from "../../stored";

export const dynamic = "force-dynamic";
const manualRecords = Array.from({ length: 105 }, (_, index) => ({ ...syntheticRecord(index),
  fixtureId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}` }));

export function GET(request: Request) {
  const url = new URL(request.url), prefix = url.searchParams.get("prefix"), through = Number(url.searchParams.get("through"));
  const omitLeagues = url.searchParams.has("leagues");
  for (const key of ["leagues", "prefix", "through", "rebase"]) url.searchParams.delete(key);
  const parameters = Object.fromEntries(url.searchParams.entries());
  const feed = syntheticFeed(parameters, now, parameters.futureOnly === "1" ? manualRecords : undefined);
  const present = (page: typeof feed) => ({ ...page, leagues: omitLeagues ? [] : [
    { id: "synthetic-league", name: "Synthetic League", country: "Synthetic Country", logoUrl: null, fixtures: page.total }],
    access: { tier: "full", signedIn: true } });
  if (through) return Response.json({ pages: Array.from({ length: through - feed.page + 1 }, (_, index) =>
    present(syntheticFeed({ ...parameters, page: String(feed.page + index) }, now, parameters.futureOnly === "1" ? manualRecords : undefined))) });
  if (prefix) return Response.json({ prefix: prefix.split(":")[1], page: present(feed) });
  return Response.json(present(feed));
}
