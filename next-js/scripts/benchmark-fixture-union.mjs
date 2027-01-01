// Offline deterministic microbenchmark. No provider, database or account is used.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { outcomeByKey } from "../src/domain/bookmaker-availability.ts";
import { automaticBestSlipOddsBands } from "../src/domain/best-slip-odds-bands.ts";
import { automaticChunk } from "../src/server/slips/automatic-publication.ts";
import { discoverBatch, matchMarkets } from "../src/server/slips/bookmaker-discovery.ts";
import { providerMarket } from "../src/server/slips/manage-bet-codes.ts";
import { editorialFixtureId, pricedEditorialSelection } from "../tests/helpers/best-slip-publication-fixtures.mjs";

const day = "2027-01-01", at = Date.parse("2026-12-31T21:00:00Z"), kickoffAt = at + 4 * 3600000;
const target = { id: 7, bookmakerId: editorialFixtureId(1), name: "Synthetic", providerKey: "book", country: "UG",
  evidence: "a".repeat(64), legLimit: 50 };
const keys = [...outcomeByKey.keys()];
const sequence = n => Array.from({ length: n }, (_, i) => i);
function marketEvent(f) {
  const markets = new Map();
  for (const [key, item] of outcomeByKey) {
    const mapped = providerMarket(item.marketFamily, item.outcome);
    assert.ok(mapped, key);
    const group = mapped.key + "/" + (mapped.line ?? "");
    const row = markets.get(group) ?? { key: mapped.key, line: mapped.line ?? null, kind: mapped.key.split(":")[3],
      stat: "goals", subject: mapped.key.split(":").at(-1), canonical: true, sport: "football", period: "full", outcomes: [] };
    row.outcomes.push({ key: "native-" + key, canonical_outcome: mapped.outcome, available: true, odds: "1.9999" });
    markets.set(group, row);
  }
  return { home: f.home, away: f.away, league: f.league, kickoff: new Date(f.kickoffAt).toISOString(), event_id: "event-" + f.fixtureId,
    live: false, bookable: true, markets: [...markets.values()] };
}

async function benchmark(size) {
  const { joinOccurrences } = await import("../src/server/slips/event-catalogue.ts");
  const fixtures = sequence(size).map(i => ({ home: "Home " + i, away: "Away " + i, league: "League", kickoffAt,
    fixtureId: editorialFixtureId(i), keys, priority: new Set(keys) }));
  const teams = fixtures.flatMap((f,i) => [{ id: "h"+i, name:f.home }, { id:"a"+i, name:f.away }]);
  const season = { seasonId:"season",league:"League", teams };
  const source = fixtures.map((f,i) => ({ seasonId:season.seasonId, kickoff:new Date(kickoffAt),
    id:f.fixtureId, homeTeamId:"h"+i, awayTeamId:"a"+i }));
  const events = fixtures.map(marketEvent);
  const index = new Map(events.map(event => [event.event_id, event]));
  const cached = new Map(events.map(event => [event.event_id, matchMarkets(event,keys)]));
  const result = { size, comparisons:size*keys.length };
  for (const mode of ["search","listed","cached"]) {
    const times = [];
    for (let rep=0; rep<11; rep++) {
      let count=0, calls=0;
      const start=performance.now();
      if (mode==="search") {
        for (let i=0;i<size;i+=20) {
          const batch=fixtures.slice(i,i+20);
          const { results }=await discoverBatch(async () => {
            calls++;
            return { results: batch.map(f=>({events:[index.get("event-"+f.fixtureId)],has_more:false,total:1})) };
          },target.providerKey,batch);
          for (const values of results.values()) for (const v of values.values()) count+=Number(v.status==="supported");
        }
      } else {
        const {matches}=joinOccurrences(source,events,[season]);
        for(const {event} of matches) {
          const values=mode==="cached" ? cached.get(event.event_id) : matchMarkets(event,keys);
          for(const v of values.values()) count+=Number(v.status==="supported");
        }
      }
      times.push(performance.now()-start);
      assert.equal(count,result.comparisons);
      if (mode==="search") result.searchCalls=calls;
    }
    times.sort((a,b)=>a-b);
    result[mode]=[times[5],times[10]].map(n=>Number(n.toFixed(2)));
  }
  console.log(JSON.stringify(result));
}

const selections=sequence(36).map(i=>{
  const start=kickoffAt+((i*7)%36)*15*60000;
  return {...pricedEditorialSelection(i+1,{at,kickoffAt:start,odds:"1.80",probability: i===35?0.79999:0.85}),
    confidence:80,bookmaker:{id:target.id,name:target.name},bookingQuote:{targetId:target.id,version:2,price:"1.80",
      checkedAt:at,expiresAt:start,eventKey:"event-"+i,outcomeKey:"key-"+i}};
});
const allocation = automaticBestSlipOddsBands.map(({id})=>{
  const {slips,limited}=automaticChunk(day,id,at,{target,selections,partialCoverage:false},new Set(),()=>true,5,false,undefined,{tolerance:0.5});
  return [id,limited,slips.map(s=>[s.selections.length,(s.selections.at(-1).kickoffAt-s.selections[0].kickoffAt)/60000])];
});
console.log(JSON.stringify({allocation}));
if (!process.argv.includes("--allocation")) for (const size of [50,100,250,1000]) await benchmark(size);
