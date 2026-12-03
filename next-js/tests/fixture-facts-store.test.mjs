import assert from "node:assert/strict";
import test from "node:test";
import { saveFixtureFacts } from "../src/server/football/fixture-facts-store.ts";

test("live corrections retain omitted team sections and never overwrite a newer observation", async () => {
  const at = new Date("2026-11-20T10:00:00Z"), before = new Date(at.getTime() - 1000);
  const home = { team: { id: 1 }, formation: "4-3-3", startXI: [{ player: { id: 11 } }] };
  const away = { team: { id: 2 }, formation: "4-4-2", startXI: [{ player: { id: 21 } }] };
  const target = { fixtureId: "synthetic-fixture", externalId: 123 };
  let previous = { lineups: [home, away], detailsRetrievedAt: before }, writes = 0;
  const store = { fixtureFacts: {
    async findUnique() { return previous; },
    async upsert({ update }) { writes++; previous = { ...previous, ...update }; },
  } };
  const observation = { values: { events: null, statistics: null, players: null,
    lineups: [{ team: { id: 1 }, formation: "3-4-3" }] }, retrievedAt: at.getTime() };
  assert.equal(await saveFixtureFacts(store, target, observation, at), true);
  assert.deepEqual(previous.lineups, [{ ...home, formation: "3-4-3" }, away]);
  assert.equal(await saveFixtureFacts(store, target, observation, at), false);
  const older = { ...observation, retrievedAt: before.getTime(), values: { ...observation.values, lineups: [home] } };
  assert.equal(await saveFixtureFacts(store, target, older, at), false);
  assert.equal(writes, 1);
});

test("archive repairs merge complementary team sections and fill fields while preserving saved values", async () => {
  const at = new Date("2026-11-20T10:00:00Z");
  const target = { fixtureId: "synthetic-fixture", externalId: 123, homeExternalId: 1, awayExternalId: 2 };
  const lineup = (id, player) => ({ team: { id }, formation: "4-3-3", startXI: [{ player: { id: player } }] });
  const statistics = (id, value) => ({ team: { id }, statistics: [{ type: "Corner Kicks", value }] });
  const players = (id, player) => ({ team: { id }, players: [{ player: { id: player }, statistics: [] }] });
  const home = { lineup: lineup(1, 11), statistics: statistics(1, 3), players: players(1, 11) };
  const away = { lineup: lineup(2, 21), statistics: statistics(2, 0), players: players(2, 21) };
  let previous = { lineups: [home.lineup], statistics: [home.statistics], playerStatistics: [home.players] };
  let writes = 0;
  const store = { fixtureFacts: {
    async findUnique() { return previous; },
    async upsert({ update }) { writes++; previous = { ...previous, ...update }; },
  } };
  const save = (values) => saveFixtureFacts(store, target, { values, retrievedAt: at.getTime() }, at, false);
  const supplement = { events: null, lineups: [away.lineup], statistics: [away.statistics], players: [away.players] };
  assert.equal(await save(supplement), true);
  assert.deepEqual(previous.lineups, [home.lineup, away.lineup]);
  assert.deepEqual(previous.statistics, [home.statistics, away.statistics]);
  assert.deepEqual(previous.playerStatistics, [home.players, away.players]);
  assert.equal(await save(supplement), false);

  const substitutes = [{ player: { id: 12 } }];
  assert.equal(await save({ events: null, lineups: [{ ...lineup(1, 19), formation: "3-4-3", substitutes }],
    statistics: [statistics(1, 8)], players: [players(3, 31)] }), true);
  assert.deepEqual(previous.lineups, [{ ...home.lineup, substitutes }, away.lineup]);
  assert.deepEqual(previous.statistics, [home.statistics, away.statistics]);
  assert.deepEqual(previous.playerStatistics, [home.players, away.players]);
  assert.equal(writes, 2);
});
