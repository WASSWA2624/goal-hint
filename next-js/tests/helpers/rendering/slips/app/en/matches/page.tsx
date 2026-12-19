import { createFeedRoute } from "@/app/_components/feed-route";
import { fullAccess } from "@/../tests/helpers/full-access";
import { now, syntheticFeed, syntheticLeagues } from "../../stored";

const route = createFeedRoute({
  resolveAccess: fullAccess, document: async () => false, instant: async () => now,
  read: async parameters => ({ ...syntheticFeed(parameters), leagues: syntheticLeagues }),
});

export default function MatchesFixture({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return route.Page({ params: Promise.resolve({ locale: "en" }), searchParams });
}
