import assert from "node:assert/strict";
import test from "node:test";
import { getReportingDate, parseReportingDate, parseUtcInstant } from "../src/domain/calendar.ts";
import {
  bestSlipsHref, builderHref, feedHref, getFeedEntry, homeHref, informationHref, informationPages, localePath, matchHref, matchesHref, normalizeNavigationLocation, parseFeedView, performanceHref,
} from "../src/domain/navigation.ts";
import { getLocaleRedirect, isSupportedLocale, resolveLocale } from "../src/i18n/locales.ts";
import { createMessages } from "../src/i18n/messages.ts";
import { fitNavigationItems } from "../src/components/navigation/navigation-fit.ts";
import { dashboardDestination, navigationDestinations } from "../src/components/navigation/navigation-destinations.ts";

test("regular and admin headers share complete destinations, with Dashboard added for administrators", () => {
  const date = parseReportingDate("2026-10-25"), destinations = navigationDestinations(date, "en");
  assert.deepEqual(destinations.map(item => item.key), ["today", "best-slips", "slips", "community", "invite-friends", "performance", "download", "contact", "help", "privacy", "terms"]);
  assert.deepEqual(destinations.map(item => item.href), [homeHref("en"), "/en/slips", "/en/builder", undefined, "/en/account?section=referrals", "/en/performance", "/en/download", "/en/contact", "/en/help", "/en/privacy", "/en/terms"]);
  const labels = ["Matches", "Slips", "Builder", "Community", "Invite friends", "Performance", "Download app", "Contact", "Help", "Privacy", "Terms"];
  assert.deepEqual(destinations.map(item => item.label), labels);
  assert.deepEqual(destinations.map(item => item.tab), labels, "desktop and mobile share menu names and order");
  assert.equal(createMessages("en").text("bestSlips.title"), "Best Slips", "menu labels leave page titles intact");
  assert.equal(createMessages("en").text("performance.title"), "Results & performance");
  assert.equal(createMessages("en").text("slips.title"), "Slip builder");
  assert.equal(destinations.find(item => item.key === "download").label, "Download app");
  const ownerDestinations = [...destinations, dashboardDestination("Dashboard")];
  assert.deepEqual(ownerDestinations.slice(0, -1), destinations);
  assert.deepEqual(ownerDestinations.at(-1), { key: "dashboard", href: "/admin", label: "Dashboard", tab: "Dashboard", icon: "dashboard", tone: "blue" });
  const zoned = navigationDestinations(date, "en", "Africa/Kampala");
  assert.ok(zoned.find(item => item.key === "today").href.includes("tz=Africa%2FKampala"));
});

test("legacy Live and Results sections select Matches while other destinations retain their identity", () => {
  for (const section of ["today", "live", "results"]) assert.equal(normalizeNavigationLocation(section), "today");
  for (const section of ["best-slips", "slips", "performance", "help", "dashboard", undefined]) {
    assert.equal(normalizeNavigationLocation(section), section);
  }
});

test("desktop keeps at most five primary destinations and reserves space for More", () => {
  const dimensions = { widths: Array(10).fill(60), moreWidth: 60, gap: 8 };
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 2000 }), 5);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 400 }), 5);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 399 }), 4);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 2000, equalColumns: true }), 10);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 2000, maximumVisible: 10 }), 10);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 399, maximumVisible: 10 }), 4);
});

test("mobile navigation moves destinations into More instead of squeezing three primary links", () => {
  const dimensions = { widths: [60, 60, 60, 60, 60], moreWidth: 60, equalColumns: true };
  for (const [availableWidth, expected] of [[300, 5], [240, 3], [180, 2], [120, 1], [60, 0], [0, 0]]) {
    assert.equal(fitNavigationItems({ ...dimensions, availableWidth }), expected, `${availableWidth}px`);
  }
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 239.75 }), 3);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 239.74 }), 2);
  assert.equal(fitNavigationItems({ ...dimensions, equalColumns: false, availableWidth: 120 }), 1);
});

test("callers can explicitly reserve More for extra actions", () => {
  const dimensions = { widths: [60, 60], moreWidth: 60, reserveMore: true };
  for (const equalColumns of [false, true]) {
    assert.equal(fitNavigationItems({ ...dimensions, equalColumns, availableWidth: 180 }), 2);
    assert.equal(fitNavigationItems({ ...dimensions, equalColumns, availableWidth: 120 }), 1);
    assert.equal(fitNavigationItems({ ...dimensions, equalColumns, availableWidth: 60 }), 0);
    assert.equal(fitNavigationItems({ ...dimensions, equalColumns, availableWidth: 120, reserveMore: false }), 2);
  }
});

test("enlarged desktop links can all move into More without forcing three overflowing destinations", () => {
  const dimensions = { widths: [200, 180, 150, 170, 160], moreWidth: 120, activeMoreWidth: 140, gap: 8 };
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 674 }), 3);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 430 }), 1);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 320 }), 0);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 328 }), 1);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 328, currentIndex: 4 }), 0);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 140, currentIndex: 4 }), 0);
});

test("mobile navigation reserves bold More width only when the current destination overflows", () => {
  const dimensions = { widths: [60, 60, 60, 60, 60], moreWidth: 60, activeMoreWidth: 80, equalColumns: true, availableWidth: 240 };
  assert.equal(fitNavigationItems({ ...dimensions, currentIndex: 4 }), 2);
  assert.equal(fitNavigationItems({ ...dimensions, currentIndex: 2 }), 3);
  assert.equal(fitNavigationItems({ ...dimensions, currentIndex: 4, availableWidth: 80 }), 0);
});

test("mobile navigation accounts for the widest label and gaps and handles short destination lists", () => {
  const dimensions = { widths: [72, 56, 64, 96], moreWidth: 56, gap: 8, equalColumns: true };
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 232 }), 2);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 231 }), 1);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 408 }), 4);
  assert.equal(fitNavigationItems({ ...dimensions, availableWidth: 407 }), 3);
  assert.equal(fitNavigationItems({ ...dimensions, widths: [], availableWidth: 0 }), 0);
  assert.equal(fitNavigationItems({ ...dimensions, widths: [72], availableWidth: 72 }), 1);
  assert.equal(fitNavigationItems({ ...dimensions, widths: [72], availableWidth: 56 }), 0);
  assert.equal(fitNavigationItems({ ...dimensions, widths: [72, 56], availableWidth: 152 }), 2);
});

test("English is the only published locale and all other message/link locales fall back", () => {
  assert.equal(isSupportedLocale("en"), true);
  for (const locale of [undefined, "fr", "en-US", "EN", "__proto__", "en/../fr"]) {
    assert.equal(resolveLocale(locale), "en");
    assert.equal(localePath(locale), "/en");
    assert.equal(homeHref(locale), "/en/matches");
    assert.equal(matchesHref(locale), homeHref(locale));
    assert.equal(bestSlipsHref(locale), "/en/slips");
    assert.equal(performanceHref(locale), "/en/performance");
    assert.equal(builderHref(locale), "/en/builder");
    assert.equal(createMessages(locale).text("navigation.today"), "Today");
  }
});

test("unpublished locale redirects preserve route identity and do not rewrite arbitrary paths", () => {
  for (const [input, expected] of [
    ["/fr", "/en"], ["/sw/privacy", "/en/privacy"], ["/EN/contact", "/en/contact"],
    ["/en-US/predictions/2026-10-07", "/en/predictions/2026-10-07"],
    ["/pt-BR/matches/fixture-123/home-v-away", "/en/matches/fixture-123/home-v-away"],
    ["/fr/slips", "/en/slips"],
    ["/eng/contact", "/en/contact"],
    ["/en", null], ["/en/terms", null], ["/", null], ["/_next/static/a.js", null],
    ["/privacy", null], ["/france/privacy", null], ["//fr/contact", null],
    // Short non-language segments 404 instead of soft-redirecting to the home page.
    ["/faq", null], ["/app/privacy", null], ["/tos", null], ["/abc-xyz", null],
  ]) assert.equal(getLocaleRedirect(input), expected, input);
});

test("Slips and Builder have separate locale-prefixed routes independent of feed dates and status", () => {
  for (const locale of ["en", undefined, "en/../privacy"]) {
    assert.equal(bestSlipsHref(locale), "/en/slips");
    assert.equal(builderHref(locale), "/en/builder");
  }
});

test("both navigation entries use one dated feed and change together at EAT midnight", () => {
  for (const [instant, today, yesterday] of [
    ["2026-10-08T20:59:59.999Z", "2026-10-08", "2026-10-07"],
    ["2026-10-08T21:00:00Z", "2026-10-09", "2026-10-08"],
    ["2026-12-31T21:00:00Z", "2027-01-01", "2026-12-31"],
  ]) {
    const reportingDate = getReportingDate(parseUtcInstant(instant));
    const todayView = getFeedEntry(reportingDate, "today");
    const resultsView = getFeedEntry(reportingDate, "results");
    assert.deepEqual(todayView, { date: today, status: "all" });
    assert.deepEqual(resultsView, { date: yesterday, status: "finished" });
    assert.equal(feedHref(todayView), `/en/predictions/${today}`);
    assert.equal(feedHref(resultsView), `/en/predictions/${yesterday}?status=finished`);
  }
});

test("historical feed views do not depend on the rolling prediction window", () => {
  const view = parseFeedView("2020-02-29", "finished");
  assert.equal(feedHref(view, "fr"), "/en/predictions/2020-02-29?status=finished");
  assert.deepEqual(parseFeedView("2030-01-01"), { date: "2030-01-01", status: "all" });
  assert.equal(feedHref(parseFeedView("2030-01-01", "all")), "/en/predictions/2030-01-01");
});

test("malformed dates and ambiguous or unsupported statuses cannot produce feed links", () => {
  for (const date of ["2026-02-29", "2026-10-7", "2026-10-07/../privacy"]) {
    assert.throws(() => parseFeedView(date));
    assert.throws(() => feedHref({ date, status: "all" }));
  }
  for (const status of ["", "Finished", "correct", "provider-ft", ["finished", "all"]]) {
    assert.throws(() => parseFeedView("2026-10-07", status), RangeError);
  }
});

test("match and information links preserve locale-neutral IDs and route conventions", () => {
  assert.deepEqual(informationPages, ["contact", "help", "privacy", "terms"]);
  assert.equal(informationHref("help", "fr"), "/en/help");
  assert.equal(informationHref("contact", "fr"), "/en/contact");
  assert.equal(matchHref("fixture-123", "home-v-away"), "/en/matches/fixture-123/home-v-away");
  for (const [id, slug] of [["../privacy", "home-v-away"], ["123", "../../terms"], ["", "home-v-away"], ["123", ""]]) {
    assert.throws(() => matchHref(id, slug), RangeError);
  }
});

test("plural-aware copy formats counts and rejects invalid count claims", () => {
  const messages = createMessages();
  assert.equal(messages.plural("feed.matchCount", 0), "0 matches");
  assert.equal(messages.plural("feed.matchCount", 1), "1 match");
  assert.equal(messages.plural("feed.matchCount", 2), "2 matches");
  assert.equal(messages.plural("feed.matchCount", 1200), "1,200 matches");
  assert.equal(messages.number(0.54, { style: "percent" }), "54%");
  for (const count of [-1, 1.5, NaN, Infinity]) assert.throws(() => messages.plural("feed.matchCount", count), RangeError);
});

test("missing translated keys and plural forms fall back without mutating English", () => {
  const expanded = createMessages("en", {
    "navigation.today": "Browse all of today's football matches and their available analysis",
    "feed.matchCount": { other: "Available matches: {count}" },
  });
  assert.equal(expanded.text("navigation.results"), "Results");
  assert.equal(expanded.plural("feed.matchCount", 1), "Available matches: 1");
  assert.equal(createMessages().text("navigation.today"), "Today");
});

test("reporting-date labels retain the named EAT day rather than the host timezone", () => {
  const messages = createMessages();
  assert.equal(messages.reportingDate(parseReportingDate("2026-10-09")), "Friday, October 9, 2026");
  assert.equal(messages.reportingDate(parseReportingDate("2024-02-29")), "Thursday, February 29, 2024");
});

test("result dates include the year in the selected display zone without changing compact kickoff labels", () => {
  const instant = parseUtcInstant("2026-12-31T23:30:00Z");
  const kampala = createMessages("en"), newYork = createMessages("en", undefined, "America/New_York");
  assert.equal(kampala.shortKickoffDate(instant), "1-Jan");
  assert.equal(kampala.shortKickoffDate(instant, true), "1-Jan-2027");
  assert.equal(newYork.shortKickoffDate(instant, true), "31-Dec-2026");
  assert.equal(kampala.shortKickoffDate(instant, true, "numeric"), "01-01-2027");
  assert.equal(newYork.shortKickoffDate(instant, true, "numeric"), "31-12-2026");
});
