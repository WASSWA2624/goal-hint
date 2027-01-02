import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/server/generated/prisma/client.ts";
import { bookingTargets } from "../src/server/slips/bookmaker-targets.ts";
import { catalogueScope, linkOccurrence, regionalFixturePredicate, storeCataloguePage } from "../src/server/slips/fixture-union.ts";
import { invalidateRejectedOffers } from "../src/server/slips/availability-store.ts";

const url = process.env.GOAL_HINT_UNION_TEST_DATABASE_URL;
test("isolated MySQL union admission, regional access, supersession and rollback", { skip: !url }, async () => {
  const connection = new URL(url);
  assert.equal(connection.hostname, "127.0.0.1");
  assert.match(connection.pathname, /^\/goal_hint_union_(?:test|final)$/u);
  assert.equal(connection.protocol, "mysql:");
  const db = new PrismaClient({ adapter: new PrismaMariaDb({ host: connection.hostname, port: Number(connection.port),
    database: connection.pathname.slice(1), user: decodeURIComponent(connection.username),
    password: decodeURIComponent(connection.password), timezone: "Z" }) });
  const saved = process.env;
  const rollback = new Error("test rollback");
  try {
    process.env = { ...saved, GOAL_HINT_FIXTURE_UNION: "true", GOAL_HINT_COUNTRY_PRICING: "true" };
    await assert.rejects(db.$transaction(async tx => {
      // Run on a disposable migrated schema only. The configured test default is never changed.
      const [target] = await bookingTargets(tx, "UG");
      assert.ok(target && target.country === "UG");
      const at = new Date(Date.now() - 1000), kickoff = new Date(Date.now() + 7200000);
      const seasonId = randomUUID(), competitionId = randomUUID(), homeTeamId = randomUUID(), awayTeamId = randomUUID();
      process.env.GOAL_HINT_CATALOGUE_APPROVALS = JSON.stringify([{ country: target.country, providerKey: target.providerKey,
        evidence: target.evidence, rightsRef: "disposable synthetic fixture", expiresAt: kickoff.toISOString(), ttlSeconds: 600,
        seasons: [{ seasonId, league: "Test League", country: "Test" }] }]);
      await tx.footballCompetition.create({ data: { id: competitionId, retrievedAt: at, country: "Test" } });
      await tx.footballSeason.create({ data: { id: seasonId, year: 2027, competitionId, retrievedAt: at } });
      await tx.footballTeam.createMany({ data: [homeTeamId, awayTeamId].map(id => ({ id, retrievedAt: at })) });
      const receipt = "d".repeat(64);
      const event = { event_id: randomUUID(), kickoff: kickoff.toISOString(), home: "A", away: "B",
        league: "Test League", live: false, bookable: true };
      const page = { scope: catalogueScope(target), observedAt: at, expiresAt: kickoff };
      const storedEvent = () => tx.bookmakerEvent.findUniqueOrThrow({ where: {
        targetId_eventKey_kickoff: { targetId: target.id, eventKey: event.event_id, kickoff },
      } });
      await storeCataloguePage(tx, target.id, [{ ...event, bookable: false }], {
        ...page, receipt: "a".repeat(64), observedAt: new Date(+at - 1000),
      });
      await storeCataloguePage(tx, target.id, [event], { ...page, receipt });
      await storeCataloguePage(tx, target.id, [{ ...event, live: true }], {
        ...page, receipt: "b".repeat(64), observedAt: new Date(+at - 2000),
      });
      assert.deepEqual((await storedEvent()).body, event);
      assert.equal((await storedEvent()).receipt, receipt);
      const link = () => linkOccurrence({ transaction: fn => fn(tx) }, target,
        { seasonId, homeTeamId, awayTeamId, kickoff }, event, receipt, at, Date.now() + 5000);
      const row = await link();
      assert.equal(row.provider, "mbc");
      assert.equal((await link()).id, row.id);
      assert.equal(await tx.footballFixture.count({ where: { seasonId, externalId: null } }), 1);
      const visible = country => tx.$queryRaw`SELECT f.id FROM FootballFixture f
        WHERE f.id=${row.id} AND ${regionalFixturePredicate(country)}`;
      assert.equal((await visible("UG")).length, 1);
      assert.equal((await visible("KE")).length, 0);
      assert.equal((await visible(null)).length, 0);
      await tx.bookmakerAvailability.create({ data: { footballDay: new Date(kickoff.toISOString().slice(0,10)),
        targetId: target.id, fixtureId: row.id, kickoff, version: 3, marketKey: "match-result", pickKey: "home-win",
        status: "supported", reason: "exact", eventKey: event.event_id, outcomeKey: "key", price: "1.90", checkedAt: at, expiresAt: kickoff } });
      const reject = price => invalidateRejectedOffers(tx, target.id, [{ fixtureId: row.id, kickoffAt: +kickoff,
        bookingQuote: { eventKey: event.event_id, outcomeKey: "key", price } }], +at);
      const expiry = async () => +(await tx.bookmakerAvailability.findFirstOrThrow({ where: { fixtureId: row.id } })).expiresAt;
      await reject("1.82");
      assert.equal(await expiry(), +kickoff);
      await reject("1.90");
      assert.ok(await expiry() < +kickoff);
      const linked = await tx.footballFixture.update({ where: { id: row.id }, data: { provider: "api-football", externalId: 9876543n },
        include: { bookmakerLinks: true } });
      assert.equal(linked.bookmakerLinks[0].fixtureId, row.id);
      assert.equal((await visible("UG")).length, 0);
      throw rollback;
    }, { timeout: 15000 }), error => error === rollback);
  } finally {
    process.env = saved;
    await db.$disconnect();
  }
});
