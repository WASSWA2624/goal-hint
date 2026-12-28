"use client";

import { AvailabilityText, AvailabilityWarning, useAvailability } from "@/components/ui/bookmaker-availability";
import { feedAutomaticMarketGroups, feedPicksForMarketGroup } from "@/domain/feed-market-picks";
import { filtersPublishedFeedOutcomes, probabilityFraction } from "@/domain/feed-query";

import { earliestSlipKickoff } from "@/domain/slip-kickoff-order";
import { useLiveRefresh } from "@/components/match/use-live-refresh";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import styled from "styled-components";
import { MatchCard } from "@/components/match/match-card";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { MatchCardBoard, MatchFeedGroup } from "@/components/match/match-card-list";
import { FeedFilters } from "@/components/match/feed-filters";
import { FeedPagination } from "@/components/match/feed-pagination";
import { useFeedPagination } from "@/components/match/use-feed-pagination";
import { useLiveFeedSearch } from "@/components/match/use-live-feed-search";
import { usePublishedFeedMarkets } from "@/components/match/use-published-feed-markets";
import { MobileMatchCompetition, MobileMatchPrediction, MobileMatchup } from "@/components/match/mobile-match-card";
import { MatchCopyButton, TeamNameCopyButton } from "@/components/match/team-name-copy-button";
import { TeamLogo } from "@/components/match/team-logo";
import { Button } from "@/components/ui/controls";
import { CloseIcon, PencilIcon, PlusIcon } from "@/components/ui/icons";
import { CatalogueMarketPicker } from "@/components/ui/catalogue-market-picker";
import { SlipCardSummary } from "@/components/slips/slip-card";
import { utcInstantFromEpochMilliseconds, type ReportingDate } from "@/domain/calendar";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { groupFeedMatches } from "@/domain/feed-grouping";
import { defaultFeedGrouping } from "@/domain/feed-grouping-preference";
import { feedQueryHref, getFeedToday, parseFeedPageGrouping, parseFeedQuery, serializeFeedQuery, type FeedQuery } from "@/domain/feed-query";
import { displayMarketOddsPrice } from "@/domain/in-play-odds";
import { percent } from "@/components/match/details/labels";
import type { MatchFeedRecord, MatchFeedResponse } from "@/domain/match-feed";
import { tipsterDraftSchema } from "@/domain/tipster-slips";
import { tipsterCatalogueByPick, tipsterMarketCatalogue } from "@/domain/tipster-market-catalogue";
import type { FeedMarketPick } from "@/domain/feed-market-picks";
import type { SlipMarketFamily } from "@/domain/slip-markets";
import { useTipsterDraft, type BuilderPick as Pick } from "./tipster-builder-actions";
import type { SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import { CriteriaPanel, Note } from "./slip-styles";
import { createMessages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { TipsterSlipSelectionRow } from "./tipster-slip-selection-row";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import { FeedStateProvider } from "@/state/provider";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import { tipsterMarketLabels, tipsterSelectionPick } from "./tipster-slip-selection-format";

type MarketFamily = SlipMarketFamily;
type MarketOption = { marketFamily: MarketFamily; outcome: string; odds: string | null; line: number | null; probability?: number | null; confidence?: number | null };
type FixtureOptions = { id: string; prices: MarketOption[] };
type ManualFixtureBase = {
  fixtureId: string; kickoffAt: number | null; homeTeam: { name: string | null }; awayTeam: { name: string | null };
  competition: { name: string | null; country?: string | null }; forecast: MatchFeedRecord["forecast"]; cycleId: string | null;
};
type ManualFixture = ManualFixtureBase & { manualPrices: MarketOption[] };
type InitialFeed = { data: MatchFeedResponse | null; error: null };
const catalogueIds = new Set(tipsterMarketCatalogue.map(entry => entry.id));
const friendlyError = (issue: unknown, fallback: string) => issue instanceof TypeError ? fallback : issue instanceof Error ? issue.message : fallback;

const BuilderGrid = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const ManualWorkspace = styled.div`
  display: grid; gap: var(--gh-spacing-3); min-inline-size: 0;
  ${media.belowDesktop} {
    > [data-manual-current-slip] { order: -1; }
  }
  ${media.desktop} {
    grid-template-columns: minmax(0, 1.9fr) minmax(var(--gh-size-80), 1fr); align-items: stretch;
    gap: 0;
    block-size: calc(100dvh - var(--app-header-height, var(--gh-size-12)) - var(--gh-size-24));
    > [data-manual-fixture-browser] {
      min-block-size: 0; overflow: hidden;
      padding-inline-end: var(--gh-spacing-4);
      border-inline-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
    }
    > [data-manual-current-slip] {
      min-block-size: 0; overflow: hidden; padding-inline-start: var(--gh-spacing-4);
      background: ${({ theme }) => theme.color.surfaceMuted};
    }
  }
`;
const FixtureResults = styled.div`display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;`;
const PickActions = styled.div.attrs<{ "data-manual-pick-actions"?: string }>({ "data-manual-pick-actions": "" })`
  display: flex; flex-wrap: nowrap; justify-content: flex-end; align-items: center;
  gap: var(--gh-spacing-0_5); position: relative; z-index: var(--gh-layer-raised);
`;
const PickActionButton = styled(Button)`
  inline-size: var(--form-control-height); min-inline-size: var(--form-control-height);
  block-size: var(--form-control-height); padding: var(--gh-spacing-1);
  svg { inline-size: var(--gh-size-4); block-size: var(--gh-size-4); }
`;
function ManualPickActions({ homeTeam, awayTeam, onChange, onRemove }: {
  homeTeam: string; awayTeam: string; onChange: () => void; onRemove: () => void;
}) {
  return <PickActions>
    <PickActionButton type="button" variant="secondary" title="Edit selection"
      aria-label={`Change selection for ${homeTeam} versus ${awayTeam}`} onClick={onChange}><PencilIcon /></PickActionButton>
    <PickActionButton type="button" variant="quiet" title="Remove selection"
      aria-label={`Remove ${homeTeam} versus ${awayTeam} from slip`} onClick={onRemove}><CloseIcon /></PickActionButton>
  </PickActions>;
}
const ManualFeedTools = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const ManualFeedList = styled(FixtureResults)`
  > [data-match-card-board] > li[data-manual-builder-card] [data-mobile-meta] { padding-block: var(--gh-spacing-0_5); }
  [data-match-status-action] > button { min-block-size: var(--form-control-height); padding-inline: var(--gh-spacing-1_5); }
`;

const ManualBrowser = styled.div`
  min-inline-size: 0; min-block-size: 0;
  [data-manual-pick-actions] button { padding: var(--gh-spacing-0_75); }
  ${media.desktop} {
    container: manual-browser / inline-size;
    block-size: 100%; overflow: hidden; display: grid; grid-template-rows: minmax(0, 1fr);
    && > [data-manual-browser-panel] {
      display: grid; grid-template-rows: auto minmax(0, 1fr); gap: var(--gh-spacing-2_5);
      min-block-size: 0; block-size: 100%; overflow: hidden; padding: 0; border: 0; background: transparent;
    }
    && [data-manual-feed-area] { display: grid; grid-template-rows: minmax(0, 1fr); min-block-size: 0; overflow: hidden; }
    && [data-manual-feed-pages] {
      min-block-size: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior-y: contain; scrollbar-gutter: stable;
    }
    && [data-manual-pick-actions] { gap: var(--gh-spacing-0_5); }
    && [data-manual-pick-actions] button,
    && [data-manual-builder-card] [data-row-status] > button[data-manual-add] {
      inline-size: var(--gh-size-7); min-inline-size: var(--gh-size-7); block-size: var(--gh-size-7); min-block-size: var(--gh-size-7);
      padding: var(--gh-spacing-0_5); justify-content: center;
      svg { inline-size: var(--gh-size-3_5); block-size: var(--gh-size-3_5); }
    }
    && [data-manual-builder-card] > [data-desktop-row] {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas: "country league action" "teams teams teams";
      gap: var(--gh-spacing-0_75) var(--gh-spacing-2);
      padding: var(--gh-spacing-1_5) var(--gh-spacing-2_5); white-space: normal;
      background: ${({ theme }) => theme.color.surface};
      [data-row-country], [data-row-league] {
        min-inline-size: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
      }
      [data-row-country] { grid-area: country; padding: 0; }
      [data-row-league] { grid-area: league; padding: 0; }
      [data-row-status] { grid-area: action; padding: 0; justify-content: end; }
      [data-row-status] > button[data-manual-add] {
        > span { display: none; }
      }
      [data-row-teams] {
        grid-area: teams; --review-centre-width: var(--gh-size-10);
        font-size: var(--gh-font-reading); font-weight: var(--gh-weight-semibold);
      }
      [data-row-teams] [data-team-logo] { --gh-logo-size: var(--gh-size-4); }
      [data-home], [data-away] { min-inline-size: 0; }
    }
    && [data-feed-group-header] {
      padding-inline: var(--gh-spacing-3);
      background: ${({ theme }) => theme.color.brandSoft};
      border-radius: ${({ theme }) => theme.radius.control} ${({ theme }) => theme.radius.control} 0 0;
    }
    && [data-match-list] { border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; border-block-start: 0; }
    @container manual-browser (min-width: ${({ theme }) => theme.viewport[40]}) {
      && [data-manual-builder-card] > [data-desktop-row] {
        grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.1fr) minmax(0, 3.8fr) max-content;
        grid-template-areas: "country league teams action";
        column-gap: var(--gh-spacing-2); padding-block: var(--gh-spacing-1_5);
        [data-row-teams] { grid-area: teams; justify-content: center; }
        [data-row-status] { justify-content: end; }
      }
    }
  }
`;

const ManualSlip = styled.div`
  min-inline-size: 0; min-block-size: 0; container: manual-slip / inline-size;
  ${media.belowDesktop} {
    padding: var(--gh-spacing-3);
    border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
    background: ${({ theme }) => theme.color.surfaceMuted};
  }
  &&&[data-manual-draft-state="saved"] [data-slip-status] {
    background: ${({ theme }) => theme.color.outcome.correct.background}; color: ${({ theme }) => theme.color.outcome.correct.text};
  }
  &&&[data-manual-draft-state="unsaved"] [data-slip-status] {
    background: ${({ theme }) => theme.color.outcome.pending.background}; color: ${({ theme }) => theme.color.outcome.pending.text};
  }
  ${media.desktop} {
    display: grid; grid-template-rows: minmax(0, 1fr); overflow: hidden;
    && [data-compact-slip] {
      display: grid; grid-template-rows: auto minmax(0, 1fr); min-block-size: 0; block-size: 100%;
      border: 0; border-radius: ${({ theme }) => theme.radius.none}; outline: 0; background: transparent;
    }
    && [data-compact-slip] > details {
      display: grid; grid-template-rows: auto minmax(0, 1fr); min-block-size: 0; block-size: 100%;
    }
    &&&& [data-slip-summary] {
      grid-template-columns: minmax(0, 1fr) auto auto;
      grid-template-areas: "odds count status";
      column-gap: var(--gh-spacing-2); row-gap: 0; padding: var(--gh-spacing-1_5) 0;
      border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
      background: transparent; cursor: default;
      [data-summary-identity] { display: none; }
      [data-summary-odds] { max-inline-size: none; }
      [data-summary-count], [data-summary-status] { justify-self: end; white-space: nowrap; }
      [data-summary-count] { padding-inline-start: var(--gh-spacing-2); border-inline-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
      [data-summary-status] { padding-inline-start: var(--gh-spacing-2); border-inline-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
    }
    && [data-slip-content] {
      display: grid; grid-template-rows: minmax(0, 1fr) auto; min-block-size: 0; overflow: hidden;
      background: transparent;
    }
    && [data-manual-slip-scroll] {
      min-block-size: 0; overflow-y: auto; overscroll-behavior-y: contain; scrollbar-gutter: stable;
    }
    && [data-summary-status] { white-space: nowrap; }
    && [data-manual-kickoff-group] { min-inline-size: 0; }
    && [data-manual-kickoff-heading] {
      position: sticky; inset-block-start: 0; z-index: var(--gh-layer-raised);
      display: flex; align-items: center; min-block-size: var(--gh-size-7); margin: 0;
      padding: var(--gh-spacing-0_5) var(--gh-spacing-2);
      background: ${({ theme }) => theme.color.brandSoft}; color: ${({ theme }) => theme.color.text};
      font-size: var(--gh-font-secondary); font-weight: var(--gh-weight-semibold); font-variant-numeric: tabular-nums;
    }
    && [data-manual-kickoff-matches] { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
    && [data-manual-slip-selection] + [data-manual-slip-selection] { border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
    && [data-manual-slip-scroll] > [data-slip-selections] { gap: var(--gh-spacing-1_5); padding-block-end: var(--gh-spacing-1); }
    && [data-manual-pick-actions] {
      grid-area: actions; flex-direction: row; align-self: start; justify-self: end; gap: var(--gh-spacing-0_5);
    }
    && [data-manual-pick-actions] button {
      inline-size: var(--gh-size-7); min-inline-size: var(--gh-size-7); block-size: var(--gh-size-7); min-block-size: var(--gh-size-7);
      padding: var(--gh-spacing-0_5); justify-content: center;
      svg { inline-size: var(--gh-size-3_5); block-size: var(--gh-size-3_5); }
    }
    && [data-manual-slip-selection] {
      display: grid; grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: "competition actions" "teams teams" "prediction prediction";
      align-items: start; gap: var(--gh-spacing-0_5) var(--gh-spacing-2); min-inline-size: 0;
      padding: var(--gh-spacing-1_5) var(--gh-spacing-1_5);
      [data-mobile-competition] {
        grid-area: competition; display: flex; align-items: center; flex-wrap: nowrap;
        gap: var(--gh-spacing-1); min-inline-size: 0; overflow: hidden; white-space: nowrap;
        color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-caption);
      }
      [data-mobile-country], [data-mobile-league] { display: flex; align-items: center; gap: var(--gh-spacing-0_75); min-inline-size: 0; }
      [data-country-flag] { --gh-flag-width: var(--gh-size-4); --gh-flag-height: var(--gh-size-3); }
      [data-competition-logo] { --gh-league-mark-size: var(--gh-size-4); }
      [data-country-name], [data-league-name] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      [data-country-name] { flex: 0 1 auto; }
      [data-league-name] { flex: 0 1 auto; }
      [data-mobile-league] { flex: 1 1 auto; }
      [data-team-name] { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      [data-team-side] { display: flex; align-items: center; justify-content: flex-start; gap: var(--gh-spacing-1); min-inline-size: 0; text-align: start; }
      [data-team-logo] { --gh-logo-size: var(--gh-size-4_5); --gh-logo-font: var(--gh-size-2); }
      [data-team-copy] { inline-size: var(--gh-size-4); min-block-size: var(--gh-size-4); block-size: var(--gh-size-4); }
      [data-mobile-teams] {
        grid-area: teams; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-areas: "home" "away";
        row-gap: var(--gh-spacing-0_5); min-inline-size: 0; margin: 0;
      }
      [data-team-side="home"] { grid-area: home; }
      [data-team-side="away"] { grid-area: away; }
      [data-mobile-score] { display: none; }
      [data-mobile-prediction-row] {
        grid-area: prediction; display: flex; align-items: baseline; flex-wrap: nowrap; gap: var(--gh-spacing-0_5);
        min-inline-size: 0; overflow: hidden; padding: 0; font-size: var(--gh-font-secondary); white-space: nowrap;
      }
      [data-ledger-field="market"] { flex: 0 1 auto; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; color: ${({ theme }) => theme.color.mutedText}; }
      [data-ledger-field="prediction"] { flex: 0 1 auto; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
      [data-ledger-field="prediction"]::before, [data-leg-odds]::before { content: "·"; margin-inline-end: var(--gh-spacing-0_5); color: ${({ theme }) => theme.color.mutedText}; }
      [data-leg-odds] { flex: none; margin-inline-start: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
    }
    && [data-slip-content] > section, && [data-slip-content] > div:not([data-slip-selections]) {
      border: 0; border-radius: ${({ theme }) => theme.radius.none}; background: transparent;
      padding: var(--gh-spacing-1_5) 0;
    }
    && [data-slip-content] > [data-tipster-footer] { padding: var(--gh-spacing-1_5) 0 0; }
    && [data-tipster-footer] { display: grid; gap: var(--gh-spacing-1); }
    && [data-tipster-account-summary] { gap: var(--gh-spacing-1); font-size: var(--gh-font-secondary); }
    && [data-tipster-footer-controls] {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-areas: "price codes" "save publish"; align-items: end; gap: var(--gh-spacing-1); min-inline-size: 0;
      > [data-control-field] { grid-area: price; min-inline-size: 0; }
      > button { inline-size: 100%; min-inline-size: 0; justify-content: center; padding-inline: var(--gh-spacing-1); }
      > button:nth-of-type(1) { grid-area: codes; }
      > button:nth-of-type(2) { grid-area: save; }
      > button:nth-of-type(3) { grid-area: publish; }
    }
  }
`;

function manualSlipSelection(pick: Pick, fixture?: MatchFeedRecord): TipsterSlipSelectionView {
  return {
    fixtureId: pick.fixtureId, kickoffAt: pick.kickoffAt, homeTeam: pick.homeTeam, awayTeam: pick.awayTeam,
    competition: pick.competition, marketFamily: pick.marketFamily, outcome: pick.outcome, line: pick.line,
    oddsDecimal: pick.oddsDecimal, probability: pick.probability === undefined && fixture ? forecastProbability(fixture, pick.marketFamily, pick.outcome) : pick.probability ?? null,
    homeTeamLogoUrl: fixture?.homeTeam.logoUrl ?? null, awayTeamLogoUrl: fixture?.awayTeam.logoUrl ?? null,
    competitionLogoUrl: fixture?.competition.logoUrl ?? null, competitionCountry: fixture?.competition.country ?? null,
    competitionCountryFlagUrl: fixture?.competition.countryFlagUrl ?? null, fixtureStatus: fixture?.status ?? "unknown",
    score: fixture?.score ? { home: fixture.score.home, away: fixture.score.away } : null, selectionResult: "pending",
  };
}

function forecastProbability(fixture: { forecast: MatchFeedRecord["forecast"] }, family: MarketFamily, outcome: string): number | null {
  const forecast = fixture.forecast;
  if (!forecast || "gated" in forecast) return null;
  const market = forecast.markets.find(item => item.market.family === family)?.market;
  return market ? (market.probabilities as Readonly<Record<string, number>>)[outcome] ?? null : null;
}

type ManualKickoffGroup = { kickoff: number | null; picks: Pick[] };

function groupManualPicksByKickoff(picks: readonly Pick[]): ManualKickoffGroup[] {
  const groups = new Map<number | null, Pick[]>();
  for (const pick of picks) {
    const parsed = Date.parse(pick.kickoffAt), kickoff = Number.isFinite(parsed) ? parsed : null;
    const group = groups.get(kickoff);
    if (group) group.push(pick);
    else groups.set(kickoff, [pick]);
  }
  return [...groups].sort(([left], [right]) => left === null ? right === null ? 0 : 1 : right === null ? -1 : left - right)
    .map(([kickoff, groupedPicks]) => ({ kickoff, picks: groupedPicks }));
}

function ManualSlipSelection({ selection, locale, showProbability, action }: {
  selection: TipsterSlipSelectionView; locale: string; showProbability: boolean; action: ReactNode;
}) {
  const messages = useMemo(() => createMessages(locale), [locale]);
  const home = selection.homeTeam ?? "Home team", away = selection.awayTeam ?? "Away team";
  const market = tipsterMarketLabels[selection.marketFamily as keyof typeof tipsterMarketLabels] ?? "Market";
  const pick = tipsterSelectionPick(selection);
  const odds = selection.oddsDecimal ? displayMarketOddsPrice(selection.oddsDecimal) : "–";
  const probability = showProbability && selection.probability !== null && selection.probability !== undefined
    ? percent(messages, selection.probability) : "–";
  const detailsLabel = `${market} · ${pick} · ${messages.text("details.odds")} ${odds} (${messages.text("details.probability")} ${probability})`;
  return <li data-slip-selection={selection.fixtureId} data-compact-selection={selection.fixtureId} data-manual-slip-selection>
    <MobileMatchCompetition league={selection.competition ?? "Competition"} country={selection.competitionCountry} logo={selection.competitionLogoUrl}
      flag={selection.competitionCountryFlagUrl} copyAction={<MatchCopyButton home={home} away={away} country={selection.competitionCountry}
        league={selection.competition} messages={messages} />} />
    <MobileMatchup heading={`${home} versus ${away}`}
      home={<span data-team-side="home"><TeamLogo name={home} url={selection.homeTeamLogoUrl ?? undefined} eager={false} size={18} />
        <span data-team-name title={home}>{home}</span><TeamNameCopyButton name={home} messages={messages} embedded /></span>}
      away={<span data-team-side="away"><TeamLogo name={away} url={selection.awayTeamLogoUrl ?? undefined} eager={false} size={18} />
        <span data-team-name title={away}>{away}</span><TeamNameCopyButton name={away} messages={messages} embedded /></span>} />
    {action}
    <MobileMatchPrediction market={market} pick={pick} title={detailsLabel} description={detailsLabel}
      odds={<span data-leg-odds aria-label={`${messages.text("details.odds")} ${odds}; ${messages.text("details.probability")} ${probability}`}>
        {odds} ({probability})</span>} />
  </li>;
}

const ignorePaginationStatus = () => {};

function ManualFeedResults({ data, query, today, locale, picks, onOpen, onRemove, onRecords, onReset, pending }: {
  data: MatchFeedResponse; query: FeedQuery; today: ReportingDate; locale: string; picks: readonly Pick[]; pending: boolean;
  onOpen: (fixture: MatchFeedRecord, query: FeedQuery) => void; onRemove: (fixtureId: string) => void; onRecords: (records: readonly MatchFeedRecord[]) => void;
  onReset: () => void;
}) {
  const desktop = useDesktopLayout();
  const { view, phase, error, root, retry, showMore, appendError, appendRetryable, appendRetryAfter } =
    useFeedPagination({ data, query, today, enabled: !pending, onStatus: ignorePaginationStatus, embedded: true });
  const grouping = query.grouping ?? defaultFeedGrouping;
  const groups = useMemo(() => groupFeedMatches(view.records, { ...grouping, locale, markets: query.markets }),
    [grouping, locale, query.markets, view.records]);
  useEffect(() => { onRecords(view.records); }, [onRecords, view.records]);
  const messages = useMemo(() => createMessages(locale), [locale]);
  const foreground = phase === "refresh" || phase === "restore";
  return <ManualFeedList ref={root} tabIndex={desktop ? 0 : -1} role="region" aria-label={messages.text("feed.matchList")}
    aria-busy={pending || foreground || undefined} data-manual-feed-pages data-first-page={view.firstPage} data-last-page={view.lastPage}>
    {groups.length > 0 && <MatchCardBoard locale={locale} rowNumberMaximum={(view.firstPage - 1) * data.pageSize + view.records.length}>
      {groups.map(group => <MatchFeedGroup key={group.key} group={group} locale={locale}>
        {group.records.map(fixture => {
          const selected = picks.find(pick => pick.fixtureId === fixture.fixtureId);
          const action: ReactNode = selected ? <ManualPickActions homeTeam={fixture.homeTeam.name ?? "Home team"} awayTeam={fixture.awayTeam.name ?? "Away team"}
            onChange={() => onOpen(fixture, query)} onRemove={() => onRemove(fixture.fixtureId)} /> : <Button type="button" variant="secondary" data-manual-add title="Add to slip"
            aria-label={`Add ${fixture.homeTeam.name} versus ${fixture.awayTeam.name} to slip`}
            onClick={event => { event.preventDefault(); event.stopPropagation(); onOpen(fixture, query); }}><PlusIcon aria-hidden="true" /><span>Add to slip</span></Button>;
          return <li key={fixture.fixtureId} data-manual-builder-card><MatchCard fixture={fixture}
            analysisSlug={canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name)} locale={locale} phoneFeed feedGrouping={grouping.groupBy}
            publishedMarket signedIn={data.access.signedIn} showCopyActions={false} statusAction={action} hideSuggestedPrediction /></li>;
        })}
      </MatchFeedGroup>)}
    </MatchCardBoard>}
    {view.records.length === 0 && !pending && <p role="status">No eligible upcoming fixtures match these filters.{" "}
      <Button type="button" variant="quiet" onClick={onReset}>Reset filters</Button></p>}
    <FeedPagination firstPage={view.firstPage} shown={view.records.length} locale={locale} data={view.data}
      busy={pending || foreground || phase === "append"} loadingMore={phase === "append"} appendError={appendError}
      appendRetryable={appendRetryable} appendRetryAfter={appendRetryAfter} onShowMore={showMore} error={error} onRetry={retry} />
  </ManualFeedList>;
}

function ManualFixtureBrowser({ providerOdds, initialQuery, initialFeed, today: initialToday, locale, picks, onOpen, onRemove, onRecords, onAccess }: {
  providerOdds: boolean; initialQuery: FeedQuery; initialFeed: InitialFeed; today: ReportingDate; locale: string; picks: readonly Pick[];
  onOpen: (fixture: MatchFeedRecord, query: FeedQuery) => void; onRemove: (fixtureId: string) => void;
  onRecords: (records: readonly MatchFeedRecord[]) => void;
  onAccess: (full: boolean) => void;
}) {
  const router = useRouter();
  const [today, setToday] = useState(initialToday);
  const { accepted, pending, error: searchError, text, search, applyQuery, retrySearch, edit } = useLiveFeedSearch({ query: initialQuery, today,
    data: initialFeed.data, access: initialFeed.data?.access ?? { tier: "free", signedIn: false }, suspended: false,
    navigate: () => router.refresh(), refresh: () => router.refresh(), embedded: true });
  const data = accepted?.data ?? initialFeed.data;
  const query = accepted?.query ?? initialQuery;
  const zone = query.zone ?? query.time?.zone ?? null;
  const rolloverQuery = useRef<FeedQuery | null>(null);
  useLiveRefresh({
    today, enabled: true, interval: Infinity, zone,
    refresh: async () => {},
    rollover: nextDay => { rolloverQuery.current = query; setToday(nextDay); },
  });
  useEffect(() => {
    if (!rolloverQuery.current) return;
    const next = rolloverQuery.current;
    rolloverQuery.current = null;
    applyQuery(next);
  }, [applyQuery, today]);
  const messages = useMemo(() => createMessages(locale), [locale]);
  const premiumOnly = data?.access.tier !== "full";
  const marketCatalog = usePublishedFeedMarkets(premiumOnly);
  useEffect(() => { onAccess(data?.access.tier === "full"); }, [data?.access.tier, onAccess]);
  useEffect(() => {
    if (initialFeed.data) return;
    try {
      const saved = (window.history.state?.goalHintManualFeed ?? JSON.parse(sessionStorage.getItem("goal-hint:manual-feed") ?? "null")) as { version?: number; parameters?: string; groupBy?: string; groupSort?: string } | undefined;
      if (saved?.version === 2 && saved.parameters) {
        const parameters = new URLSearchParams(saved.parameters);
        const grouping = new URLSearchParams();
        if (saved.groupBy) grouping.set("groupBy", saved.groupBy);
        if (saved.groupSort) grouping.set("groupSort", saved.groupSort);
        const restored = parseFeedQuery(parameters, { today: getFeedToday(initialQuery, Date.now()), locale, providerOdds });
        if (restored.futureOnly && restored.status === "scheduled" && restored.picks === "all") {
          const preference = parseFeedPageGrouping(grouping);
          applyQuery({ ...restored, ...(preference ? { grouping: preference } : {}) });
          return;
        }
      }
    } catch { /* Invalid or unavailable history state falls back to the default feed. */ }
    applyQuery(initialQuery);
  }, [applyQuery, initialFeed.data, initialQuery, locale, providerOdds]);
  useEffect(() => {
    if (!accepted) return;
    try {
      const { grouping } = accepted.query;
      const saved = {
        version: 2,
        parameters: serializeFeedQuery(accepted.query, today).toString(),
        ...(grouping ? { groupBy: grouping.groupBy, groupSort: grouping.sortBy } : {}),
      };
      sessionStorage.setItem("goal-hint:manual-feed", JSON.stringify(saved));
      window.history.replaceState({ ...window.history.state, goalHintManualFeed: saved }, "");
    } catch { /* History state is optional. */ }
  }, [accepted, today]);
  const apply = useCallback((next: FeedQuery) => applyQuery({ ...next, page: 1, status: "scheduled", picks: "all", futureOnly: true, result: undefined,
    includeScheduled: undefined, pricedFixturesOnly: undefined, matchWindow: undefined }), [applyQuery]);
  const applyLeagues = useCallback((leagues: string[]) => apply({ ...query, search: text, leagues, page: 1 }), [apply, query, text]);
  const applyDate = useCallback((next: FeedQuery) => apply({ ...next, search: text }), [apply, text]);
  const reset = useCallback(() => apply(initialQuery), [apply, initialQuery]);
  const onSearchChange = useCallback((value: string, composing: boolean) => composing ? edit(value) : search(value), [edit, search]);
  const onSearchSubmit = useCallback((value: string) => search(value, true), [search]);
  const searchFailure = searchError ? messages.text(searchError === "rate-limited" ? "feed.rateLimited" : "feed.unavailable") : null;
  const initialFailure = !data && !pending && (initialFeed.error !== null || searchError !== null);
  return <>
    <ManualFeedTools><FeedFilters query={query} today={today} dateQuery={query} dateToday={today} scope={feedQueryHref(query, today)} performance={null}
      leagues={data?.leagues ?? []} onApply={apply} onApplyDate={applyDate} onApplyLeagues={applyLeagues} searchText={text}
      onSearchChange={onSearchChange} onSearchSubmit={onSearchSubmit} manualDefaults={initialQuery} premiumOnly={premiumOnly} providerOdds={providerOdds}
      publishedMarkets={marketCatalog.publishedMarkets} marketsUnavailable={marketCatalog.marketsUnavailable}
      onMarketsOpen={marketCatalog.onMarketsOpen} onMarketsClose={marketCatalog.onMarketsClose} />
      {searchFailure && data && <p role="alert">{searchFailure} <Button type="button" variant="quiet" onClick={retrySearch}>Retry</Button></p>}
    </ManualFeedTools>
    <div data-manual-feed-area>
      {!data && !initialFailure && <div aria-busy="true"><AppLoading /><p role="status">Loading upcoming fixtures…</p></div>}
      {initialFailure && <p role="alert">Couldn&apos;t load upcoming matches. <Button type="button" variant="quiet" onClick={retrySearch}>Retry</Button></p>}
      {data && <ManualFeedResults data={data} query={query} today={today} locale={locale} picks={picks} pending={pending}
        onOpen={onOpen} onRemove={onRemove} onRecords={onRecords} onReset={reset} />}
    </div>
  </>;
}

export function TipsterManualBuilder({ draftId: initialDraftId, privateSlipId: initialPrivateSlipId, locale = "en", today, initialQuery, initialFeed, providerOdds = false }: {
  draftId?: string; privateSlipId?: string; providerOdds?: boolean; locale?: string; today: ReportingDate; initialQuery: FeedQuery; initialFeed: InitialFeed;
}) {
  const { account, picks, setPicks, price, setPrice, draftId, setDraftId, draftDirty, setDraftDirty, draftUpdatedAt, setDraftUpdatedAt, draftCode,
    setDraftCode, bookmakerCodes, setBookmakerCodes, codesDirty, setCodesDirty, partialExclusions, setError, setNotice, busy, totalOddsLabel,
    feedback, actions } = useTipsterDraft(locale, [], initialDraftId);
  const desktop = useDesktopLayout();
  const [fixtureCache, setFixtureCache] = useState<Record<string, MatchFeedRecord>>({});
  const [fullAccess, setFullAccess] = useState(false);
  const [sessionKey, setSessionKey] = useState<string | null>(null);
  const [editor, setEditor] = useState<ManualFixture | null>(null), [editorChoice, setEditorChoice] = useState<FeedMarketPick | null>(null);
  const [pickerQuery, setPickerQuery] = useState(initialQuery);
  const availability = useAvailability(editor && fullAccess ? [editor] : []);
  const marketRequestId = useRef(0);
  const marketRequest = useRef<AbortController | null>(null);
  const [loadingMarkets, setLoadingMarkets] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const marketDialogId = useId();
  const messages = useMemo(() => createMessages(locale), [locale]);
  const manualGroups = useMemo(() => groupManualPicksByKickoff(picks), [picks]);
  const manualTotalOdds = useMemo(() => /^\d+(?:\.\d+)?$/u.test(totalOddsLabel) ? Number(totalOddsLabel).toFixed(2) : totalOddsLabel, [totalOddsLabel]);
  const closeMarketPicker = useCallback(() => {
    marketRequestId.current++;
    marketRequest.current?.abort();
    setEditor(null); setEditorChoice(null); setLoadingMarkets(false); setMarketError(null);
  }, []);
  const openMarketPicker = useCallback(async (fixture: ManualFixtureBase, query?: FeedQuery) => {
    if (query) setPickerQuery(query);
    const requestId = ++marketRequestId.current;
    marketRequest.current?.abort();
    const controller = new AbortController(); marketRequest.current = controller;
    const current = picks.find(pick => pick.fixtureId === fixture.fixtureId);
    const currentId = current ? tipsterMarketCatalogue.find(entry => entry.marketFamily === current.marketFamily && entry.outcome === current.outcome)?.id ?? null : null;
    setLoadingMarkets(true); setMarketError(null); setEditor({ ...fixture, manualPrices: [] }); setEditorChoice(currentId); setError(null); setNotice(null);
    try {
      const params = new URLSearchParams({ id: fixture.fixtureId });
      if (fixture.forecast && !("gated" in fixture.forecast) && fixture.cycleId) {
        params.set("revision", fixture.forecast.revisionId); params.set("cycle", fixture.cycleId);
      }
      const response = await fetch(`/api/tipster-slips/fixtures?${params}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Market data is temporarily unavailable.");
      const result = await response.json() as { fixtures: FixtureOptions[] };
      const optionSet = result.fixtures.find(item => item.id === fixture.fixtureId);
      if (!optionSet) throw new Error("This fixture no longer has eligible Tipster markets.");
      if (requestId !== marketRequestId.current) return;
      const manualPrices = optionSet.prices;
      setEditor({ ...fixture, manualPrices });
    } catch (issue) {
      if (requestId === marketRequestId.current && !controller.signal.aborted) {
        console.error("Manual market values failed", issue);
        setMarketError("Market values are temporarily unavailable. Please retry.");
      }
    } finally {
      if (requestId === marketRequestId.current) setLoadingMarkets(false);
    }
  }, [picks, setError, setNotice]);
  useEffect(() => () => marketRequest.current?.abort(), []);

  useEffect(() => {
    if (!initialDraftId && !initialPrivateSlipId) return;
    let active = true;
    const endpoint = initialPrivateSlipId ? `/api/account/private-slips?id=${encodeURIComponent(initialPrivateSlipId)}`
      : `/api/account/tipster?scope=draft&id=${encodeURIComponent(initialDraftId!)}`;
    fetch(endpoint, { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("This draft is unavailable.");
      return response.json() as Promise<{ id: string; code?: string | null; priceUgx?: number; updatedAt: string; selections: Pick[]; codes?: SlipBookmakerCodeView[] }>;
    }).then(value => { if (active) { const savedAt = Date.parse(value.updatedAt);
      setDraftId(value.id); setDraftCode(value.code ?? null); setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      setPrice(value.priceUgx ?? 0); setPicks(value.selections); setBookmakerCodes(value.codes ?? []); setDraftDirty(false); } })
      .catch(issue => { if (active) setError(friendlyError(issue, "Unable to open this draft.")); });
    return () => { active = false; };
  }, [initialDraftId, initialPrivateSlipId, setBookmakerCodes, setDraftCode, setDraftDirty, setDraftId, setDraftUpdatedAt, setError, setPicks, setPrice]);

  const profileId = account.profile?.id ?? "private";
  // Keep the editable slip through mode switches and match-detail navigation in this tab.
  useEffect(() => {
    if (initialDraftId || initialPrivateSlipId) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const key = `goal-hint:manual-slip:${profileId}`;
      try {
        const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as {
          picks?: Pick[]; price?: number; draftId?: string | null; draftCode?: string | null; draftDirty?: boolean; updatedAt?: number | null; codes?: SlipBookmakerCodeView[];
        } | null;
        if (stored && Array.isArray(stored.picks) && tipsterDraftSchema.safeParse({ priceUgx: stored.price, selections: stored.picks }).success &&
          stored.picks.every(pick => typeof pick.kickoffAt === "string" && typeof pick.homeTeam === "string" &&
            typeof pick.awayTeam === "string" && typeof pick.competition === "string" &&
            (pick.oddsDecimal === null || typeof pick.oddsDecimal === "string"))) {
          setPicks(stored.picks); setPrice(stored.price!); setDraftId(stored.draftId ?? null);
          setDraftCode(stored.draftCode ?? null); setDraftUpdatedAt(stored.updatedAt ?? null);
          setDraftDirty(stored.draftDirty ?? (!!stored.draftId && !!stored.codes));
          if (stored.codes) { setBookmakerCodes(stored.codes); setCodesDirty(true); }
          else if (stored.draftId) {
            fetch(`/api/account/tipster?scope=draft&id=${encodeURIComponent(stored.draftId)}`, { cache: "no-store" })
              .then(async response => response.ok ? await response.json() as { codes?: SlipBookmakerCodeView[] } : null)
              .then(value => { if (active && value) setBookmakerCodes(value.codes ?? []); })
              .catch(() => { /* A draft remains editable when its codes cannot be loaded. */ });
          }
        }
      } catch { /* Session storage may be unavailable. */ }
      setSessionKey(key);
    });
    return () => { active = false; };
  }, [profileId, initialDraftId, initialPrivateSlipId, setBookmakerCodes, setCodesDirty, setDraftCode, setDraftDirty, setDraftId, setDraftUpdatedAt, setPicks, setPrice]);

  useEffect(() => {
    if (!sessionKey) return;
    try {
      if (!picks.length) sessionStorage.removeItem(sessionKey);
      else sessionStorage.setItem(sessionKey, JSON.stringify({ picks, price, draftId, draftCode, draftDirty, updatedAt: draftUpdatedAt, codes: codesDirty ? bookmakerCodes : undefined }));
    } catch { /* Session storage may be unavailable. */ }
  }, [sessionKey, picks, price, draftId, draftCode, draftDirty, draftUpdatedAt, codesDirty, bookmakerCodes]);

  const onFixtureRecords = useCallback((records: readonly MatchFeedRecord[]) => {
    setFixtureCache(current => Object.assign({}, current, Object.fromEntries(records.map(record => [record.fixtureId, record]))));
  }, []);

  const fixturesById = useMemo(() => new Map(Object.entries(fixtureCache)), [fixtureCache]);
  const marketPrices = useMemo(() => new Map(editor?.manualPrices.map(price =>
    [price.marketFamily + ":" + price.outcome, price])), [editor]);
  function marketOption(id: FeedMarketPick) {
    const entry = tipsterCatalogueByPick.get(id);
    const option = entry && marketPrices.get(entry.marketFamily + ":" + entry.outcome);
    if (!editor || !option || !pickerQuery.availability) return option;
    const evidence = availability.check(editor, option.marketFamily, option.outcome);
    if (availability.pending || (evidence?.status ?? "unverified") !== pickerQuery.availability) return;
    const odds = pickerQuery.availability === "supported" ? evidence?.price ?? null : option.odds;
    const { probability, odds: bounds, minimumConfidence } = pickerQuery;
    const min = probabilityFraction(probability.min);
    if (option.probability == null || option.probability < min || probability.minExclusive && option.probability === min ||
        option.probability > probabilityFraction(probability.max) ||
        minimumConfidence !== undefined && (option.confidence ?? -1) < minimumConfidence ||
        (pickerQuery.oddsRequired || pickerQuery.availability === "supported") && !odds ||
        bounds && (!odds || Number(odds) < bounds.min / 100 || Number(odds) > bounds.max / 100)) return;
    return { ...option, odds };
  }
  const requested = filtersPublishedFeedOutcomes(pickerQuery) ? new Set([...(pickerQuery.marketPicks ?? []),
    ...[...(pickerQuery.marketAll ?? []), ...feedAutomaticMarketGroups(pickerQuery)].flatMap(feedPicksForMarketGroup)]) : null;
  const availableIds = !pickerQuery.availability ? catalogueIds :
    new Set([...catalogueIds].filter(id => (!requested || requested.has(id)) && marketOption(id)));

  function removePick(fixtureId: string) {
    setDraftDirty(true);
    setPicks(current => current.filter(pick => pick.fixtureId !== fixtureId));
  }

  function applyMarketPicker() {
    if (!editor || !editorChoice || !availableIds.has(editorChoice)) return;
    if (picks.length >= 30 && !picks.some(pick => pick.fixtureId === editor.fixtureId)) {
      setMarketError("A slip can contain up to 30 selections."); return;
    }
    const choice = marketOption(editorChoice);
    if (!choice) return;
    const pick: Pick = { fixtureId: editor.fixtureId,
      kickoffAt: editor.kickoffAt === null ? "" : new Date(editor.kickoffAt).toISOString(),
      homeTeam: editor.homeTeam.name ?? "Home team", awayTeam: editor.awayTeam.name ?? "Away team",
      competition: editor.competition.name ?? "Competition", country: editor.competition.country ?? null, marketFamily: choice.marketFamily, outcome: choice.outcome,
      line: choice.line ?? null, oddsDecimal: choice.odds, probability: choice.probability ?? null,
      ...(pickerQuery.availability === "supported" && { defaultBookmakerPrice: true }) };
    setError(null); setPicks(current => current.some(existing => existing.fixtureId === pick.fixtureId)
      ? current.map(existing => existing.fixtureId === pick.fixtureId ? pick : existing) : [...current, pick]);
    setDraftDirty(true);
    closeMarketPicker();
  }
  function openChange(pick: Pick) {
    const fixture = fixturesById.get(pick.fixtureId);
    void openMarketPicker(fixture ?? { fixtureId: pick.fixtureId, kickoffAt: Date.parse(pick.kickoffAt) || null,
      homeTeam: { name: pick.homeTeam }, awayTeam: { name: pick.awayTeam }, competition: { name: pick.competition, country: pick.country ?? null },
      forecast: null, cycleId: null });
  }

  return <div aria-busy={busy || loadingMarkets || undefined}>
    <AppLoading active={busy || loadingMarkets} />
    <BuilderGrid>
      {feedback}
      <ManualWorkspace inert={busy}>
      <ManualBrowser data-manual-fixture-browser role="region" aria-label="Browse matches" tabIndex={-1}><CriteriaPanel data-manual-browser-panel>
        <FeedStateProvider initial={{ query: initialQuery, today, data: initialFeed.data }}>
          <ManualFixtureBrowser providerOdds={providerOdds} initialQuery={initialQuery} initialFeed={initialFeed} today={today} locale={locale} picks={picks}
            onOpen={openMarketPicker} onRemove={removePick} onRecords={onFixtureRecords} onAccess={setFullAccess} />
        </FeedStateProvider>
      </CriteriaPanel></ManualBrowser>
      {picks.length > 0 && <ManualSlip data-manual-current-slip data-manual-draft-state={draftId && !draftDirty ? "saved" : "unsaved"} role="region" aria-label="Slip editor"><SlipCardSummary totalOdds={desktop ? manualTotalOdds : totalOddsLabel} averageProbability={null} showProbability={false}
        selectionCount={picks.length} {...(desktop ? { selectionCountLabel: messages.plural("slips.header.matchCount", picks.length) } : {})}
        index={0} locale={locale} status="pending" outcome="pending" statusLabel={draftId && !draftDirty ? "Saved" : "Unsaved"}
        showRank={false} collapsible={false} {...(draftId ? { slipId: draftId } : {})}
        kickoffAt={earliestSlipKickoff(picks.map(pick => pick.kickoffAt))}
        showNumber={!desktop} initiallyOpen={false}>
          <div data-manual-slip-scroll role="region" aria-label="Slip selections" tabIndex={0}>
            <ol data-slip-selections aria-label="Slip selections">
              {desktop ? manualGroups.map(({ kickoff, picks: groupedPicks }) => {
                const instant = kickoff === null ? null : utcInstantFromEpochMilliseconds(kickoff);
                return <li key={kickoff ?? "unknown-kickoff"} data-manual-kickoff-group>
                  <h4 data-manual-kickoff-heading>{instant === null ? messages.text("match.kickoffUnknown") : <time dateTime={new Date(kickoff!).toISOString()}>
                    {messages.shortKickoffDate(instant, true, "weekday")} · {messages.kickoffTime(instant)}</time>}</h4>
                  <ol data-manual-kickoff-matches>
                    {groupedPicks.map(pick => {
                      const fixture = fixturesById.get(pick.fixtureId);
                      const action = <ManualPickActions homeTeam={pick.homeTeam} awayTeam={pick.awayTeam}
                        onChange={() => openChange(pick)} onRemove={() => removePick(pick.fixtureId)} />;
                      return <ManualSlipSelection key={pick.fixtureId} selection={manualSlipSelection(pick, fixture)} locale={locale}
                        showProbability={fullAccess} action={action} />;
                    })}
                  </ol>
                </li>;
              }) : picks.map((pick, index) => {
                const fixture = fixturesById.get(pick.fixtureId);
                const action: ReactNode = <ManualPickActions homeTeam={pick.homeTeam} awayTeam={pick.awayTeam}
                  onChange={() => openChange(pick)} onRemove={() => removePick(pick.fixtureId)} />;
                return <TipsterSlipSelectionRow key={pick.fixtureId} selection={manualSlipSelection(pick, fixture)} compact showForecastProbability={fullAccess}
                  position={index + 1} locale={locale} selectionAction={action}
                  {...(partialExclusions[pick.fixtureId] ? { partialReason: partialExclusions[pick.fixtureId]! } : {})} />;
              })}
            </ol>
          </div>
          {fullAccess && <AvailabilityWarning picks={picks.map(pick => ({ fixtureId: pick.fixtureId,
            kickoffAt: Date.parse(pick.kickoffAt), family: pick.marketFamily, selection: pick.outcome }))} />}
          {actions}
      </SlipCardSummary></ManualSlip>}
      </ManualWorkspace>
    </BuilderGrid>
    <CatalogueMarketPicker id={marketDialogId} locale={locale} open={!!editor} singleSelection allowedIds={availableIds} resultsBusy={loadingMarkets || availability.pending}
      selectedIds={editorChoice ? [editorChoice] : []} groupModes={() => undefined} fallback={<Note>Choose one outcome for this fixture.</Note>}
      status={picks.length >= 30 && editor && !picks.some(pick => pick.fixtureId === editor.fixtureId) ? <p role="status">A slip can contain up to 30 selections.</p> : loadingMarkets ? <p role="status">Loading market values…</p> : marketError && editor ? <p role="alert">{marketError}{" "}
        <Button type="button" variant="quiet" onClick={() => void openMarketPicker(editor)}>Retry</Button></p> : null}
      pickFacts={id => {
        const option = marketOption(id);
        const empty = loadingMarkets ? "…" : "—";
        const odds = option?.odds ? displayMarketOddsPrice(option.odds) : empty;
        const probability = option?.probability == null ? empty : percent(messages, option.probability);
        const confidence = option?.confidence == null ? empty : messages.number(option.confidence) + "/100";
        return <><strong aria-label={messages.text("details.odds") + " " + odds}>{odds}</strong>
          <span aria-label={messages.text("details.probability") + " " + probability}>{probability}</span>
          <span aria-label={messages.text("details.confidence") + " " + confidence}>{confidence}</span>
          {fullAccess && editor && option && !availability.pending &&
            <AvailabilityText evidence={availability.check(editor, option.marketFamily, option.outcome)} />}</>;
      }}
      onPick={(id, checked) => setEditorChoice(checked ? id : null)} onReset={() => setEditorChoice(null)}
      onApply={applyMarketPicker} onCancel={closeMarketPicker} applyDisabled={!editorChoice || !availableIds.has(editorChoice) || loadingMarkets || !!marketError || (picks.length >= 30 && !!editor && !picks.some(pick => pick.fixtureId === editor.fixtureId))} />
  </div>;
}
