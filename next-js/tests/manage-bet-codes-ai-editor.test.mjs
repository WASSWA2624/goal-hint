import assert from "node:assert/strict";
import test from "node:test";
import { manageBetCodesAiEditorJson } from "../src/domain/manage-bet-codes-ai-editor.ts";

test("AI Editor slip JSON names the selected bookmaker and preserves exact picks without fixture IDs or lines", () => {
  const result = JSON.parse(manageBetCodesAiEditorJson({ key: "betpawa", name: "BetPawa" }, [{
    country: "UG", league: "Premier League", homeTeam: "Home", awayTeam: "Away", kickoffAt: "2026-12-26T12:00:00.000Z",
    marketFamily: "team-goals", selection: "home-under-3.5", oddsDecimal: "1.12",
  }]));
  assert.equal(result.bookmaker, "betpawa");
  assert.equal(result.bookmaker_name, "BetPawa");
  assert.match(result.instruction, /bookmaker parameter/u);
  assert.match(result.instruction, /included or excluded/u);
  assert.deepEqual(result.matches, [{ country: "UG", league: "Premier League", home_team: "Home", away_team: "Away",
    kickoff: "2026-12-26T12:00:00.000Z", market_family: "team-goals", selection: "home-under-3.5", source_odds_decimal: "1.12" }]);
  assert.equal(JSON.stringify(result).includes("fixture_id"), false);
  assert.equal(JSON.stringify(result).includes("\"line\""), false);
});
