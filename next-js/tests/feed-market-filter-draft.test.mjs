import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { activeFeedMarketPicks, applyFeedMarketEditor, createFeedMarketEditor } from "../src/domain/feed-market-filter-draft.ts";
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

  const automatic = { ...editor, automatic: [...editor.automatic, "team-goals"], edited: true };
  const applied = applyFeedMarketEditor(automatic, false);
  assert.deepEqual(applied.marketAutomatic, ["match-result", "team-goals"]);
  assert.equal(applied.marketPicks, undefined);

  const reopened = createFeedMarketEditor(applied, automatic.picks, false);
  const manual = { ...reopened, automatic: reopened.automatic.filter(family => family !== "team-goals"), edited: true };
  assert.deepEqual(new Set(applyFeedMarketEditor(manual, false).marketPicks), new Set([home, away]));
  assert.equal(applyFeedMarketEditor({ ...manual, picks: [] }, false), null);
});

test("opening older Matches links preserves their exact constraints and keeps advanced picks removable", () => {
  const original = query({ market: "total-goals", marketPick: `${legacyPick},match-result:draw` });
  const editor = createFeedMarketEditor(original, [], false);
  assert.deepEqual(activeFeedMarketPicks(editor), [legacyPick]);
  assert.equal(serializeFeedQuery({ ...original, ...applyFeedMarketEditor(editor, false) }, today).toString(),
    serializeFeedQuery(original, today).toString());

  const removed = applyFeedMarketEditor({ ...editor, picks: [], edited: true }, false);
  assert.equal(removed.marketPicks, undefined);
  assert.equal(removed.marketAutomatic, undefined);
});

test("locked Matches keeps its existing broad family selection without active or remembered outcome picks", () => {
  const editor = createFeedMarketEditor(query({ market: "match-result" }), [home], true);
  assert.deepEqual(editor.picks, []);
  assert.deepEqual(editor.enabled, ["match-result"]);
  const next = applyFeedMarketEditor({ ...editor, enabled: ["total-goals"], edited: true }, true);
  assert.deepEqual(next, { markets: ["total-goals"] });
});
