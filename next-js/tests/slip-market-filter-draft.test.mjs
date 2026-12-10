import assert from "node:assert/strict";
import test from "node:test";
import { defaultSlipCriteria, parseSlipCriteria, serializeSlipCriteria } from "../src/domain/slip-builder.ts";
import { canonicalSlipConfigurationParameters, slipConfigurationCriteria } from "../src/domain/slip-configurations.ts";
import { activeSlipMarketOutcomes, setSlipMarketAutomatic, setSlipMarketFilterParameters, setSlipMarketGroupAutomatic,
  setSlipMarketGroupOutcomes, setSlipMarketOutcome, slipMarketFilterDraft, toggleSlipMarket } from "../src/domain/slip-market-filter-draft.ts";
import { allowedSlipMarketOutcomes, slipMarketFamilies, slipMarketSelections, slipTeamGoalMode, slipTeamGoalSelections } from "../src/domain/slip-markets.ts";

const today = "2026-12-02";
const defaults = defaultSlipCriteria(today);

function submitted(draft, values = serializeSlipCriteria(defaults)) {
  setSlipMarketFilterParameters(values, draft);
  return parseSlipCriteria(values, today);
}

test("each enabled group's explicit Automatic mode retains its inactive manual selections", () => {
  const examples = { "match-result": "home-win", "double-chance": "away-or-draw", "total-goals": "under-4.5",
    "both-teams-to-score": "no", "team-goals": "home-under-2.5", "result-total-2.5": "home-over" };
  const reset = slipMarketFilterDraft(defaults);
  assert.deepEqual(reset.automatic, slipMarketFamilies);
  for (const [family, outcome] of Object.entries(examples)) {
    const emptyManual = setSlipMarketAutomatic(reset, family, false);
    assert.throws(() => submitted(emptyManual), { field: "outcomes", code: "invalid-pick" });
    const manual = setSlipMarketOutcome(reset, family, outcome, true);
    assert.equal(manual.automatic.includes(family), false);
    assert.deepEqual(allowedSlipMarketOutcomes(family, submitted(manual)), [outcome]);
    assert.deepEqual(manual.automatic, slipMarketFamilies.filter(value => value !== family));

    const automatic = setSlipMarketAutomatic(manual, family, true);
    assert.deepEqual(automatic.outcomes[family], [outcome]);
    assert.deepEqual(activeSlipMarketOutcomes(automatic), {});
    assert.deepEqual(allowedSlipMarketOutcomes(family, submitted(automatic)), slipMarketSelections[family]);
    const restored = setSlipMarketAutomatic(automatic, family, false);
    assert.deepEqual(submitted(restored).outcomes[family], [outcome]);
    assert.throws(() => submitted(setSlipMarketOutcome(restored, family, outcome, false)), { field: "outcomes", code: "invalid-pick" });

    const disabled = toggleSlipMarket(restored, family);
    assert.equal(submitted(disabled).markets.includes(family), false);
    assert.deepEqual(activeSlipMarketOutcomes(disabled), {});
    assert.equal(toggleSlipMarket(disabled, family).automatic.includes(family), true);
  }
});

test("All is an explicit manual set, and clearing it excludes only that market", () => {
  const family = "total-goals", choices = slipMarketSelections[family];
  const all = setSlipMarketGroupOutcomes(slipMarketFilterDraft(defaults), family, choices, true);
  assert.equal(all.automatic.includes(family), false);
  assert.deepEqual(submitted(all).outcomes[family], choices);
  const partial = setSlipMarketGroupOutcomes(all, family, [choices[0]], false);
  const automatic = setSlipMarketGroupAutomatic(partial, family, true);
  assert.equal(activeSlipMarketOutcomes(automatic)[family], undefined);
  assert.deepEqual(submitted(setSlipMarketGroupAutomatic(automatic, family, false)).outcomes[family], choices.slice(1));
  const cleared = setSlipMarketGroupOutcomes(all, family, choices, false);
  assert.equal(submitted(cleared).markets.includes(family), false);
  assert.ok(submitted(setSlipMarketGroupAutomatic(cleared, family, true)).markets.includes(family));
});

test("Home and Away keep independent All and Automatic modes", () => {
  const family = "team-goals", home = slipTeamGoalSelections("home"), away = slipTeamGoalSelections("away");
  let draft = setSlipMarketGroupOutcomes(slipMarketFilterDraft(defaults), family, home, true, "home");
  assert.deepEqual(submitted(draft).outcomes[family], home);
  assert.deepEqual(submitted(draft).automaticTeamGoals, ["away"]);
  draft = setSlipMarketGroupOutcomes(draft, family, away, true, "away");
  assert.deepEqual(submitted(draft).outcomes[family], slipMarketSelections[family]);
  draft = setSlipMarketGroupAutomatic(draft, family, true, "home");
  assert.deepEqual(submitted(draft).outcomes[family], away);
  assert.deepEqual(submitted(draft).automaticTeamGoals, ["home"]);
  assert.deepEqual(draft.outcomes[family].filter(choice => choice.startsWith("home-")), home);
  draft = setSlipMarketGroupOutcomes(draft, family, away, false, "away");
  assert.equal(submitted(draft).outcomes, undefined);
  assert.deepEqual(submitted(draft).automaticTeamGoals, ["home"]);
  assert.deepEqual(submitted(setSlipMarketGroupAutomatic(draft, family, false, "home")).outcomes[family], home);
});

test("one Team goals Automatic mode activates both sides and retains independent exact manual choices", () => {
  const family = "team-goals";
  let draft = slipMarketFilterDraft(defaults);
  draft = setSlipMarketOutcome(draft, family, "home-under-2.5", true);
  draft = setSlipMarketOutcome(draft, family, "away-over-4.5", true);
  const selected = ["home-under-2.5", "away-over-4.5"];
  assert.deepEqual(allowedSlipMarketOutcomes(family, submitted(draft)), selected);
  const automatic = setSlipMarketAutomatic(draft, family, true);
  assert.deepEqual(allowedSlipMarketOutcomes(family, submitted(automatic)), slipMarketSelections[family]);
  const manual = setSlipMarketAutomatic(automatic, family, false);
  assert.deepEqual(allowedSlipMarketOutcomes(family, submitted(manual)), selected);
});

test("old mixed Team goals modes keep their URL and preset meanings until expressly changed", () => {
  const family = "team-goals";
  for (const [side, manual] of [["home", "away-under-3.5"], ["away", "home-over-2.5"], ["home", undefined]]) {
    const parameters = new URLSearchParams({ markets: family, "auto.team-goals": side });
    if (manual) parameters.set("picks.team-goals", manual);
    const previous = parseSlipCriteria(parameters, today);
    const preset = canonicalSlipConfigurationParameters(serializeSlipCriteria(previous).toString(), today);
    const draft = slipMarketFilterDraft(slipConfigurationCriteria(preset, today));
    assert.deepEqual(draft.automaticTeamGoals, [side]);
    assert.equal(draft.automatic.includes(family), false);
    assert.equal(slipTeamGoalMode(draft.outcomes[family], draft.automaticTeamGoals, side), "automatic");
    assert.deepEqual(allowedSlipMarketOutcomes(family, submitted(draft)), allowedSlipMarketOutcomes(family, previous));
    assert.equal(canonicalSlipConfigurationParameters(serializeSlipCriteria(submitted(draft)).toString(), today), preset);

    const oppositeSide = side === "home" ? "away" : "home";
    const otherSelection = `${oppositeSide}-over-5.5`;
    const edited = setSlipMarketOutcome(draft, family, otherSelection, true);
    assert.deepEqual(submitted(edited).automaticTeamGoals, [side]);
    const fullyManual = setSlipMarketOutcome(edited, family, `${side}-under-1.5`, true);
    assert.equal(submitted(fullyManual).automaticTeamGoals, undefined);
    assert.deepEqual(submitted(setSlipMarketAutomatic(draft, family, true)).automaticTeamGoals, undefined);
  }
});

test("native repeated form entries and hidden side defaults remain compatible", () => {
  const parsed = parseSlipCriteria(new URLSearchParams([
    ["build", "1"], ["markets", "total-goals"], ["markets", "team-goals"],
    ["picks.total-goals", "under-2.5"], ["picks.total-goals", "over-4.5"],
    ["picks.team-goals", "away-over-5.5"], ["auto.team-goals", "home,away"],
  ]), today);
  assert.deepEqual(parsed.automaticTeamGoals, ["home"]);
  const projected = new URLSearchParams({ "picks.match-result": "home-win" });
  const draft = slipMarketFilterDraft(parsed);
  setSlipMarketFilterParameters(projected, draft);
  assert.equal(projected.has("picks.match-result"), false);
  assert.deepEqual(projected.get("picks.total-goals"), "under-2.5,over-4.5");
  assert.equal(projected.get("picks.team-goals"), "away-over-5.5");
  assert.equal(projected.get("auto.team-goals"), "home");
});
