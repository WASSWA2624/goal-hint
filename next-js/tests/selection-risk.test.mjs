import test from "node:test";
import assert from "node:assert/strict";
import { defaultRiskPolicy as policy, riskPicks, riskPolicySchema, riskMarkets, riskClass } from "../src/domain/risk-policy.ts";
import { assessPick, assessSlip } from "../src/domain/selection-risk.ts";
import { assessForecast, slipRiskContext } from "../src/server/risk/risk-service.ts";
import { supportedRegulationGoalMarkets } from "../src/domain/goal-market-definitions.ts";
import { deriveCompleteLocalRegulationMarket } from "../src/domain/score-distribution-markets.ts";
import { selectAutomaticSlip } from "../src/domain/automatic-slip-selector.ts";

const at = Date.parse("2026-12-29T01:00Z");
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-9, [a,b].join(" vs "));
test("all 62 regulation selections share a coherent distribution and receive bounded votes", () => {
  assert.equal(riskPicks.length,62);
  assert.deepEqual(new Set(riskPicks.map(p=>p.market)),new Set(riskMarkets));
  for (const rates of [{home:1.5,away:1.2},{home:0.6,away:2.1}]) {
    const rows=supportedRegulationGoalMarkets.flatMap(({definition})=>{
      const result=deriveCompleteLocalRegulationMarket(rates,definition);
      assert.ok(result.available,definition.key);
      return result.market.selections.map(p=>({marketKey:definition.key,pickKey:p.key,probability:p.winProbability,source:"local-engine",confidence:75}));
    });
    const risks=assessForecast(rows,"league",at+3600000,at-1,policy,at);
    const probabilities={};
    for(const item of riskPicks){
      const risk=risks.get(item.marketKey+"/"+item.pickKey);
      assert.ok(risk.probability!==null && risk.vote>=0 && risk.vote<=10);
      assert.ok(risk.conservative<=risk.calibrated && risk.calibrated<=risk.probability);
      near(risk.failure+risk.calibrated,1);
      near(risk.vote,10*risk.conservative);
      probabilities[item.outcome]=risk.probability;
    }
    const p=probabilities;
    near(p["home-win"]+p.draw+p["away-win"],1);
    near(p.yes+p.no,1);
    for(const prefix of ["","home-","away-"]){
      let prior=0;
      for(let line=0.5;line<=6.5;line++){
        const under=p[prefix+"under-"+line];
        near(under+p[prefix+"over-"+line],1);
        assert.ok(under>=prior);
        prior=under;
      }
    }
    for(const [joint,single,a,b] of [["home-draw","home-or-draw","home-win","draw"],
      ["draw-away","away-or-draw","draw","away-win"],["home-away","home-or-away","home-win","away-win"]]){
      near(p[single],p[a]+p[b]);
      for(const dir of ["over","under"])assert.ok(p[joint+"-"+dir]<=Math.min(p[single],p[dir+"-2.5"])+1e-9);
    }
    for(const [joint,single] of [["home","home-win"],["away","away-win"],["draw","draw"]])
      for(const dir of ["over","under"])assert.ok(p[joint+"-"+dir]<=Math.min(p[single],p[dir+"-2.5"])+1e-9);
  }
});
const pick=i=>({fixtureId:String(i),homeTeam:{id:"h"+i},awayTeam:{id:"a"+i},competition:{id:"l"+i},kickoffAt:at+3600000,
  forecast:{publishedAt:at-1000},family:"total-goals",selection:"under-5.5",probability:0.97,confidence:75,odds:"1.50"});
test("restrictive settings, incomplete evidence and stale observations fail closed",()=>{
  const assess=(overrides,settings={})=>assessPick({...pick(1),...overrides},{...policy,...settings},at);
  assert.ok(assess({}).eligible);
  assert.equal(assess({confidence:0}).reason,"confidence");
  assert.equal(assess({forecast:{publishedAt:at+1}}).reason,"stale");
  assert.equal(assess({forecast:{publishedAt:at-37*3600000}}).reason,"stale");
  assert.equal(assess({probability:NaN}).reason,"incomplete");
  assert.equal(assess({},{minimumSample:100}).reason,"sample");
  assert.equal(assess({},{excludedCompetitions:["l1"]}).reason,"competition");
  assert.equal(assess({},{excludedPicks:["under-5.5"]}).reason,"excluded");
  assert.equal(assess({},{marketVotes:{"total-goals":10}}).reason,"vote");
  assert.equal(assess({},{maximumFailure:0}).reason,"failure");
  for(const overrides of [{minimumVote:7.9},{maximumFailure:21},{maximumLegs:0},{preferredVote:7},{force:true}])
    assert.equal(riskPolicySchema.safeParse({...policy,...overrides}).success,false);
  assert.equal(riskClass(8),"relatively low");
});
test("scheduled search uses cumulative limits and rejects shared leagues, teams and repeated fixtures",()=>{
  const risk=slipRiskContext(policy,at);
  const a=pick(1),b=pick(2);
  const assess=legs=>assessSlip(legs,policy,risk.assess);
  near(assess([a,b]).probability,risk.assess(a).conservative**2);
  assert.equal(assess([a,a]).reason,"duplicate");
  assert.equal(assess([a,{...b,competition:a.competition}]).reason,"dependence");
  assert.equal(assess([a,{...b,awayTeam:a.homeTeam}]).reason,"dependence");
  const search=ctx=>selectAutomaticSlip("1.5-5",[a,b],10,new Set(),()=>true,-Infinity,1000,ctx);
  assert.ok(search(risk).slip);
  assert.equal(search(slipRiskContext({...policy,maximumSlipRisk:1},at)).slip,undefined);
});

test("risk search reaches a viable cross-league combination before a tiny traversal budget runs out", () => {
  const ctx = slipRiskContext(policy, at);
  const short = Array.from({ length: 80 }, (_, i) => ({ ...pick(i), odds: "1.01", competition: { id: "same" } }));
  const long = [pick(81), pick(82)].map(item => ({ ...item, odds: "1.42", probability: 0.95 }));
  const search = (items, context = ctx) => selectAutomaticSlip("1.5-5", items, 10, new Set(), () => true, -Infinity, 1, context);
  const result = search([...short, ...long]);
  assert.ok(result.limited);
  assert.deepEqual(result.slip.selections.map(s => s.fixtureId), ["81", "82"]);
  assert.ok(ctx.evaluate(result.slip).eligible);
  assert.equal(search([...short, ...long], slipRiskContext({ ...policy, maximumSlipRisk: 5 }, at)).slip, undefined);
  assert.equal(search(long.map(s => ({ ...s, bookingQuote: { eventKey: "same-event" } }))).slip, undefined);
  assert.equal(search(long.map(s => ({ ...s, competition: { id: "same-league" } }))).slip, undefined);
  assert.equal(search(long.map(s => ({ ...s, odds: "1.4142" }))).slip, undefined);
  assert.equal(selectAutomaticSlip("1.5-5", long, 10, new Set([result.slip.id]), () => true, -Infinity, 10, ctx).slip, undefined);
});
