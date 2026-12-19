import { officialBestPickDecisionVersion, type FeaturedPickDecision } from "../../../../../domain/official-best-pick.ts";
import { adminRoute } from "../../../../../server/admin/admin-http.ts";
import { json } from "../../../../../server/http/private-http.ts";
import { fittedGoalModelVersion } from "../../../../../server/intelligence/fitted-goals-model.ts";
import { readFrozenLocalFeaturedPicks } from "../../../../../server/matches/frozen-featured-picks.ts";
import { readOfficialBestPickFixtureHistory } from "../../../../../server/matches/official-best-pick-store.ts";
import { historyId } from "../../../../../server/predictions/history-input.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ultraSafeThreshold = 0.95;
const dixonColesVersion = fittedGoalModelVersion();

function ultraSafeObservation(decision: FeaturedPickDecision | null) {
  if (decision?.version !== officialBestPickDecisionVersion || decision.status !== "priced" ||
    decision.modelVersion !== dixonColesVersion) return null;
  return {
    status: "awaiting-calibration" as const,
    threshold: ultraSafeThreshold,
    probability: decision.probability,
    rawThresholdMet: decision.probability >= ultraSafeThreshold,
    calibratedProbability: null,
  };
}

export const GET = adminRoute(async ({ request, services }) => {
  const fixture = historyId.safeParse(new URL(request.url).searchParams.get("fixtureId"));
  if (!fixture.success) return json({ error: "invalid-fixture", message: "Supply a fixture ID." }, 400);
  const unavailable = () => json({ error: "unavailable", message: "Official prediction history is unavailable." }, 503);
  if (!services.database) return unavailable();
  try {
    return await services.database.transaction(async (tx) => {
      const [revisions, frozen, fixtureState] = await Promise.all([
        readOfficialBestPickFixtureHistory(tx, fixture.data), readFrozenLocalFeaturedPicks(tx, [fixture.data]),
        tx.footballFixture.findUnique({ where: { id: fixture.data }, select: { activeCycle: { select: { lockedSetId: true } } } }),
      ]);
      if (!fixtureState) return json({ error: "fixture-not-found", message: "Fixture not found." }, 404);
      const frozenRevisionId = frozen.has(fixture.data) ? fixtureState.activeCycle?.lockedSetId ?? null : null;
      const revisionIds = [...new Set([...revisions.map(({ revisionId }) => revisionId), ...(frozenRevisionId ? [frozenRevisionId] : [])])];
      const evidence = revisionIds.length ? await tx.predictionSet.findMany({ where: { id: { in: revisionIds } }, select: {
        id: true, evidenceSnapshotId: true, evidenceHash: true, evidenceCutoffAt: true, generationCompletedAt: true,
      } }) : [];
      const frozenDecision = frozen.get(fixture.data) ?? null;
      return json({ fixtureId: fixture.data, frozenDecision, frozenRevisionId, evidence,
        revisions: revisions.map(revision => ({ ...revision, ultraSafe: ultraSafeObservation(revision.decision) })),
        frozenUltraSafe: ultraSafeObservation(frozenDecision) });
    }, { isolationLevel: "RepeatableRead", maxWait: 2000, timeout: 5000 });
  } catch { return unavailable(); }
});
