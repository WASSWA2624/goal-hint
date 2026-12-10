import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fixtureSnapshotSchema, parseFixtureSnapshot } from "../src/domain/fixture-snapshot.ts";
import { cardResultStatus, hasFinalScoreStatus, liveClockFromProvider, matchCardScore, probabilityEntry, resolveMatchCardPrediction, sameCardFixture, selectedCardPrediction, selectedCardPrice, teamInitials } from "../src/domain/match-card.ts";
import { mergeFixtureObservation } from "../src/domain/fixture-reconciliation.ts";
import { compactLeagueName, compactMarketName, compactTeamName } from "../src/domain/compact-fixture-label.ts";
import { marketRules, marketSelections, validateMarketGroup } from "../src/domain/markets.ts";
import { isSafeRemoteImageUrl } from "../src/domain/remote-image.ts";
import { createMessages } from "../src/i18n/messages.ts";
import { makeStore, beginFeedRequest } from "../src/state/store.ts";
import { pageReceived } from "../src/state/feed.ts";
import { bootstrap } from "./helpers/client-state-fixtures.mjs";
import { cardExamples, cardFixture } from "./helpers/match-card-fixtures.mjs";

test("compact kickoff weekday and full date share the displayed time zone", () => {
  const kickoff = Date.parse("2026-12-03T01:00:00Z");
  assert.equal(createMessages("en").shortKickoffDate(kickoff, true, "weekday"), "Thu, 3-Dec-2026");
  assert.equal(createMessages("en", undefined, "America/Los_Angeles").shortKickoffDate(kickoff, true, "weekday"), "Wed, 2-Dec-2026");
});

test("selected family defaults to match result and never inherits another family's outcome or probability", () => {
  const record = cardFixture();
  assert.equal(selectedCardPrediction(record).status, "correct");
  assert.equal(selectedCardPrediction(record).probability.roundedPercent, 54);
  const goals = selectedCardPrediction(record, "total-goals");
  assert.equal(goals.status, "incorrect");
  assert.equal(goals.item.market.selection, "under-2.5");
  assert.equal(goals.probability.roundedPercent, 70);
  assert.equal(selectedCardPrediction(record, "both-teams-to-score").status, "incorrect");
  const missing = cardExamples().find(({ fixture }) => fixture.fixtureId === "card-missing-family").fixture;
  assert.equal(selectedCardPrediction(missing, "total-goals"), null);
  assert.equal(selectedCardPrediction(missing).status, "correct");
  assert.equal(selectedCardPrediction(cardFixture({ forecast: null })), null);
});

test("display never settles live or final scores or invents missing forecasts", () => {
  for (const status of ["live", "finished-regulation", "finished-extra-time", "finished-penalties"]) {
    const record = cardFixture({ status, score: { home: 20, away: 0 } }, "ai", null);
    assert.equal(selectedCardPrediction(record).status, "pending");
  }
  const premature = cardFixture(); premature.status = "live";
  assert.equal(selectedCardPrediction(premature).status, "pending");
  assert.throws(() => parseFixtureSnapshot(premature));
  assert.equal(hasFinalScoreStatus("finished-extra-time"), true);
  for (const status of ["scheduled", "live", "postponed", "awarded", "unknown"]) assert.equal(hasFinalScoreStatus(status), false);
});

test("a supported Local Engine pick keeps its probability when no price was captured", () => {
  const record = cardFixture({ prices: [] }, "local-engine");
  assert.equal(selectedCardPrice(record, "match-result"), null);
  const prediction = selectedCardPrediction(record);
  assert.equal(prediction.item.market.source, "local-engine");
  assert.equal(prediction.probability.roundedPercent, 54);
});

test("an exact forecast only displays the quote verified for that outcome", () => {
  const fixture = cardFixture();
  const filteredPrediction = { key: "match-result", family: "match-result", label: "Match result", code: null,
    selection: "home-win", selectionLabel: "Home win", probability: 0.54, source: "local-engine", odds: null };
  const prices = [{ family: "match-result", selection: "home-win", price: "1.91", basis: "median",
    retrievedAt: fixture.kickoffAt, providerUpdatedAt: null }];
  const record = { ...fixture, prices, filteredPrediction };
  const selected = resolveMatchCardPrediction(record, { publishedMarket: true });
  assert.equal(selected.prediction.probability.roundedPercent, 54);
  assert.equal(selected.price, null);
  const verified = { ...record, filteredPrediction: { ...filteredPrediction, odds: "1.84" } };
  assert.equal(resolveMatchCardPrediction(verified, { publishedMarket: true }).price.price, "1.84");
});

test("a verified phase score is displayed separately and a fallback never replaces the regulation score", () => {
  const fixture = cardFixture({ status: "finished-penalties", score: { home: 0, away: 0 }, scorePeriod: "regulation",
    phaseScores: { extraTime: { home: 1, away: 1 }, shootout: { home: 3, away: 4 } } });
  assert.deepEqual(matchCardScore(fixture, true), { score: { home: 1, away: 1 }, shootout: { home: 3, away: 4 }, regulationOnly: false });
  assert.deepEqual(matchCardScore(fixture, false), { score: { home: 0, away: 0 }, shootout: null, regulationOnly: true });
  assert.deepEqual(fixture.score, { home: 0, away: 0 });

  const { phaseScores, ...fallback } = fixture;
  assert.deepEqual(matchCardScore(fallback, true), { score: { home: 0, away: 0 }, shootout: null, regulationOnly: true });
  assert.equal(sameCardFixture(fixture, fallback), false);
  assert.deepEqual(mergeFixtureObservation(fallback, fixture).phaseScores, phaseScores);
  assert.deepEqual(mergeFixtureObservation(fixture, fallback).phaseScores, phaseScores);
  const shootoutOnly = { ...fixture, score: null, scorePeriod: null, phaseScores: { ...phaseScores, extraTime: null } };
  assert.deepEqual(matchCardScore(shootoutOnly, true), { score: null, shootout: { home: 3, away: 4 }, regulationOnly: false });
});

test("cards show fixture progress until completion without altering market settlement", () => {
  const scheduled = cardFixture({ status: "scheduled", score: null }, "ai", null);
  const prediction = selectedCardPrediction(scheduled);
  assert.equal(prediction.status, "pending");
  assert.equal(cardResultStatus(scheduled.status, prediction.status), "upcoming");
  const noPick = { ...scheduled, forecast: null };
  assert.equal(selectedCardPrediction(noPick), null);
  assert.equal(cardResultStatus(noPick.status, "unavailable"), "upcoming");
  assert.equal(cardResultStatus(noPick.status, "unavailable", true), "pending");
  assert.equal(cardResultStatus(noPick.status, "unavailable", true, true), "delayed");
  assert.equal(cardResultStatus("unknown", "unavailable", true, true), "delayed");
  assert.equal(cardResultStatus(noPick.status, "unavailable", false, true), "upcoming");
  assert.equal(cardResultStatus("live", "pending", true), "live");
  assert.equal(cardResultStatus("finished-extra-time", "unavailable", true, true), "pending");
  assert.equal(cardResultStatus("finished-extra-time", "correct", true), "correct");
  assert.equal(createMessages().text("match.result.upcoming"), "Upcoming");
  assert.equal(createMessages().text("match.result.delayed"), "Delayed");
  for (const status of ["scheduled", "live", "postponed", "unknown"]) {
    for (const outcome of ["pending", "correct", "incorrect", "void", "unavailable"]) {
      assert.equal(cardResultStatus(status, outcome), status === "scheduled" ? "upcoming" : status, `${status}: ${outcome}`);
    }
  }
  for (const status of ["finished-regulation", "finished-extra-time", "finished-penalties", "canceled", "abandoned", "awarded"]) {
    for (const outcome of ["pending", "correct", "incorrect", "void", "unavailable"]) {
      assert.equal(cardResultStatus(status, outcome), status === "canceled" || outcome === "unavailable" ? status : outcome, `${status}: ${outcome}`);
    }
  }
});

test("outcome bindings require the same cycle, revision and selected pick, with a retained void reason", () => {
  for (const [key, value] of [["cycleId", "older-cycle"], ["revisionId", "older-revision"], ["selection", "away-win"]]) {
    const record = cardFixture(); record.forecast.markets[0].outcome[key] = value;
    assert.equal(fixtureSnapshotSchema.safeParse(record).success, false);
    assert.equal(selectedCardPrediction(record).status, "pending");
  }
  const record = cardFixture({}, "ai", "void");
  assert.match(selectedCardPrediction(record).explanation, /Postponed/);
  record.forecast.markets[0].outcome.explanation = null;
  assert.throws(() => parseFixtureSnapshot(record));
});

test("all outcomes, both sources and independent coverage facts have deterministic fixtures", () => {
  const examples = cardExamples();
  const outcomes = new Set(examples.map(({ fixture, selectedFamily }) => selectedCardPrediction(fixture, selectedFamily)?.status ?? "unavailable"));
  assert.deepEqual([...outcomes].sort(), ["correct", "incorrect", "pending", "unavailable", "void"]);
  assert.equal(selectedCardPrediction(examples.find(({ fixture }) => fixture.fixtureId === "card-partial").fixture).item.market.source, "api-football");
  const limited = selectedCardPrediction(examples.find(({ fixture }) => fixture.fixtureId === "card-limited").fixture);
  assert.equal(limited.item.limitedNews, true);
  assert.equal(limited.updateDelayed, false);
  const delayed = selectedCardPrediction(examples.find(({ fixture }) => fixture.fixtureId === "card-delayed").fixture);
  assert.equal(delayed.updateDelayed, true);
  assert.equal(delayed.provisional, true);
  assert.equal(delayed.publishedAt, selectedCardPrediction(cardFixture()).publishedAt);
});

test("probability labels use shared group allocation and boundary keys, with no certainty claim", () => {
  const equal = validateMarketGroup("match-result", { source: "ai", period: marketRules.period,
    probabilities: { "home-win": 1 / 3, draw: 1 / 3, "away-win": 1 / 3 } }).markets[0];
  assert.deepEqual(["home-win", "draw", "away-win"].map((selection) => probabilityEntry(equal, selection).roundedPercent), [34, 33, 33]);
  const boundary = validateMarketGroup("total-goals", { source: "api-football", period: marketRules.period, line: 2.5,
    probabilities: { "over-2.5": 0.001, "under-2.5": 0.999 } }).markets[0];
  const messages = createMessages();
  assert.equal(messages.text(probabilityEntry(boundary, "over-2.5").labelKey), "Less than 1%");
  assert.equal(messages.text(probabilityEntry(boundary).labelKey), "More than 99%");
  assert.throws(() => probabilityEntry(boundary, "draw"));
});

test("decorative initials handle unknown, Unicode and unbroken names within two code points", () => {
  for (const [name, expected] of [[null, "?"], ["  ", "?"], ["⚽", "?"], ["United", "UN"], ["Example Home FC", "EF"],
    ["Côte d’Ivoire", "CI"], ["e\u0301", "É"], ["皇家马德里", "皇家"], ["ß ß", "SS"]]) {
    assert.equal(teamInitials(name), expected);
    assert.ok([...teamInitials(name)].length <= 2);
  }
});

test("shared image URL safety rejects credentials, query tokens, fragments, whitespace and non-HTTPS sources", () => {
  assert.equal(isSafeRemoteImageUrl("https://media.example.test/team.svg"), true);
  for (const value of [null, undefined, "", "/team.svg", "//media.example.test/a.svg", "http://media.example.test/a.svg", "data:image/png;base64,abc",
    "https://user:secret@media.example.test/a.svg", "https://media.example.test/a.svg?key=secret", "https://media.example.test/a.svg#token",
    " https://media.example.test/a.svg", "https://media.example.test/a\nb.svg", "https://media.example.test\\a.svg", `https://media.example.test/${"a".repeat(2048)}`]) {
    assert.equal(isSafeRemoteImageUrl(value), false);
  }
  const record = cardFixture(); record.homeTeam.logoUrl = "https://user:secret@media.example.test/a.svg";
  assert.throws(() => parseFixtureSnapshot(record));
});

test("publication display uses the actual EAT date/time and interpolation treats names as literal text", () => {
  const messages = createMessages("fr");
  const selected = selectedCardPrediction(cardFixture());
  assert.match(messages.reportingInstant(selected.publishedAt), /Oct 9, 2026, 00:18 EAT/);
  assert.equal(messages.text("match.title", { home: "{away}", away: "Example Away" }), "{away} v Example Away");
});

test("new presentation metadata participates in whole-fixture version reconciliation", () => {
  const initial = cardFixture();
  const store = makeStore({ ...bootstrap(), data: { records: [initial], page: 1, nextPage: null } });
  const next = cardFixture({ dataVersion: "10", homeTeam: { ...initial.homeTeam, logoUrl: null } }, "api-football", null);
  next.partialCoverage = true; next.forecast.updateDelayed = true;
  let request = beginFeedRequest(store, { page: 1, mode: "refresh" });
  store.dispatch(pageReceived({ request, data: { records: [next], page: 1, nextPage: null } }));
  assert.deepEqual(store.getState().feed.records[initial.fixtureId], next);
  request = beginFeedRequest(store, { page: 1, mode: "refresh" });
  store.dispatch(pageReceived({ request, data: { records: [initial], page: 1, nextPage: null } }));
  const accepted = store.getState().feed.records[initial.fixtureId];
  assert.equal(accepted.homeTeam.logoUrl, null);
  assert.equal(selectedCardPrediction(accepted).status, "pending");
  assert.equal(selectedCardPrediction(accepted).item.market.source, "api-football");
  assert.equal(accepted.partialCoverage, true);
});

test("memoized cards notice every observation field an equal-version refresh can change", () => {
  const previous = cardFixture({ update: { prediction: "current", result: "current" }, availabilityMessage: null });
  const merge = (change) => { const next = structuredClone(previous); change(next); return mergeFixtureObservation(previous, next); };
  assert.equal(sameCardFixture(previous, merge((next) => { next.syncedAt = (next.syncedAt ?? 0) + 1000; })), true);
  for (const change of [(next) => { next.partialCoverage = !next.partialCoverage; }, (next) => { next.availabilityMessage = "Window closed"; },
    (next) => { next.update.prediction = "updating"; }, (next) => { next.update.result = "delayed"; },
    (next) => { next.matchesForecastSettlement = "pending"; },
    (next) => { next.forecast.updateDelayed = !next.forecast.updateDelayed; }]) {
    assert.equal(sameCardFixture(previous, merge(change)), false);
  }
  assert.equal(sameCardFixture(previous, { ...previous, dataVersion: "99" }), false);
  const featuredPrediction = { key: "total-goals", family: "total-goals", selection: "under", probability: 0.96, source: "local-engine" };
  assert.equal(sameCardFixture({ ...previous, featuredPrediction },
    { ...previous, featuredPrediction: { ...featuredPrediction, confidence: 83 } }), false);
});

test("live clock maps provider phases, hides paused minutes and requires a live fixture", () => {
  assert.deepEqual(liveClockFromProvider("2H", 67), { phase: "second-half", minute: 67 });
  assert.deepEqual(liveClockFromProvider("1H", 0), { phase: "first-half", minute: 0 });
  assert.deepEqual(liveClockFromProvider("ET", 104), { phase: "extra-time", minute: 104 });
  assert.deepEqual(liveClockFromProvider("HT", 45), { phase: "half-time", minute: null });
  assert.deepEqual(liveClockFromProvider("P", 120), { phase: "penalties", minute: null });
  assert.deepEqual(liveClockFromProvider("SUSP", 70), { phase: "suspended", minute: null });
  assert.deepEqual(liveClockFromProvider(null, 12), { phase: "in-play", minute: 12 });
  assert.deepEqual(liveClockFromProvider("toString", 12), { phase: "in-play", minute: 12 });
  for (const elapsed of [null, -1, 201, 1.5]) assert.equal(liveClockFromProvider("2H", elapsed).minute, null);
  const live = cardFixture({ fixtureId: "card-live", status: "live", score: { home: 1, away: 1 }, liveClock: { phase: "second-half", minute: 58 } }, "ai", null);
  assert.deepEqual(live.liveClock, { phase: "second-half", minute: 58 });
  assert.equal(parseFixtureSnapshot({ ...live, liveClock: undefined }).liveClock, undefined);
  assert.throws(() => parseFixtureSnapshot({ ...live, status: "scheduled", score: null }));
  assert.throws(() => parseFixtureSnapshot({ ...live, liveClock: { phase: "second-half", minute: 58, stoppage: 2 } }));
  assert.throws(() => parseFixtureSnapshot({ ...live, liveClock: { phase: "overtime", minute: 58 } }));
});

test("compact kickoff parts use the EAT reporting zone regardless of the visitor clock", () => {
  const messages = createMessages();
  const kickoff = Date.UTC(2026, 9, 16, 18, 0);
  assert.equal(messages.reportingTime(kickoff), "21:00");
  assert.equal(messages.reportingDay(kickoff), "Fri, Oct 16");
  assert.equal(messages.reportingTime(Date.UTC(2026, 9, 16, 21, 30)), "00:30");
  assert.equal(messages.reportingDay(Date.UTC(2026, 9, 16, 21, 30)), "Sat, Oct 17");
});

test("Clean ledger dates and 24-hour kickoff clocks agree across midnight, noon and an explicit display zone", () => {
  const messages = createMessages();
  for (const [instant, date, time] of [
    [Date.UTC(2026, 9, 28, 6), "28-Oct", "09:00 EAT"],
    [Date.UTC(2026, 9, 28, 9), "28-Oct", "12:00 EAT"],
    [Date.UTC(2026, 9, 28, 18), "28-Oct", "21:00 EAT"],
    [Date.UTC(2026, 9, 28, 21), "29-Oct", "00:00 EAT"],
    [Date.UTC(2026, 9, 28, 21, 30), "29-Oct", "00:30 EAT"],
  ]) {
    assert.equal(messages.shortKickoffDate(instant), date);
    assert.equal(messages.kickoffTime(instant), time);
    assert.match(messages.reportingInstant(instant), /EAT$/u);
  }
  const visitor = createMessages("en", undefined, "America/New_York");
  const instant = Date.UTC(2026, 9, 28, 21, 30);
  assert.equal(visitor.shortKickoffDate(instant), "28-Oct");
  assert.equal(visitor.kickoffTime(instant), "17:30 EDT");
});

test("shared compact labels use familiar names and preserve unknown names without inventing provider codes", () => {
  assert.equal(compactTeamName("Wolverhampton Wanderers"), "Wolves");
  assert.equal(compactTeamName("Brighton & Hove Albion"), "Brighton");
  assert.equal(compactTeamName("Inter Milan"), "Inter");
  assert.equal(compactTeamName("Borussia Mönchengladbach"), "M'gladbach");
  assert.equal(compactLeagueName("English Premier League"), "EPL");
  assert.equal(compactLeagueName("UEFA Champions League"), "UCL");
  for (const name of ["Unknown United", "皇家马德里", "toString", "__proto__", "A Very Long Football Club Name"]) {
    assert.equal(compactTeamName(` ${name} `), name);
    assert.equal(compactLeagueName(` ${name} `), name);
  }
  assert.deepEqual(Object.keys(marketSelections).map(compactMarketName), ["1X2", "DC", "O/U", "BTTS"]);
});

test("every family and selection has a full generic prediction label", () => {
  const messages = createMessages();
  for (const [family, selections] of Object.entries(marketSelections)) {
    assert.notEqual(messages.text(`market.family.${family}`), `market.family.${family}`);
    for (const selection of selections) {
      const pick = messages.text(`market.pick.${selection}`);
      assert.equal(pick, messages.text(`market.selection.${selection}`), selection);
      assert.doesNotMatch(pick, /^(?:1|2|X|1X|X1|X2|2X|12|21|Over|Under)$/u, selection);
    }
  }
});

const cardSource = readFile(new URL("../src/components/match/match-card.tsx", import.meta.url), "utf8");

test("every no-pick reason has visitor text for the card's hidden label", () => {
  const messages = createMessages();
  for (const reason of ["market", "outside", "updating", "unselected", "closed", "failed", "awaiting"]) {
    assert.notEqual(messages.text(`match.noPickReason.${reason}`), `match.noPickReason.${reason}`);
  }
});

test("mobile and desktop cards retain complete visible and accessible team names", async () => {
  const source = await cardSource;
  assert.doesNotMatch(source, /validTeamCode|[Tt]eam\.code\b/u);
  assert.match(source, /data-standing=\{standing \?\? undefined\} aria-label=\{name\}/u);
  assert.match(source, /<TeamName data-team-name="" title=\{name\}>/u);
  assert.match(source, /data-mobile-only data-ledger-name>\{name\}/u);
  assert.match(source, /data-desktop-only>\{name\}<\/span>/u);
});

/** A component template and its responsive entry point, when present. */
async function styledBlock(name) {
  const match = (await cardSource).match(new RegExp(`const ${name} = styled(?:\\.[a-z]+|\\([A-Za-z]+\\))(?:<[^>]*>)?\`([\\s\\S]*?)\\r?\\n\`;`, "u"));
  assert.ok(match, `${name} styles`);
  const tileStart = match[1].indexOf("${tile} {");
  return { all: match[1], tile: tileStart < 0 ? match[1] : match[1].slice(tileStart) };
}

test("match cards use the redesigned phone layout and retain the generic preview and desktop columns", async () => {
  const source = await cardSource;
  const card = (await styledBlock("Card")).tile.split("${table}")[0];
  assert.match(source, /data-mobile-design=\{redesignedMobile \? "fixture" : "team-stack"\}/u);
  assert.match(card, /\$\{teamStackStyles\}/u);
  assert.match(card, /\$\{mobileMatchCardStyles\}/u);
  assert.match(source, /<Meta data-ledger-meta>/u);
  assert.match(source, /<Teams data-ledger-teams>/u);
  assert.ok(source.indexOf("<Meta data-ledger-meta>") < source.indexOf("<Teams data-ledger-teams>"));
  const result = await styledBlock("Result");
  assert.match(result.tile, /grid-column: 11;\s*grid-row: 2;/u);
  assert.match((await styledBlock("Pick")).tile, /grid-column: 7 \/ span 4;/u);
  assert.ok(source.indexOf("</Pick>") < source.indexOf("<Result data-result-badge="));
});

test("card picks use the shared display mode and retain the access messages", async () => {
  const source = await cardSource;
  assert.match(source, /marketDisplayPick\(messages, selection, selectionContext, displayMode\)/u);
  assert.doesNotMatch(source, /PickNumbers|CardGlyph|SubscribeHint/u);
  // Access messages remain available without restoring the old boxed panel.
  const messages = createMessages();
  assert.deepEqual(["details.odds", "paywall.locked", "paywall.unlockPrediction"].map((key) => messages.text(key)),
    ["Odds", "Locked", "Unlock prediction"]);
  assert.equal(messages.text("paywall.unlockPredictionPrice", { price: "1,000" }), "Unlock for UGX 1,000");
});

test("Clean ledger uses the shared kickoff format and omits metadata supplied by a section heading", async () => {
  const source = await cardSource;
  const shared = await readFile(new URL("../src/components/match/mobile-match-card.tsx", import.meta.url), "utf8");
  assert.match(source, /<Meta data-ledger-meta>\s*\{feedGrouping !== "kickoff" && <DeviceMatchKickoff kickoff=\{fixture\.kickoffAt\} [^>]+\/>\}\s*\{feedGrouping !== "league" && <MobileMatchCompetition /u);
  assert.match(source, /<Meta data-ledger-meta>\s*\{index\}\s*<CardKickoff [^>]+\/>\s*<League /u);
  assert.match(shared, /data-mobile-date[^>]*>\{messages\.shortKickoffDate\(kickoff, true, "weekday"\)\}/u);
  assert.match(shared, /messages\.kickoffTime\(kickoff\)/u);
  assert.match(shared, /title=\{messages\.reportingInstant\(kickoff\)\}/u);
  assert.match(source, /messages\.shortKickoffDate\(kickoff\)/u);
  assert.match(source, /messages\.kickoffTime\(kickoff\)/u);
  assert.match(source, /title=\{messages\.reportingInstant\(kickoff\)\}/u);
  assert.match(source, /compactLeagueName\(competition\)/u);
});

test("hovering any ellipsized text shows its full value, even under the full-card link", async () => {
  const source = await readFile(new URL("../src/components/ui/truncation-tooltips.tsx", import.meta.url), "utf8");
  const layout = await readFile(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
  assert.match(source, /element\.scrollWidth - element\.clientWidth > 1 && getComputedStyle\(element\)\.textOverflow === "ellipsis"/u);
  // The link overlay is the hovered element, so the text is found beneath it and the tooltip goes on the overlay.
  assert.match(source, /document\.elementsFromPoint\(pointer\.x, pointer\.y\)/u);
  assert.match(source, /label\.getAttribute\("title"\)\?\.trim\(\) \|\| label\.innerText\.trim\(\)/u);
  assert.match(source, /event\.pointerType === "touch"/u);
  assert.match(layout, /<TruncationTooltips \/>/u);
  // The country label keeps its full name as the title behind its one-line short form.
  assert.match(await cardSource, /<CountryName data-country-name title=\{countryName \|\| undefined\}>/u);
  assert.match(await cardSource, /data-mobile-only>\{countryCode\(country\) \|\| "–"\}<\/span>/u);
  assert.match(await cardSource, /data-desktop-only>\{countryShortName\(country\) \|\| "–"\}<\/span>/u);
});
