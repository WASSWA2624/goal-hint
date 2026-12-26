import { z } from "zod";
import { getDatabase } from "@/server/database/client";
import { viewerContentAccessFromRequest } from "@/server/members/viewer-access";
import { publicOddsEnabled } from "@/server/odds/public-odds-policy";
import { readAvailability } from "@/server/slips/availability-store";

export const dynamic = "force-dynamic";
const ids = z.array(z.uuid()).min(1).max(100);
const reply = (data: unknown, status = 200) => Response.json(data, { status,
  headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });

/** Read the working cache only. Never enqueue discovery from a browser request. */
export async function GET(request: Request) {
  const input = ids.safeParse(new URL(request.url).searchParams.getAll("id"));
  if (!input.success) return reply({}, 400);
  try {
    const viewer = await viewerContentAccessFromRequest(request);
    if (viewer.tier !== "full" || !publicOddsEnabled()) return reply({}, 403);
    const result = await getDatabase().query(async tx => {
      const at = Date.now();
      const fixtures = await tx.footballFixture.findMany({ where: { id: { in: input.data }, kickoff: { gt: new Date(at) } },
        select: { id: true, kickoff: true } });
      const occurrences = fixtures.flatMap(f => f.kickoff ? [{ fixtureId: f.id, kickoffAt: +f.kickoff }] : []);
      const { byFixture } = await readAvailability(tx, occurrences, viewer.country, at);
      return Object.fromEntries(occurrences.map(f => [f.fixtureId, { kickoffAt: f.kickoffAt, prices: byFixture.get(f.fixtureId) ?? {} }]));
    });
    const checked = await viewerContentAccessFromRequest(request);
    return checked.tier === "full" && checked.country === viewer.country ? reply(result) : reply({}, 403);
  } catch { return reply({}, 503); }
}
