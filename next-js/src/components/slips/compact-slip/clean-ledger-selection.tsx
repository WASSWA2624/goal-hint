"use client";

import { useId, type ReactNode } from "react";
import Link from "@/components/navigation/navigation-link";
import { cardMediaSource } from "@/components/match/competition-media";
import { FeaturedProbability, ForecastSourceLabel } from "@/components/match/forecast-labels";
import { MobileMatchCompetition, MobileMatchKickoff, MobileMatchPrediction, MobileMatchup } from "@/components/match/mobile-match-card";
import { TeamLogo } from "@/components/match/team-logo";
import { MatchStatus } from "@/components/match/match-status";
import { ScoreFigures, Scoreline } from "@/components/match/score-presentation";
import { MatchCopyButton, TeamNameCopyButton } from "@/components/match/team-name-copy-button";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import { snapshotCardPrediction } from "@/domain/match-card";
import { liveClockLabel } from "@/domain/match-clock";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { matchHref } from "@/domain/navigation";
import { isPlayedFinalStatus } from "@/domain/market-settlement";
import type { SlipResultView } from "@/domain/slip-snapshot";
import type { SlipSelection } from "@/domain/slip-builder";
import { slipSelectionCard } from "@/domain/slip-card";
import { slipMatchStateForSelection, type SlipMatchState } from "@/domain/slip-match-state";
import { useMessages } from "@/i18n/use-messages";
import { formatSlipLegMarket, formatSlipProbability } from "../slip-format";
import { SlipSelectionOdds } from "../slip-selection-odds";
import { CleanLedgerRow } from "./clean-ledger-styles";
import { SlipMatchNumber } from "../slip-match-number";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import { settlementStatuses } from "@/domain/market-settlement";
import { tipsterMarketLabels, tipsterSelectionPick } from "../tipster-slip-selection-format";

/** The original pick remains separate from the current match observation. */
type CleanLedgerSelectionProps = { locale: string; result?: SlipResultView["results"][number]; matchStates?: readonly SlipMatchState[]; analysisLinks?: boolean;
  position?: number; selectionAction?: ReactNode; showForecastProbability?: boolean; partialReason?: string };
type SelectionSource = ({ selection: SlipSelection; tipsterSelection?: never } | { selection?: never; tipsterSelection: TipsterSlipSelectionView }) & CleanLedgerSelectionProps;

export function CleanLedgerSelection(props: SelectionSource) {
  if (props.tipsterSelection) return <TipsterCleanLedgerSelection selection={props.tipsterSelection} locale={props.locale}
    {...(props.position !== undefined ? { position: props.position } : {})}
    {...(props.selectionAction ? { selectionAction: props.selectionAction } : {})}
    {...(props.partialReason ? { partialReason: props.partialReason } : {})}
    showForecastProbability={props.showForecastProbability ?? false} />;
  if (!props.selection) return null;
  return <StandardCleanLedgerSelection selection={props.selection} locale={props.locale}
    {...(props.result ? { result: props.result } : {})} {...(props.matchStates ? { matchStates: props.matchStates } : {})}
    {...(props.analysisLinks ? { analysisLinks: props.analysisLinks } : {})}
    {...(props.position !== undefined ? { position: props.position } : {})} />;
}

function StandardCleanLedgerSelection({ selection, locale, result, matchStates, analysisLinks = false, position }: {
  selection: SlipSelection; locale: string; result?: SlipResultView["results"][number]; matchStates?: readonly SlipMatchState[]; analysisLinks?: boolean; position?: number;
}) {
  const m = useMessages(locale), id = useId();
  const savedResult = result?.fixtureId === selection.fixtureId ? result : undefined;
  const { fixture, snapshotPick } = slipSelectionCard(selection, savedResult);
  const prediction = snapshotCardPrediction(snapshotPick);
  const state = slipMatchStateForSelection(selection, matchStates), status = state?.status ?? "unknown";
  const outcome = state?.outcome ?? prediction.status;
  const score = state ? state.score : fixture.score;
  const clock = status === "live" ? state?.liveClock : null;
  const clockText = status === "live" ? liveClockLabel(clock, m).phaseLabel
    : isPlayedFinalStatus(status) ? m.text(`match.final.${status as "finished-regulation" | "finished-extra-time" | "finished-penalties"}`) : "";
  const homeName = selection.homeTeam.name?.trim(), awayName = selection.awayTeam.name?.trim();
  const home = homeName || m.text("match.homeUnknown"), away = awayName || m.text("match.awayUnknown");
  const scoreDescription = score ? m.text("match.scoreline", {
    label: m.text(status === "live" ? "match.liveScore" : "match.regulationScoreNote"), home, away,
    homeScore: m.number(score.home), awayScore: m.number(score.away),
  }) : null;
  const league = selection.competition.name || m.text("match.competitionUnknown");
  const { market, pick, fullMarket, fullPick } = formatSlipLegMarket(m, selection);
  const description = `${fullMarket}: ${fullPick}`;
  const publication = selection.forecast ? ` · ${m.text("match.published")}: ${m.reportingInstant(utcInstantFromEpochMilliseconds(selection.forecast.publishedAt))}` : "";
  const descriptionIds = `${id}-meta ${id}-pick ${id}-result` + (score || clockText ? ` ${id}-progress` : "");
  const props = {
    "data-ledger-row": "", "data-mobile-row": "", "data-fixture-id": selection.fixtureId,
    "data-market": selection.family, "data-outcome": outcome, "data-status": status,
    "data-match-state": state ? status : "snapshot", "data-mobile-design": "fixture", "data-mobile-match-card": "",
    "aria-labelledby": `${id}-teams`,
    "aria-describedby": descriptionIds,
  };
  const content = <>
    <div data-ledger-meta data-mobile-meta id={`${id}-meta`}>
      <MobileMatchKickoff kickoff={fixture.kickoffAt} messages={m}
        prefix={position !== undefined && <SlipMatchNumber position={position} locale={locale} />} />
      <MobileMatchCompetition league={league} country={selection.competition.country} logo={selection.competition.logoUrl} allowLocalLogo
        copyAction={homeName && awayName && <MatchCopyButton home={homeName} away={awayName} country={selection.competition.country}
          league={selection.competition.name} messages={m} />} />
    </div>
    <MobileMatchup heading={m.text("match.title", { home, away })} id={`${id}-teams`}
      home={<span data-ledger-home data-home data-team-side="home" title={home}>
        <TeamLogo name={home} url={cardMediaSource(selection.homeTeam.logoUrl)} eager={false} size={18} /><span data-team-name data-ledger-name>{home}</span>
        {homeName && <TeamNameCopyButton name={homeName} messages={m} />}
      </span>}
      away={<span data-ledger-away data-away data-team-side="away" title={away}>
        <TeamLogo name={away} url={cardMediaSource(selection.awayTeam.logoUrl)} eager={false} size={18} /><span data-team-name data-ledger-name>{away}</span>
        {awayName && <TeamNameCopyButton name={awayName} messages={m} />}
      </span>}
      center={(score || clockText) ? <span data-match-state={state ? status : "snapshot"} data-stack-progress id={`${id}-progress`}>
        {score && <>
          <Scoreline data-score data-saved-score={savedResult ? "" : undefined} aria-hidden="true" title={m.text(status === "live" ? "match.liveScore" : "match.regulationScoreNote")}>
            <ScoreFigures home={m.number(score.home)} away={m.number(score.away)} separator="-" />
          </Scoreline>
          <VisuallyHidden>{scoreDescription}</VisuallyHidden>
        </>}
        {!score && <span data-mobile-versus data-ledger-versus aria-hidden="true">VS</span>}
        {clockText && <span data-score-clock>{clockText}</span>}
      </span> : undefined} />
    <MobileMatchPrediction id={`${id}-pick`} title={`${description}${publication}`} description={description} market={market} pick={pick}
      source={selection.source ? <ForecastSourceLabel source={selection.source} messages={m} /> : null}
      probability={<><VisuallyHidden>{m.text("slips.probability")}: </VisuallyHidden>
        <FeaturedProbability value={formatSlipProbability(selection.probability, m)} confidence={selection.confidence} messages={m} parenthesized /></>}
      odds={<span data-ledger-field="odds" data-leg-odds><span data-number-label>{m.text("slips.odds")}: </span><strong><SlipSelectionOdds selection={selection} /></strong></span>} />
    <span data-result data-stack-result data-mobile-result id={`${id}-result`}>
      <MatchStatus status={status} outcome={outcome} messages={m} snapshot={!state && !!savedResult} liveClock={clock ?? null} compactMatch={status === "live"} />
    </span>
    {analysisLinks && <Link data-match-analysis-link prefetch={false}
      href={matchHref(selection.fixtureId, canonicalMatchSlug(selection.homeTeam.name, selection.awayTeam.name), locale)}
      aria-label={m.text("match.analysisLabel", { home, away })} aria-describedby={descriptionIds} />}
  </>;
  return <li data-compact-selection={selection.fixtureId} data-slip-selection={selection.fixtureId}>
    <CleanLedgerRow role="group" {...props}>{content}</CleanLedgerRow>
  </li>;
}

function TipsterCleanLedgerSelection({ selection, locale, position, selectionAction, showForecastProbability = false, partialReason }: {
  selection: TipsterSlipSelectionView; locale: string; position?: number; selectionAction?: ReactNode; showForecastProbability?: boolean; partialReason?: string;
}) {
  const m = useMessages(locale);
  const kickoff = Date.parse(selection.kickoffAt), kickoffAt = Number.isFinite(kickoff) ? utcInstantFromEpochMilliseconds(kickoff) : null;
  const status = settlementStatuses.includes(selection.fixtureStatus as typeof settlementStatuses[number])
    ? selection.fixtureStatus as typeof settlementStatuses[number] : "unknown";
  const market = tipsterMarketLabels[selection.marketFamily], rawPick = tipsterSelectionPick(selection);
  const probability = showForecastProbability && selection.probability != null
    ? m.number(selection.probability, { style: "percent", maximumFractionDigits: 0 }) : null;
  const pick = probability ? `${rawPick} (${probability})` : rawPick;
  const odds = selection.oddsDecimal ?? "Unavailable";
  const description = `${market}: ${pick}; odds: ${odds}`;
  const homeName = selection.homeTeam.trim(), awayName = selection.awayTeam.trim();
  const rowId = useId();
  return <li data-compact-selection={selection.fixtureId} data-slip-selection={selection.fixtureId}>
    <CleanLedgerRow role="group" data-ledger-row data-mobile-row data-mobile-design="fixture" data-mobile-match-card data-fixture-id={selection.fixtureId}
      data-market={selection.marketFamily} data-outcome={selection.selectionResult} data-status={status} data-match-state={status}
      aria-labelledby={`${rowId}-teams`} aria-describedby={`${rowId}-pick`}>
      <div data-ledger-meta data-mobile-meta>
        <MobileMatchKickoff kickoff={kickoffAt} messages={m} prefix={position !== undefined || partialReason ? <>
          {position !== undefined && <SlipMatchNumber position={position} locale={locale} />}
          {partialReason && <abbr title={partialReason} aria-label={`Excluded by bookmaker: ${partialReason}`}>*</abbr>}
        </> : undefined} />
        <MobileMatchCompetition league={selection.competition} country={selection.competitionCountry}
          logo={cardMediaSource(selection.competitionLogoUrl)} flag={cardMediaSource(selection.competitionCountryFlagUrl) ?? null}
          copyAction={homeName && awayName && <MatchCopyButton home={homeName} away={awayName}
            country={selection.competitionCountry} league={selection.competition} messages={m} />} />
      </div>
      <MobileMatchup heading={`${homeName || "Home team"} vs ${awayName || "Away team"}`} id={`${rowId}-teams`}
        home={<span data-ledger-home data-home data-team-side="home" title={homeName}>
          <TeamLogo name={homeName || "Home team"} url={cardMediaSource(selection.homeTeamLogoUrl)} eager={false} size={18} />
          <span data-team-name data-ledger-name>{homeName || "Home team"}</span>
          {homeName && <TeamNameCopyButton name={homeName} messages={m} />}
        </span>}
        away={<span data-ledger-away data-away data-team-side="away" title={awayName}>
          <TeamLogo name={awayName || "Away team"} url={cardMediaSource(selection.awayTeamLogoUrl)} eager={false} size={18} />
          <span data-team-name data-ledger-name>{awayName || "Away team"}</span>
          {awayName && <TeamNameCopyButton name={awayName} messages={m} />}
        </span>}
        center={selection.score ? <Scoreline data-score data-saved-score aria-label={`${homeName} ${selection.score.home}–${selection.score.away} ${awayName}`}>
          <ScoreFigures home={m.number(selection.score.home)} away={m.number(selection.score.away)} separator="-" />
        </Scoreline> : undefined} />
      <MobileMatchPrediction id={`${rowId}-pick`} title={description} description={description} market={market} pick={pick}
        odds={<span data-ledger-field="odds" data-leg-odds><span data-number-label>Odds: </span><strong>{odds}</strong></span>} />
      <span data-result data-stack-result data-mobile-result><MatchStatus liveClock={selection.liveClock ?? null} status={status} outcome={selection.selectionResult as "correct" | "incorrect" | "pending" | "void"}
        messages={m} compactMatch={status === "live"} /></span>
    </CleanLedgerRow>
    {selectionAction && <div data-selection-copy>{selectionAction}</div>}
  </li>;
}
