import assert from "node:assert/strict";
import test from "node:test";
import { bestSlipFixtureWindow, goalHintBusinessDay, hasAutomaticLead, rollingPublicationOpen } from "../src/domain/best-slip-publication-hour.ts";
import { canonicalAvailabilityKey } from "../src/domain/bookmaker-availability.ts";
import { binaryFeaturedSettlement } from "../src/domain/local-featured-decision.ts";
import { defaultOfficialBestPickPolicy } from "../src/domain/official-best-pick.ts";
import { settleSlipSelection } from "../src/domain/slip-settlement.ts";
import { occurrenceCoverage } from "../src/server/results/occurrence-coverage.ts";
import { regionalWinner } from "../src/server/matches/regional-best-pick.ts";
import { generateAdminBooking, strictAdminIntent } from "../src/server/slips/admin-booking.ts";
import { ProviderStop } from "../src/server/slips/automatic-provider.ts";
import { proveContents, reconcile } from "../src/server/slips/automatic-booking.ts";
import { joinOccurrences, listUpcoming } from "../src/server/slips/event-catalogue.ts";
import { publicationAuthorized } from "../src/server/slips/publication-window.ts";
import { reconcileLegacyPurchase } from "../src/server/slips/legacy-booking-reconciliation.ts";
import { createTipsterService } from "../src/server/tipsters/tipster-service.ts";
import { createTipsterAccountHandlers } from "../src/server/tipsters/tipster-http.ts";
import { sourceIdentityIsSufficient } from "../src/server/slips/fixture-union.ts";

const day = "2027-01-01", at = Date.parse(day+"T00:00:00Z"), kickoff = new Date(at + 7_200_000);
const seasonId = "s", league = "National League";
const range = n => Array.from({length:n}, (_, i) => i);
const event = i => ({ event_id:"e"+i, home:"Home "+i, away:"Away "+i, league, kickoff:kickoff.toISOString(), live:false, bookable:true });
const source = range(100).map(i => ({ id:"a"+i, homeTeamId:"h"+i, awayTeamId:"v"+i, seasonId, kickoff }));
const roster = [{ seasonId, league, teams:range(120).flatMap(i => [{id:"h"+i,name:event(i).home},{id:"v"+i,name:event(i).away}]) }];
test("an exact API-Football fixture identity can be linked without supported bookmaker markets", () => {
  assert.equal(sourceIdentityIsSufficient("api-football"), true);
  assert.equal(sourceIdentityIsSufficient("mbc"), false);
  assert.equal(sourceIdentityIsSufficient(undefined), false);
});
test("100 source and 80 target events yield 60 common and 20 new occurrences with no fabricated IDs", () => {
  const events = range(80).map(i=>event(i+40));
  const { matches, pending } = joinOccurrences(source,[...events,events[0]],roster);
  assert.equal(pending.size,0);
  assert.deepEqual(matches.filter(m=>m.fixtureId).map(m=>m.fixtureId),source.slice(40).map(f=>f.id));
  assert.equal(source.length+matches.filter(m=>!m.fixtureId).length,120);
  const late = [...source,{...matches.at(-1).identity,id:"late"}];
  assert.equal(joinOccurrences(late,events,roster).matches.at(-1).fixtureId,"late");
});
test("unreviewed identity, swapped teams, ambiguity, moved kickoff and withdrawal do not create fixtures",()=>{
  const a=event(1);
  for(const change of [{home:a.away,away:a.home},{home:a.home+" U21"},{home:a.home+" Women"},{home:a.home+" Reserves"},
    {home:"Home 2"},{bookable:false},{live:true},{league:"Other"},{kickoff:day+"T02:00:00"},{kickoff:day+"T02:01:00Z"}])
    assert.equal(joinOccurrences(source,[{...a,...change}],roster).matches.length,0,JSON.stringify(change));
  for(const duplicate of [{...a,event_id:"other"},{...a,away:"Other"}])
    assert.equal(joinOccurrences(source,[a,duplicate],roster).matches.length,0);
  assert.equal(joinOccurrences(source,[a],[...roster,...roster]).matches.length,0);
  assert.equal(joinOccurrences(source,[{...a,home:"Hóme 1",kickoff:day+"T05:00:00+03:00"}],roster).matches.length,1);
});

test("a shared bookmaker league label requires one exact source occurrence", () => {
  const other = { seasonId: "other", league, existingOnly: true,
    teams: [{ id: "oh", name: "Home 1" }, { id: "oa", name: "Away 1" }] };
  const existing = { id: "other-fixture", seasonId: other.seasonId, homeTeamId: "oh", awayTeamId: "oa", kickoff };
  const approved = [...roster, other];
  const unique = joinOccurrences([source[1]], [event(1)], approved);
  assert.equal(unique.matches[0]?.fixtureId, "a1");
  const ambiguous = joinOccurrences([source[1], existing], [event(1)], approved);
  assert.equal(ambiguous.pending.get("e1"), "ambiguous-occurrence");
  assert.equal(joinOccurrences([], [event(1)], approved).pending.get("e1"), "unverified-source-occurrence");
  assert.equal(joinOccurrences([], [event(1)], [other]).matches.length, 0);
  assert.equal(joinOccurrences([{ ...existing, provider: "mbc" }], [event(1)], [other]).matches.length, 0);
});

test("a reviewed team spelling only binds a scheduled fixture in its season", () => {
  const alias = { id: "h1", name: "Provider Home" };
  const native = { ...event(1), home: alias.name };
  const approved = [{ ...roster[0], aliases: [alias] }];
  assert.equal(joinOccurrences([source[1]], [native], approved).matches[0]?.fixtureId, "a1");
  assert.equal(joinOccurrences([], [native], approved).matches.length, 0);
  assert.equal(joinOccurrences([source[1]], [native], roster).matches.length, 0);
  const collision = [{ ...roster[0], aliases: [alias, { ...alias, id: "h2" }] }];
  assert.equal(joinOccurrences([source[1]], [native], collision).pending.get("e1"), "unverified-team");
});
const list = (responses, paths=[]) => listUpcoming(async (_,url)=>{
  paths.push(new URL(url,"http://localhost").searchParams);
  const r=responses.shift();
  if(r instanceof Error) throw r;
  return r;
},"book",day,at-3600000,async()=>{});
const first={events:[event(1)],has_more:true,snapshot:"s",next_offset:1,total:2};
const last={events:[event(2)],has_more:false,snapshot:"s",total:2};
test("snapshot expiry restarts at zero once and never joins independent pages",async()=>{
  const paths=[];
  const r=await list([first,new ProviderStop("page_expired"),{...first,events:[event(3)]},last],paths);
  assert.equal(r.complete,true);
  assert.deepEqual(r.events.map(e=>e.event_id),["e3","e2"]);
  assert.deepEqual(paths.map(q=>[q.get("offset"),q.get("snapshot")]),[["0",null],["1","s"],["0",null],["1","s"]]);
  for(const invalid of [[first,{...last,snapshot:"y"}],[{...first,next_offset:2}],[{...first,events:[]}],
    [first,{...last,events:[{...event(1),home:"conflict"}]}],[{...last,bookmaker:{key:"other"}}],[{}],
    [first,new ProviderStop("page_expired"),new ProviderStop("page_expired")],[{events:[],has_more:false,truncated:true}]])
    assert.equal((await list(invalid)).complete,false);
  assert.equal((await list([{events:[],has_more:false,total:0}])).complete,true);
});
test("Kampala day, single-hour and three-hour releases, midnight handoff and lead",t=>{
  t.mock.method(globalThis.Date,"now",()=>at);
  assert.equal(goalHintBusinessDay(at-1),"2026-12-31");
  assert.equal(goalHintBusinessDay(at),day);
  assert.equal(bestSlipFixtureWindow(day).startInclusive,at);
  assert.equal(hasAutomaticLead([{kickoffAt:at+3600000}],at),true);
  assert.equal(hasAutomaticLead([{kickoffAt:at+3600000}],at+1),false);
  assert.equal(hasAutomaticLead([],at),false);
  assert.equal(rollingPublicationOpen(day,at-1,at),false);
  assert.equal(rollingPublicationOpen(day,at+21*3600000,at+21*3600000),false);
  const old=process.env;
  try {
    process.env={...old,GOAL_HINT_COUNTRY_PRICING:"true",GOAL_HINT_WORKER_SETTINGS:"true",GOAL_HINT_ROLLING_PUBLICATION_HOURS:"3"};
    assert.equal(publicationAuthorized(day,at,at),true);
    const hour=at+3600000;
    assert.equal(publicationAuthorized(day,hour,hour),false);
    process.env.GOAL_HINT_ROLLING_PUBLICATION_HOURS="1";
    assert.equal(publicationAuthorized(day,hour,hour),true);
    assert.equal(publicationAuthorized(day,hour,at),false);
  } finally {process.env=old;}
});
test("regional decision uses only exact eligible outcomes with current clocks and conservative precedence",()=>{
  const marketKey="goal:full-time:totals:total:1.5:binary", key=marketKey+"/over";
  const picks=[{marketKey,selection:"over",confidence:80,modelVersion:"test",settlementProbabilities:binaryFeaturedSettlement(0.82)}];
  const quote={checkedAt:at,expiresAt:+kickoff,price:"1.82"};
  const decide=(change={},risk=0.65,rows=picks)=>regionalWinner(rows,new Map([[key,{...quote,...change}]]),new Map([[key,risk]]),at,+kickoff,defaultOfficialBestPickPolicy);
  assert.equal(decide()?.quote.price,"1.82");
  assert.equal(decide({},0),undefined);
  assert.equal(decide({checkedAt:at+1}),undefined);
  assert.equal(decide({expiresAt:at}),undefined);
  assert.equal(decide({},0.9,[{...picks[0],settlementProbabilities:binaryFeaturedSettlement(0.4999)}]),undefined);
  assert.equal(decide({},0.9,[{...picks[0],selection:"under"}]),undefined);
});
test("forged member roles cannot reach source data, provider, wallet or dispatch",async()=>{
  let effects=0;
  const never=()=>{effects++;throw Error("side effect");};
  const db={query:never,transaction:never};
  const service=createTipsterService(db,{manageBetCodesApiKey:"synthetic"});
  for(const member of [null,{}, {paidAccessOverride:true},{tipster:true},{administrator:true,phone:"invalid"},{blocked:true,administrator:true}]){
    const handlers=createTipsterAccountHandlers(async()=>({settings:{settings:{}},config:{production:false},
      sessions:{verify:async()=>member},tipsters:{generateBookingCode:never}}));
    const result=await handlers.POST(new Request("https://example.test/api/tipsters",{method:"POST",headers:{host:"example.test",origin:"https://example.test","content-type":"application/json"},
      body:JSON.stringify({action:"generate-booking-code",administrator:true})}));
    assert.equal(result.status,member ? 403 : 401);
    await assert.rejects(()=>service.generateBookingCode(member,{},never),/administrators only/);
    await assert.rejects(()=>generateAdminBooking(db,member,{},never,never));
  }
  assert.equal(effects,0);
});
const original=range(6).map(i=>({fixtureId:"f"+i,marketFamily:"match-result",outcome:"home-win",kickoffAt:kickoff.toISOString(),
  homeTeam:"Home"+i,awayTeam:"Away"+i,competition:league}));
const target={providerKey:"book",legLimit:6};
const quotes=new Map(original.map((p,i)=>[p.fixtureId+"/"+canonicalAvailabilityKey(p.marketFamily,p.outcome),
  {eventKey:"e"+i,outcomeKey:"k"+i,price:"2.00",status:"supported"}]));
test("six exact target prices, verified full readback, no substitutions or partial results",async()=>{
  assert.throws(()=>strictAdminIntent(target,original,new Map([...quotes].slice(0,5))));
  assert.throws(()=>strictAdminIntent({...target,legLimit:5},original,quotes));
  const {body,slip}=strictAdminIntent(target,original,quotes),request={body,id:"a".repeat(64)};
  assert.equal(body.accept_odds_change,false);
  assert.equal(body.strict,true);
  const picks=[...body.picks].reverse();
  const ok={code:"CODE123",bookmaker:{key:"book"},picks,total_odds:"64.00",failures:[],success:true,verified:true};
  const view={...ok,selections:picks};
  assert.equal(await proveContents(ok,request,slip,async()=>view),ok.code);
  for(const change of [{picks:picks.slice(1)},{picks:[...picks,picks[0]]},{picks:[picks[1],...picks.slice(1)]},{verified:false},
    {target:"other"},{code:""},{total_odds:"64.01"},{failures:[{}]},{partial:true},{selections_count:5},
    ...[{key:"other"},{odds:"2.05"},{suspended:true}].map(p=>({picks:[{...picks[0],...p},...picks.slice(1)]}))])
    await assert.rejects(()=>proveContents({...ok,...change},request,slip,async()=>view));
  await assert.rejects(()=>proveContents(ok,request,slip,async()=>({...view,selections:picks.slice(1)})));
  assert.equal(await proveContents({...ok,success:false},request,slip,async()=>view),null);
  const actions=[];
  const code=await reconcile(async(action,path)=>{
    actions.push(action);
    if(path.startsWith("/operations")){assert.ok(path.includes(request.id));return {items:[{status:"succeeded",target:{key:"book"},destination_code:ok.code}]};}
    if(path.startsWith("/books"))return {books:[ok]};
    return view;
  },request,slip);
  assert.equal(code,ok.code);
  assert.deepEqual(actions,["history","history","readback"]);
  await assert.rejects(()=>reconcile(async()=>({items:[]}),request,slip));
});

test("operator reconciliation waits for confirmed failure and appends one matching reversal",async()=>{
  const key="mbc:"+"a".repeat(64), debit={accountId:"user",id:"debit"},entries=[];
  const tx={
    walletEntry:{findFirst:async()=>debit,findUnique:async()=>entries[0],create:async({data})=>entries.push(data)},
    memberAccount:{update:async()=>{}},
    $queryRaw:async sql=>sql[0].includes("SELECT creditUgx") ? [{creditUgx:0}] :
      sql[0].includes("SELECT entryNumber") ? [{entryNumber:1}] : [{accountId:"user",at:new Date(at)}],
  };
  const db={query:fn=>fn(tx),transaction:fn=>fn(tx)};
  const run=item=>reconcileLegacyPurchase(db,key,async action=>{assert.equal(action,"history");return {items:[item]};});
  for(const item of [{status:"pending"},{status:"succeeded"},{status:"failed",idempotency_key:"other"}])
    assert.equal(await run(item),"unconfirmed");
  assert.equal(entries.length,0);
  assert.equal(await run({status:"failed",idempotency_key:key}),"reversed");
  assert.equal(await run({status:"failed",idempotency_key:key}),"already-reversed");
  assert.deepEqual(entries.map(e=>[e.kind,e.amountUgx,e.requestKey]),[["reversal",1500,key+":refund"]]);
});

test("the handler strips the action and the verified admin session must still hold at transition",async()=>{
  const old=process.env.GOAL_HINT_ADMIN_PHONES;
  const identity={phone:"256700000001",accountId:"admin",administrator:true,blocked:false};
  process.env.GOAL_HINT_ADMIN_PHONES=JSON.stringify([identity.phone]);
  try {
    let calls=0;
    const handlers=createTipsterAccountHandlers(async()=>({settings:{settings:{}},config:{production:false},
      sessions:{verify:async()=>++calls===1?identity:{...identity,administrator:false}},
      tipsters:{generateBookingCode:async(member,input,recheck)=>{
        assert.equal(member.accountId,identity.accountId);
        assert.deepEqual(input,{bookmakerKey:"book"});
        return {stillAllowed:await recheck()};
      }}}));
    const response=await handlers.POST(new Request("https://example.test/api/members/tipsters",{method:"POST",
      headers:{"sec-fetch-site":"same-origin"},body:JSON.stringify({action:"generate-booking-code",bookmakerKey:"book"})}));
    assert.deepEqual(await response.json(),{stillAllowed:false});
    assert.equal(calls,2);
  } finally {
    if(old===undefined)delete process.env.GOAL_HINT_ADMIN_PHONES;
    else process.env.GOAL_HINT_ADMIN_PHONES=old;
  }
});

test("only verified score-feed identity, original clocks and regulation scores can support settlement",()=>{
  const fixture={fixtureId:"f",homeTeamId:"a",awayTeamId:"b",kickoffAt:+kickoff};
  const link={...fixture,scoreFixtureId:"score",feed:"synthetic"};
  const binding={...link,evidence:"f".repeat(64),validFrom:at,expiresAt:at+18000000,statusCoverage:true,regulationCoverage:true};
  const observed={...link,conflict:false,observedAt:at,receivedAt:at,startedAt:null,status:"scheduled",regulation:null};
  const read=(observation,now=at)=>occurrenceCoverage(fixture,now,{observation,binding,cycleEligibility:{eligible:true},maximumAgeMs:60000,verify:()=>true});
  assert.equal(occurrenceCoverage(fixture,at).context,null);
  assert.equal(read(observed).ready,true);
  assert.equal(read({...observed,startedAt:at-10}).ready,false);
  assert.equal(read({...observed,conflict:true}).ready,false);
  assert.equal(read(observed,at+60001).ready,false);
  const finalAt=at+14400000;
  const final={...observed,startedAt:+kickoff,observedAt:finalAt,receivedAt:finalAt,status:"finished-regulation",
    regulation:{period:"regulation-including-stoppage-time",home:2,away:1}};
  for(const change of [{scoreFixtureId:"event"},{kickoffAt:at},{regulation:null},{regulation:{...final.regulation,period:"penalties"}},
    {conflict:true},{receivedAt:finalAt+1},{awayTeamId:"a"}]) assert.equal(read({...final,...change},finalAt).context,null);
  assert.equal(settleSlipSelection("match-result","home-win",read(final,finalAt).context).status,"correct");
});
