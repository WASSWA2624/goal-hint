"use client";

import { MatchCard } from "@/components/match/match-card";
import { MatchCardBoard, MatchCardList, MatchFeedGroup } from "@/components/match/match-card-list";
import { BookmakerOddsPanel, MarketOddsPanel } from "@/components/match/details/in-play-odds";
import { PerformanceSummary } from "@/components/performance/performance-summary";
import { Container, PageMain } from "@/components/ui/layout";
import { utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import type { FeaturedPrediction } from "@/domain/extended-markets";
import { parseFixtureSnapshot, type FixtureSnapshot } from "@/domain/fixture-snapshot";
import type { MarketFamily } from "@/domain/markets";
import { createMessages } from "@/i18n/messages";
import examples from "../examples.json";

const example = (id: string) => parseFixtureSnapshot(examples.find(({ fixture }) => fixture.fixtureId === id)!.fixture);

export default function FeedCardExamples() {
  const live = example("card-pending"), final = example("card-unavailable"), pick = example("card-correct");
  const unknown = example("card-unknown");
  const { homeTeam: longHome, awayTeam: longAway } = example("card-long");
  const names = (fixture: FixtureSnapshot, home: string, away: string) => ({ ...fixture,
    homeTeam: { ...fixture.homeTeam, name: home }, awayTeam: { ...fixture.awayTeam, name: away } });
  const local = { ...pick, prices: [], forecast: pick.forecast && !("gated" in pick.forecast) ? {
    ...pick.forecast, markets: pick.forecast.markets.map((row) => ({ ...row, market: { ...row.market, source: "local-engine" as const } })),
  } : null };
  const kickoffAt = pick.kickoffAt!, generatedAt = utcInstantFromEpochMilliseconds(kickoffAt + 86_400_000);
  const homeUnder = { key: "goal:full-time:totals:home:5.5:binary", family: "total-goals", label: "Full time · Home team goals 5.5",
    code: "O/U 5.5", selection: "under", selectionLabel: "Under 5.5", probability: 0.96, source: "local-engine" } as const;
  const quote = { bookmakerId: 6, bookmakerName: "Synthetic second bookmaker", betId: 16, betName: "Total - Home", providerSelection: "Under 5.5",
    decimal: "1.1543", observedAt: kickoffAt - 360_000, checkedAt: kickoffAt - 360_000, providerUpdatedAt: null };
  const standard: FeaturedPrediction = { ...homeUnder, odds: quote.decimal, featuredExpectedNetReturn: "0.108128", featuredQuote: quote, tier: "standard" };
  const replay = { revisionId: "replayed-forecast", sourceRevisionId: pick.forecast!.revisionId,
    evidenceCutoffAt: utcInstantFromEpochMilliseconds(kickoffAt - 300_000), generatedAt, activatedAt: generatedAt,
    pick: { key: "goal:full-time:totals:away:5.5:binary", family: "total-goals" as const, label: "Full time · Away team goals 5.5",
      code: "O/U 5.5", selection: "under", selectionLabel: "Under 5.5", probability: 0.96, odds: null, source: "local-engine" as const } };
  const phoneFacts = [
    { id: "team-total", grouping: "kickoff", prediction: { ...homeUnder, key: "goal:full-time:totals:away:2.5:binary",
      label: "Away team goals", code: "O/U 2.5", selectionLabel: "Under 2.5", probability: 0.93, confidence: 52, odds: "1.13" } },
    { id: "provider-double-chance", grouping: "league", prediction: { key: "goal:full-time:double-chance", family: "double-chance",
      label: "Double chance", code: null, selection: "away-or-draw", selectionLabel: "Draw Or Away", probability: 0.55, odds: "9.10",
      source: "api-football" } },
    { id: "long-pick", grouping: "kickoff", prediction: { ...homeUnder, key: "market:full-time:goal:combination", code: null,
      label: "Match result and total goals", selection: "home-and-over", probability: 0.91, confidence: 82, odds: "9999.99",
      selectionLabel: "Home Win and Over 2.5 Match Goals and Under 4.5 Away Team Goals" } },
  ] as const satisfies readonly { id: string; grouping: "kickoff" | "league"; prediction: FeaturedPrediction }[];
  const cases: { fixture: FixtureSnapshot; gated?: boolean; signedIn?: boolean; featured?: boolean; family?: MarketFamily; kickoffPassed?: boolean }[] = [
    { fixture: { ...names(live, "Brighton", "Everton"), fixtureId: "feed-live", score: { home: 2, away: 1 } } },
    { fixture: { ...live, fixtureId: "feed-stoppage", liveClock: { phase: "second-half", minute: 90, stoppageMinutes: 4 } } },
    { fixture: { ...live, fixtureId: "feed-first-half-stoppage", liveClock: { phase: "first-half", minute: 45, stoppageMinutes: 2 } } },
    { fixture: { ...live, fixtureId: "feed-halftime", liveClock: { phase: "half-time", minute: null } } },
    { fixture: { ...names(final, "Lyon", "Lille"), fixtureId: "feed-aet", status: "finished-extra-time", score: { home: 1, away: 1 },
      scorePeriod: "regulation", phaseScores: { extraTime: { home: 2, away: 1 }, shootout: null } } },
    { fixture: { ...names(final, "KCCA", "Vipers SC"), fixtureId: "feed-pen", status: "finished-penalties", score: { home: 1, away: 1 },
      scorePeriod: "regulation", phaseScores: { extraTime: { home: 1, away: 1 }, shootout: { home: 3, away: 4 } } } },
    { fixture: { ...final, fixtureId: "feed-incomplete", status: "finished-extra-time", score: { home: 1, away: 1 }, scorePeriod: "regulation" } },
    { fixture: { ...local, fixtureId: "feed-missing-odds" } },
    { featured: true, fixture: { ...local, fixtureId: "feed-filtered-odd", filteredPrediction: { ...homeUnder, odds: "1.26" } } },
    { fixture: { ...example("card-delayed"), fixtureId: "feed-gated" }, gated: true, signedIn: false },
    { fixture: { ...pick, fixtureId: "feed-guest-completed" }, signedIn: false },
    { fixture: { ...example("card-delayed"), fixtureId: "feed-expired" }, gated: true },
    { fixture: { ...pick, fixtureId: "feed-double-chance" }, family: "double-chance" },
    { fixture: { ...example("card-limited"), fixtureId: "feed-btts" }, family: "both-teams-to-score" },
    { fixture: { ...example("card-overdue"), fixtureId: "feed-overdue" }, kickoffPassed: true },
    { featured: true, fixture: { ...example("card-delayed"), fixtureId: "feed-upcoming", forecast: null }, signedIn: false },
    { featured: true, fixture: { ...local, fixtureId: "feed-extended", status: "scheduled", score: null, featuredPrediction: standard } },
    { featured: true, fixture: { ...local, fixtureId: "feed-priced-fallback", status: "scheduled", score: null,
      featuredPrediction: { ...homeUnder, odds: "1.01", tier: "priced-fallback", featuredQuote: { ...quote, decimal: "1.01" }, featuredExpectedNetReturn: "-0.0304" } } },
    { featured: true, fixture: { ...local, fixtureId: "feed-local-priced-fallback", status: "scheduled", score: null,
      competition: { ...local.competition, country: "Bosnia and Herzegovina",
        name: "Synthetic International Association Championship of Metropolitan Football Clubs", logoUrl: "https://static.match-card.test/league.svg" },
      featuredPrediction: { ...homeUnder, confidence: 83, odds: "1.0979", pricedFallback: true,
        featuredQuote: { ...quote, decimal: "1.0979" } } } },
    { featured: true, fixture: { ...local, fixtureId: "feed-api-priced-fallback", status: "scheduled", score: null,
      featuredPrediction: { ...homeUnder, source: "api-football", odds: "1.0729", pricedFallback: true,
        featuredQuote: { ...quote, decimal: "1.0729" } } } },
    { featured: true, fixture: { ...local, fixtureId: "feed-forecast-only", status: "scheduled", score: null,
      featuredPrediction: { ...homeUnder, probability: 0.66, odds: null, tier: "forecast-only", forecastOnlyReason: "no-comparable-quote" } } },
    { featured: true, fixture: { ...local, fixtureId: "feed-frozen-lost", score: { home: 3, away: 2 }, featuredDecisionFrozen: true,
      featuredPrediction: { ...standard, key: "goal:full-time:totals:total:4.5:binary", code: "O/U 4.5", label: "Full time · Total goals 4.5", selectionLabel: "Under 4.5",
        featuredQuote: { ...quote, betId: 5, betName: "Goals Over/Under", providerSelection: "Under 4.5" }, settlementStatus: "incorrect" } } },
    { featured: true, fixture: { ...local, fixtureId: "feed-frozen-pending", featuredDecisionFrozen: true,
      featuredPrediction: { ...standard, settlementStatus: "pending" } } },
    { featured: true, fixture: { ...local, fixtureId: "feed-frozen-void", featuredDecisionFrozen: true,
      featuredPrediction: { ...standard, settlementStatus: "void" } } },
    { featured: true, fixture: { ...final, fixtureId: "feed-cancelled", status: "canceled", score: null, scorePeriod: null } },
    { featured: true, fixture: { ...local, fixtureId: "feed-featured-abstained", status: "scheduled", score: null,
      featuredPrediction: null } },
    { featured: true, fixture: { ...pick, fixtureId: "feed-replay-empty", retrospective: replay } },
    { featured: true, fixture: { ...pick, fixtureId: "feed-replay-live", status: "live", retrospective: { ...replay, pick: {
      ...replay.pick, odds: "1.9", historicalOdds: { bookmakerId: 8, bookmakerName: "Example Bookmaker", observedAt: generatedAt,
        providerUpdatedAt: utcInstantFromEpochMilliseconds(kickoffAt - 60_000) } } } } },
  ];
  const layoutCases: typeof cases = [
    { ...cases[0]!, featured: true, fixture: { ...cases[0]!.fixture, fixtureId: "priced", featuredDecisionFrozen: true, featuredPrediction: phoneFacts[0].prediction } },
    { featured: true, fixture: { ...live, fixtureId: "no-pick", featuredPrediction: null, prices: [], score: { home: 12, away: 3 },
      homeTeam: longHome, awayTeam: longAway, competition: { ...live.competition, name: "International Championship of Metropolitan Football Clubs" } } },
    ...["feed-halftime", "feed-pen", "feed-overdue", "feed-upcoming", "feed-cancelled", "feed-gated"].map(id =>
      cases.find(({ fixture }) => fixture.fixtureId === id)!),
  ];
  const nextKickoff = utcInstantFromEpochMilliseconds(kickoffAt + 3_600_000);
  const kickoffGroups: { key: string; kickoffAt: typeof kickoffAt; fixtures: typeof cases }[] = [
    { key: "layout-first", kickoffAt, fixtures: layoutCases },
    { key: "layout-next", kickoffAt: nextKickoff, fixtures: [
      { fixture: { ...pick, fixtureId: "next-kickoff", kickoffAt: nextKickoff } },
    ] },
  ];
  const leagueGroups = [
    { ...pick, fixtureId: "league-first" },
    { ...pick, fixtureId: "league-next", competition: { ...pick.competition, name: "Second synthetic league" } },
  ];

  return <PageMain><Container>
    <PerformanceSummary locale="en" kind="matches" counts={{ total: 5, won: 1, lost: 1, pending: 1, void: 1, cancelled: 1 }} />
    <section data-feed-match-results>
    <MatchCardList id="grouped-phone-card-examples">
      {phoneFacts.map(({ id, grouping, prediction }) => <li key={id}>
        <MatchCard fixture={{ ...local, ...(id === "long-pick" && { homeTeam: longHome, awayTeam: longAway }),
          fixtureId: `phone-${id}`, status: "scheduled", score: null, featuredPrediction: prediction }} analysisSlug="example-home-v-away"
          selectedFamily={prediction.family} feedGrouping={grouping} phoneFeed signedIn publishedMarket />
      </li>)}
      <li><MatchCard fixture={{ ...pick, fixtureId: "phone-copy-missing-competition", competition: unknown.competition, kickoffAt: null }}
        analysisSlug="example-home-v-away" feedGrouping="league" phoneFeed signedIn /></li>
      <li><MatchCard fixture={{ ...pick, fixtureId: "phone-copy-missing-away", awayTeam: unknown.awayTeam }}
        analysisSlug="example-home-v-away" phoneFeed signedIn /></li>
    </MatchCardList>
    <MatchCardList id="feed-card-examples">
      {cases.map(({ fixture, gated = false, signedIn = true, featured = false, family = "match-result", kickoffPassed = false }) => <li key={fixture.fixtureId}>
        <MatchCard fixture={fixture} analysisSlug="example-home-v-away" selectedFamily={family} phoneFeed
          gated={gated} signedIn={signedIn} publishedMarket={featured} kickoffPassed={kickoffPassed} />
      </li>)}
    </MatchCardList>
    </section>
    {[false, true].map(refined => <section key={Number(refined)} data-layout-example={refined ? "matches" : "archive"}
      data-phone-matches-cards={refined || undefined}>
      <MatchCardBoard locale="en">
        {kickoffGroups.map(({ key, kickoffAt: groupKickoff, fixtures }) => <MatchFeedGroup key={key} locale="en" group={{ kind: "kickoff",
          key, kickoffAt: groupKickoff, records: fixtures.map(({ fixture }) => fixture) }}>
          {fixtures.map(({ fixture, featured = false, gated = false, signedIn = true, kickoffPassed = false }) => <li key={fixture.fixtureId}>
            <MatchCard fixture={{ ...fixture, fixtureId: `layout-${refined ? "matches" : "archive"}-${fixture.fixtureId}` }}
              analysisSlug="example-home-v-away" phoneFeed feedGrouping="kickoff" publishedMarket={featured}
              gated={gated} signedIn={signedIn} kickoffPassed={kickoffPassed} />
          </li>)}
        </MatchFeedGroup>)}
        {leagueGroups.map(fixture => <MatchFeedGroup key={fixture.fixtureId} locale="en" group={{ kind: "league", key: fixture.fixtureId,
          competition: fixture.competition, league: fixture.competition.name ?? "", country: "", records: [fixture] }}>
          <li><MatchCard fixture={{ ...fixture, fixtureId: `layout-${refined ? "matches" : "archive"}-${fixture.fixtureId}` }}
            analysisSlug="example-home-v-away" phoneFeed feedGrouping="league" signedIn /></li>
        </MatchFeedGroup>)}
      </MatchCardBoard>
    </section>)}
    <BookmakerOddsPanel messages={createMessages("en")} search="" observation={{
      kind: "pre-match", fixtureId: "00000000-0000-4000-8000-000000000001", kickoffAt, checkedAt: kickoffAt - 60_000,
      version: "a".repeat(64), books: [{ bookmakerId: 1, name: "Synthetic bookmaker", markets: [
        { betId: 1, name: "Match Winner", selections: [{ label: "Away", line: null, price: "1.9" }] },
        { betId: 12, name: "Double Chance", selections: [{ label: "Draw/Away", line: null, price: "1.85" }] },
        { betId: 16, name: "Total - Home", selections: [{ label: "Over 3.5", line: null, price: "2.25" }] },
        { betId: 17, name: "Total - Away", selections: [{ label: "Under", line: "2.25", price: "2.1" },
          { label: "Over 1.5", line: null, price: "1.8" }] },
        { betId: 6, name: "Goals Over/Under First Half", selections: [{ label: "Under 1.5", line: null, price: "1.77" }] },
      ] }],
    }} />
    <MarketOddsPanel messages={createMessages("en")} kind="in-play" observation={{ prices: { state: "available", markets: [],
      total15Prices: [{ selection: "over", price: "1.65" }, { selection: "under", price: "2.25" }] } }} />
  </Container></PageMain>;
}
