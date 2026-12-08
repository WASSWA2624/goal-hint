import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { applyFeedDraft, resetFeedFilters, selectFeedDates, selectFeedStatus } from "../src/domain/feed-controls.ts";
import { compileFeedFilterDraft, feedFilterDraft, selectFeedFilterDraftDays } from "../src/domain/feed-filter-draft.ts";
import { defaultFeedGrouping, selectFeedGrouping } from "../src/domain/feed-grouping-preference.ts";
import { feedDateNavigation } from "../src/domain/feed-date-navigation.ts";
import { feedPerformanceApiHref, selectFeedSummaryResult } from "../src/domain/feed-performance-summary.ts";
import { feedPageApiHref, feedPageHref } from "../src/domain/feed-pagination.ts";
import { deviceFeedEntryHref } from "../src/domain/device-feed.ts";
import { feedDiscovery } from "../src/domain/discovery.ts";
import { applyFeedPageDefaults, defaultMarkets, defaultMatchProbability, feedQueryHref, feedQueryKey, getFeedToday, matchesOddsScope, parseFeedPageGrouping, parseFeedQuery,
  resolveFeedDates, serializeFeedQuery } from "../src/domain/feed-query.ts";
import { makeStore } from "../src/state/store.ts";
import { draftChanged, queryApplied } from "../src/state/feed.ts";

const today = parseReportingDate("2026-10-27");
const parse = (parameters = "") => parseFeedQuery(new URLSearchParams(parameters), { today });
const page = (parameters = "") => {
  const input = new URLSearchParams(parameters);
  return applyFeedPageDefaults(parseFeedQuery(input, { today }), input, today);
};

test("grouping URLs encode only nondefault choices and leave stored feed identity alone", () => {
  const original = page();
  const normalHref = feedQueryHref(original, today);
  const groupingCases = [
    ["groupBy=kickoff&groupSort=feed-order", undefined, ""],
    ["groupSort=league", { groupBy: "kickoff", sortBy: "league" }, "&groupSort=league"],
    ["groupBy=league", { groupBy: "league", sortBy: "kickoff" }, "&groupBy=league"],
    ["groupBy=league&groupSort=country", { groupBy: "league", sortBy: "kickoff" }, "&groupBy=league"],
    ["groupSort=probability-desc", { groupBy: "kickoff", sortBy: "probability-desc" }, "&groupSort=probability-desc"],
    ["groupBy=league&groupSort=odds-asc", { groupBy: "league", sortBy: "odds-asc" }, "&groupBy=league&groupSort=odds-asc"],
  ];
  for (const [params, grouping, suffix] of groupingCases) {
    const input = new URLSearchParams(params);
    const grouped = applyFeedPageDefaults(parse(), input, today);
    assert.deepEqual(grouped.grouping, grouping);
    assert.equal(feedQueryHref(grouped, today), normalHref + suffix);
    assert.equal(feedQueryKey(grouped, today), feedQueryKey(original, today));
    assert.equal(feedPageApiHref(grouped, today, 2), feedPageApiHref(original, today, 2));
    assert.equal(feedDiscovery(grouped, today).path, feedDiscovery(original, today).path);
    assert.equal(feedPageHref(grouped, today, 2), "/en/matches?page=2" + suffix);
  }
  for (const params of ["groupBy=country", "groupSort=latest", "groupBy=kickoff&groupBy=league", "groupSort=market&groupSort=league"]) {
    assert.throws(() => parseFeedPageGrouping(new URLSearchParams(params)));
    assert.throws(() => parse(params));
  }
  assert.throws(() => parse("groupBy=league"), "Valid page parameters are still rejected by the API parser");
  assert.throws(() => parse("groupSort=market"));
});

test("grouping survives filter and date changes, keeps compatible sorts, and clears with Reset", () => {
  const original = page("sort=live-first&page=2");
  const grouping = { groupBy: "league", sortBy: "odds-desc" };
  const grouped = { ...original, grouping };
  assert.deepEqual(selectFeedGrouping(defaultFeedGrouping, "league"), { groupBy: "league", sortBy: "kickoff" });
  assert.deepEqual(selectFeedGrouping(grouping, "kickoff"), { groupBy: "kickoff", sortBy: "odds-desc" });
  assert.deepEqual(selectFeedGrouping({ groupBy: "kickoff", sortBy: "country" }, "league"), { groupBy: "league", sortBy: "kickoff" });
  assert.deepEqual(applyFeedDraft(grouped, today).grouping, grouping);
  assert.deepEqual(applyFeedDraft(grouped, today).sort, original.sort);
  const draft = feedFilterDraft(grouped, today, "Africa/Kampala");
  assert.deepEqual(compileFeedFilterDraft(draft, today).grouping, grouping);
  const changedDays = selectFeedFilterDraftDays(draft, "2026-10-25", "2026-10-26");
  assert.deepEqual(compileFeedFilterDraft(changedDays, today).grouping, grouping);
  assert.deepEqual(selectFeedDates(grouped, { kind: "yesterday" }, today).grouping, grouping);
  assert.match(feedDateNavigation(grouped, today).previous.href, /groupBy=league&groupSort=odds-desc$/u);
  assert.equal(resetFeedFilters(grouped).grouping, undefined);

  const store = makeStore({ query: original, today, data: null });
  store.dispatch(draftChanged(grouped));
  assert.deepEqual(store.getState().feed.draft.grouping, grouping);
  assert.equal(store.getState().feed.query.grouping, undefined);
  store.dispatch(queryApplied(grouped));
  assert.deepEqual(store.getState().feed.query.grouping, grouping);
  assert.equal(store.getState().feed.generation, 0);
});

test("Matches sends Best picks and the fixture odds requirement while the standalone API stays unrestricted", () => {
  assert.equal(parse().picks, "all");
  assert.equal(parse().pricedFixturesOnly, undefined);
  assert.equal(serializeFeedQuery(parse(), today).toString(), "");
  assert.equal(serializeFeedQuery(page(), today).get("picks"), "best");
  assert.equal(serializeFeedQuery(page(), today).get("priced"), "1");
  assert.throws(() => parse("priced=0"));
  const open = page("picks=all");
  assert.notEqual(feedQueryKey(open, today), feedQueryKey({ ...open, pricedFixturesOnly: undefined }, today));
  for (const status of ["all", "live", "finished"]) {
    assert.equal(page(`status=${status}&market=match-result`).picks, "best");
    const expanded = page(`status=${status}&market=match-result&picks=all`);
    assert.equal(expanded.picks, "best");
    assert.equal(expanded.pricedFixturesOnly, true);
  }
});

test("clearing Odds required survives reload, date navigation and continuation while Reset and Performance use Best Picks", () => {
  const defaultQuery = page();
  const widened = compileFeedFilterDraft(feedFilterDraft(matchesOddsScope(defaultQuery, false), today, "Africa/Kampala"), today, false);
  assert.equal(widened.picks, "forecast");
  assert.equal(widened.pricedFixturesOnly, undefined);
  for (const href of [feedPageApiHref(widened, today, 2), feedDateNavigation(widened, today).previous.href]) {
    const filters = new URL(href, "https://example.test").searchParams;
    assert.equal(filters.get("picks"), "forecast");
    assert.equal(filters.has("priced"), false);
  }
  const reloaded = page(new URL(feedQueryHref(widened, today), "https://example.test").searchParams.toString());
  assert.equal(reloaded.picks, "forecast");
  assert.equal(feedPerformanceApiHref(reloaded, today), feedPerformanceApiHref(defaultQuery, today));
  assert.equal(page("picks=forecast&priced=1").picks, "best");
  assert.equal(resetFeedFilters(reloaded).picks, "best");
  assert.equal(resetFeedFilters(reloaded).pricedFixturesOnly, true);
});

test("future dates list known fixtures by default and carry the schedule scope across paging", () => {
  const todayPage = page(), tomorrow = { kind: "tomorrow" };
  const follow = (query) => page(new URL(feedQueryHref(selectFeedDates(query, tomorrow, today), today), "https://example.test").searchParams);
  const upcoming = follow(todayPage);
  assert.equal(upcoming.includeScheduled, true);
  assert.equal(upcoming.pricedFixturesOnly, undefined);
  assert.equal(page("date=2026-10-30").includeScheduled, true);
  assert.equal(page("from=2026-10-28&to=2026-10-30").includeScheduled, true);
  assert.equal(page("when=next-3-days").includeScheduled, undefined);
  assert.equal(page("date=2026-10-27").includeScheduled, undefined);
  const wire = new URL(feedPageApiHref(upcoming, today, 2), "https://example.test").searchParams;
  assert.equal(wire.get("date"), "2026-10-28");
  assert.equal(wire.get("matchWindow"), "1");
  assert.equal(wire.get("includeScheduled"), "1");
  assert.equal(wire.get("page"), "2");
  assert.equal(parse(wire).includeScheduled, true);
  assert.throws(() => parse("when=tomorrow&picks=best&includeScheduled=1"));

  for (const filters of ["priced=1", "picks=best", "prob=50-100", "confidence=50", "result=pending",
    "market=total-goals", "marketPick=match-result:home-win", "sort=probability", "status=finished"]) {
    assert.equal(page(`when=tomorrow&${filters}`).includeScheduled, undefined, filters);
  }
  assert.equal(follow(matchesOddsScope(todayPage, true)).pricedFixturesOnly, true);
  assert.equal(follow(matchesOddsScope(todayPage, false)).picks, "forecast");
  assert.equal(follow(upcoming).includeScheduled, true);
  for (const input of ["when=tomorrow&picks=forecast&priced=1&defaultOddsScope=checked",
    "when=tomorrow&picks=forecast&defaultOddsScope=unchecked"]) {
    const parameters = new URLSearchParams(input);
    const parsed = new URLSearchParams(parameters);
    parsed.delete("defaultOddsScope");
    assert.equal(applyFeedPageDefaults(parse(parsed), parameters, today).includeScheduled, true);
  }
  const edited = compileFeedFilterDraft({ ...feedFilterDraft(upcoming, today, "Africa/Kampala"),
    probability: { min: "65", max: "" } }, today, false);
  assert.equal(edited.includeScheduled, undefined);
  assert.equal(edited.picks, "best");
  assert.equal(new URL(feedPerformanceApiHref(upcoming, today), "https://example.test").searchParams.get("picks"), "best");
  const result = selectFeedSummaryResult(upcoming, "pending");
  assert.equal(page(new URL(feedQueryHref(result, today), "https://example.test").searchParams).includeScheduled, undefined);
  assert.equal(makeStore({ query: upcoming, today, data: null }).getState().feed.query.defaultOddsScope, true);
});

test("changes to other Matches filters preserve the optional odds scope and explicit price range", () => {
  const widened = matchesOddsScope(page(), false);
  const status = selectFeedStatus(widened, "finished", today);
  const grouped = { ...status, grouping: { groupBy: "league", sortBy: "odds-asc" },
    countries: ["England"], marketPicks: ["total-goals:over-1.5"] };
  const draft = feedFilterDraft(grouped, today, "Africa/Kampala");
  const applied = compileFeedFilterDraft({ ...draft, odds: { min: "1.10", max: "2.00" } }, today, true);
  assert.equal(applied.picks, "forecast");
  assert.equal(applied.pricedFixturesOnly, undefined);
  assert.deepEqual(applied.grouping, grouped.grouping);
  assert.equal(applied.status, "finished");
  assert.deepEqual(applied.countries, grouped.countries);
  const url = new URL(feedPageApiHref(applied, today, 2), "https://example.test");
  assert.equal(url.searchParams.get("picks"), "forecast");
  assert.equal(url.searchParams.get("marketPick"), "total-goals:over-1.5");
  assert.equal(url.searchParams.get("odds"), "1.10-2.00");
  const summary = new URL(feedPerformanceApiHref(applied, today), "https://example.test");
  assert.equal(summary.searchParams.get("picks"), "best");
  assert.equal(summary.searchParams.get("odds"), "1.10-2.00");
  const reset = resetFeedFilters(applied);
  assert.equal(reset.picks, "best");
  assert.equal(reset.pricedFixturesOnly, true);
  assert.equal(reset.odds, null);
});

test("Matches opens with today's Kampala match window, Live first and 50 items", () => {
  const query = page();
  assert.equal(query.status, "all");
  assert.equal(query.result, undefined);
  assert.deepEqual(query.dates, { kind: "today" });
  assert.deepEqual(query.sort, { by: "live-first", direction: "desc" });
  assert.deepEqual(query.markets, defaultMarkets);
  assert.equal(query.search, "");
  assert.deepEqual(query.leagues, []);
  assert.deepEqual(query.countries, []);
  assert.deepEqual(query.probability, { min: 0, max: 100 });
  assert.equal(query.odds, null);
  assert.equal(query.time, undefined);
  assert.equal(query.page, 1); assert.equal(query.pageSize, 50); assert.equal(query.summary, undefined);
  const parameters = serializeFeedQuery(query, today);
  assert.equal(parameters.get("when"), "today");
  assert.equal(parameters.get("matchWindow"), "1");
  assert.equal(page("when=today").matchWindow, true);
  const range = resolveFeedDates(query, today);
  assert.deepEqual([range.startDate, range.endDate, range.dayCount], [today, today, 1]);
  assert.deepEqual(range.window, { startInclusive: Date.parse(`${today}T00:00:00Z`), endExclusive: Date.parse("2026-10-28T00:00:00Z") });
  assert.equal(getFeedToday(query, Date.parse("2026-10-26T22:00:00Z")), today);
  assert.equal(resolveFeedDates(parse("when=today"), today).window.startInclusive, Date.parse("2026-10-26T21:00:00Z"));
  for (const input of ["matchWindow=0", "matchWindow=1&when=today&tz=Africa%2FKampala", "matchWindow=1&when=today&timeFrom=03%3A00"]) {
    assert.throws(() => parse(input));
  }
  assert.deepEqual(resolveFeedDates(parse("matchWindow=1&when=tomorrow"), today).window,
    { startInclusive: Date.parse("2026-10-28T00:00:00Z"), endExclusive: Date.parse("2026-10-29T00:00:00Z") });
  assert.deepEqual(resolveFeedDates(parse("matchWindow=1&from=2026-10-27&to=2026-10-28"), today).window,
    { startInclusive: Date.parse("2026-10-27T00:00:00Z"), endExclusive: Date.parse("2026-10-29T00:00:00Z") });
  assert.equal(parameters.has("prob"), false);
  assert.equal(parameters.get("sort"), "live-first");
  assert.equal(parameters.get("dir"), null);
  assert.deepEqual(parse().dates, { kind: "last-30-days" });
  assert.deepEqual(parse().sort, { by: "kickoff", direction: "desc" });
});

test("explicit probability filters round-trip including the legacy above-75 preset", () => {
  for (const [value, probability] of [["above-75", defaultMatchProbability], ["75-100", { min: 75, max: 100 }],
    ["0-100", { min: 0, max: 100 }]]) {
    const query = page(`when=today&prob=${value}`);
    assert.deepEqual(query.probability, probability);
    assert.deepEqual(page(new URL(feedQueryHref(query, today), "https://example.test").searchParams.toString()), query);
  }
  assert.deepEqual(page("when=yesterday").probability, { min: 0, max: 100 });
  assert.deepEqual(page("date=2026-10-26&prob=40-75").probability, { min: 40, max: 75 });
});

test("explicit dates and sorting survive Matches navigation, including API defaults", () => {
  for (const when of ["last-30-days", "last-7-days", "today", "next-7-days"]) {
    for (const sort of ["kickoff", "probability"]) {
      for (const dir of ["asc", "desc"]) {
        const original = page(`when=${when}&sort=${sort}&dir=${dir}&picks=all&tz=Africa%2FKampala&page=3`);
        const parameters = new URL(feedQueryHref(original, today), "https://example.test").searchParams;
        assert.deepEqual(page(parameters.toString()), original);
        assert.deepEqual(original.dates, { kind: when });
        assert.deepEqual(original.sort, { by: sort, direction: dir });
      }
    }
  }
  assert.deepEqual(page("dir=asc").sort, { by: "kickoff", direction: "asc" });
  assert.deepEqual(page("dir=desc").sort, { by: "kickoff", direction: "desc" });
  assert.deepEqual(page("sort=kickoff").sort, { by: "kickoff", direction: "desc" });
  assert.deepEqual(page("sort=live-first").sort, { by: "live-first", direction: "desc" });
  for (const parameters of ["when=today", "when=next-7-days", "from=2026-10-27&to=2026-11-01"]) {
    assert.deepEqual(page(parameters).sort, { by: "live-first", direction: "desc" });
  }
  assert.throws(() => parse("sort=live-first&dir=asc"));
  for (const parameters of ["date=2026-10-26", "from=2026-10-20&to=2026-10-26"]) {
    assert.deepEqual(page(parameters).dates, parse(parameters).dates);
  }
  const archived = parseFeedQuery({}, { today, routeDate: "2026-10-20" });
  const result = applyFeedPageDefaults(archived, {}, today, { dated: true });
  assert.deepEqual(result.dates, archived.dates);
  assert.deepEqual(result.sort, { by: "live-first", direction: "desc" });
  assert.equal(result.picks, "best");
  assert.equal(result.pricedFixturesOnly, true);
  assert.equal(result.matchWindow, true);
  const archivedInput = new URL(feedQueryHref(result, today), "https://example.test").searchParams;
  assert.equal(archivedInput.get("sort"), "live-first");
  assert.equal(archivedInput.get("dir"), null);
  assert.deepEqual(applyFeedPageDefaults(parseFeedQuery(archivedInput, { today, routeDate: archived.dates.date }), archivedInput, today, { dated: true }), result);
});

test("historical Matches retains the default status order across direct links and date controls", () => {
  const historicalSort = { by: "live-first", direction: "desc" };
  for (const input of ["when=yesterday", "summary=yesterday", "when=last-30-days", "when=last-7-days",
    "date=2026-10-26", "from=2026-10-20&to=2026-10-27", "start=2026-10-26T09%3A00&end=2026-10-26T18%3A00&tz=Africa%2FKampala"]) {
    const historical = page(input);
    assert.equal(historical.result, undefined, input);
    assert.deepEqual(historical.sort, historicalSort, input);
  }
  const current = page();
  const historical = selectFeedDates({ ...current, page: 4 }, { kind: "yesterday" }, today);
  assert.equal(historical.result, undefined);
  assert.deepEqual(historical.sort, historicalSort);
  assert.equal(historical.page, 1);
  const parameters = new URL(feedPageApiHref(historical, today, 2), "https://example.test").searchParams;
  const continuation = parseFeedQuery(parameters, { today });
  assert.equal(continuation.page, 2);
  assert.equal(continuation.result, undefined);
  assert.deepEqual(continuation.sort, historicalSort);
  assert.deepEqual(selectFeedDates(historical, { kind: "today" }, today).sort, current.sort);
  assert.equal(selectFeedDates(historical, { kind: "today" }, today).result, current.result);

  const draft = feedFilterDraft(current, today, "Africa/Kampala");
  const interval = compileFeedFilterDraft(selectFeedFilterDraftDays(draft, "2026-10-26", "2026-10-26"), today);
  assert.equal(interval.result, undefined);
  assert.deepEqual(interval.sort, historicalSort);
  const explicit = page("when=yesterday&result=pending&sort=live-first");
  const earlier = selectFeedDates(explicit, { kind: "date", date: "2026-10-25" }, today);
  assert.equal(earlier.result, "pending");
  assert.deepEqual(earlier.sort, { by: "live-first", direction: "desc" });
  const latest = page("when=yesterday&sort=kickoff");
  assert.deepEqual(selectFeedDates(latest, { kind: "today" }, today).sort, { by: "kickoff", direction: "desc" });
});

test("Today uses the browsing time zone without adding a kickoff constraint", () => {
  const query = page("when=today&tz=America%2FNew_York");
  const instant = Date.parse("2026-10-28T01:00:00Z");
  const localToday = getFeedToday(query, instant);
  assert.equal(localToday, "2026-10-27");
  const range = resolveFeedDates(query, localToday, instant);
  assert.equal(range.startDate, localToday);
  assert.equal(range.endDate, localToday);
  assert.equal(range.dayCount, 1);
  assert.equal(query.time, undefined);
  assert.equal(query.matchWindow, undefined);
});

test("legacy picks URLs preserve the page's official scope while standalone API parsing retains explicit choices", () => {
  for (const picks of ["best", "all", "only"]) {
    assert.equal(parse(`picks=${picks}`).picks, picks);
    assert.equal(page(`picks=${picks}`).picks, "best");
  }
  const original = page("when=last-7-days&picks=all&q=Club&page=3");
  const href = feedQueryHref(original, today);
  const parameters = new URL(href, "https://example.test").searchParams;
  assert.equal(parameters.get("picks"), "best");
  assert.deepEqual(applyFeedPageDefaults(parseFeedQuery(parameters, { today }), parameters, today), original);
  assert.equal(applyFeedDraft({ ...original, search: "  Other   Club " }, today).picks, "best");
  assert.equal(applyFeedPageDefaults(parse(), { picks: "all" }, today).picks, "best");
  assert.equal(applyFeedPageDefaults(parse(), {}, today).picks, "best");
});

test("Reset restores today's priced Best picks across all outcomes", () => {
  const original = page("picks=only&q=Club&page=3");
  assert.equal(resetFeedFilters(original).picks, "best");
  const resetCompleted = resetFeedFilters({ ...original, status: "finished" });
  assert.equal(resetCompleted.status, "all");
  assert.equal(resetCompleted.picks, "best");
  assert.equal(resetCompleted.pricedFixturesOnly, true);
  assert.equal(resetFeedFilters(original).search, "");
  assert.equal(resetFeedFilters(original).page, 1);
  const changed = page("when=next-7-days&status=scheduled&picks=all&q=Club&league=one&country=England&market=total-goals&prob=50-90&sort=kickoff&dir=asc&timeFrom=12:00&timeTo=18:00&tz=Africa%2FKampala&page=3&pageSize=40");
  const reset = resetFeedFilters(changed);
  assert.deepEqual(reset, page("pageSize=40"));
  assert.deepEqual(resetFeedFilters(reset), reset);
  assert.deepEqual(page(new URL(feedQueryHref(reset, today), "https://example.test").searchParams.toString()), reset);
});

test("fresh device navigation leaves the picks choice to the page default", () => {
  for (const entry of ["today", "live", "results"]) {
    const parameters = new URL(deviceFeedEntryHref(entry, today, "Africa/Kampala"), "https://example.test").searchParams;
    assert.equal(parameters.has("picks"), false);
    assert.equal(parameters.get("tz"), entry === "today" ? null : "Africa/Kampala");
  }
});
