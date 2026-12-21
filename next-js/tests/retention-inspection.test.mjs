import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { parseRuntimePolicy, RuntimePolicyError } from "../src/server/config/runtime-policy.ts";
import { fixtureModelEvidenceBounds } from "../src/server/evidence/fixture-model-evidence.ts";
import { footballHistoryCutoffAt, FOOTBALL_HISTORY_RETENTION_DAYS, retainedApiFootballFixture } from "../src/server/football/history-retention.ts";
import { inspectRetention, parseRetentionInspection } from "../src/server/football/retention-inspection.ts";
import { readLiveLocalGoalHistory } from "../src/server/intelligence/live-local-history.ts";
import { estimateLocalGoals, localGoalDefaults } from "../src/server/intelligence/local-goals-model.ts";
import { intelligenceFixture, intelligenceHistory, INTELLIGENCE_DAY as day } from "./helpers/intelligence-fixtures.mjs";

test("ingestion, retention, live history and fitted forecasts agree on the exact 730-day boundary", async () => {
  assert.equal(FOOTBALL_HISTORY_RETENTION_DAYS, 730);
  assert.equal(localGoalDefaults.lookbackMs, 730 * day);
  assert.equal(localGoalDefaults.halfLifeMs, 180 * day);
  assert.equal(localGoalDefaults.minimumMatches, 30);
  assert.equal(localGoalDefaults.minimumTeamMatches, 6);
  assert.equal(fixtureModelEvidenceBounds.history, 1500);
  const fixture = intelligenceFixture(), cutoff = footballHistoryCutoffAt(fixture.forecastAt);
  const leap = Date.parse("2024-02-29T21:00:00.123Z");
  for (const c of [leap, leap - 123, cutoff]) {
    const now = c + 730 * day;
    assert.equal(footballHistoryCutoffAt(now), c);
    assert.equal(footballHistoryCutoffAt(now + day), c + day);
    for (const delta of [-1, 0, 1]) {
      assert.equal(retainedApiFootballFixture({ fixture: { date: new Date(c + delta).toISOString() } }, now), delta >= 0);
    }
  }
  await readLiveLocalGoalHistory({ async $queryRaw(strings, ...values) {
    assert.match(strings.join("?"), /f\.kickoff>=\? AND f\.kickoff<\?/u);
    assert.ok(values.some(v => v instanceof Date && +v === cutoff));
    assert.ok(values.includes(1500));
    return [];
  } }, fixture.competitionId, fixture.forecastAt);
  const history = intelligenceHistory(740);
  const baseline = estimateLocalGoals({ fixture, history });
  assert.equal(baseline.status, "estimated");
  const retained = history.filter(row => row.kickoffAt >= cutoff);
  assert.deepEqual(estimateLocalGoals({ fixture, history: retained }), baseline);
  assert.notDeepEqual(estimateLocalGoals({ fixture, history: retained.slice(1) }), baseline);
  // A replay thirty days earlier is a counterexample to using today's cutoff for every consumer.
  const replay = { ...fixture, kickoffAt: fixture.kickoffAt - 30 * day, forecastAt: fixture.forecastAt - 30 * day };
  assert.notDeepEqual(estimateLocalGoals({ fixture: replay, history: retained }), estimateLocalGoals({ fixture: replay, history }));
});

test("the shared forecast settings parse without allowing unknown policy keys", () => {
  const env = { NODE_ENV: "test", GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED: "false",
    GOAL_HINT_HIGH_PRICE_SHADOW_ENABLED: "false", GOAL_HINT_DIXON_COLES_ENABLED: "false", GOAL_HINT_HISTORY_IMPORT_ENABLED: "false" };
  assert.equal(parseRuntimePolicy(env).choices.historyImport.enabled, false);
  assert.throws(() => parseRuntimePolicy({ ...env, GOAL_HINT_UNKNOWN_FORECAST: "false" }), RuntimePolicyError);
});

test("legacy, apply and malformed commands fail before configuration or connection", () => {
  for (const args of [[], ["--fixtures-only"], ["--apply", "production", "daily"], ["--preview"], ["--preview", "production", "weekly"],
    ["--preview", "production", "daily", "--apply"], ["--preview", "production", "minute", "--after-job", "1." + "a".repeat(64)],
    ["--preflight", "production", "daily", "--after-fixture", "123"]]) {
    assert.throws(() => parseRetentionInspection(args));
  }
  const result = spawnSync(process.execPath, ["--conditions=react-server", "src/workers/football-history-retention.ts"], {
    env: { NODE_ENV: "test", GOAL_HINT_UNKNOWN: "private-value" }, encoding: "utf8", timeout: 30_000, windowsHide: true,
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.deepEqual(JSON.parse(result.stderr), { event: "retention-inspection-failed", reason: "arguments", writesEnabled: false });
});

const at = new Date("2026-12-20T21:00:00.123Z");
function reader({ clock, ro = 1, keys = [] } = {}) {
  const calls = [], settings = [];
  const database = { async transaction(fn, options) {
    assert.equal(options.isolationLevel, "RepeatableRead");
    assert.equal(options.timeout, 15000);
    return fn({
      async $queryRaw(q) {
        const sql = (q.sql ?? q.join("?")).trim();
        assert.match(sql, /^SELECT /u);
        assert.doesNotMatch(sql, /FOR UPDATE|LOCK IN|SettlementRevision|FootballHistorySourcePage|ResultSyncBatch/iu);
        calls.push(sql);
        if (sql.includes("UTC_TIMESTAMP")) return [{ at, version: "11.4.14-MariaDB", db: "ghprod_prod", account: "ghprod_live@localhost", ...clock }];
        if (sql.includes("tx_read_only")) return [{ ro }];
        if (sql.includes("information_schema.STATISTICS")) return [{ visible: 1 }];
        if (sql.includes("max_statement_time")) return [{ value: 0.75 }];
        if (sql.includes("ORDER BY kickoff, id")) {
          assert.deepEqual(q.values, [new Date(+at - 730 * day), 26]);
          return keys;
        }
        if (sql.includes("ORDER BY finishedAt, id")) return [];
        throw new Error("Unexpected dependency read.");
      },
      async $executeRaw(q, value) {
        assert.equal(q.join("?"), "SET SESSION max_statement_time = ?");
        settings.push(value);
      },
    });
  } };
  return { calls, settings, run: (mode = "--preview", schedule = "daily") => inspectRetention(database,
    parseRetentionInspection([mode, "production", schedule]), "ghprod_live", () => +at) };
}

test("clock, database, account and read-only mismatches stop before candidate inspection", async () => {
  for (const options of [{ ro: 0 }, { clock: { db: "ghprod_test" } }, { clock: { account: "other@localhost" } },
    { clock: { at: new Date(+at - 60_001) } }, { clock: { at: new Date(NaN) } }]) {
    const f = reader(options);
    await assert.rejects(f.run());
    assert.ok(f.calls.length <= 2);
  }
});

test("preflight and empty, interrupted or invalid pages cannot look like deletion success", async () => {
  const f = reader();
  assert.equal((await f.run("--preflight")).writesEnabled, false);
  assert.equal(f.calls.length, 2);
  const result = await f.run();
  assert.equal(result.fixtures.coverage, "range-end");
  assert.equal(result.jobs.inspected, 0);
  assert.equal(result.fixtures.eligible, 0);
  assert.deepEqual(f.settings, [5, 0.75]);
  for (const kickedOff of [new Date(+at - 730 * day), new Date(+at - 731 * day), null]) {
    const failed = reader({ keys: [{ at: kickedOff, id: "abcabcab-fabc-4abc-8abc-111111111111" }] });
    await assert.rejects(failed.run());
    assert.deepEqual(failed.settings, [5, 0.75]);
  }
});
