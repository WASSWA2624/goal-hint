import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { activeFeedMarketPicks, applyFeedMarketEditor, createFeedMarketEditor, setFeedMarketGroupAll, setFeedMarketGroupAutomatic,
  setFeedMarketPick } from "../src/domain/feed-market-filter-draft.ts";
import { matchesMarketChooserGroups, matchesMarketChooserPicks, matchesMarketPicksForGroup, supportsMatchesMarketAutomatic } from "../src/domain/feed-market-chooser.ts";
import { feedAutomaticMarketGroups, feedMarketPickIdentity, feedPicksForMarketGroup } from "../src/domain/feed-market-picks.ts";
import { parseFeedQuery, serializeFeedQuery } from "../src/domain/feed-query.ts";

const today = parseReportingDate("2026-12-02");
const query = values => parseFeedQuery(new URLSearchParams(values), { today, locale: "en" });
const home = "goal:full-time:totals:home:2.5:binary~over";
const away = "goal:full-time:totals:away:3.5:binary~under";
const legacyPick = "goal:half-time:totals:total:1.5:binary~under";
const resultGoals = "goal:full-time:combination:result:total:2.5";
const doubleChanceGoals = "goal:full-time:combination:double-chance:total:2.5";
const bttsGoals = "goal:full-time:combination:btts:total:2.5";

test("switching Team goals on and off retains separate manual choices without making them active in Automatic", () => {
  const original = query({ marketAuto: "match-result", marketPick: [home, away].join(",") });
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(new Set(activeFeedMarketPicks(editor)), new Set([home, away]));

  const automatic = setFeedMarketGroupAutomatic(editor, "team-goals", true);
  const applied = applyFeedMarketEditor(automatic, false);
  assert.deepEqual(applied.marketAutomatic, ["match-result", "home-team-goals", "away-team-goals"]);
  assert.equal(applied.marketPicks, undefined);

  const reopened = createFeedMarketEditor(applied, automatic.picks, false);
  const manual = setFeedMarketGroupAutomatic(reopened, "team-goals", false);
  assert.deepEqual(new Set(applyFeedMarketEditor(manual, false).marketPicks), new Set([home, away]));
  assert.equal(applyFeedMarketEditor({ ...manual, picks: [] }, false), null);
});

test("opening older Matches links preserves their exact constraints and keeps advanced picks removable", () => {
  const original = query({ market: "total-goals", marketPick: `${legacyPick},match-result:draw` });
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(activeFeedMarketPicks(editor), [legacyPick]);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(editor, false) }, today).toString(),
    serializeFeedQuery(original, today).toString());

  const removed = applyFeedMarketEditor(setFeedMarketPick(editor, legacyPick, false), false);
  assert.equal(serializeFeedQuery({ ...query({}), ...removed }, today).toString(), "");
});

test("the untouched picker starts empty and applies the unrestricted official feed default", () => {
  const original = query({});
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(editor.enabled, []);
  assert.deepEqual(editor.automatic, []);
  assert.deepEqual(activeFeedMarketPicks(editor), []);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(editor, false) }, today).toString(), "");
  const edited = setFeedMarketGroupAutomatic(editor, "match-result", true);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(edited, false) }, today).get("marketAuto"), "match-result");
  const cleared = setFeedMarketGroupAutomatic(edited, "match-result", false);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(cleared, false) }, today).toString(), "");
  assert.deepEqual(createFeedMarketEditor(original, [], true).enabled, []);
});

test("the chooser exposes only canonical full-time markets and exact totals in the approved line range", () => {
  assert.deepEqual(matchesMarketChooserGroups, [
    "match-result", "double-chance", "total-goals", "both-teams-to-score", "home-team-goals", "away-team-goals", doubleChanceGoals, resultGoals,
  ]);
  assert.equal(matchesMarketChooserPicks.length, new Set(matchesMarketChooserPicks).size);
  assert.ok(matchesMarketChooserPicks.every(pick => {
    const identity = feedMarketPickIdentity(pick);
    return identity.id === pick && identity.definition.period === "full-time";
  }));
  for (const [group, metric] of [["total-goals", "total"], ["home-team-goals", "home"], ["away-team-goals", "away"]]) {
    const picks = matchesMarketPicksForGroup(group).map(pick => {
      const { selection, definition } = feedMarketPickIdentity(pick);
      return definition.selections.find(choice => choice.key === selection).rule;
    });
    assert.equal(picks.length, 14);
    assert.ok(picks.every(rule => rule.kind === "total" && rule.metric === metric));
    for (const direction of ["over", "under"]) {
      assert.deepEqual(picks.filter(rule => rule.direction === direction).map(rule => rule.line).sort((left, right) => left - right),
        [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5]);
    }
  }
  for (const group of [doubleChanceGoals, resultGoals]) {
    assert.ok(matchesMarketPicksForGroup(group).length > 0);
    assert.equal(supportsMatchesMarketAutomatic(group), true);
  }
  assert.equal(matchesMarketPicksForGroup(bttsGoals).length, 0);
  assert.equal(supportsMatchesMarketAutomatic(bttsGoals), false);
});

test("new automatic and all-outcome choices serialize within the allowlist and normalize aliases", () => {
  const original = query({});
  let editor = createFeedMarketEditor(original, [], false);
  assert.equal(setFeedMarketGroupAll(editor, "goal:full-time:exact-score", true), editor);
  assert.equal(setFeedMarketGroupAutomatic(editor, "goal:second-half:result", true), editor);
  assert.equal(setFeedMarketPick(editor, legacyPick, true), editor);
  editor = setFeedMarketGroupAll(editor, resultGoals, true);
  editor = setFeedMarketGroupAutomatic(editor, "away-team-goals", true);
  editor = setFeedMarketPick(editor, home, true);
  const alias = feedMarketPickIdentity("match-result:home-win");
  editor = setFeedMarketPick(editor, `${alias.marketKey}~${alias.selection}`, true);
  editor = setFeedMarketPick(editor, alias.id, true);
  const value = applyFeedMarketEditor(editor, false);
  const serialized = serializeFeedQuery({ ...original, ...value }, today);
  assert.deepEqual(value.marketAll, [resultGoals]);
  assert.deepEqual(value.marketAutomatic, ["away-team-goals"]);
  assert.equal(value.marketExcluded, undefined);
  assert.deepEqual(value.marketPicks, [alias.id, home]);
  assert.deepEqual(feedAutomaticMarketGroups(query(serialized)), ["away-team-goals"]);
});

test("an existing wildcard or advanced selection survives edits without offering additional legacy choices", () => {
  const correctScore = "goal:full-time:exact-score";
  const disabled = "goal:second-half:result";
  const original = query({ marketAuto: "all", marketAll: correctScore, marketOff: disabled });
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(new Set(activeFeedMarketPicks(editor)), new Set(feedPicksForMarketGroup(correctScore)));
  const edited = applyFeedMarketEditor(setFeedMarketPick(editor, home, true), false);
  assert.deepEqual(edited.marketAutomatic, ["all"]);
  assert.deepEqual(edited.marketAll, [correctScore]);
  assert.deepEqual(edited.marketExcluded, [disabled]);
  assert.deepEqual(edited.marketPicks, [home]);
  const explicit = createFeedMarketEditor(query({ marketAuto: correctScore, marketPick: legacyPick }), [], false);
  const next = applyFeedMarketEditor(setFeedMarketGroupAutomatic(explicit, "match-result", true), false);
  assert.deepEqual(next.marketAutomatic, ["match-result", correctScore]);
  assert.deepEqual(next.marketPicks, [legacyPick]);
});

test("explicit market groups reject aliases that overlap or accidentally reopen a disabled market", () => {
  for (const parameters of [
    { marketAuto: "team-goals,away-team-goals" },
    { marketAuto: "team-goals", marketAll: "home-team-goals" },
    { marketAuto: "match-result", marketOff: "double-chance" },
    { marketAuto: "all", marketAll: "team-goals", marketOff: "home-team-goals" },
    { marketAll: "team-goals", marketPick: home },
  ]) assert.throws(() => query(parameters));
});

test("locked Matches keeps its existing broad family selection without active or remembered outcome picks", () => {
  const editor = createFeedMarketEditor(query({ market: "match-result" }), [home], true);
  assert.deepEqual(editor.picks, []);
  assert.deepEqual(editor.enabled, ["match-result"]);
  const next = applyFeedMarketEditor({ ...editor, enabled: ["total-goals"], edited: true }, true);
  assert.deepEqual(next, { markets: ["total-goals"] });
});

test("a locked Apply removes exact criteria from an untouched editor opened with full access", () => {
  const original = query({ market: "total-goals", marketPick: legacyPick });
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(applyFeedMarketEditor(editor, false).marketPicks, [legacyPick]);
  assert.deepEqual(applyFeedMarketEditor(editor, true), { markets: ["total-goals"] });
});
