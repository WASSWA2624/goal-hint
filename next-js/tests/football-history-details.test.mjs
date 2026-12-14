import assert from "node:assert/strict";
import test from "node:test";
import { getReportingDate } from "../src/domain/calendar.ts";
import { matchesRegulationTimeline } from "../src/server/football/fixture-event-evidence.ts";
import { createFootballHistoryDetails } from "../src/server/football/history-details.ts";
import { finalRegulationStatisticCounts } from "../src/server/settlement/final-implied-counts.ts";
import { catalogFixture } from "./helpers/catalog-fixtures.mjs";
import { resultProvider } from "./helpers/result-sync-fixtures.mjs";

const NOW = Date.parse("2026-11-12T02:00:00Z");
const KICKOFF = "2026-11-11T20:00:00.000Z";
const fixtureId = "53bf9ce7-7e07-4379-853e-5afff73aa966";
const statistics = (id, value) => ({ team: { id }, statistics: [{ type: "Corner Kicks", value }] });
const event = (elapsed) => ({ time: { elapsed, extra: null }, team: { id: 10 }, player: { name: "Synthetic player" },
  type: "Card", detail: "Yellow Card" });
const goal = (elapsed, id = 10, detail = "Normal Goal") => ({ ...event(elapsed), team: { id }, type: "Goal", detail });
const lineup = (id) => ({ team: { id }, formation: "4-4-2", startXI: [{ player: { id, name: "Synthetic player", number: 1, pos: "G", grid: "1:1" } }] });
const playerFacts = (id) => ({ team: { id }, players: [{ player: { id }, statistics: [{ games: { minutes: 90 } }] }] });

function fixture(overrides = {}) {
  const row = catalogFixture(101, { status: "FT", kickoff: KICKOFF, goals: { home: 1, away: 0 },
    score: { fulltime: { home: 1, away: 0 }, extratime: null, penalty: null }, ...overrides });
  row.fixture.referee = " Synthetic referee ";
  row.fixture.venue = { id: 12, name: "Synthetic stadium", city: "Synthetic city" };
  return row;
}

const scorelessFinal = { goals: { home: 0, away: 0 },
  score: { fulltime: { home: 0, away: 0 }, extratime: null, penalty: null } };

function harness(previousFacts = null, { eligible = true, onFinalDetails, previousArchive = null, scoreless = false,
  kickoff = KICKOFF, currentFixtureWorkDue } = {}) {
  let now = NOW, facts = previousFacts, archive = previousArchive;
  const provider = resultProvider({ now: () => now });
  const target = { fixtureId, externalId: 101n, competitionId: 39n, season: 2026, kickoffAt: new Date(kickoff), providerStatus: "FT",
    homeExternalId: 10n, awayExternalId: 20n, homeGoals: scoreless ? 0 : 1, awayGoals: 0,
    coverage: { "fixtures.events": true, "fixtures.statistics_fixtures": true, "fixtures.lineups": false, "fixtures.statistics_players": false } };
  const flags = () => ({ hasInfo: Boolean(facts?.venueName || facts?.referee), hasEventRows: Boolean(facts?.events?.length),
    hasEvents: Boolean(facts?.events?.length && matchesRegulationTimeline(facts.events, { ...target,
      homeExternalId: Number(target.homeExternalId), awayExternalId: Number(target.awayExternalId) })),
    hasStatistics: facts?.statistics?.length === 2 && facts.statistics.every((row) => row.statistics.length > 0),
    hasLineups: facts?.lineups?.length === 2 && facts.lineups.every((row) => row.startXI.length > 0),
    hasPlayers: facts?.playerStatistics?.length === 2 && facts.playerStatistics.every((row) => row.players.length > 0) });
  const classify = () => {
    const { hasEvents, hasEventRows, hasStatistics, hasLineups, hasPlayers } = flags();
    const sections = archive?.state.sections ?? {};
    const closed = getReportingDate(target.kickoffAt.getTime()) < getReportingDate(now);
    const stored = { events: hasEvents || closed && scoreless && !hasEventRows && sections.events === "known-empty",
      statistics: hasStatistics, lineups: hasLineups, players: hasPlayers };
    if (Object.values(stored).every(Boolean)) return "storedComplete";
    if (Object.entries(stored).every(([name, available]) => available || closed && sections[name] === "unsupported" &&
      (name !== "events" || !hasEventRows))) return "unsupported";
    if (archive?.nextCheckAt === null) return "legacy-exhausted";
    if (!archive || archive.nextCheckAt <= now) return "due";
    return ["quota-delayed", "temporarily-failed"].includes(archive.state.retry) ? archive.state.retry : "delayed";
  };
  const tx = {
    async $queryRaw(statement, id) {
      if (Array.isArray(statement)) {
        assert.match(statement.join("?"), /^SELECT id FROM FootballFixture/u);
        assert.equal(id, fixtureId);
        return [{ id }];
      }
      if (statement.sql.includes(" AS hasEventRows") && !statement.sql.includes(" AS fixtureId")) return [flags()];
      assert.match(statement.sql, /regulationVerifiedAt IS NOT NULL/u);
      assert.match(statement.sql, /NOT EXISTS \(SELECT 1 FROM FootballTeamProvider/u);
      if (statement.sql.includes("GROUP BY detailCoverage")) {
        if (!eligible) return [];
        const bucket = classify();
        return [{ detailCoverage: bucket === "storedComplete" ? "stored-complete" : bucket, fixtureCount: 1n,
          nextCheckAt: archive?.nextCheckAt ?? null }];
      }
      if (!eligible || statement.sql.includes("detail.nextCheckAt<=") && !["due", "legacy-exhausted"].includes(classify())) return [];
      if ((statement.sql.match(/f\.kickoff>=/gu)?.length ?? 0) > 1 &&
          getReportingDate(target.kickoffAt.getTime()) !== getReportingDate(now)) return [];
      return [{ ...target, ...flags(), archiveState: archive?.state ?? null, nextCheckAt: archive?.nextCheckAt ?? null }];
    },
    footballHistoryDetailState: {
      async upsert({ create, update }) { archive = archive ? { ...archive, ...update } : create; },
      async update({ data }) { archive = { ...archive, ...data }; },
    },
    fixtureFacts: {
      async findUnique() { return facts; },
      async upsert({ create, update }) { facts = facts ? { ...facts, ...update } : create; },
    },
  };
  const database = { async query(operation) { return operation(tx); }, async transaction(operation) { return operation(tx); } };
  const run = createFootballHistoryDetails({ database, adapter: provider.adapter.evidence, batchSize: 20, competitionIds: [39],
    now: () => now, providerDayEndsAt: () => NOW + 7 * 86_400_000, onFinalDetails, currentFixtureWorkDue });
  return { run, provider, get facts() { return facts; }, get archive() { return archive; }, advance(ms) { now += ms; } };
}

test("historical detail preserves saved facts, adds missing team and fixture information, and records terminal coverage", async () => {
  const retained = { events: [event(18), goal(41)], statistics: [statistics(10, 3), { team: { id: 20 }, statistics: [] }], venueName: "SYNTHETIC STADIUM" };
  const state = harness(retained);
  state.provider.state.rows = [fixture({ events: [...retained.events, event(60)],
    statistics: [statistics(20, 0), statistics(10, 9)], lineups: [], players: [] })];
  const result = await state.run({ maxRequests: 2 });
  assert.deepEqual(result, { status: "partial", requested: 1, received: 1, written: 1, completed: 1, deferred: 0, requests: 1, stopped: null,
    passComplete: true, fullyCovered: false, coverage: { eligible: 1, storedComplete: 0, unsupported: 1, exhausted: 0, delayed: 0, due: 0,
      pending: 0, quotaDelayed: 0, temporarilyFailed: 0, incomplete: 0, nextCheckAt: null } });
  assert.equal(state.provider.network[0].url.searchParams.get("ids"), "101");
  assert.deepEqual(state.facts.events, retained.events);
  assert.deepEqual(state.facts.statistics, [statistics(10, 3), statistics(20, 0)]);
  assert.equal(state.facts.venueName, "SYNTHETIC STADIUM");
  assert.equal(state.facts.venueExternalId, 12n);
  assert.equal(state.facts.venueCity, "Synthetic city");
  assert.equal(state.facts.referee, "Synthetic referee");
  assert.deepEqual(state.archive.state.sections, { info: "available", events: "available", statistics: "available", lineups: "unsupported", players: "unsupported" });
  assert.equal(state.archive.nextCheckAt, null);
  const repeat = await state.run({ maxRequests: 2 });
  assert.equal(repeat.requests, 0);
  assert.equal(repeat.status, "partial");
  assert.deepEqual(repeat.coverage, result.coverage);
});

test("verified FT counts reach the separate settlement projection from the exact response even when archival rows already exist", async () => {
  const captured = [];
  const state = harness({ statistics: [statistics(10, 3)] }, { async onFinalDetails({ fixtureId: id, detail, checkedAt }) {
    assert.equal(id, fixtureId); assert.equal(checkedAt, NOW);
    captured.push(finalRegulationStatisticCounts(detail));
    assert.deepEqual(finalRegulationStatisticCounts({ ...detail, status: "finished-extra-time", providerStatus: "AET" }), []);
    assert.deepEqual(finalRegulationStatisticCounts({ ...detail, matchStatistics: [detail.matchStatistics[0]] }), []);
    assert.deepEqual(finalRegulationStatisticCounts({ ...detail, regulationScore: { ...detail.regulationScore, verified: false } }), []);
    throw new Error("Synthetic optional settlement projection failure");
  } });
  state.provider.state.rows = [fixture({ events: [], statistics: [statistics(20, 0), statistics(10, 9)] })];
  const result = await state.run({ maxRequests: 2 });
  assert.equal(result.written, 1);
  assert.equal(result.requests, 1);
  assert.deepEqual(captured, [[{ metric: "corners", period: "full-time", scope: "regulation-including-stoppage-time",
    countingRule: "provider-reported-count-v1", verified: true, home: 9, away: 0 }]]);
  assert.deepEqual(state.facts.statistics, [statistics(10, 3), statistics(20, 0)]);
});

test("an uncorrelated fixture and a failed dispatch preserve facts and retry without inventing evidence", async () => {
  const state = harness(null, { scoreless: true });
  state.provider.state.rows = [fixture({ awayId: 99, events: [] })];
  const wrongTeam = await state.run({ maxRequests: 2 });
  assert.equal(wrongTeam.received, 0);
  assert.equal(state.facts, null);
  assert.equal(state.archive.state.attempts, 1);
  assert.equal(state.archive.state.observations, 0);
  assert.ok(Object.values(state.archive.state.sections).every((section) => section === "missing"));
  const waiting = await state.run({ maxRequests: 2 });
  assert.equal(waiting.requests, 0);
  assert.equal(waiting.passComplete, true);
  assert.equal(waiting.fullyCovered, false);
  assert.deepEqual(waiting.coverage, { eligible: 1, storedComplete: 0, unsupported: 0, exhausted: 0, delayed: 1, due: 0,
    pending: 0, quotaDelayed: 0, temporarilyFailed: 1, incomplete: 0, nextCheckAt: new Date(NOW + 15 * 60_000).toISOString() });

  state.advance(15 * 60_000);
  state.provider.state.status = 503;
  assert.equal((await state.run({ maxRequests: 2 })).written, 0);
  assert.equal(state.archive.state.attempts, 2);
  assert.equal(state.archive.state.observations, 0);
  assert.ok(state.archive.nextCheckAt);

  state.advance(30 * 60_000);
  state.provider.state.status = 200;
  state.provider.state.rows = [fixture({ ...scorelessFinal, events: [], statistics: [statistics(10, 1), statistics(20, 0)], lineups: [], players: [] })];
  assert.equal((await state.run({ maxRequests: 2 })).completed, 1);
  assert.equal(state.archive.state.sections.events, "known-empty");
  assert.equal(state.facts.events, undefined);
  assert.equal(state.archive.nextCheckAt, null);
});

test("historical detail pauses after repeated provider transport failures", async () => {
  const state = harness();
  state.provider.state.status = 503;
  const result = await state.run({ maxRequests: 10 }, () => state.advance(60 * 60_000));
  assert.equal(result.stopped, "provider-transport-unavailable");
  assert.equal(result.requests, 3);
  assert.equal(result.received, 0);
  assert.equal(result.fullyCovered, false);
  assert.equal(state.provider.network.length, 3);
});

test("legacy exhausted fixture details become retryable, and explicit empty sections can resolve them", async () => {
  const state = harness(null, { scoreless: true, previousArchive: { nextCheckAt: null, state: { version: 1, attempts: 3,
    observations: 3, reservation: null, sections: { info: "missing", events: "missing", statistics: "missing", lineups: "missing", players: "missing" } } } });
  const pending = await state.run({ maxRequests: 1 }, undefined, AbortSignal.abort());
  assert.equal(pending.coverage.due, 1);
  assert.equal(pending.coverage.exhausted, 1);
  assert.equal(pending.coverage.unsupported, 0);
  state.provider.state.rows = [fixture({ ...scorelessFinal, events: [], statistics: [statistics(10, 1), statistics(20, 0)], lineups: [], players: [] })];
  assert.equal((await state.run({ maxRequests: 1 })).completed, 1);
  assert.equal(state.archive.state.observations, 4);
  assert.equal(state.archive.nextCheckAt, null);
  const repeat = await state.run({ maxRequests: 1 });
  assert.equal(repeat.status, "partial");
  assert.equal(repeat.passComplete, true);
  assert.equal(repeat.fullyCovered, false);
  assert.equal(repeat.coverage.unsupported, 1);
  assert.equal(repeat.requests, 0);
  assert.equal(state.provider.network.length, 1);
});

test("quota deferral honors Retry-After and invalid or omitted blocks cannot establish provider unavailability", async () => {
  const state = harness();
  state.provider.state.respond = () => new Response(null, { status: 429, headers: { "Retry-After": "120" } });
  const denied = await state.run({ maxRequests: 1 });
  assert.equal(denied.stopped, "rate-limited");
  assert.equal(denied.coverage.quotaDelayed, 1);
  assert.equal(denied.coverage.nextCheckAt, new Date(NOW + 120_000).toISOString());
  assert.equal(state.archive.state.observations, 0);

  state.advance(120_000);
  delete state.provider.state.respond;
  state.provider.state.rows = [fixture({ events: [], statistics: [statistics(10, 1), statistics(20, 0)], players: [{}] })];
  const incomplete = await state.run({ maxRequests: 1 });
  assert.equal(incomplete.coverage.unsupported, 0);
  assert.equal(incomplete.coverage.incomplete, 1);
  assert.equal(state.archive.state.sections.lineups, "missing");
  assert.equal(state.archive.state.sections.players, "missing");
});

test("stored facts and a confirmed empty timeline can fully cover every tracked section", async () => {
  const state = harness({ statistics: [statistics(10, 1), statistics(20, 0)],
    lineups: [lineup(10), lineup(20)], playerStatistics: [playerFacts(10), playerFacts(20)] }, { scoreless: true });
  state.provider.state.rows = [fixture({ ...scorelessFinal, events: [] })];
  const result = await state.run({ maxRequests: 1 });
  assert.equal(result.status, "complete");
  assert.equal(result.passComplete, true);
  assert.equal(result.fullyCovered, true);
  assert.equal(result.stopped, null);
  assert.equal(result.requests, 1);
  assert.deepEqual(result.coverage, { eligible: 1, storedComplete: 1, unsupported: 0, exhausted: 0, delayed: 0, due: 0,
    pending: 0, quotaDelayed: 0, temporarilyFailed: 0, incomplete: 0, nextCheckAt: null });
  assert.equal((await state.run({ maxRequests: 1 })).requests, 0);
});

test("a legacy empty timeline for a scoring final is retried until an actual timeline is retained", async () => {
  const state = harness({ statistics: [statistics(10, 1), statistics(20, 0)] }, { previousArchive: { nextCheckAt: null,
    state: { version: 1, attempts: 1, observations: 1, reservation: null,
      sections: { info: "missing", events: "known-empty", statistics: "available", lineups: "unsupported", players: "unsupported" } } } });
  state.provider.state.rows = [fixture({ events: [] })];
  const retry = await state.run({ maxRequests: 1 });
  assert.equal(retry.completed, 0);
  assert.equal(retry.coverage.incomplete, 1);
  assert.equal(state.archive.state.sections.events, "missing");
  assert.equal(state.facts.events, undefined);
  state.advance(2 * 86_400_000);
  const timeline = { ...event(41), type: "Goal", detail: "Normal Goal" };
  state.provider.state.rows = [fixture({ events: [timeline] })];
  assert.equal((await state.run({ maxRequests: 1 })).completed, 1);
  assert.deepEqual(state.facts.events, [timeline]);
  assert.equal((await state.run({ maxRequests: 1 })).requests, 0);
});

test("a nonempty archived timeline stays partial until a compatible richer response accounts for the score", async () => {
  const card = event(18), recordedAt = new Date(NOW - 15 * 60_000);
  const state = harness({ events: [card], eventsRetrievedAt: recordedAt, statistics: [statistics(10, 1), statistics(20, 0)],
    lineups: [lineup(10), lineup(20)], playerStatistics: [playerFacts(10), playerFacts(20)] }, { previousArchive: { nextCheckAt: null,
    state: { version: 1, attempts: 1, observations: 1, reservation: null,
      sections: { info: "missing", events: "available", statistics: "available", lineups: "available", players: "available" } } } });
  state.provider.state.rows = [fixture({ events: [card, goal(44, 20)] })];
  const wrongSide = await state.run({ maxRequests: 1 });
  assert.equal(wrongSide.completed, 0);
  assert.equal(wrongSide.coverage.incomplete, 1);
  assert.equal(state.archive.state.sections.events, "partial");
  assert.deepEqual(state.facts.events, [card]);
  assert.deepEqual(state.facts.eventsRetrievedAt, recordedAt);

  state.advance(2 * 86_400_000);
  state.provider.state.rows = [fixture({ events: [event(19), goal(44)] })];
  assert.equal((await state.run({ maxRequests: 1 })).completed, 0);
  assert.deepEqual(state.facts.events, [card], "a scoring timeline that loses a saved event cannot replace it");
  assert.deepEqual(state.facts.eventsRetrievedAt, recordedAt);

  state.advance(3 * 86_400_000);
  const richer = [card, goal(44), event(68)];
  state.provider.state.rows = [fixture({ events: richer })];
  const repaired = await state.run({ maxRequests: 1 });
  assert.equal(repaired.completed, 1);
  assert.equal(repaired.coverage.storedComplete, 1);
  assert.deepEqual(state.facts.events, richer);
  assert.deepEqual(state.facts.eventsRetrievedAt, new Date(NOW + 5 * 86_400_000));
  assert.equal((await state.run({ maxRequests: 1 })).requests, 0);
  assert.equal(state.provider.network.length, 3);
});

test("regulation timeline proof accounts for own goals and rejects missed, duplicate or cancelled goal evidence", () => {
  const scope = { providerStatus: "FT", homeExternalId: 10, awayExternalId: 20, homeGoals: 2, awayGoals: 0 };
  const ordinary = goal(19), own = goal(20, 20, "Own Goal"), missed = goal(32, 10, "Missed Penalty");
  assert.equal(matchesRegulationTimeline([ordinary, own, missed], scope), true);
  assert.equal(matchesRegulationTimeline([ordinary, missed], scope), false);
  assert.equal(matchesRegulationTimeline([ordinary, ordinary], scope), false);
  assert.equal(matchesRegulationTimeline([ordinary, goal(30, 20)], scope), false);
  assert.equal(matchesRegulationTimeline([ordinary, own, { ...event(20), type: "Var", detail: "Goal cancelled" }], scope), false);
});

test("a saved empty marker cannot close a scoreless fixture with contradictory stored events", async () => {
  const events = [goal(45)];
  const state = harness({ events, statistics: [statistics(10, 1), statistics(20, 0)], lineups: [lineup(10), lineup(20)],
    playerStatistics: [playerFacts(10), playerFacts(20)] }, { scoreless: true, previousArchive: { nextCheckAt: null,
    state: { version: 1, attempts: 1, observations: 1, reservation: null,
      sections: { info: "missing", events: "known-empty", statistics: "available", lineups: "available", players: "available" } } } });
  state.provider.state.rows = [fixture({ ...scorelessFinal, events: [] })];
  const report = await state.run({ maxRequests: 1 });
  assert.equal(report.requests, 1);
  assert.equal(report.coverage.storedComplete, 0);
  assert.equal(state.archive.state.sections.events, "partial");
  assert.deepEqual(state.facts.events, events);
});

test("today's finished fixtures retain available detail and recheck empty supported sections after Kampala midnight", async () => {
  const kickoff = "2026-11-12T01:00:00.000Z", nextDate = Date.parse("2026-11-12T21:00:00Z");
  const state = harness(null, { scoreless: true, kickoff });
  state.provider.state.rows = [fixture({ ...scorelessFinal, kickoff, events: [], statistics: [statistics(10, 1), statistics(20, 0)],
    lineups: [], players: [] })];
  const batches = [];
  assert.equal((await state.run({ maxRequests: 1 }, (batch) => batches.push(batch))).completed, 0);
  assert.equal(batches[0].newestDate, "2026-11-12");
  assert.equal(batches[0].oldestDate, "2026-11-12");
  assert.equal(state.archive.state.sections.events, "missing");
  assert.equal(state.archive.state.sections.lineups, "missing");
  assert.equal(state.archive.state.sections.statistics, "available");
  assert.equal(state.archive.nextCheckAt.getTime(), nextDate);
  assert.equal((await state.run({ maxRequests: 1 })).requests, 0);
  state.advance(nextDate - NOW);
  assert.equal((await state.run({ maxRequests: 1 })).completed, 1);
  assert.equal(state.archive.state.sections.events, "known-empty");
  assert.equal(state.archive.state.sections.lineups, "unsupported");
});

test("a cancelled pass reports due work, and an empty verified scope does not imply coverage", async () => {
  const state = harness();
  const cancelled = await state.run({ maxRequests: 1 }, undefined, AbortSignal.abort());
  assert.equal(cancelled.status, "partial");
  assert.equal(cancelled.stopped, "interrupted");
  assert.equal(cancelled.passComplete, false);
  assert.equal(cancelled.coverage.due, 1);
  assert.equal(cancelled.requests, 0);
  const empty = await harness(null, { eligible: false }).run({ maxRequests: 1 });
  assert.equal(empty.status, "partial");
  assert.equal(empty.passComplete, true);
  assert.equal(empty.fullyCovered, false);
  assert.equal(empty.coverage.eligible, 0);
});

test("historical detail work yields before reservation and resumes from stored evidence when current work drains", async () => {
  let currentDue = true;
  const state = harness(null, { scoreless: true, currentFixtureWorkDue: async () => currentDue });
  state.provider.state.rows = [fixture({ ...scorelessFinal, events: [], statistics: [statistics(10, 1), statistics(20, 0)],
    lineups: [], players: [] })];
  const held = await state.run({ maxRequests: 1 });
  assert.equal(held.stopped, "current-fixture-work-due");
  assert.equal(held.coverage, null);
  assert.equal(state.archive, null);
  assert.equal(state.provider.network.length, 0);
  currentDue = false;
  assert.equal((await state.run({ maxRequests: 1 })).completed, 1);
  assert.equal((await state.run({ maxRequests: 1 })).requests, 0);
  assert.equal(state.provider.network.length, 1);
});
