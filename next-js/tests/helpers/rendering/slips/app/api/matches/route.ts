import { syntheticFeed, now } from "../../stored";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const parameters = Object.fromEntries(new URL(request.url).searchParams.entries());
  const feed = syntheticFeed(parameters, now);
  return Response.json({ ...feed, leagues: [{ id: "synthetic-league", name: "Synthetic League", country: "Synthetic Country", logoUrl: null, fixtures: 7 }],
    access: { tier: "full", signedIn: true } });
}
