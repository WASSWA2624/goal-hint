// Read-only retrospective scoring. Never invoke the model on known results.
import { pathToFileURL } from "node:url";
import { wilsonInterval } from "../src/domain/selective-prediction.ts";
import { slipSnapshotSchema, slipResultView, indexSlipResults } from "../src/domain/slip-snapshot.ts";
import { gradeBestSlipStudySlate } from "../src/server/slips/best-slip-study-results.ts";
import { readSlipForecastResults } from "../src/server/slips/slip-forecast.ts";
import { getRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { DatabaseRuntime } from "../src/server/database/client.ts";
import { loadOwnerApprovals, ownerEvidenceVerifier } from "../src/server/live/live-approvals.ts";

const ratio = (a,b) => b ? a/b : null;
export function scoreComparison(rows, arm) {
  const fixtures = new Set(), byBand = {};
  let wins = 0, losses = 0, unresolved = 0, voided = 0, total = 0, legs = 0, covered = 0;
  let brier = 0, loss = 0, graded = 0, gain = 0, elapsed = 0;
  for (const row of rows) {
    elapsed += row[arm+"Ms"];
    covered += Number(row[arm].length > 0);
    for (const { outcome, slip, results } of row[arm]) {
      total++;
      const band = byBand[row.band] ??= { total: 0, won: 0, lost: 0 };
      band.total++;
      if (outcome === "won") { wins++; band.won++; gain += Number(slip.totalOdds) - 1; }
      else if (outcome === "lost") { losses++; band.lost++; gain--; }
      else if (outcome === "void") voided++;
      else unresolved++;
      for (const pick of slip.selections) {
        legs++;
        fixtures.add(pick.fixtureId);
        const result = results.find(item => item.fixtureId === pick.fixtureId)?.outcome;
        if (result !== "correct" && result !== "incorrect") continue;
        const y = Number(result === "correct"), p = pick.probability;
        graded++;
        brier += (p-y)**2;
        loss -= Math.log(y ? p : 1-p);
      }
    }
  }
  const settled = wins + losses;
  return { total, settled, wins, losses, unresolved, voided, byBand, success: ratio(wins,settled),
    interval95: settled ? wilsonInterval(wins,settled,1.96) : null, returnPerUnit: ratio(gain,settled),
    graded, brier: ratio(brier,graded), logLoss: Number.isFinite(loss) ? ratio(loss,graded) : "infinite", legs, distinctFixtures: fixtures.size,
    coverage: ratio(covered,rows.length), meanSearchMs: ratio(elapsed,rows.length) };
}

export async function study(database) {
  const rows = [], seen = new Set(), requests = new Set();
  const [clock] = await database.query(tx => tx.$queryRaw`SELECT UTC_TIMESTAMP(3) AS at`);
  const at = +clock.at;
  let cursor = 0n, invalid = 0, repeated = 0;
  for (;;) {
    const page = await database.query(tx => tx.selectionRiskAudit.findMany({
      where: { kind: "slip-ai", id: { gt: cursor }, assessedAt: { lt: clock.at } },
      orderBy: { id: "asc" }, take: 25 }));
    if (!page.length) break;
    for (const record of page) {
      cursor = record.id;
      const paired = record.details?.details, captured = +record.assessedAt;
      if (!Array.isArray(paired?.local) || !Array.isArray(paired.assisted) ||
        ![...paired.local,...paired.assisted].every(slip => slipSnapshotSchema.safeParse(slip).success &&
          slip.selections.every(p => p.kickoffAt > captured && p.forecast?.publishedAt <= captured &&
            p.bookingQuote?.version === 3 && p.bookingQuote.checkedAt <= captured && p.bookingQuote.expiresAt > captured))) {
        invalid++;
        continue;
      }
      for (const trace of paired.trace) requests.add(trace.id);
      if (seen.has(record.referenceId)) { repeated++; continue; }
      seen.add(record.referenceId);
      const row = { ...paired, captured };
      for (const arm of ["local","assisted"]) {
        row[arm] = [];
        for (const slip of paired[arm]) {
          const results = indexSlipResults(await database.query(tx =>
            readSlipForecastResults(tx,slip.selections,at,{ editorial: true })))(slip);
          row[arm].push({ slip, outcome: gradeBestSlipStudySlate(slip,results),
            results: slipResultView(slip.id,"",slip,results)?.results ?? [] });
        }
      }
      rows.push(row);
    }
  }
  const ids = [...requests];
  let chargedNanoUsd = 0n, heldNanoUsd = 0n, billedRequests = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const expenses = await database.query(tx => tx.slipAiRequest.findMany({ where: { id: { in: ids.slice(i,i+100) } },
      select: { charged: true, reserved: true } }));
    for (const r of expenses) {
      billedRequests++;
      if (r.charged === null) heldNanoUsd += r.reserved;
      else chargedNanoUsd += r.charged;
    }
  }
  rows.sort((a,b) => a.captured - b.captured);
  const compare = chunk => ({ pairs: chunk.length, limited: chunk.filter(r => r.limited).length,
    fallback: chunk.filter(r => r.source === "local-fallback").length, local: scoreComparison(chunk,"local"),
    assisted: scoreComparison(chunk,"assisted"), meanReviewMs: ratio(chunk.reduce((n,r) => n + r.reviewMs,0),chunk.length) });
  return { at, invalid, repeated, billedRequests, chargedNanoUsd: String(chargedNanoUsd), heldNanoUsd: String(heldNanoUsd),
    overall: compare(rows), daily: Object.entries(Object.groupBy(rows,r => r.day)).map(([day,chunk]) => ({ day,...compare(chunk) })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = new DatabaseRuntime(getRuntimePolicy(),ownerEvidenceVerifier(loadOwnerApprovals()),true);
  try { console.log(JSON.stringify(await study(db))); }
  finally { await db.disconnect(); }
}
