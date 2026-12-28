import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { parseFeedQuery, serializeFeedQuery } from "../src/domain/feed-query.ts";
import { parseBestSlipsQuery, serializeBestSlipsQuery } from "../src/domain/best-slips-query.ts";
import { slipBrowsePercentage } from "../src/domain/performance-summary.ts";
import { tipsterFiltersSchema } from "../src/domain/tipster-feed.ts";
import { createBestSlipsHandler } from "../src/server/slips/best-slips-http.ts";
import { availabilityJoin } from "../src/server/slips/availability-store.ts";
import { Prisma } from "../src/server/generated/prisma/client.ts";
import { emptySlipBrowsePage } from "../src/domain/slip-browse-window.ts";

const day = parseReportingDate("2026-12-27"), at = Date.parse("2026-12-27T12:00:00Z");
const first = "20000000-0000-4000-8000-000000000001", second = "20000000-0000-4000-8000-000000000002";

test("summary percentages use settled results and the entire cohort", () => {
  const counts = { total: 20, won: 6, lost: 2, pending: 4, void: 3, cancelled: 1, unavailable: 4 };
  assert.equal(slipBrowsePercentage(counts, "won"), 0.75);
  assert.equal(slipBrowsePercentage(counts, "lost"), 0.25);
  assert.equal(slipBrowsePercentage(counts, "pending"), 0.2);
  assert.equal(slipBrowsePercentage(counts, "void"), 0.15);
  assert.equal(slipBrowsePercentage(counts, "cancelled"), 0.05);
  assert.equal(slipBrowsePercentage({ total: 0, won: 0, lost: 0, pending: 0 }, "won"), 0);
});

test("bookmaker and odds multi-filters round-trip and reject invalid scopes", () => {
  const query = parseFeedQuery({ availability: "supported", bookmakerCountry: "UG", bookmakers: `${second},${first}` }, { today: day });
  assert.deepEqual(query.bookmakers, [first, second]);
  assert.deepEqual(parseFeedQuery(serializeFeedQuery(query, day), { today: day }), query);
  assert.throws(() => parseFeedQuery({ bookmakers: first, bookmakerCountry: "UG" }, { today: day }));
  assert.throws(() => parseFeedQuery({ availability: "supported", bookmakers: first }, { today: day }));
  const slips = parseBestSlipsQuery({ oddsBands: "10-20,2-5", bookmakers: `${second},${first}` }, day);
  assert.deepEqual(slips.oddsBands, ["2-5", "10-20"]);
  assert.deepEqual(slips.bookmakers, [first, second]);
  assert.deepEqual(parseBestSlipsQuery(serializeBestSlipsQuery(slips), day), slips);
  assert.equal(tipsterFiltersSchema.safeParse({ bookmakers: [first, second], oddsBands: ["2-5", "10-20"] }).success, true);
  assert.throws(() => parseBestSlipsQuery({ oddsBands: "bad" }, day));
});

test("selected bookmaker SQL requires verified current matching checks", () => {
  const sql = availabilityJoin("UG", Prisma.sql`fixture`, Prisma.sql`market`, Prisma.sql`pick`, new Date(at), [first, second]);
  assert.match(sql.sql, /BookmakerVerification/u);
  assert.match(sql.sql, /v\.active=TRUE/u);
  assert.match(sql.sql, /av\.kickoff=fixture\.kickoff/u);
  assert.match(sql.sql, /av\.expiresAt>/u);
  assert.ok(sql.values.includes(first) && sql.values.includes(second) && sql.values.includes("UG"));
});

test("bookmaker filters never disclose protected Goal Hint code membership to free viewers", async () => {
  let reads = 0;
  const handler = createBestSlipsHandler({ now: () => at, access: async () => ({ tier: "free", signedIn: true, mode: "on" }),
    snapshot: async () => { reads++; throw new Error("must not read protected bookmaker membership"); } });
  const response = await handler(new Request(`https://goalhint.test/api/best-slips?bookmakers=${first}`));
  assert.equal(response.status, 200);
  assert.equal(reads, 0);
  assert.deepEqual((await response.json()).slips, []);
});

test("losing access during a bookmaker-filtered archive read discards protected membership", async () => {
  let reads = 0, checks = 0;
  const handler = createBestSlipsHandler({ now: () => at,
    access: async () => ({ tier: checks++ === 0 ? "full" : "free", signedIn: true, mode: "on" }),
    snapshot: async query => { reads++; return { ...emptySlipBrowsePage(day, query, "odds-unavailable"), state: "generated",
      statistics: { total: 1, won: 1, lost: 0, pending: 0, void: 0, cancelled: 0 } }; } });
  const response = await handler(new Request(`https://goalhint.test/api/best-slips?bookmakers=${first}`));
  assert.equal(response.status, 200);
  assert.equal(reads, 1);
  assert.equal((await response.json()).statistics.total, 0);
});
