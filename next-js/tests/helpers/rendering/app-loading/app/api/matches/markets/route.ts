import { cookies } from "next/headers";
import { createMatchFeedMarketsHandler } from "@/server/matches/feed-markets-http";
import { guestHistoryFixture } from "../../../feed-fixture";

export const GET = createMatchFeedMarketsHandler(undefined, async () =>
  (await cookies()).has(guestHistoryFixture)
    ? { tier: "free", signedIn: false, mode: "free" }
    : { tier: "full", signedIn: false, mode: "off" });
