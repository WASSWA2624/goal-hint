// Offline only. The prior fit stops on 20 December. Reconstruct context from
// exported regulation scores known before publication, never today's database.
import { readFileSync } from "node:fs";
import { reviewColumns, reviewNumber } from "../src/server/slips/ai-review.ts";
import { riskPicks, defaultRiskPolicy as policy } from "../src/domain/risk-policy.ts";
import { assessPick } from "../src/domain/selection-risk.ts";
import { settleSlipSelection } from "../src/domain/slip-settlement.ts";
import { summarizeMatch } from "../src/server/risk/match-context.ts";
import { wilsonInterval } from "../src/domain/selective-prediction.ts";
import { slipRiskContext } from "../src/server/risk/risk-service.ts";
import { selectAutomaticSlip } from "../src/domain/automatic-slip-selector.ts";
import { automaticBestSlipOddsBands } from "../src/domain/best-slip-odds-bands.ts";
import { bestSlipGenerationOpen, bestSlipFixtureWindow, bestSlipKickoffBufferMs } from "../src/domain/best-slip-publication-hour.ts";
import { getReportingDate } from "../src/domain/calendar.ts";

const from = Date.parse("2026-12-20T00:00Z");
const read = name => readFileSync(".goal-hint/risk-" + name + ".tsv", "utf8").trim().split(/\r?\n/u).map(line => line.split("\t"));
const catalogue = new Map(riskPicks.map(p => [p.marketKey + "/" + p.pickKey, p]));
const fixtures = new Map(), history = new Map(), dates = new Set();
for (const [fixtureId,kick,pub,result,competitionId,homeTeamId,awayTeamId,h,a,prices] of read("fixtures")) {
  const kickoffAt = kick * 1000, publishedAt = pub * 1000, availableAt = result * 1000;
  if (!(publishedAt < kickoffAt && kickoffAt < availableAt && Number.isInteger(+h) && Number.isInteger(+a))) continue;
  const row = { fixtureId, kickoffAt, availableAt, competitionId, homeTeamId, awayTeamId, homeGoals: +h, awayGoals: +a };
  if (!history.has(competitionId)) history.set(competitionId, new Map());
  history.get(competitionId).set(fixtureId, row);
  if (publishedAt < from) continue;
  dates.add(getReportingDate(publishedAt));
  const estimates = new Map();
  for (const raw of prices.split(",")) {
    const [key, outcome, p, confidence] = raw.split("/");
    const item = catalogue.get(key + "/" + outcome);
    if (item) estimates.set(item.outcome, { probability: +p, confidence: +confidence, family: item.marketFamily });
  }
  fixtures.set(fixtureId, { ...row, estimates, publishedAt });
}

const grade = (f, family, selection) => settleSlipSelection(family, selection, { status: "finished-regulation",
  cycleEligibility: { eligible: true }, regulationScore: { verified: true, period: "regulation-including-stoppage-time",
    home: f.homeGoals, away: f.awayGoals } }).status === "correct";
const all = [], contexts = new Map(), offers = new Map(), reasons = {};
for (const f of fixtures.values()) {
  const home = f.estimates.get("home-win"), away = f.estimates.get("away-win");
  const context = home && away ? summarizeMatch({ ...f, forecastAt: f.publishedAt },
    [...history.get(f.competitionId).values()].filter(row => row.availableAt < f.publishedAt), home.probability, away.probability) : null;
  if (context) contexts.set(f.fixtureId, context);
  for (const [selection, estimate] of f.estimates) {
    const pick = { ...estimate, selection, competition: { id: f.competitionId }, fixtureId: f.fixtureId,
      homeTeam: { id: f.homeTeamId }, awayTeam: { id: f.awayTeamId }, kickoffAt: f.kickoffAt,
      forecast: { publishedAt: f.publishedAt, revisionId: f.fixtureId } };
    const base = assessPick(pick, policy, f.publishedAt);
    if (!base.eligible) continue;
    const proposed = assessPick({ ...pick, context, enforceContext: true }, policy, f.publishedAt);
    if (proposed.reason) reasons[proposed.reason] = (reasons[proposed.reason] ?? 0) + 1;
    all.push({ ...pick, at: f.publishedAt, retained: proposed.eligible, won: grade(f, pick.family, selection) });
  }
}
for (const [,,id,selection,p,odds,kick,pub,confidence,,checked,expires,target,observed] of read("slips")) {
  const f = fixtures.get(id), stored = f?.estimates.get(selection);
  if (!stored || +kick !== f.kickoffAt || +pub !== f.publishedAt || Math.abs(stored.probability - p) > 1e-10 ||
    !(+checked > 0 && +target > 0 && +expires > +checked && +observed > 0 && +confidence >= 0 && +odds > 1)) continue;
  const at = Math.max(+checked, +observed, +pub);
  if (at >= +expires || at + bestSlipKickoffBufferMs > +kick) continue;
  offers.set([target,id,selection,at].join("/"), { ...stored, at, target, expires: +expires, selection, odds, fixtureId: id,
    homeTeam: { id: f.homeTeamId }, awayTeam: { id: f.awayTeamId }, competition: { id: f.competitionId },
    kickoffAt: +kick, forecast: { publishedAt: +pub, revisionId: id }, won: grade(f, stored.family, selection) });
}
function metrics(list) {
  let wins = 0, streak = 0, maxLosses = 0, gain = 0, brier = 0, predicted = 0;
  for (const p of list.toSorted((a,b) => a.at - b.at)) {
    wins += +p.won;
    streak = p.won ? 0 : streak + 1;
    maxLosses = Math.max(maxLosses, streak);
    if (p.odds) gain += p.won ? Number(p.odds) - 1 : -1;
    predicted += p.probability;
    brier += (p.probability - Number(p.won)) ** 2;
  }
  const n = list.length;
  return { n, wins, rate: n ? wins / n : null, interval: n ? wilsonInterval(wins,n,1.96) : null,
    maxLosses, meanPrediction: n ? predicted / n : null, brier: n ? brier / n : null,
    returnPerStake: n && list.every(p => p.odds) ? gain / n : null };
}
function replay(mode) {
  process.env.GOAL_HINT_CONTEXT_RISK = mode;
  const selected = [], generated = [], latest = new Map(), used = new Set(), counts = new Map(), slots = new Map();
  for (const pick of [...offers.values()].sort((a,b) => a.at - b.at)) {
    const { at, target } = pick, day = getReportingDate(at);
    const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
    const risk = slipRiskContext(policy, at, undefined, contexts);
    const assessment = risk.assess(pick);
    if (assessment.eligible) selected.push({ ...pick, conservative: assessment.conservative });
    latest.set([target,pick.fixtureId,pick.selection].join("/"),pick);
    if (!bestSlipGenerationOpen(day, at)) continue;
    for (const { id } of automaticBestSlipOddsBands) {
      const key = day + "/" + id;
      const identity = p => [key,p.fixtureId,p.selection].join("/");
      while ((slots.get(key) ?? 0) < 5) {
        const pool = [...latest.values()].filter(p => p.target === target && p.expires > at && !used.has(identity(p)) &&
          (counts.get(p.fixtureId) ?? 0) < policy.maximumRepetition && p.kickoffAt >= Math.max(startInclusive, at + bestSlipKickoffBufferMs)
          && p.kickoffAt < endExclusive);
        const { slip } = selectAutomaticSlip(id, pool, policy.maximumLegs, new Set(), () => true, -Infinity, 15000, risk);
        if (!slip) break;
        const legs = slip.selections;
        generated.push({ at, day, band: id, probability: risk.evaluate(slip).probability, odds: slip.totalOdds,
          won: legs.every(p => p.won), spanMinutes: (legs.at(-1).kickoffAt - legs[0].kickoffAt) / 60000 });
        for (const p of legs) { used.add(identity(p)); counts.set(p.fixtureId,(counts.get(p.fixtureId) ?? 0) + 1); }
        slots.set(key,(slots.get(key) ?? 0) + 1);
      }
    }
  }
  return { qualifiedOffers: metrics(selected),
    conservative: metrics(selected.map(p => ({ ...p, probability: p.conservative }))), highAtTwoOrFive: metrics(selected.filter(p => p.probability >= .9 && [2,5].includes(+p.odds))),
    slips: metrics(generated), byBand: Object.fromEntries(automaticBestSlipOddsBands.map(({id}) =>
      [id, metrics(generated.filter(slip => slip.band === id))])), spans: generated.map(s => s.spanMinutes),
    noSlipDays: [...dates].filter(day => !generated.some(s => s.day === day)).length };
}
// Retrospective feature-size study only. This mode never constructs a live
// request or combines picks for publication. Group by target and reporting day.
if (process.argv.includes("--review-features")) {
  const grouped = new Map(), full = [], compact = [], withoutContext = [];
  for (const p of [...offers.values()].sort((a,b) => a.at-b.at)) {
    const risk = assessPick({ ...p,context: contexts.get(p.fixtureId),enforceContext:true },policy,p.at);
    if (!risk.eligible) continue;
    const day = getReportingDate(p.at), key = p.target+"/"+day;
    const group = grouped.get(key) ?? { fixtures:new Map(),rows:[] };
    if (!group.fixtures.has(p.fixtureId)) group.fixtures.set(p.fixtureId,group.fixtures.size+1);
    const row = [group.rows.length+1,group.fixtures.get(p.fixtureId),riskPicks.findIndex(item => item.outcome===p.selection),
      p.probability,risk.conservative,1-risk.conservative,p.odds,risk.historicalSample,risk.sample,
      risk.context?.home.frequency,risk.context?.away.frequency,risk.context?.direct.frequency];
    group.rows.push(row);
    grouped.set(key,group);
    full.push({ probability:risk.conservative,won:p.won,at:p.at });
    compact.push({ probability:reviewNumber(risk.conservative),won:p.won,at:p.at });
    withoutContext.push({ probability:risk.baseline,won:p.won,at:p.at });
  }
  const payloads = [...grouped.values()].map(({rows}) => {
    const values = rows.map(r => r.map(v => typeof v === "string" ? v : reviewNumber(v)));
    return { verbose:JSON.stringify(rows.map(r => Object.fromEntries(reviewColumns.map((key,i) => [key,r[i] ?? null])))),
      full:JSON.stringify({pc:reviewColumns,p:rows}), compact:JSON.stringify({pc:reviewColumns,p:values}),
      reduced:JSON.stringify({pc:reviewColumns.slice(0,-3),p:values.map(r => r.slice(0,-3))}) };
  });
  console.log(JSON.stringify({ full:metrics(full),compact:metrics(compact),withoutContext:metrics(withoutContext),payloads }));
} else console.log(JSON.stringify({ days: [...dates].sort(), fixtures: fixtures.size, contexts: contexts.size, eligible: metrics(all),
  retained: metrics(all.filter(p => p.retained)), reasons, verifiedOffers: metrics([...offers.values()]),
  highAtTwoOrFive: metrics([...offers.values()].filter(p => p.probability >= .9 && [2,5].includes(+p.odds))),
  baseline: replay("off"), proposed: replay("enforce"), providerCalls: 0, historicalCost: null }, null, 2));
