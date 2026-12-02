import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { activeFeedMarketPicks, applyFeedMarketEditor, createFeedMarketEditor, setFeedMarketGroupAll, setFeedMarketGroupAutomatic,
  setFeedMarketPick } from "../src/domain/feed-market-filter-draft.ts";
import { feedAutomaticMarketGroups, feedEnabledMarketGroups, feedPicksForMarketGroup } from "../src/domain/feed-market-picks.ts";
import { parseFeedQuery, serializeFeedQuery } from "../src/domain/feed-query.ts";

const today = parseReportingDate("2026-12-02");
const query = values => parseFeedQuery(new URLSearchParams(values), { today, locale: "en" });
const home = "goal:full-time:totals:home:2.5:binary~over";
const away = "goal:full-time:totals:away:3.5:binary~under";
const legacyPick = "goal:half-time:totals:total:1.5:binary~under";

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
  assert.equal(removed, null, "Clearing the only selected group keeps the editor open for a choice or Reset.");
});

test("the untouched picker starts all groups Automatic and preserves the official default URL", () => {
  const original = query({});
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(editor.enabled, feedEnabledMarketGroups);
  assert.deepEqual(editor.automatic, feedEnabledMarketGroups);
  assert.deepEqual(activeFeedMarketPicks(editor), []);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(editor, false) }, today).toString(), "");
  const edited = setFeedMarketGroupAutomatic(setFeedMarketGroupAutomatic(editor, "match-result", false), "match-result", true);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(edited, false) }, today).get("marketAuto"), "all");
});

test("All compacts every selected outcome and retains independent Auto or disabled groups", () => {
  const original = query({});
  const correctScore = "goal:full-time:exact-score";
  const disabled = "goal:second-half:result";
  let editor = createFeedMarketEditor(original, [], false);
  editor = setFeedMarketGroupAll(editor, correctScore, true);
  editor = setFeedMarketGroupAutomatic(editor, disabled, false);
  editor = setFeedMarketPick(editor, home, true);
  const value = applyFeedMarketEditor(editor, false);
  const serialized = serializeFeedQuery({ ...original, ...value }, today);
  assert.deepEqual(value.marketAll, [correctScore]);
  assert.deepEqual(value.marketAutomatic, ["all"]);
  assert.deepEqual(value.marketExcluded, [disabled]);
  assert.deepEqual(value.marketPicks, [home]);
  assert.ok(serialized.toString().length < 250);
  const parsed = query(serialized);
  const automatic = feedAutomaticMarketGroups(parsed);
  assert.ok(automatic.includes("away-team-goals"));
  for (const excluded of [correctScore, disabled, "home-team-goals"]) assert.ok(!automatic.includes(excluded));
  const reopened = createFeedMarketEditor(parsed, [], false);
  assert.deepEqual(new Set(activeFeedMarketPicks(reopened)), new Set([home, ...feedPicksForMarketGroup(correctScore)]));
  editor = setFeedMarketGroupAll(reopened, correctScore, false);
  assert.ok(applyFeedMarketEditor(editor, false).marketExcluded.includes(correctScore));
  assert.ok(!activeFeedMarketPicks(setFeedMarketGroupAutomatic(reopened, correctScore, true))
    .some((pick) => feedPicksForMarketGroup(correctScore).includes(pick)));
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
