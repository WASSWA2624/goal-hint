import assert from "node:assert/strict";
import test from "node:test";
import { availabilityVersion, outcomeByKey, visibleBookingScope } from "../src/domain/bookmaker-availability.ts";
import { automaticBestSlipBandLimit, automaticBestSlipOddsBands } from "../src/domain/best-slip-odds-bands.ts";
import { compareAutomaticPickPriority, selectAutomaticSlip } from "../src/domain/automatic-slip-selector.ts";
import { bestSlipFixtureWindow, bestSlipGenerationOpen } from "../src/domain/best-slip-publication-hour.ts";
import { preMatchBatchWindow } from "../src/domain/pre-match-batch.ts";
import { parseFeedQuery, serializeFeedQuery } from "../src/domain/feed-query.ts";
import { defaultSlipCriteria, parseSlipCriteria, serializeSlipCriteria } from "../src/domain/slip-builder.ts";
import { bookCandidate, bookingRequest, claimIdentity, proveContents, reconcile, verifiedCode } from "../src/server/slips/automatic-booking.ts";
import { automaticChunk, publishVerified, readPools, sealedChunks } from "../src/server/slips/automatic-publication.ts";
import { automaticProvider, meteredUnits, retryDelay, ProviderStop } from "../src/server/slips/automatic-provider.ts";
import { discoverBatch, matchedEvent, matchMarkets } from "../src/server/slips/bookmaker-discovery.ts";
import { readAvailability, selectedAvailability } from "../src/server/slips/availability-store.ts";
import { batchForRank } from "../src/server/slips/published-slips.ts";
import { providerMarket } from "../src/server/slips/manage-bet-codes.ts";
import { evidenceFingerprint, evidenceSerialize } from "../src/server/evidence/evidence-input.ts";
import { editorialFixtureId, pricedEditorialSelection } from "./helpers/best-slip-publication-fixtures.mjs";

const day = "2026-12-27", window = preMatchBatchWindow(day), at = window.startAt;
const kickoffAt = bestSlipFixtureWindow(day).startInclusive;
const target = { id: 7, bookmakerId: editorialFixtureId(1), name: "BetPawa", providerKey: "betpawa", country: "UG",
  evidence: "a".repeat(64), legLimit: 50 };
test("stored exact-pick support carries local branding without changing target identity or quotes", async () => {
  const fixtureId = editorialFixtureId(2), occurrences = [{ fixtureId, kickoffAt }];
  const row = { fixtureId, kickoff: new Date(kickoffAt), footballDay: new Date(kickoffAt), marketKey: "result", pickKey: "home",
    price: "1.7712", status: "supported", checkedAt: new Date(at), bookmaker: target.name, bookmakerId: target.bookmakerId,
    providerKey: target.providerKey, logoKey: null };
  const tx = { $queryRaw: async () => [{ ...target, logoKey: null }], bookmakerAvailability: { findMany: async () =>
    [row, { ...row, pickKey: "away", status: "unsupported" }, { ...row, pickKey: "draw", status: "unverified" }] } };
  const stored = await readAvailability(tx, occurrences, "UG", at);
  assert.deepEqual(stored.target, target);
  const prices = stored.byFixture.get(fixtureId);
  assert.equal(prices["result/home"].logoUrl, "/bookmaker-logos/betpawa.png");
  assert.equal(prices["result/home"].price, row.price);
  assert.equal(prices["result/draw"].logoUrl, undefined);
  assert.equal(prices["result/away"].logoUrl, undefined);

  let reads = 0;
  const selected = await selectedAvailability({ $queryRaw: async query => {
    reads++;
    assert.ok(query.values.includes("UG") && query.values.includes(target.bookmakerId));
    return [{ ...row, logoKey: "custom" }, { ...row, pickKey: "away", providerKey: "missing" },
      { ...row, pickKey: "draw", kickoff: new Date(kickoffAt + 1) }];
  } }, occurrences, "UG", [target.bookmakerId], at);
  assert.equal(reads, 1);
  const named = selected.get(fixtureId);
  assert.equal(named["result/home"].logoUrl, `/api/bookmakers/logo/${target.bookmakerId}?v=custom`);
  assert.equal(named["result/away"].logoUrl, undefined);
  assert.equal(named["result/draw"], undefined);
});

const scope = { target, day, runId: editorialFixtureId(3), staged: true, band: "1.5-5" };
const keys = [...outcomeByKey.keys()];
const fixture = index => ({ home: "Home " + index, away: "Away", league: "League", kickoffAt,
  fixtureId: editorialFixtureId(index), keys, priority: new Set(keys) });

function event(f) {
  const markets = new Map();
  for (const [key, item] of outcomeByKey) {
    const mapped = providerMarket(item.marketFamily, item.outcome);
    assert.ok(mapped, key);
    const group = mapped.key + "/" + (mapped.line ?? "");
    const row = markets.get(group) ?? { key: mapped.key, line: mapped.line, kind: mapped.key.split(":")[3],
      stat: "goals", subject: mapped.key.split(":").at(-1), canonical: true, sport: "football", period: "full", outcomes: [] };
    row.outcomes.push({ key: "native-" + key, canonical_outcome: mapped.outcome, available: true, odds: "1.9999" });
    markets.set(group, row);
  }
  return { home: f.home, away: f.away, league: f.league, kickoff: new Date(kickoffAt).toISOString(), event_id: "event-" + f.fixtureId,
    live: false, bookable: true, markets: [...markets.values()] };
}

test("complete catalogue, ordered fixtures and exact native outcomes", () => {
  const f = fixture(1), e = event(f);
  assert.equal(keys.length, 62);
  assert.equal(matchedEvent(f, [e]), e);
  for (const other of [{ ...e, home: e.away, away: e.home }, { ...e, home: e.home + " U21" },
    { ...e, away: e.away + " Women" }, { ...e, live: true }]) assert.equal(matchedEvent(f, [other]), undefined);
  assert.equal(matchedEvent(f, [e, e]), undefined);
  const exact = matchMarkets(e, keys);
  assert.equal(exact.size, 62);
  for (const [key, result] of exact) {
    assert.equal(result.status, "supported", key);
    assert.equal(result.price, "1.9999");
    assert.equal(result.outcomeKey, "native-" + key);
  }
  const partial = { ...e, markets: e.markets.filter(row => row.kind !== "combo" && row.line !== "2.5") };
  const absent = [...matchMarkets(partial, keys).values()].filter(value => value.status === "unverified");
  assert.equal(absent.length, 18);
  assert.equal([...matchMarkets({ ...partial, markets_complete: true }, keys).values()].filter(v => v.status === "unsupported").length, 18);
  assert.equal([...matchMarkets({ ...e, markets: e.markets.map(row => ({ ...row, period: "half" })) }, keys).values()]
    .some(value => value.status === "supported"), false);
});

test("1,000 synthetic fixtures use 50 full searches, comparing all 62,000 outcomes locally", async () => {
  let calls = 0, comparisons = 0, units = 0;
  for (let i = 0; i < 1000; i += 20) {
    const fixtures = Array.from({ length: 20 }, (_, j) => fixture(i + j));
    const { results } = await discoverBatch(async (action, path, count, body) => {
      calls++;
      assert.equal(action, "discovery");
      assert.equal(path, "/events/search");
      assert.equal(body.bookmaker, "betpawa");
      assert.equal(body.sport, "football");
      assert.equal(body.include_markets, true);
      assert.ok(body.market_filter.length > 0);
      assert.ok(body.queries.length === 20 && body.queries.reduce((n, q) => n + q.limit, 0) <= 200);
      const response = { results: fixtures.map(f => ({ events: [event(f)], has_more: false, total: 1 })) };
      units += meteredUnits(count, response);
      return response;
    }, "betpawa", fixtures);
    for (const values of results.values()) comparisons += [...values.values()].filter(row => row.status === "supported").length;
  }
  assert.deepEqual({ calls, comparisons, units }, { calls: 50, comparisons: 62000, units: 1000 });
  assert.equal(meteredUnits(1, { markets: Array(201) }), 2);
  assert.ok(retryDelay(new Headers({ "Retry-After": "3" }), at, 0) >= 3000);
});

function pick(index, odds = "2.00", selection = "home-win") {
  return { ...pricedEditorialSelection(index, { at, kickoffAt, odds, probability: 0.85 }), selection, bookmaker: { id: target.id, name: target.name },
    bookingQuote: { targetId: target.id, version: availabilityVersion, price: odds, checkedAt: at, expiresAt: kickoffAt,
      eventKey: "e" + index, outcomeKey: selection + index } };
}
const slip = selections => ({ selections, id: "test", totalOdds: "4.00", averageProbability: 0.75, oddsBasis: "bookmaker" });

test("automatic selection prioritizes probability and confidence and caps each band at five", () => {
  const selections = Array.from({ length: 25 }, (_, index) => ({
    ...pick(index + 1, "3.00"), probability: 0.85 + index / 200,
    kickoffAt: kickoffAt + index * 60_000,
    bookingQuote: { ...pick(index + 1, "3.00").bookingQuote, expiresAt: kickoffAt + 2 * 3_600_000 },
  }));
  assert.ok(compareAutomaticPickPriority({ ...selections[0], probability: 0.9 },
    { ...selections[1], probability: 0.8 }) < 0);
  assert.ok(compareAutomaticPickPriority({ ...selections[0], probability: 0.9, odds: "3.00" },
    { ...selections[1], probability: 0.9, odds: "2.00" }) < 0);
  const { slips } = automaticChunk(day, "1.5-5", at, { target, selections, partialCoverage: false }, new Set(), () => true, 100);
  assert.equal(slips.length, automaticBestSlipBandLimit);
  assert.deepEqual(new Set(slips.flatMap(s => s.selections.map(p => p.fixtureId))),
    new Set(selections.slice(-automaticBestSlipBandLimit).map(p => p.fixtureId)));
  assert.deepEqual(slips.map(s => s.selections[0].kickoffAt),
    [...slips].map(s => s.selections[0].kickoffAt).sort((a, b) => a - b));
});

test("band allocation reassigns picks when the strongest single slip strands another slip", () => {
  const selections = ["3.00", "3.00", "2.00", "2.00"].map((odds, index) =>
    ({ ...pick(index + 1, odds), probability: index < 2 ? 0.99 : 0.90 }));
  const build = limit => automaticChunk(day, "5-10", at, { target, selections, partialCoverage: false }, new Set(), () => true, limit).slips;
  assert.deepEqual(build(1).map(value => value.totalOdds), ["9.00"]);
  const full = build(5);
  assert.deepEqual(full.map(value => value.totalOdds), ["6.00", "6.00"]);
  assert.equal(new Set(full.flatMap(value => value.selections.map(claimIdentity))).size, 4);
});

test("each band can independently use the same stored picks up to its cap", () => {
  const selections = Array.from({ length: 180 }, (_, index) => pick(index + 1, "1.80"));
  for (const { id: band } of automaticBestSlipOddsBands) {
    const { slips } = automaticChunk(day, band, at, { target, selections, partialCoverage: false }, new Set(), () => true);
    assert.equal(slips.length, automaticBestSlipBandLimit, band);
    const picks = slips.flatMap(s => s.selections.map(claimIdentity));
    assert.equal(new Set(picks).size, picks.length, band);
    assert.ok(slips.every(s => new Set(s.selections.map(p => p.fixtureId)).size === s.selections.length), band);
  }
});

test("a booking rejects two outcomes from the same fixture", () => {
  assert.throws(() => bookingRequest({ ...scope, band: "5-10" }, slip([pick(1), pick(1, "2.00", "draw")])));
  assert.equal(claimIdentity(pick(1)), claimIdentity(pick(1, "2.50")));
  assert.notEqual(claimIdentity(pick(1)), claimIdentity(pick(1, "2.00", "draw")));
});

test("one booking identity, immutable claims and exact returned prices are mandatory", async () => {
  const s = slip([pick(1), pick(2)]), request = bookingRequest(scope, s);
  assert.equal(request.body.strict, true);
  assert.equal(request.body.accept_odds_change, false);
  assert.equal(bookingRequest(scope, s, true).body.accept_odds_change, true);
  assert.equal(bookingRequest(scope, slip([pick(2), pick(1)])).id, request.id);
  assert.notEqual(bookingRequest(scope, slip([pick(1, "2.01"), pick(2)])).id, request.id);
  assert.equal(claimIdentity(pick(1)), claimIdentity(pick(1, "2.05")));
  assert.notEqual(claimIdentity(pick(1)), claimIdentity(pick(1, "2.00", "draw")));
  assert.throws(() => bookingRequest(scope, slip([pick(1), pick(1, "2.00", "draw")])));
  const success = { success: true, verified: true, code: "SYNTHETIC", failures: [], total_odds: "4.00",
    bookmaker: { key: "betpawa" }, picks: request.body.picks };
  const [a, b] = success.picks;
  assert.equal(verifiedCode(success, request, s), success.code);
  // The Scale API returns target plus canonical resolved picks. Native keys
  // are present on search and view but absent from this live booking shape.
  const live = { ...success, bookmaker: undefined, target: "betpawa", partial: false,
    original_count: 2, selections_count: 2,
    picks: s.selections.map(selection => ({ status: "resolved", bookable: true, canonical: true, confidence: "exact",
      event: { id: selection.bookingQuote.eventKey, home: selection.homeTeam.name, away: selection.awayTeam.name,
        league: selection.competition.name, kickoff: new Date(selection.kickoffAt).toISOString() },
      market: { key: "football:full:goals:result_3way:any", period: "full", sport: "football", stat: "goals",
        kind: "result_3way", subject: "any", line: null },
      outcome: { canonical: "home", odds: selection.odds } })) };
  assert.equal(verifiedCode(live, request, s), success.code);
  const repriced = { ...live, total_odds: "3.36", picks: live.picks.map(pick => ({ ...pick,
    outcome: { ...pick.outcome, odds: "1.64" } })) };
  assert.equal(verifiedCode(repriced, request, s), null);
  const direct = { ...live, target: { key: "betpawa" }, picks: live.picks.map(p => ({ ...p,
    event: { id: p.event.id, home: "", away: "", league: "", kickoff: "" } })) };
  assert.equal(verifiedCode(direct, request, s), success.code);
  assert.equal(verifiedCode({ ...direct, target: { key: "other" } }, request, s), null);
  const restored = await reconcile(async (action, path) => path.startsWith("/operations")
    ? { items: [{ status: "succeeded", target: success.bookmaker, destination_code: success.code }], total: 1 }
    : action === "history" ? { items: [{ ...success, picks_count: 2 }] }
    : { ...success, original_count: null, dropped: [], total_odds: "3.80", selections: [{ ...a, odds: "1.90" }, b] }, request, s);
  assert.equal(restored, null);
  assert.equal(verifiedCode({ ...live, target: "different" }, request, s), null);
  assert.equal(verifiedCode({ ...live, selections_count: 1 }, request, s), null);
  const right = live.picks[1];
  const relabelled = { ...right, event: { ...right.event, home: right.event.home + " FC", league: "Other",
    kickoff: new Date(kickoffAt + 60_000).toISOString() } };
  assert.equal(verifiedCode({ ...live, picks: [live.picks[0], relabelled] }, request, s), null);
  for (const replacement of [{ ...right, event: { ...right.event, home: "Wrong team" } },
    { ...right, market: { ...right.market, subject: "away" } },
    { ...right, outcome: { canonical: "away", odds: right.outcome.odds } }])
    assert.equal(verifiedCode({ ...live, picks: [live.picks[0], replacement] }, request, s), null);
  for (const change of [{ verified: false }, { success: false }, { code: " " }, { failures: [{}] }, { total_odds: "not-an-odd" },
    { bookmaker: { key: "another" } }, { picks: [a] }, { picks: [a, a] }, { picks: [a, b, b] },
    { picks: [a, { ...b, key: a.key }] }])
    assert.equal(verifiedCode({ ...success, ...change }, request, s), null, JSON.stringify(change));
  await assert.rejects(proveContents({ ...success, verified: false }, request, s, async () => ({})),
    error => error instanceof ProviderStop && error.reason === "inconclusive");
  assert.equal(await proveContents({ ...success, success: false }, request, s, async () => ({})), null);
  await assert.rejects(proveContents({ ...success, picks: [a] }, request, s, async () => ({})),
    error => error instanceof ProviderStop && error.reason === "inconclusive");
  await assert.rejects(proveContents({ ...success, selections_count: 1 }, request, s, async () => ({})),
    error => error instanceof ProviderStop && error.reason === "inconclusive");
  const calls = [];
  const recovered = await reconcile(async (action, path) => {
    calls.push(action);
    return path.startsWith("/operations") ? { operations: [{ status: "succeeded", target: success.bookmaker,
      destination_code: success.code }] } : action === "readback" ? { ...success, selections: [b, a] } : { books: [success] };
  }, request, s);
  assert.equal(recovered, success.code);
  assert.deepEqual(calls, ["history", "history", "readback"]);
  await assert.rejects(reconcile(async () => ({ operations: [{ status: "outcome_unknown", target: success.bookmaker }] }), request, s), ProviderStop);
});

test("exact odds boundaries, synchronous leg cap and bookmaker cap", () => {
  for (const [price, band] of [["2.00", "1.5-5"], ["4.9999", "1.5-5"], ["5.00", "5-10"], ["10.00", "10-20"],
    ["20.00", "20-50"], ["50.00", "50-100"], ["200.01", "50-100"]])
    assert.equal(bookingRequest({ ...scope, band }, slip([pick(1, price)])).body.picks.length, 1);
  const long = Array.from({ length: 51 }, (_, i) => pick(i, "1.02"));
  assert.equal(bookingRequest(scope, slip(long.slice(1))).body.picks.length, 50);
  assert.throws(() => bookingRequest(scope, slip(long)));
  assert.throws(() => bookingRequest({ ...scope, target: { ...target, legLimit: 49 } }, slip(long.slice(1))));
});

test("the automatic selector and strict booking agree at every odds band boundary", () => {
  const cases = [
    ["1.9999", null], ["2.00", "1.5-5"], ["4.9999", "1.5-5"],
    ["5.00", "5-10"], ["9.9999", "5-10"], ["10.00", "10-20"],
    ["19.9999", "10-20"], ["20.00", "20-50"], ["49.9999", "20-50"],
    ["50.00", "50-100"], ["100.00", "50-100"], ["275.25", "50-100"],
  ];
  for (const [price, expected] of cases) {
    const pool = { target, partialCoverage: false, selections: [pick(1, price)] };
    for (const { id: band } of automaticBestSlipOddsBands) {
      const { slips } = automaticChunk(day, band, at, pool, new Set(), () => true);
      assert.equal(slips.length, Number(band === expected), price + " in " + band);
      if (slips.length) assert.equal(bookingRequest({ ...scope, band }, slips[0]).body.picks[0].odds, price);
    }
  }
  const multi = { target, partialCoverage: false, selections: [pick(1, "2.50"), pick(2, "2.50")] };
  const first = automaticChunk(day, "1.5-5", at, multi, new Set(), () => true);
  const second = automaticChunk(day, "5-10", at, multi, new Set(), () => true);
  assert.equal(first.slips.length, 2);
  assert.equal(second.slips[0].selections.length, 2);
  assert.equal(second.slips[0].totalOdds, "6.25");
  const tooMany = { target, partialCoverage: false,
    selections: Array.from({ length: 51 }, (_, index) => pick(index, "1.0138")) };
  assert.equal(automaticChunk(day, "1.5-5", at, tooMany, new Set(), () => true).slips.length, 0);
});

test("automatic slips follow kickoff order and can qualify every odds band", () => {
  const minute = 60_000;
  const timed = (index, minutes) => {
    const selection = pick(index, "2.00");
    const kickoff = kickoffAt + minutes * minute;
    return { ...selection, kickoffAt: kickoff, bookingQuote: { ...selection.bookingQuote, expiresAt: kickoff } };
  };
  const pool = { target, partialCoverage: false, selections: [
    ...Array.from({ length: 7 }, (_, index) => timed(index + 1, 240 + index * 5)),
    ...Array.from({ length: 7 }, (_, index) => timed(index + 101, 900 + index * 5)),
  ] };
  for (const { id: band } of automaticBestSlipOddsBands) {
    const { slips } = automaticChunk(day, band, at, pool, new Set(), () => true);
    assert.ok(slips.length, band);
    for (const built of slips) {
      const kicks = built.selections.map(({ kickoffAt }) => kickoffAt);
      assert.deepEqual(kicks, [...kicks].sort((a, b) => a - b), band);
    }
  }
});

test("sparse kickoffs can span more than an hour when the band requires it", () => {
  const minute = 60_000;
  const selections = [0, 90, 180, 270].map((offset, index) => {
    const selection = pick(index + 1, "1.60");
    const kickoff = kickoffAt + offset * minute;
    return { ...selection, kickoffAt: kickoff, bookingQuote: { ...selection.bookingQuote, expiresAt: kickoff } };
  });
  const { slips } = automaticChunk(day, "5-10", at, { target, partialCoverage: false, selections }, new Set(), () => true);
  assert.equal(slips.length, 1);
  assert.equal(slips[0].selections.at(-1).kickoffAt - slips[0].selections[0].kickoffAt, 270 * minute);
});

test("closest actual kickoffs can cross three half-hour boundaries without reusing picks", () => {
  const minute = 60_000;
  const selections = [25, 35, 45, 80].map((offset, index) => {
    const selection = pick(index + 1, "1.60");
    const kickoff = kickoffAt + offset * minute;
    return { ...selection, kickoffAt: kickoff, bookingQuote: { ...selection.bookingQuote, expiresAt: kickoff } };
  });
  const { slips } = automaticChunk(day, "5-10", at, { target, partialCoverage: false, selections }, new Set(), () => true);
  assert.equal(slips.length, 1);
  assert.equal(slips[0].selections.length, 4);
  assert.equal(slips[0].selections.at(-1).kickoffAt - slips[0].selections[0].kickoffAt, 55 * minute);
  const ids = slips.flatMap(slip => slip.selections.map(claimIdentity));
  assert.equal(new Set(ids).size, ids.length);
});

test("chunked allocation reuses different outcomes on one fixture and continues beyond 100 slips", async () => {
  const pool = { target, partialCoverage: false, selections: Array.from({ length: 110 }, (_, i) =>
    [pick(i, "3.00"), pick(i, "3.00", "draw")]).flat() };
  const chunks = sealedChunks([pool], scope.runId);
  assert.equal(chunks.length, 2);
  const database = { query: load => load({ automaticPlanChunk: { findUnique: ({ where }) => chunks[where.runId_ordinal.ordinal] } }) };
  const plan = { ...scope, preparedAt: at, chunks: chunks.map(c => c.id) };
  const [restored] = await readPools(database, plan);
  assert.equal(restored.selections.length, 220);
  chunks[1].planText += " ";
  await assert.rejects(readPools(database, plan), /seal/u);
  const used = new Set();
  while (pool.selections.length) {
    const { slips } = automaticChunk(day, scope.band, at, pool, new Set(), () => true);
    assert.ok(slips.length);
    for (const result of slips) {
      assert.equal(result.selections.length, 1);
      const id = claimIdentity(result.selections[0]);
      assert.ok(!used.has(id));
      used.add(id);
    }
    pool.selections = pool.selections.filter(p => !used.has(claimIdentity(p)));
  }
  assert.equal(used.size, 220);
  const batches = Array.from({ length: 1000 }, (_, i) => ({ firstRank: i + 1, count: 1 }));
  for (const row of batches) assert.equal(batchForRank(batches, row.firstRank), row);
});

test("exhausted account credits and disabled local budgets block paid requests", async () => {
  const requested = [];
  const policy = { choices: { bookingBudget: { daily: 100, monthly: 3000, reserve: 2 } },
    secrets: { manageBetCodesApiKey: { read: () => "synthetic-key" } } };
  let clock = at;
  const request = async url => {
    requested.push(new URL(url).pathname);
    clock += 1000;
    return Response.json({ api_credits: { total_remaining: 0 }, data_metering: {
      search_units_used: 0, search_daily_limit: 50000, units_per_credit: 50 },
      rate_limits: { minute: { limit: 120 } } }, { headers: { "x-ratelimit-limit": "120" } });
  };
  const database = { transaction: () => assert.fail("Quota exhaustion must precede admission.") };
  const client = automaticProvider(database, day, scope.runId, at + 60_000, { request, policy, now: () => clock });
  await assert.rejects(client.forTarget(target)("book", "/book", 0, {}),
    error => error instanceof ProviderStop && error.reason === "quota");
  assert.deepEqual(requested, ["/v1/usage"]);
  policy.choices.bookingBudget.daily = 0;
  const disabled = automaticProvider(database, day, scope.runId, at + 60_000, { request, policy, now: () => clock });
  await assert.rejects(disabled.forTarget(target)("book", "/book", 0, {}),
    error => error instanceof ProviderStop && error.reason === "budget");
  assert.deepEqual(requested, ["/v1/usage"]);
});

test("country visibility, half-open Kampala deadlines and stored filter round trips", () => {
  assert.ok(visibleBookingScope(undefined) && visibleBookingScope("*", "UG") && visibleBookingScope("UG", "UG"));
  assert.ok(!visibleBookingScope("UG", null) && !visibleBookingScope("UG", "KE"));
  assert.ok(bestSlipGenerationOpen(day, at) && !bestSlipGenerationOpen(day, at - 1));
  assert.ok(!bestSlipGenerationOpen(day, window.deadlineAt));
  for (const availability of ["supported", "unsupported", "unverified"]) {
    const feed = parseFeedQuery(new URLSearchParams({ availability }), { today: day });
    assert.equal(serializeFeedQuery(feed, day).get("availability"), availability);
    const criteria = { ...defaultSlipCriteria(day), availability, reuse: true };
    assert.equal(parseSlipCriteria(serializeSlipCriteria(criteria), day).availability, availability);
  }
  assert.throws(() => parseFeedQuery(new URLSearchParams({ availability: "supported", viewerCountry: "KE" }), { today: day }));
});
test("BetPawa validates aliases locally and fills missing markets for every exact event", async () => {
  const fixtures = [{ ...fixture(1), home: "Melbourne City", away: "Auckland", league: "A-League" }, fixture(2)];
  const first = { ...event(fixtures[0]), home: "Melbourne City FC", away: "Auckland FC" };
  assert.equal(matchedEvent(fixtures[0], [first], "other"), first);
  assert.equal(matchedEvent(fixtures[0], [first, event(fixtures[0])], "betpawa"), undefined);
  assert.equal(matchedEvent(fixtures[0], [{ ...first, away: "Auckland FC Youth" }], "betpawa"), undefined);
  const events = [first, event(fixtures[1])];
  let lookups = 0;
  const { results } = await discoverBatch(async (action, path, units, body) => {
    if (action === "discovery") {
      assert.ok(body.queries.every(query => !("league" in query)));
      return { results: events.map(item => ({ has_more: false, events: [{ ...item, markets: [] }] })) };
    }
    assert.equal(action, "markets");
    lookups++;
    return events.find(item => path.includes(item.event_id));
  }, "betpawa", fixtures);
  assert.equal(lookups, 2);
  for (const rows of results.values()) assert.equal([...rows.values()].filter(row => row.status === "supported").length, 62);
});

test("BetPawa retries a missing exact event using a reviewed alias and leaves ambiguous events unverified", async () => {
  const first = { ...fixture(1), home: "LD Alajuelense", away: "Team", league: "Primera División" };
  const second = fixture(2);
  const matched = { ...event(first), home: "Liga Deportiva Alajuelense", league: "Primera Division, Apertura" };
  const page = (...events) => ({ has_more: false, events });
  const searches = [];
  const { results } = await discoverBatch(async (action, _path, _units, body) => {
    assert.equal(action, "discovery");
    searches.push(body.queries.map(query => query.q));
    return { results: searches.length === 1 ? [page(), page(event(second), event(second))] : [page(matched)] };
  }, "betpawa", [first, second]);
  assert.deepEqual(searches[1], ["liga deportiva alajuelense"]);
  assert.ok([...results.get(first.fixtureId).values()].every(result => result.status === "supported"));
  assert.ok([...results.get(second.fixtureId).values()].every(result => result.status === "unverified"));
});

test("ordered team aliases accept different competition labels and start times but reject ambiguous fixtures", () => {
  const pairs = [
    ["Tottenham", "Brighton", "Premier League", "Tottenham Hotspur FC", "Brighton and Hove Albion"],
    ["Derby", "Sheffield Utd", "Championship", "Derby County", "Sheffield United FC"],
    ["Sydney", "Macarthur", "A-League", "Sydney FC", "Macarthur FC"],
    ["Arema FC", "Persita", "Liga 1", "Arema FC", "Persita Tangerang"],
    ["Pusamania Borneo", "Persepam Madura Utd", "Liga 1", "Borneo Samarinda", "Madura United"],
    ["Al Taee", "Al Jeel", "Division 1", "Al-Tai", "AL Jeel"],
  ];
  for (const [home, away, league, providerHome, providerAway] of pairs) {
    const source = { ...fixture(1), home, away, league };
    const found = { ...event(source), home: providerHome, away: providerAway };
    assert.equal(matchedEvent(source, [found], "betpawa"), found);
    const renamed = { ...found, league: "Different league", kickoff: new Date(kickoffAt + 60_000).toISOString() };
    assert.equal(matchedEvent(source, [renamed], "betpawa"), renamed);
    assert.equal(matchedEvent(source, [found, renamed], "betpawa"), undefined);
    assert.equal(matchedEvent(source, [found, found], "betpawa"), undefined);
  }
});

test("exact eligibility, confidence ties and whole-slip probability outrank price and count", () => {
  const build = selections => automaticChunk(day, scope.band, at, { target, selections, partialCoverage: false }, new Set(), () => true, 1);
  const edge = { ...pick(1), probability: 0.80 };
  assert.equal(build([{ ...edge, probability: 0.799999 }, { ...edge, bookingQuote: undefined }]).slips.length, 0);
  assert.equal(build([edge]).slips.length, 1);
  const high = { ...pick(2, "4.80"), probability: .88, confidence: 51 };
  const reliable = { ...pick(3), probability: .88, confidence: 92 };
  assert.equal(build([high, reliable]).slips[0].selections[0], reliable);
  assert.equal(compareAutomaticPickPriority(high, { ...high, odds: "2.20" }), 0);
  const short = { ...pick(4, "1.44"), probability: .91 };
  const long = { ...pick(5, "1.46"), probability: .92 };
  assert.deepEqual(build([short, high, long]).slips[0].selections, [high]);
  assert.deepEqual(new Set(build([short, { ...high, probability: .8 }, long]).slips[0].selections), new Set([short, long]));
});

test("successive kickoff preference widens to earlier unused picks and includes the last millisecond of the day", () => {
  const { endExclusive } = bestSlipFixtureWindow(day);
  const timed = (index, time) => {
    const candidate = pick(index);
    return { ...candidate, probability: .9, kickoffAt: time, bookingQuote: { ...candidate.bookingQuote, expiresAt: time } };
  };
  const first = timed(1, kickoffAt), last = timed(2, endExclusive - 1);
  const select = (rows, after) => selectAutomaticSlip(scope.band, rows, 2, new Set(), () => true, after).slip.selections[0];
  assert.equal(select([first, last], kickoffAt), last);
  assert.equal(select([first], kickoffAt), first);
  const result = automaticChunk(day, scope.band, at, { target, selections: [timed(3, endExclusive), last, first],
    partialCoverage: false }, new Set(), () => true);
  assert.deepEqual(result.slips.map(s => s.selections[0]), [first, last]);
  assert.deepEqual(selectAutomaticSlip("5-10", [first, last], 2, new Set(), () => true), { limited: false });
  assert.deepEqual(selectAutomaticSlip(scope.band, [last], 1, new Set(), () => false), { limited: true });
});

const riskStorage = { riskPolicyRevision: { findFirst: () => null }, selectionRiskAudit: { createMany: () => ({ count: 1 }) } };
const supportedPick = i => ({ ...pick(i), family: "total-goals", selection: "under-5.5", probability: 0.97, confidence: 80 });

test("a failed band read is isolated and a retry distinguishes empty, partial and stopped work", async () => {
  let fail = true, published = 0;
  const database = { query: async op => op({ ...riskStorage,
    publishedSlip: { count: ({ where }) => {
      if (fail && where.publication.oddsBand.in.includes("5-10")) throw new Error("transient");
      return published;
    } }, automaticBooking: { findMany: () => [] }, automaticPickClaim: { findMany: () => [] },
  }) };
  const context = { database, day, runId: scope.runId, now: () => at, deadline: at + 60000, verifyPublicOdds: () => true };
  const pool = { target, selections: [supportedPick(1), supportedPick(2)], partialCoverage: false };
  const preview = { preview: true };
  const attempt = await publishVerified(context, [pool], preview);
  assert.equal(attempt.status, "unavailable");
  assert.equal(attempt.stagedBandResults.find(row => row.band === "5-10").reason, "unavailable");
  assert.ok(attempt.stagedBandResults.find(row => row.band === scope.band).planned > 0);
  fail = false;
  const empty = { ...pool, selections: [] };
  assert.equal((await publishVerified(context, [empty], preview)).status, "no-qualifying");
  const partial = await publishVerified(context, [{ ...empty, partialCoverage: true }], preview);
  assert.equal(partial.unavailableReason, "partial-coverage");
  assert.equal(partial.needsDiscovery, true);
  assert.equal((await publishVerified(context, [], preview)).unavailableReason, "no-verified-default");
  assert.equal((await publishVerified({ ...context, signal: AbortSignal.abort() }, [pool], preview)).status, "unavailable");
  published = automaticBestSlipBandLimit - 1;
  const resumed = await publishVerified(context, [pool], preview);
  assert.equal(resumed.stagedBandResults.find(row => row.band === scope.band).planned, 1);
  assert.equal(resumed.newSlips, 0);
  assert.equal(resumed.status, "already-published");
});

test("a pending booking keeps its claims while a different slip in the same band publishes", async () => {
  const first = supportedPick(1), spare = supportedPick(2);
  const pending = { ...slip([first]), id: "pending", totalOdds: "2.00", averageProbability: first.probability };
  const { id } = bookingRequest(scope, pending);
  const proposal = evidenceSerialize({ scope, slip: pending });
  const tx = {
    ...riskStorage, publishedSlip: { count: () => 0 },
    automaticBooking: {
      findMany: ({ where }) => where.oddsBand === scope.band ? [{ id, proposal, seal: evidenceFingerprint({ id, proposal }), state: "pending" }] : [],
      findUnique: () => ({ verifiedAt: new Date(at) }),
    },
    automaticPickClaim: { findMany: ({ where }) => where.oddsBand?.in.includes(scope.band) ? [{ identity: claimIdentity(first),
      fixtureId: first.fixtureId, kickoff: new Date(first.kickoffAt), footballDay: new Date(day) }] : [] },
    $executeRaw: async () => 1,
  };
  const database = { query: op => op(tx), transaction: op => op(tx) };
  const context = { database, day, runId: scope.runId, staged: true, now: () => at,
    deadline: window.deadlineAt, verifyPublicOdds: () => true };
  const tried = [];
  const result = await publishVerified(context, [{ target, selections: [first, spare], partialCoverage: false }], {
    async book(_db, bookingScope, value, _call, _deadline, resume) {
      assert.equal(bookingScope.band, scope.band);
      tried.push(value.selections[0].fixtureId);
      return resume ? { status: "pending", id } : { status: "verified", id: bookingRequest(bookingScope, value).id };
    },
    async append(input) {
      assert.deepEqual(input.slip.selections, [spare]);
      return { status: "published", appended: 1 };
    },
  });
  assert.deepEqual(tried, [spare.fixtureId, first.fixtureId]);
  assert.equal(result.newSlips, 1);
  assert.equal(result.stagedBandResults.find(row => row.band === scope.band).reason, "partially-published");
});

test("the last minute admits staged reservation checks and the cutoff rejects them", async () => {
  const selection = pick(1);
  const candidate = { ...slip([selection]), totalOdds: "2.00" };
  let clock = window.deadlineAt - 1;
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async parts => Array.isArray(parts) && parts.join("").includes("UTC_TIMESTAMP") ? [{ at: new Date(clock) }] :
      Array.isArray(parts) && parts.join("").includes("FROM AutomaticBudget") ? [{ month: "claims" }] : [],
    automaticPickClaim: { groupBy: () => [] },
    automaticBooking: { findUnique: () => null, count: () => 0 },
    ...riskStorage, publishedSlip: { count: () => 0 },
  };
  const database = { transaction: op => op(tx) };
  const book = () => bookCandidate(database, scope, candidate, () => assert.fail("No paid provider call"), window.deadlineAt);
  assert.equal((await book()).status, "closed", "a 03:00 kickoff has insufficient lead");
  candidate.selections = [{ ...selection, kickoffAt: window.deadlineAt + 3_600_000 }];
  assert.equal((await book()).status, "stale", "a later kickoff reaches target validation at 02:29:59.999");
  clock++;
  assert.equal((await book()).status, "closed");
});

test("a malformed fixture page cannot discard a complete sibling or establish support", async () => {
  const a = fixture(1), b = fixture(2);
  const { results } = await discoverBatch(async () => ({ results: [
    { events: [{}], has_more: false }, { events: [event(b)], has_more: false },
  ] }), "betpawa", [a, b]);
  assert.ok([...results.get(a.fixtureId).values()].every(row => row.status === "unverified" && row.price === null));
  assert.ok([...results.get(b.fixtureId).values()].every(row => row.status === "supported"));
});

test("provider cancellation interrupts an outstanding request without retrying a paid operation", async () => {
  let calls = 0;
  const controller = new AbortController();
  const policy = { choices: { bookingBudget: { daily: 100, monthly: 3000, reserve: 2 } },
    secrets: { manageBetCodesApiKey: { read: () => "synthetic-key" } } };
  const request = async (url, { signal }) => {
    calls++;
    assert.match(url, /usage$/u);
    controller.abort();
    signal.throwIfAborted();
  };
  const client = automaticProvider({}, day, scope.runId, at + 60000, { request, policy, now: () => at, signal: controller.signal });
  await assert.rejects(client.forTarget(target)("book", "/book", 0, {}), error => error.reason === "inconclusive");
  assert.equal(calls, 1);
});

test("an exhausted search reports a limit and considers a late close pair before the node cap", () => {
  const rows = Array.from({ length: 220 }, (_, i) => ({ ...pick(i + 1, "1.50"), probability: .9,
    kickoffAt: kickoffAt + Math.min(i, 218) * 60_000 }));
  const result = selectAutomaticSlip(scope.band, rows, 2, new Set(), () => true);
  assert.equal(result.limited, true);
  assert.deepEqual(new Set(result.slip.selections), new Set(rows.slice(-2)));
});

test("BetPawa listings use reviewed competition-specific names and require the exact ordered event", async () => {
  const pairs = [
    ["Premier League", "NEC", "Vipers", "Premier League", "NEC FC", "Vipers SC"],
    ["National League - South", "Torquay", "Salisbury", "National League South", "Torquay United", "Salisbury FC"],
    ["National League - North", "Southport", "Chester", "National League North", "Southport FC", "Chester FC"],
    ["Non League Premier - Isthmian", "Stanway Rovers", "Maldon & Tiptree", "Isthmian League, Pr. Div", "Stanway Rovers", "Maldon and Tiptree FC"],
    ["Liga Alef", "Ironi Nesher", "Hapoel Beit Shean", "Israel Liga Alef North", "Ironi Nesher", "Hapoel Beit Shean Mesilot"],
    ["Liga Alef", "Maccabi Yavne", "Hapoel Mahane Yehuda", "Israel Liga Alef South", "Maccabi Yavne", "Hapoel Mahane Yehuda"],
    ["Primeira Liga", "FC Porto", "Nacional", "Liga Portugal", "FC Porto", "Nacional da Madeira"],
    ["NPFL", "Inter Lagos", "Niger Tornadoes", "NPFL", "Inter Lagos FC", "Niger Tornadoes FC"],
  ];
  const fixtures = pairs.map(([league, home, away], i) => ({ ...fixture(i + 1), home, away, league }));
  const results = pairs.map(([, , , league, home, away], i) => {
    const source = fixtures[i], item = { ...event(source), league, home, away };
    assert.equal(matchedEvent(source, [item], "betpawa"), item);
    for (const patch of [{ home: away, away: home }, { live: true }, { home: home + " Reserves" }]) {
      assert.equal(matchedEvent(source, [{ ...item, ...patch }], "betpawa"), undefined);
    }
    if (source.home === "Torquay") assert.equal(matchedEvent(source, [item], "another-book"), undefined);
    return { events: [item], has_more: false, total: 1 };
  });
  const found = await discoverBatch(async (action, path, count, body) => {
    assert.equal(body.queries[0].q, "Vipers");
    return { results };
  }, "betpawa", fixtures);
  for (const rows of found.results.values()) assert.equal([...rows.values()].filter(row => row.status === "supported").length, 62);
});

test("BTTS uses the dedicated full-time key and rejects substitute-player props", () => {
  const btts = keys.filter(key => outcomeByKey.get(key).marketFamily === "both-teams-to-score");
  assert.equal(btts.length, 2);
  const value = event(fixture(10));
  const row = value.markets.find(item => item.key === "football:full:goals:btts:any");
  assert.ok(row);
  assert.deepEqual([...matchMarkets(value, btts).values()].map(v => v.status), ["supported", "supported"]);
  const prop = { ...row, kind: "yes_no_prop", key: "football:full:goals:yes_no_prop:any" };
  assert.ok([...matchMarkets({ ...value, markets: [prop] }, btts).values()].every(v => v.status === "unverified"));
});

test("early discovery checks all fixtures without per-event calls and preserves missing markets for later", async () => {
  const rows = [fixture(1), fixture(2)];
  let calls = 0;
  const found = await discoverBatch(async (action, _path, units, body) => {
    assert.equal(action, "discovery");
    assert.equal(units, rows.length);
    assert.ok(body.market_filter.includes("football:full:goals:btts:any"));
    calls++;
    return { results: rows.map(f => ({ has_more: false, events: [{ ...event(f), markets: event(f).markets.slice(0, 1) }] })) };
  }, "betpawa", rows, true, true);
  assert.equal(calls, 1);
  for (const f of rows) {
    const results = [...found.results.get(f.fixtureId).values()];
    assert.ok(results.some(x => x.status === "supported"));
    assert.ok(results.some(x => x.status === "unverified"));
  }
});
