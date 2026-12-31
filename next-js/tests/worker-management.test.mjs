import test from "node:test";
import assert from "node:assert/strict";
import { defaultRiskPolicy as policy, riskPicks } from "../src/domain/risk-policy.ts";
import { assessPick, assessSlip, bucket } from "../src/domain/selection-risk.ts";
import { defaultSlipAi, slipAiSchema, effectiveAi, nanoCost, billingPeriod } from "../src/domain/slip-ai.ts";
import { checkedAdvice, parseReview, reviewBody, requestGroup, groupedAdvice } from "../src/server/slips/ai-review.ts";
import { scoreComparison, study } from "../scripts/slip-ai-study.mjs";
import { budgetAllows, suspendedUntil } from "../src/server/slips/ai-ledger.ts";
import { readRiskPolicy, slipRiskContext } from "../src/server/risk/risk-service.ts";
import { summarizeMatch } from "../src/server/risk/match-context.ts";
import { contextualScore } from "../src/domain/match-context.ts";
import { countryPrice } from "../src/domain/country-prices.ts";
import { automaticChunk, sealedChunks, readPools } from "../src/server/slips/automatic-publication.ts";
import { bookingRequest, proveContents, verifiedCode } from "../src/server/slips/automatic-booking.ts";
import { matchedEvent } from "../src/server/slips/bookmaker-discovery.ts";
import { validRollingStagedSlip } from "../src/server/slips/published-slips.ts";
import { automaticSelectionPrice } from "../src/domain/best-slips.ts";
import { bestSlipFixtureWindow } from "../src/domain/best-slip-publication-hour.ts";
import { defaultWorkerSettings as defaults, inWorkerBand, parseBandPrice, workerSettingsSchema,
  remainingCapacity, sharedFixtures } from "../src/domain/worker-settings.ts";
import { compareGoalLines } from "../src/domain/goal-market-lines.ts";
import { editorialFixtureId as id, pricedEditorialSelection } from "./helpers/best-slip-publication-fixtures.mjs";

const at = Date.parse("2026-12-29T21:20:00Z"), day = "2026-12-30";
const { startInclusive: start, endExclusive: end } = bestSlipFixtureWindow(day);
const target = { id: 10, name: "BetPawa", bookmakerId: id(155), country: "UG", providerKey: "betpawa",
  legLimit: 10, evidence: "a".repeat(64) };
const settings = { ...defaults, bands: defaults.bands.map(row => ({ ...row, cap: null })) };
const rule = settings.bands[0];
function pick(i, odds = "2.10", minutes = i * 30) {
  const kickoffAt = start + minutes * 60000;
  const base = pricedEditorialSelection(i, { at, kickoffAt, odds, probability: .97, revisionId: id(600 + i) });
  delete base.offer;
  return { ...base, family: "total-goals", selection: "under-5.5", confidence: 85, homeTeam: { ...base.homeTeam, id: id(100 + i) },
    awayTeam: { ...base.awayTeam, id: id(200 + i) }, competition: { ...base.competition, id: id(300 + i) },
    bookmaker: { id: target.id, name: target.name }, bookingQuote: { targetId: target.id, version: 3, eventKey: "event" + i,
      outcomeKey: "market" + i, checkedAt: at - 500, expiresAt: kickoffAt, price: odds } };
}
function generate(selections, cap, row = rule, extra = {}) {
  return automaticChunk(day, row.id === "5-10" ? "5-10" : "1.5-5", at, { target, selections, partialCoverage: false },
    new Set(), () => true, cap, false, slipRiskContext(policy, at), { band: row, tolerance: .5, overlap: 0, ...extra }).slips;
}
test("review snapshots omit private data, validate strict IDs, reject fabricated prices and filter correlated legs", () => {
  const a = pick(1,"1.60"), b = pick(2,"1.60"), c = { ...pick(3,"1.60"), competition: a.competition };
  const scope = { settings: defaultSlipAi, picks: [a,b,c], risk: slipRiskContext(policy, at),
    rule, country: "UG", book: "betpawa", legLimit: 10, start };
  const body = reviewBody(scope);
  assert.ok(!body.includes(a.fixtureId) && !body.includes("event1"));
  assert.equal(JSON.parse(body).model, "gpt-6-luna");
  assert.deepEqual(JSON.parse(body).tools, []);
  const raw = { rank: [1,2], slips: [[1,2],[1,3]] };
  assert.deepEqual(checkedAdvice(raw,scope),{rank:[1,2],slips:[[1,2]]});
  for (const value of [{...raw,price: 9}, {...raw,rank:[1,1]}, {...raw,slips:[[4]]},
    {...raw,slips:[[1,1]]},{...raw,slips:[[1,2],[2,1]]}]) assert.equal(checkedAdvice(value,scope),null);
  const response = { model: defaultSlipAi.model, status: "completed", service_tier: "default",
    output: [{ type: "message", content: [{type:"output_text",text:JSON.stringify(raw)}] }],
    usage: { input_tokens:120, output_tokens:20, total_tokens:140,
      input_tokens_details:{ cached_tokens:10,cache_write_tokens:10 },output_tokens_details:{reasoning_tokens:8} } };
  const review = parseReview(response,scope);
  assert.equal(nanoCost(defaultSlipAi.model,review.usage),21350);
  assert.equal(parseReview({...response,status:"incomplete"},scope).result,null);
  assert.throws(() => parseReview({...response,model:"other"},scope));
  assert.throws(() => reviewBody({...scope,picks:[{...a,bookingQuote:undefined}]}));
  assert.throws(() => reviewBody({...scope,picks:[{...a,probability:.5}]}));
});
function simulatedReview(overrides = {}) {
  const picks = [pick(1,"1.60"),pick(2,"1.60")];
  const scope = { settings: { ...defaultSlipAi, enabled: true }, picks, risk: slipRiskContext(policy,at),
    rule, country: "UG", book: "betpawa", legLimit: 10, start };
  const trace = [], settled = [], sent = [];
  const info = { context: { day, now: () => at }, pool: { target, selections: picks }, configRevision: 4, policyRevision: 2,
    workerRevision: 0, until: at + 10_000, trace };
  const reply = (data = { rank:[2,1], reasons:["form","probability"], slips:[[1,2]] }) =>
    Response.json({ model: defaultSlipAi.model, status: "completed", service_tier: "default",
      output: [{ type:"message", content:[{ type:"output_text", text:JSON.stringify(data) }] }],
      usage: { input_tokens:120, output_tokens:20, total_tokens:140,
        input_tokens_details:{ cached_tokens:10,cache_write_tokens:10 },output_tokens_details:{reasoning_tokens:8} } });
  const deps = { current: async () => true, verify: async () => true,
    reserve: async () => ({ kind:"reserved" }), settle: async (...params) => { settled.push(params); return 1; },
    send: async (_,options) => { sent.push(options.body); return reply(); }, ...overrides };
  return { scope, info, deps, trace, settled, sent, reply, run: () => requestGroup(scope,info,"synthetic",deps) };
}
test("group dispatch rejects stale, foreign, disabled, unverified and over-budget work before transport", async () => {
  for (const change of [s => s.country = "KE",s => s.book = "another",s => s.settings.enabled = false,
    s => s.picks[0].bookingQuote.expiresAt = at,s => delete s.picks[0].bookingQuote,
    s => s.picks[1].bookingQuote.targetId++,s => s.settings.maxInput = 128]) {
    const fake = simulatedReview();
    change(fake.scope);
    assert.equal(await fake.run(),null);
    assert.deepEqual(fake.sent,[]);
  }
  for (const kind of ["duplicate","circuit","budget","busy"]) {
    const fake = simulatedReview({ reserve: async () => ({ kind }) });
    assert.equal(await fake.run(),null);
    assert.equal(fake.trace[0].outcome,kind);
    assert.deepEqual(fake.sent,[]);
  }
  const fake = simulatedReview();
  assert.deepEqual((await fake.run()).slips,[[1,2]]);
  assert.equal(fake.trace[0].used.reasoning,8);
  assert.equal(fake.trace[0].outcome,"accepted");
  assert.equal(fake.sent.length,1);
  const cached = simulatedReview({ reserve: async () => ({ kind:"cached",result:{rank:[1],slips:[]} }) });
  assert.deepEqual((await cached.run()).rank,[1]);
  assert.equal(cached.sent.length,0);
});
test("provider errors, invalid responses and late answers cannot alter local generation", async t => {
  process.env.GOAL_HINT_COUNTRY_PRICING = "true";
  t.after(() => { delete process.env.GOAL_HINT_COUNTRY_PRICING; });
  for (const [status,state] of [[401,"authentication"],[404,"unsupported"],[429,"rate-limit"],[503,"transient"]]) {
    const fake = simulatedReview({ send: async () => new Response(null,{status}) });
    const advice = await groupedAdvice([fake.scope],fake.info,"synthetic",fake.deps);
    assert.equal(fake.trace[0].outcome,state);
    assert.equal(advice,undefined);
    assert.deepEqual(generate(fake.scope.picks,1,rule,{advice}),generate(fake.scope.picks,1));
  }
  for (const body of [{ rank:[1],reasons:["invalid"],slips:[] }, {rank:[],slips:[[5]]},
    {rank:[1,1],slips:[]},{rank:[],slips:[],odds:100},"malformed"]) {
    const fake = simulatedReview();
    fake.deps.send = async () => fake.reply(body);
    assert.equal(await fake.run(),null);
    assert.equal(fake.trace[0].outcome,"invalid");
  }
  const late = simulatedReview();
  late.deps.send = async () => { late.deps.current = async () => false; return late.reply(); };
  assert.equal(await late.run(),null);
  assert.equal(late.trace[0].outcome,"late");
  const abstain = simulatedReview();
  abstain.deps.send = async () => abstain.reply({rank:[],slips:[],reasons:[]});
  assert.deepEqual((await abstain.run()).slips,[]);
  assert.equal(abstain.trace[0].outcome,"abstained");
});
test("timeout, live disable, bounded retry and partial concurrent group completion", async () => {
  for (const state of ["timeout","late"]) {
    const fake = simulatedReview();
    fake.scope.settings.timeout = state === "timeout" ? 1 : 4;
    fake.deps.send = async (_, {signal}) => {
      if (state === "late") fake.deps.current = async () => false;
      return new Promise((resolve,reject) => {
        const timer = setTimeout(resolve,5000);
        signal.addEventListener("abort",() => { clearTimeout(timer); reject(signal.reason); },{ once:true });
      });
    };
    assert.equal(await fake.run(),null);
    assert.equal(fake.trace[0].outcome,state);
  }
  const retry = simulatedReview();
  retry.scope.settings.retries = 1;
  let calls = 0;
  retry.deps.send = async () => ++calls === 1 ? new Response(null,{status:503}) : retry.reply();
  assert.ok(await retry.run());
  assert.deepEqual(retry.trace.map(t => t.outcome),["transient","accepted"]);
  assert.notEqual(retry.trace[0].id,retry.trace[1].id);
  const fake = simulatedReview();
  fake.scope.settings.concurrency = 2;
  const second = { ...fake.scope, picks:[pick(3,"1.60"),pick(4,"1.60")] };
  let active = 0, peak = 0;
  fake.deps.send = async () => {
    const order = ++active;
    peak = Math.max(peak,active);
    await new Promise(resolve => setTimeout(resolve,15));
    active--;
    return order === 1 ? fake.reply() : new Response(null,{status:500});
  };
  const merged = await groupedAdvice([fake.scope,second],fake.info,"synthetic",fake.deps);
  assert.equal(peak,2);
  assert.equal(merged.proposals.length,1);
  assert.equal(merged.rank.size,2);
});
test("spend ceilings, cooldown, review-only and proposal-only stages stay independent", () => {
  const spend = { daily: 3, monthly: 5, held: 10 };
  for (const [daily,monthly,allowed] of [[null,null,true],[0,null,false],[null,0,false],[1,1,true]])
    assert.equal(budgetAllows({daily,monthly},spend,1),allowed);
  const error = { state:"timeout",finishedAt:new Date(at) };
  assert.equal(suspendedUntil([error,error,error]),at+300000);
  assert.equal(suspendedUntil([error,{...error,state:"accepted"},error]),0);
  const { scope } = simulatedReview();
  scope.settings.propose = false;
  assert.equal(checkedAdvice({rank:[],slips:[[1,2]]},scope),null);
  scope.settings.propose = true;
  scope.settings.review = false;
  assert.equal(checkedAdvice({rank:[1],slips:[]},scope),null);
});
test("paired evaluation includes losses, pending and zero coverage without claiming improvement",async () => {
  const empty = await study({query: fn => fn({$queryRaw: () => [{at:new Date(at)}],selectionRiskAudit:{findMany:()=>[]}})});
  assert.equal(empty.overall.pairs,0);
  assert.equal(empty.overall.assisted.success,null);
  const slip = { totalOdds:"2.10",selections:[pick(1)] };
  const rows = [{band:"2-5",localMs:1,local:["won","lost","pending"].map(outcome => ({slip,outcome,
    results:[{fixtureId:slip.selections[0].fixtureId,outcome:outcome==="won"?"correct":outcome==="lost"?"incorrect":"pending"}]}))},
    {band:"2-5",localMs:2,local:[]}];
  const metrics = scoreComparison(rows,"local");
  assert.equal(metrics.success,.5);
  assert.equal(metrics.coverage,.5);
  assert.equal(metrics.graded,2);
  assert.equal(metrics.unresolved,1);
  assert.ok(metrics.brier > .4 && metrics.logLoss > 1);
});
test("AI settings keep master gates, reject unsupported choices and respect local day and month resets", () => {
  const settings = {...defaultSlipAi,review:false,countries:{ UG:{ enabled:true,review:true,model:"gpt-6-sol" } }};
  assert.equal(effectiveAi(settings,"UG").enabled,false);
  assert.equal(effectiveAi(settings,"UG").review,false);
  assert.equal(effectiveAi(settings,"UG").model,"gpt-6-sol");
  assert.equal(effectiveAi(settings,"KE").model,"gpt-6-luna");
  for (const value of [{model:"GPT-6 Luna"},{effort:"unknown"},{timezone:"Africa/NoZone"},{daily:-1}])
    assert.equal(slipAiSchema.safeParse({...settings,...value}).success,false);
  const first = Date.parse("2026-12-31T21:00:00Z");
  assert.equal(billingPeriod(first-1,"Africa/Kampala").nextMonth,first);
  assert.equal(billingPeriod(first,"Africa/Kampala").fromDay,first);
  const short = billingPeriod(Date.parse("2026-03-08T14:00:00Z"),"America/New_York");
  assert.equal(short.nextDay-short.fromDay,23*3600000);
});
test("existing risk defaults and saved overrides survive worker settings", async () => {
  assert.deepEqual(policy, { minimumProbability: 80, minimumVote: 8, preferredVote: 9, maximumFailure: 20, maximumSlipRisk: 50,
    minimumConfidence: 50, minimumSample: 6, maximumLegs: 10, maximumRepetition: 3, maximumAgeHours: 36,
    excludedCompetitions: [], excludedPicks: [], excludedMarkets: [], marketVotes: {} });
  const saved = { revision: 48, policy: { ...policy, minimumProbability: 87, maximumRepetition: 1, marketVotes: { "home-goals": 9 } } };
  assert.deepEqual(await readRiskPolicy({ riskPolicyRevision: { findFirst: () => saved } }), saved);
  assert.deepEqual(await readRiskPolicy({ riskPolicyRevision: { findFirst: () => null } }), { policy, revision: 0 });
  const p = pick(1);
  assert.equal(assessPick(p, policy, at, { [bucket(p.selection, .97)]: [29,29] }).reason, "no-validation");
});
const history = { version: 1, cutoffAt: at - 2000, homeWin: .84, awayWin: .06, prior: 6,
  home: [[4,0,14]], away: [[3,1,14]], direct: [] };
function assess(selection, context, probability = .97) {
  const item = riskPicks.find(p => p.outcome === selection);
  const data = { ...pick(1), selection, family: item.marketFamily, context, enforceContext: true, probability };
  return assessPick(data, policy, at, { [bucket(selection, probability)]: [998,1000] });
}
test("the same high forecast rejects high-scoring favourite unders, weak overs, direct scoring and marginal passes", () => {
  assert.equal(assess("home-under-2.5", history).reason, "form");
  assert.equal(assess("away-over-1.5", history).reason, "form");
  assert.equal(assess("home-over-1.5", history).eligible, true);
  assert.equal(assess("under-3.5", { ...history, home: [[1,0,14]], away: [[1,1,14]], direct: [[3,3,4]] }).reason, "head-to-head");
  assert.equal(assess("under-5.5", history, .801).reason, "safety-margin");
  const borderline = assess("under-5.5", history, .84);
  assert.equal(borderline.reason, "safety-margin");
  assert.ok(borderline.marginSample < 40);
  assert.equal(assess("under-5.5", history, .94).eligible, true);
  assert.equal(assess("under-5.5", null).reason, "missing-context");
  assert.equal(assess("under-5.5", { ...history, cutoffAt: at }).reason, "missing-context");
  for (const item of riskPicks) {
    const result = contextualScore(item, history, .91);
    assert.ok(result.score >= 0 && result.score <= .91);
  }
  for (const prefix of ["", "home-", "away-"]) {
    const line = s => ({ selection: prefix + s });
    assert.ok(compareGoalLines(line("under-6.5"), line("under-0.5")) < 0);
    assert.ok(compareGoalLines(line("over-0.5"), line("over-6.5")) < 0);
  }
});
test("shadow preserves baseline eligibility while enforcement guards new automatic slips and never rewards longer odds", t => {
  const selection = pick(1);
  const map = new Map([[selection.forecast.revisionId, { ...history, home: [[6,3,20]], away: [[4,3,20]] }]]);
  t.after(() => { delete process.env.GOAL_HINT_CONTEXT_RISK; });
  process.env.GOAL_HINT_CONTEXT_RISK = "shadow";
  const shadow = slipRiskContext(policy, at, undefined, map).assess(selection);
  assert.equal(shadow.eligible, true);
  assert.equal(shadow.contextReason, "form");
  process.env.GOAL_HINT_CONTEXT_RISK = "enforce";
  assert.equal(slipRiskContext(policy, at, undefined, map).assess(selection).eligible, false);
  assert.equal(slipRiskContext(policy, at).assess(selection).reason, "missing-context");
  const safer = pick(2, "2.01");
  map.set(safer.forecast.revisionId, history);
  const risk = slipRiskContext(policy, at, undefined, map);
  assert.ok(risk.compare({ selections: [safer] }, { selections: [selection] }) < 0);
});
test("form respects venue, identity, recency, competition, exact evidence cutoff and reversed meetings", () => {
  const target = { fixtureId: "target", homeTeamId: "H", awayTeamId: "A", competitionId: "L", forecastAt: at };
  const row = { ...target, fixtureId: "past", homeTeamId: "A", awayTeamId: "H", homeGoals: 1, awayGoals: 4,
    kickoffAt: at - 86400000, availableAt: at };
  const summary = summarizeMatch(target, [row, row, { ...row, fixtureId: "late", availableAt: at + 1 },
    { ...row, fixtureId: "other", competitionId: "Q" }, { ...row, fixtureId: "target" },
    { ...row, fixtureId: "old", kickoffAt: at - 731 * 86400000 }], .8, .1);
  assert.equal(summary.direct.length, 1);
  assert.deepEqual(summary.direct[0].slice(0,2), [4,1]);
  assert.ok(summary.direct[0][2] > .49 && summary.direct[0][2] < .5);
  assert.deepEqual(summary.home, []);
});
test("slip products and margins are separate from leg qualification", () => {
  for (const q of [.95, .9]) {
    const result = assessSlip([pick(1), pick(2)], policy, () => ({ eligible: true, conservative: q, confidence: 85 }));
    assert.equal(result.probability, q * q);
  }
  const near = assessSlip([pick(1),pick(2)], { ...policy, maximumSlipRisk: 19 }, () =>
    ({ eligible: true, conservative: .9, stressed: .89, confidence: 85 }));
  assert.equal(near.reason, "slip-safety-margin");
});
test("Uganda Over 2.5 resolves each of the four price cases independently and never promotes reference odds", () => {
  const quote = { bookmaker: target.name, checkedAt: at, status: "supported", price: "1.80" };
  for (const ref of [null,"1.95"]) {
    assert.deepEqual(countryPrice(ref, quote), { display: "1.80", automatic: "1.80", source: "BetPawa" });
    assert.equal(countryPrice(ref).display, ref);
    assert.equal(countryPrice(ref).automatic, null);
    assert.equal(countryPrice(ref, { ...quote, status: "unsupported" }).automatic, null);
  }
  const mixed = ["1.95","1.94","2.00",null].map((ref,i) => countryPrice(ref, i % 2 ? quote : undefined));
  assert.deepEqual(mixed.map(p => p.display), ["1.95","1.80","2.00","1.80"]);
  assert.deepEqual(mixed.map(p => p.automatic), [null,"1.80",null,"1.80"]);
});
test("verified occurrence requires both teams, league and exact instant", t => {
  t.after(() => { delete process.env.GOAL_HINT_COUNTRY_PRICING; });
  process.env.GOAL_HINT_COUNTRY_PRICING = "true";
  const event = { event_id: "1", home: "Manchester United", away: "Manchester City F.C.", league: "Premier League",
    kickoff: "2026-12-30T03:00:00+03:00", live: false };
  const welsh = { home: "Cardiff MET", away: "Barry Town", league: "Premier League", kickoffAt: start };
  const provider = { ...event, home: "Cardiff Metropolitan University FC", away: "Barry Town United FC", league: "Cymru Premier" };
  assert.equal(matchedEvent(welsh, [provider], "betpawa"), provider);
  assert.equal(matchedEvent(welsh, [provider], "other"), undefined);
  for (const change of [{ league: "Cup" }, { kickoff: new Date(start + 1).toISOString() },
    { home: provider.away, away: provider.home }, { away: "Barry Town United FC U21" }])
    assert.equal(matchedEvent(welsh, [{ ...provider, ...change }], "betpawa"), undefined);
  for (const home of ["Man U","Man Utd","Manchester United FC"]) {
    const fixture = { home, away: "Man City", league: event.league, kickoffAt: start };
    const match = (...events) => matchedEvent(fixture, events, "betpawa");
    assert.equal(match(event, event), event);
    for (const changes of [{ home: "Manchester" }, { home: "Manchester United U21" }, { away: "Man City B" },
      { home: "Man City", away: "Man U" }, { home: "Man U Women" }, { home: "Man U Reserves" },
      { league: "Cup" }, { kickoff: undefined }, { kickoff: new Date(end).toISOString() }, { live: true }])
      assert.equal(match({ ...event, ...changes }), undefined);
    assert.equal(match(event, { ...event, event_id: "another" }), undefined);
  }
});
test("bookmaker-only evidence seals, survives restart, passes risk, books and validates the publication snapshot", async t => {
  process.env.GOAL_HINT_COUNTRY_PRICING = "true";
  t.after(() => { delete process.env.GOAL_HINT_COUNTRY_PRICING; });
  const a = pick(1), b = pick(2);
  const [chunk] = sealedChunks([{ target, selections: [a,b], partialCoverage: false }], "run");
  const [pool] = await readPools({ query: work => work({ automaticPlanChunk: { findUnique: () => chunk } }) },
    { day, preparedAt: at, runId: "run", chunks: [chunk.id] });
  const [slip] = generate(pool.selections, 1);
  assert.ok(validRollingStagedSlip(slip, day, "1.5-5", at, rule));
  const request = bookingRequest({ day, target, band: "1.5-5", settings: { revision: 1, rule } }, slip);
  const result = { success: true, verified: true, failures: [], bookmaker: { key: "betpawa" }, code: "ABC123",
    total_odds: slip.totalOdds, picks: request.body.picks };
  assert.equal(verifiedCode(result, request, slip), result.code);
  let reads = 0;
  const view = async action => {
    assert.equal(action, "readback");
    reads++;
    return { ...result, selections: result.picks };
  };
  assert.equal(await proveContents(result, request, slip, view), result.code);
  assert.equal(reads, 1);
  await assert.rejects(proveContents(result, request, slip, async () => ({ ...await view("readback"), total_odds: "5.00" })),
    error => error.reason === "inconclusive");
  assert.equal(verifiedCode({ ...result, total_odds: 5 }, request, slip), null);
  assert.equal(verifiedCode({ ...result, picks: [{ ...request.body.picks[0], odds: "2.30" }] }, request, slip), null);
  assert.equal(generate([{ ...a, bookingQuote: undefined }], 1).length, 0);
  assert.equal(generate([{ ...a, bookingQuote: { ...a.bookingQuote, targetId: 8 } }], 1).length, 0);
  assert.equal(automaticSelectionPrice({ ...a, bookingQuote: { ...a.bookingQuote, expiresAt: at } }, at, start, end), null);
});
test("capacity, compatible allocations and chronological grouping do not require filling any band", t => {
  process.env.GOAL_HINT_COUNTRY_PRICING = "true";
  t.after(() => { delete process.env.GOAL_HINT_COUNTRY_PRICING; });
  const picks = Array.from({ length: 20 }, (_,i) => pick(i + 1));
  for (const cap of [0,1,2,5,20]) assert.equal(generate(picks, cap).length, cap);
  assert.equal(generate([], 20).length, 0);
  const combinations = generate(["3.00","3.00","2.00","2.00"].map((odds,i) => pick(i+1,odds)), 5, settings.bands[1]);
  assert.deepEqual(combinations.map(s => s.totalOdds), ["6.00","6.00"]);
  const compact = generate([600,630,1110,1140].map((m,i) => pick(i+1,"1.50",m)), 2);
  assert.deepEqual(compact.map(s => s.selections.map(p => p.fixtureId)), [[id(1),id(2)],[id(3),id(4)]]);
  assert.equal(sharedFixtures([id(1),id(1)], [id(1)]), 1);
  const counts = { daily: 4, country: 2, band: 2, run: 1 };
  assert.equal(remainingCapacity({ ...settings, daily: 5 }, rule, "UG", counts).remaining, 1);
  assert.equal(remainingCapacity(settings, { ...rule, cap: 2 }, "UG", counts).remaining, 0);
});
test("versioned ranges support exact endpoints and reject enabled overlaps and invalid schedules of bands", () => {
  const edited = structuredClone(settings);
  edited.bands[0].lower = 300;
  const band = text => edited.bands.find(item => inWorkerBand(item, BigInt(parseBandPrice(text)), 100n))?.id;
  assert.equal(band("2.99"), undefined);
  for (const value of ["3.00","4.99"]) assert.equal(band(value), "2-5");
  assert.equal(band("5.00"), "5-10");
  assert.equal(band("50.00"), "20-50");
  assert.equal(band("50.01"), "above-50");
  assert.ok(inWorkerBand(edited.bands[0],49999n,10000n));
  assert.ok(workerSettingsSchema.safeParse(edited).success);
  edited.bands[0].includeUpper = true;
  assert.equal(workerSettingsSchema.safeParse(edited).success, false);
  edited.bands[0].upper = 600;
  assert.equal(workerSettingsSchema.safeParse(edited).success, false);
  edited.bands[0].enabled = false;
  assert.ok(workerSettingsSchema.safeParse(edited).success);
  assert.equal(band("3.00"), undefined);
});
