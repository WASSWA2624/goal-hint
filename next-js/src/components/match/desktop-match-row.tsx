"use client";

import { useId, type ReactNode } from "react";
import Link from "@/components/navigation/navigation-link";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { toUtcIsoString, type UtcInstant } from "@/domain/calendar";
import { countryDisplayName } from "@/domain/country-code";
import type { ExtendedSettlementStatus } from "@/domain/extended-markets";
import type { FeedGroupBy } from "@/domain/feed-grouping";
import type { FixtureSnapshot } from "@/domain/fixture-snapshot";
import { isPlayedFinalStatus } from "@/domain/market-settlement";
import type { SlipMarketFamily } from "@/domain/slip-markets";
import { createMessages, type Messages } from "@/i18n/messages";
import type { OutcomeTone } from "@/styles/theme";
import { TeamLogo } from "./team-logo";
import { CompetitionCountryFlag, CompetitionLogo } from "./competition-media";
import { TruncatedText } from "./truncated-text";
import { MatchStatus } from "./match-status";
import { MatchCopyButton, TeamNameCopyButton } from "./team-name-copy-button";
import { LiveMatchTime, ScoreFigures, Scoreline } from "./score-presentation";

type RowTeam = Readonly<Pick<FixtureSnapshot["homeTeam"], "name" | "logoUrl">>;
type RowCompetition = Readonly<Pick<FixtureSnapshot["competition"], "name" | "country" | "logoUrl" | "countryFlagUrl">>;

export type DesktopMatchRowProps = Readonly<{
  fixtureId: string; locale: string; kickoffAt: UtcInstant | null;
  /** A Matches section supplies this metadata for every row within it. */
  feedGrouping?: FeedGroupBy | undefined;
  /** Offer copy actions for known public fixture names. */
  copyActions?: boolean;
  homeTeam: RowTeam; awayTeam: RowTeam; competition: RowCompetition;
  status: FixtureSnapshot["status"]; score: Readonly<{ home: number; away: number }> | null;
  shootout?: NonNullable<FixtureSnapshot["phaseScores"]>["shootout"];
  liveClock?: FixtureSnapshot["liveClock"]; outcome: OutcomeTone; awaitingResult?: boolean; kickoffPassed?: boolean; exactSettlement?: ExtendedSettlementStatus | undefined;
  /** Preformatted authorized forecast fields. Slips can supply the market and pick in one cell. */
  market: ReactNode; pick?: ReactNode; pickOdd?: ReactNode; marketFamily?: SlipMarketFamily; marketDescription?: string;
  odds?: ReactNode; probability?: ReactNode; probabilityInMarket?: boolean; hideMetrics?: boolean; analysisHref?: string; analysisLabel?: string;
  /** One access action replaces all private prediction fields on a locked row. */
  predictionAction?: ReactNode;
  /** Manual selection views can retain the fixture row and odds while hiding predictions. */
  hideSuggestion?: boolean;
  /** Manual Build's one chosen market and outcome, when the fixture has a saved selection. */
  manualSelectionDetail?: ReactNode;
  hideProbability?: boolean;
  oddsDescription?: string | undefined;
  /** Contextual action in the existing status column, such as Manual Build selection. */
  statusAction?: ReactNode;
  headingLevel?: 2 | 3 | 4; titleNote?: string; position?: number;
  matchState?: string; savedScore?: boolean; scoreDescription?: string; regulationOnly?: boolean;
  details?: ReactNode; pickState?: string; interactive?: boolean; clockInBadge?: boolean; slipClock?: boolean; compactMatch?: boolean;
  eagerLogos?: boolean; offline?: boolean; preview?: boolean;
  /** Feed timestamps follow the device; slips retain their reporting-zone default. */
  messages?: Messages;
  /** Optional content before the kickoff date, such as a slip-local match ordinal. */
  datePrefix?: ReactNode;
}>;

/** One approved desktop match row for live feed records and immutable slip selections. */
export function DesktopMatchRow({ fixtureId, locale, kickoffAt, homeTeam, awayTeam, competition, status, score, shootout, liveClock,
  outcome, awaitingResult = false, market, pick, pickOdd, marketFamily, marketDescription, odds, probability, predictionAction, hideSuggestion = false, manualSelectionDetail, hideProbability = false, oddsDescription, statusAction, analysisHref, analysisLabel, headingLevel = 4, titleNote, position,
  matchState: suppliedMatchState, savedScore = false, scoreDescription: suppliedScoreDescription, regulationOnly = false, details,
  pickState, eagerLogos = false, offline = false, preview = false, messages, datePrefix, interactive = true, clockInBadge = false, slipClock = false, compactMatch = false,
  exactSettlement, probabilityInMarket = false, hideMetrics = false, kickoffPassed = false, feedGrouping, copyActions = false }: DesktopMatchRowProps) {
  const m = messages ?? createMessages(locale), id = useId();
  const showKickoff = feedGrouping !== "kickoff", showCompetition = feedGrouping !== "league";
  const final = isPlayedFinalStatus(status), clock = !offline && status === "live" ? liveClock : null;
  const halftime = status === "live" && clock?.phase === "half-time";
  const matchState = suppliedMatchState ?? (status === "scheduled" ? "upcoming" : halftime ? "halftime" : final ? "finished" : status);
  const clockText = !offline && final ? m.text(compactMatch && status === "finished-penalties" ? "match.final.shootoutCompact"
    : `match.final.${status as "finished-regulation" | "finished-extra-time" | "finished-penalties"}`) + (regulationOnly && !compactMatch ? "*" : "") : "";
  const visibleClock = !clockInBadge && !!clock && (clock.minute !== null || clock.phase !== "in-play");
  const homeName = homeTeam.name?.trim(), awayName = awayTeam.name?.trim();
  const home = homeName || m.text("match.homeUnknown"), away = awayName || m.text("match.awayUnknown");
  const title = `${home} ${m.text("match.versus")} ${away}`;
  const league = competition.name?.trim() || m.text("match.competitionUnknown"), country = countryDisplayName(competition.country) || "—";
  const matchCopy = copyActions && homeName && awayName
    ? <MatchCopyButton home={homeName} away={awayName} country={competition.country} league={competition.name} messages={m} />
    : null;
  const kickoffCopy = showCompetition ? null : matchCopy;
  const detailsHref = offline ? undefined : analysisHref;
  const iso = !showKickoff || kickoffAt === null ? undefined : toUtcIsoString(kickoffAt);
  const kickoffTime = kickoffAt === null ? <span data-row-time id={`${id}-time`} hidden>—</span>
    : <time data-row-time id={`${id}-time`} dateTime={iso}>{m.kickoffTime(kickoffAt)}</time>;
  const scoreDescription = suppliedScoreDescription ?? (score ? m.text("match.scoreline", {
    label: m.text(status === "live" ? "match.liveScore" : "match.regulationScoreNote"), home, away,
    homeScore: m.number(score.home), awayScore: m.number(score.away),
  }) : status === "live" ? m.text("match.scoreUnknown") : final ? m.text("match.finalScoreUnknown") : undefined);
  const scoreTitle = (score || shootout) && status !== "live" ? suppliedScoreDescription ?? m.text("match.regulationScoreNote") : undefined;
  const clockTitle = regulationOnly ? m.text("match.regulationScoreNote") : visibleClock ? m.text(`match.clock.${clock.phase}`) : undefined;
  const kickoffTitle = !showKickoff || kickoffAt === null ? undefined : m.reportingInstant(kickoffAt);
  const analysisTitle = [...new Set([analysisLabel ? `${analysisLabel}: ${title}` : m.text("match.analysisLabel", { home, away }), kickoffTitle, scoreTitle, clockTitle,
    marketDescription, m.text(`match.status.${status}`)].filter(Boolean))].join(" · ");
  const scoreProps = { id: `${id}-score`, "aria-label": scoreDescription, title: scoreTitle };
  const scoreContent = score || shootout ? <Scoreline data-score {...scoreProps} data-saved-score={savedScore ? "" : undefined}>
    <ScoreFigures home={score ? m.number(score.home) : "—"} away={score ? m.number(score.away) : "—"}
      shootout={shootout ? { home: m.number(shootout.home), away: m.number(shootout.away) } : null} /></Scoreline>
    : <span data-score {...scoreProps}>{status === "live" || final ? "–" : "VS"}</span>;
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const metricIds = hideMetrics ? ["pick"] : probabilityInMarket || hideProbability ? ["odds"] : ["odds", "probability"];
  const descriptionIds = [...(showKickoff ? ["date", "time"] : []), ...(showCompetition ? ["country", "league"] : []),
    "score", ...(visibleClock || clockText ? ["clock"] : []),
    ...(predictionAction ? ["access"] : hideSuggestion ? [manualSelectionDetail ? "pick" : odds !== undefined && odds !== null ? "odds" : ""] : ["market", ...metricIds]), "status", ...(details ? ["details"] : [])]
    .filter(Boolean)
    .map((name) => `${id}-${name}`).join(" ");
  return <div data-desktop-row data-desktop-design="aligned-ledger" data-desktop-preview-row={preview || undefined}
    data-manual-selection={hideSuggestion || undefined}
    data-fixture-id={preview ? undefined : fixtureId} data-market={marketFamily} data-outcome={outcome} data-pick-state={pickState}
    data-row-hide-metrics={hideMetrics || undefined} data-feed-grouping={feedGrouping}
    data-status={status} data-match-state={matchState} data-numbered-date={datePrefix ? "" : undefined}
    role="group" tabIndex={-1} aria-labelledby={`${id}-teams`} aria-describedby={descriptionIds}>
    {showKickoff && <>
      {datePrefix ? <span data-row-date data-kickoff-unknown={kickoffAt === null ? "" : undefined} id={`${id}-date`}>
        {datePrefix}{kickoffAt === null ? <span>{m.text("match.kickoffUnknown")}</span>
          : <time data-match-kickoff dateTime={iso} title={kickoffTitle}>{m.shortKickoffDate(kickoffAt, true)}</time>}
        {kickoffAt === null && kickoffCopy}
      </span> : kickoffAt === null ? <span data-row-date data-kickoff-unknown id={`${id}-date`}>{m.text("match.kickoffUnknown")}{kickoffCopy}</span>
        : <time data-row-date id={`${id}-date`} dateTime={iso} title={kickoffTitle}>{m.shortKickoffDate(kickoffAt, true)}</time>}
      {kickoffCopy && kickoffAt !== null ? <span data-row-kickoff-copy>{kickoffTime}{kickoffCopy}</span> : kickoffTime}
    </>}
    {showCompetition && <>
      <span data-row-country id={`${id}-country`}><CompetitionCountryFlag country={competition.country} url={competition.countryFlagUrl} offline={offline} /><TruncatedText interactive={interactive} text={country} href={detailsHref} /></span>
      <span data-row-league id={`${id}-league`}>
        <CompetitionLogo country={competition.country} url={offline ? undefined : competition.logoUrl} eager={eagerLogos} size={14} />
        <TruncatedText interactive={interactive} text={league} href={detailsHref} />{matchCopy}
      </span>
    </>}
    <Heading data-row-teams id={`${id}-teams`} aria-label={titleNote ? `${title}, ${titleNote}` : title}>
      {position !== undefined && <VisuallyHidden data-row-number>{m.number(position)}. </VisuallyHidden>}
      <span data-home>
        {copyActions && homeName && <TeamNameCopyButton name={homeName} messages={m} />}
        <TruncatedText interactive={interactive} text={home} href={detailsHref} /><TeamLogo name={home} url={offline ? undefined : homeTeam.logoUrl ?? undefined} eager={eagerLogos} size={14} />
      </span>
      <span data-centre>{scoreContent}
        {(visibleClock || clockText) && <span data-clock id={`${id}-clock`}
          title={clockTitle}>
          {visibleClock ? <LiveMatchTime clock={clock} messages={m} /> : clockText}{regulationOnly && <VisuallyHidden>. {m.text("match.regulationScoreNote")}</VisuallyHidden>}
        </span>}</span>
      <span data-away>
        <TeamLogo name={away} url={offline ? undefined : awayTeam.logoUrl ?? undefined} eager={eagerLogos} size={14} /><TruncatedText interactive={interactive} text={away} href={detailsHref} />
        {copyActions && awayName && <TeamNameCopyButton name={awayName} messages={m} />}
      </span>
    </Heading>
    {predictionAction ? <div data-row-unlock id={`${id}-access`}>{predictionAction}</div> : hideSuggestion ? manualSelectionDetail
      ? <span data-row-pick id={`${id}-pick`} title={oddsDescription}>{manualSelectionDetail}</span>
      : odds === undefined || odds === null ? null : <span data-row-odds id={`${id}-odds`} title={oddsDescription}>
        <span data-number-label data-row-number-label>{m.text("details.odds")}:</span><strong>{odds}</strong>
      </span> : <>
    <span data-row-market id={`${id}-market`} title={marketDescription}>{market}</span>
    {hideMetrics ? <span data-row-pick id={`${id}-pick`}>
      {pick}
      {pickOdd && <span data-row-pick-odd>{pickOdd}</span>}
    </span> : <>
      <span data-row-odds id={`${id}-odds`}><span data-number-label data-row-number-label>{m.text("details.odds")}:</span><strong>{odds}</strong></span>
      {!probabilityInMarket && !hideProbability && <span data-row-probability id={`${id}-probability`}><span data-number-label data-row-number-label aria-hidden="true">{m.text("match.columns.probabilityCompact")}:</span><VisuallyHidden>{m.text("slips.probability")}: </VisuallyHidden><strong>{probability}</strong></span>}
    </>}
    </>}
    <span data-row-status id={`${id}-status`}>{statusAction ?? <MatchStatus slipClock={slipClock} status={status} outcome={outcome} messages={m} awaitingResult={awaitingResult} kickoffPassed={kickoffPassed} exactSettlement={exactSettlement}
      snapshot={matchState === "snapshot"} offline={offline} compactMatch={compactMatch} fullExtraTimeLabel={feedGrouping !== undefined}
      {...(clockInBadge ? { liveClock: clock, desktopClock: true } : {})} />}</span>
    {details && <div data-row-details id={`${id}-details`}>{details}</div>}
    {detailsHref && <Link data-row-analysis data-match-analysis-link href={detailsHref} prefetch={false}
      aria-label={analysisLabel ? `${analysisLabel}: ${title}` : m.text("match.analysisLabel", { home, away })} aria-describedby={descriptionIds}
      title={analysisTitle}>
      <VisuallyHidden>{analysisLabel ? `${analysisLabel}: ${title}` : m.text("match.analysisLabel", { home, away })}</VisuallyHidden>
    </Link>}
  </div>;
}
