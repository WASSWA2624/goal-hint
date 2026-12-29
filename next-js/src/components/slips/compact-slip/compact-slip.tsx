"use client";

import { slipRiskLabel } from "@/domain/risk-policy";

import { useId, type ReactNode } from "react";
import styled from "styled-components";
import Link from "@/components/navigation/navigation-link";
import { TeamLogo } from "@/components/match/team-logo";
import { MatchStatus } from "@/components/match/match-status";
import { ScoreFigures, Scoreline } from "@/components/match/score-presentation";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { toUtcIsoString, utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import { snapshotCardPrediction } from "@/domain/match-card";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { matchHref } from "@/domain/navigation";
import type { SlipResultView } from "@/domain/slip-snapshot";
import { slipMatchStateForSelection, type SlipMatchState } from "@/domain/slip-match-state";
import type { SlipStatus } from "@/domain/slip-status";
import type { BuiltSlip, SlipSelection } from "@/domain/slip-builder";
import { slipSelectionCard } from "@/domain/slip-card";
import { createMessages } from "@/i18n/messages";
import { formatSlipLegMarket, formatSlipProbability } from "../slip-format";
import type { CompactSlipVariant } from "./designs";
import { CompactCard, MatchRow, TipsterSlipHeader } from "./compact-slip-styles";
import { CleanLedgerSelection } from "./clean-ledger-selection";
import { MobileSlipHeader } from "./mobile-slip-header";
import { SlipHeaderDate, SlipStatusBadge, type SlipHeaderPublication } from "../slip-header-meta";
import { useRefreshedSlipMatchStates } from "../slip-match-refresh";
import { earliestSlipKickoff } from "@/domain/slip-kickoff-order";
import { slipHeaderState } from "../slip-header-outcome";
import { SlipSelectionOdds } from "../slip-selection-odds";
import { CalendarIcon } from "@/components/ui/icons";
import { BrowseHeader } from "../desktop-slip/desktop-slip-styles";
import { Button } from "@/components/ui/controls";
import { ChevronDownIcon } from "@/components/ui/icons";

const ExpandButton = styled(Button)`
  &&& { border: var(--gh-stroke-thin) solid currentColor; }
  @media (hover: hover) { &&&:not(:disabled):hover { background: ${({ theme }) => theme.color.fieldHover}; } }
  &&&:not(:disabled):active { background: ${({ theme }) => theme.color.border}; }
`;

function SelectionRow({ selection, position, locale, result, matchStates, analysisLinks, showLogos }: {
  selection: SlipSelection; position: number; locale: string; result: SlipResultView["results"][number] | undefined; analysisLinks: boolean; showLogos: boolean;
  matchStates: readonly SlipMatchState[] | undefined;
}) {
  const messages = createMessages(locale), id = useId();
  const { fixture, snapshotPick } = slipSelectionCard(selection, result);
  const prediction = snapshotCardPrediction(snapshotPick);
  const state = slipMatchStateForSelection(selection, matchStates), status = state?.status ?? "unknown";
  const outcome = state?.outcome ?? prediction.status;
  const home = selection.homeTeam.name?.trim() || messages.text("match.homeUnknown");
  const away = selection.awayTeam.name?.trim() || messages.text("match.awayUnknown");
  const { market, pick, fullMarket, fullPick } = formatSlipLegMarket(messages, selection);
  const description = `${fullMarket}: ${fullPick}`;
  const kickoff = fixture.kickoffAt!;
  const rowProps = { "aria-labelledby": `${id}-${analysisLinks ? "analysis" : "teams"}`,
    "aria-describedby": `${id}-meta ${id}-kickoff ${id}-pick ${id}-odds ${id}-probability ${id}-result`,
    "data-fixture-id": selection.fixtureId, "data-market": selection.family, "data-outcome": outcome,
    "data-status": status, "data-match-state": state ? status : "snapshot" };
  const content = <>
      <span data-leg-number aria-hidden="true">{messages.number(position)}</span>
      <h4 data-teams id={`${id}-teams`}>
        <span data-home data-team-side="home">{showLogos && <TeamLogo name={home} url={selection.homeTeam.logoUrl ?? undefined} eager={false} size={14} />}{home}</span>
        <span data-versus>vs</span>
        <span data-away data-team-side="away">{showLogos && <TeamLogo name={away} url={selection.awayTeam.logoUrl ?? undefined} eager={false} size={14} />}{away}</span>
      </h4>
      <span data-meta id={`${id}-meta`}>
        <span data-competition>{showLogos && <TeamLogo name={selection.competition.name} url={selection.competition.logoUrl ?? undefined} eager={false} size={14} />}{selection.competition.name || messages.text("match.competitionUnknown")}</span>
        {selection.competition.country && <span data-country>{selection.competition.country}</span>}
      </span>
      <time data-kickoff id={`${id}-kickoff`} dateTime={toUtcIsoString(kickoff)} title={messages.reportingInstant(kickoff)}>
        <span data-date>{messages.reportingDay(kickoff)}</span><span data-clock>{messages.kickoffTime(kickoff)}</span>
      </time>
      <span data-pick id={`${id}-pick`} title={`${description}${selection.forecast ? ` · ${messages.text("match.published")}: ${messages.reportingInstant(utcInstantFromEpochMilliseconds(selection.forecast.publishedAt))}` : ""}`}>
        <span data-market-label aria-hidden="true">{market}</span><strong data-pick-label title={description} aria-hidden="true">{pick}</strong>
        <VisuallyHidden>{description}</VisuallyHidden>
      </span>
      <span data-leg-odds id={`${id}-odds`}><span data-number-label>{messages.text("slips.odds")}</span><strong><SlipSelectionOdds selection={selection} /></strong></span>
      <span data-leg-probability id={`${id}-probability`}><span data-number-label>{messages.text("slips.probability")}</span><strong>{formatSlipProbability(selection.probability, messages)}</strong></span>
      <span data-result id={`${id}-result`}>
        <MatchStatus status={status} outcome={outcome} messages={messages} snapshot={!state && result?.fixtureId === selection.fixtureId} />
        {fixture.score && <Scoreline data-saved-score title={messages.text("match.regulationScoreNote")}><VisuallyHidden>{messages.text("match.regulationScoreNote")}: </VisuallyHidden>
          <ScoreFigures home={messages.number(fixture.score.home)} away={messages.number(fixture.score.away)} /></Scoreline>}
      </span>
      {analysisLinks && <VisuallyHidden id={`${id}-analysis`}>{messages.text("match.analysisLabel", { home, away })}</VisuallyHidden>}
  </>;
  return <li data-compact-selection={selection.fixtureId} data-slip-selection={selection.fixtureId}>
    {analysisLinks ? <MatchRow as={Link} href={matchHref(selection.fixtureId, canonicalMatchSlug(selection.homeTeam.name, selection.awayTeam.name), locale)} prefetch={false} {...rowProps}>{content}</MatchRow>
      : <MatchRow {...rowProps}>{content}</MatchRow>}
  </li>;
}

/** Aggregate-only previews and complete slips share exactly the same compact header and disclosure. */
export function CompactSlipDisclosure({ totalOdds, averageProbability, averageProbabilityText, estimatedProbability, selectionCount, index, locale, variant = "clean-ledger", statusLabel,
  initiallyOpen = false, collapsible = true, showRank = true, slipId, headingId, outcome = "pending", status = outcome, publicationDay, publishedAt, updatedAt, kickoffAt,
  fullProbabilityLabel = false, showProbability = true, showNumber = true, hasHeaderAction = false, action, children,
  leadingContent, afterMetadata, metadataContent, expanded, onExpandedChange, ordinaryTipster = false, browseHeader = false, tipsterHeader = false, guestHeader = false, subscriberHeader = false, selectionCountLabel }: {
  totalOdds: string; averageProbability: number | null; averageProbabilityText?: string; estimatedProbability?: number | undefined; selectionCount: number; index: number; locale: string;
  selectionCountLabel?: string;
  statusLabel?: string;
  variant?: CompactSlipVariant; initiallyOpen?: boolean; collapsible?: boolean; showRank?: boolean; slipId?: string; headingId?: string; showProbability?: boolean;
  outcome?: SlipResultView["outcome"]; status?: SlipStatus; fullProbabilityLabel?: boolean; hasHeaderAction?: boolean; action?: ReactNode; children: ReactNode;
  showNumber?: boolean; leadingContent?: ReactNode; afterMetadata?: ReactNode; metadataContent?: ReactNode; expanded?: boolean; onExpandedChange?: (open: boolean) => void;
  ordinaryTipster?: boolean; browseHeader?: boolean; tipsterHeader?: boolean; guestHeader?: boolean; subscriberHeader?: boolean;
} & SlipHeaderPublication) {
  const messages = createMessages(locale), id = useId();
  const hasWholeSlipEstimate = estimatedProbability !== undefined;
  const distinguishAverage = hasWholeSlipEstimate || publicationDay !== undefined || !showNumber;
  const averageLabel = distinguishAverage ? "slips.averagePick" : "slips.average";
  const shortAverageLabel = distinguishAverage ? "slips.averagePickShort" : "slips.averageShort";
  const desktopBrowse = browseHeader && variant === "inline-ledger";
  const nativeDisclosure = collapsible && !onExpandedChange;
  const controlledAction = onExpandedChange && collapsible ? <span data-slip-card-actions>
    {action}<ExpandButton variant="quiet" type="button" aria-label={expanded ? "Collapse slip" : "Expand slip"}
      aria-controls={`${id}-content`} aria-expanded={expanded === true} onClick={() => onExpandedChange(!expanded)}>
      <ChevronDownIcon style={expanded ? { transform: "rotate(180deg)" } : ordinaryTipster && !desktopBrowse ? { transform: "rotate(-90deg)" } : undefined} />
    </ExpandButton>
  </span> : action;
  const inlineAction = variant === "inline-ledger" && !nativeDisclosure ? controlledAction : null;
  const summary = <>
        <h3 data-summary-identity id={headingId ?? `${id}-heading`}>{showNumber && <span>{messages.text("slips.slipTitle", { number: messages.number(index + 1) })}</span>}
          <SlipHeaderDate locale={locale} {...(kickoffAt !== undefined ? { kickoffAt } : {})} {...(publicationDay ? { publicationDay } : {})}
            {...(publishedAt !== undefined ? { publishedAt } : {})} {...(updatedAt !== undefined ? { updatedAt } : {})} />
          {index === 0 && showRank && <span data-rank>{messages.text("slips.topRanked")}</span>}</h3>
        <span data-summary-odds data-summary-fact title={`${messages.text("slips.totalOdds")}: ${totalOdds}`}><span data-fact-label>{messages.text("slips.totalOdds")}</span><strong>{totalOdds}</strong></span>
        {showProbability && <span data-summary-average data-summary-fact title={messages.text("slips.averageHint")}>
          <span data-fact-label aria-hidden="true">{messages.text(fullProbabilityLabel ? averageLabel : shortAverageLabel)}</span><VisuallyHidden>{messages.text(averageLabel)}: </VisuallyHidden>
          <strong>{averageProbabilityText ?? (averageProbability === null ? "Unavailable" : formatSlipProbability(averageProbability, messages))}</strong></span>}
        <span data-summary-count><span aria-hidden="true">{selectionCountLabel ?? messages.plural("slips.selections", selectionCount)}</span>
          <VisuallyHidden>{selectionCountLabel ? `${messages.text("slips.header.matches")}: ${messages.number(selectionCount)}`
            : `${messages.text("slips.selectionCount")}: ${messages.number(selectionCount)}`}</VisuallyHidden></span>
        <span data-summary-status><SlipStatusBadge outcome={outcome} status={status} locale={locale} {...(statusLabel ? { label: statusLabel } : {})} /></span>
        {inlineAction ? <span data-slip-header-action>{inlineAction}</span> : hasHeaderAction && <span data-summary-action-space aria-hidden="true" />}
        {nativeDisclosure && <span data-toggle-chevron aria-hidden="true" />}
  </>;
  const tipsterCardHeader = tipsterHeader && !!leadingContent;
  const guestDesktopHeader = guestHeader && variant === "inline-ledger" && tipsterCardHeader;
  const header = tipsterCardHeader ? <TipsterSlipHeader data-tipster-slip-header data-guest-header={guestHeader ? "" : undefined} data-subscriber-header={subscriberHeader ? "" : undefined} id={headingId ?? `${id}-heading`}>
    <div data-tipster-header-top>
      <div data-tipster-profile>{leadingContent}{guestDesktopHeader && metadataContent}</div>
      <div data-tipster-controls>
        <SlipStatusBadge outcome={outcome} status={status} locale={locale} {...(statusLabel ? { label: statusLabel } : {})} />
        {guestDesktopHeader && afterMetadata}
        {controlledAction}
      </div>
    </div>
    <div data-tipster-metadata>
      <span data-tipster-date><SlipHeaderDate locale={locale} {...(kickoffAt !== undefined ? { kickoffAt } : {})} {...(publicationDay ? { publicationDay } : {})}
        {...(publishedAt !== undefined ? { publishedAt } : {})} {...(updatedAt !== undefined ? { updatedAt } : {})} /></span>
      {!guestDesktopHeader && metadataContent}
      <span data-tipster-odds aria-label={`${messages.text("slips.odds")} ${totalOdds}${showProbability ? `, ${messages.text("slips.probability")} ${averageProbabilityText ?? (averageProbability === null ? "–" : formatSlipProbability(averageProbability, messages))}` : ""}`}>
        <span>{messages.text("slips.odds")}</span><strong>{totalOdds}</strong>{showProbability && <span>({averageProbabilityText ?? (averageProbability === null ? "–" : formatSlipProbability(averageProbability, messages))})</span>}
      </span>
      <span data-tipster-count><span>{messages.text("slips.header.matches")}</span> <strong>{messages.number(selectionCount)}</strong></span>
    </div>
  </TipsterSlipHeader> : desktopBrowse ? <BrowseHeader data-browse-header aria-describedby={`${id}-average-note`}>
    <div data-browse-profile id={headingId ?? `${id}-heading`}>{leadingContent ??
      <h3>{messages.text("slips.slipTitle", { number: messages.number(index + 1) })}</h3>}
      {(kickoffAt !== undefined ? kickoffAt !== null : publicationDay || publishedAt !== undefined || updatedAt !== undefined) && <span data-browse-date>
        <CalendarIcon aria-hidden="true" />
        <SlipHeaderDate locale={locale} {...(kickoffAt !== undefined ? { kickoffAt } : {})} {...(publicationDay ? { publicationDay } : {})}
          {...(publishedAt !== undefined ? { publishedAt } : {})} {...(updatedAt !== undefined ? { updatedAt } : {})} />
      </span>}
    </div>
    <div data-browse-facts>
      <SlipStatusBadge outcome={outcome} status={status} locale={locale} {...(statusLabel ? { label: statusLabel } : {})} />
      <div data-browse-metrics>
        <span>{messages.text("slips.totalOdds")} <strong>{totalOdds}</strong></span>
        <span>{messages.plural("slips.header.matchCount", selectionCount)}</span>
        {showProbability && <span title={messages.text("slips.averageHint")}>
          <span aria-hidden="true">Prob</span><VisuallyHidden>{messages.text("slips.averagePick")}</VisuallyHidden>{" "}
          <strong>{averageProbabilityText ?? (averageProbability === null ? "Unavailable" : formatSlipProbability(averageProbability, messages))}</strong>
        </span>}
      </div>
    </div>
    <div data-browse-actions>{afterMetadata}{controlledAction}</div>
  </BrowseHeader> : variant === "clean-ledger"
    ? <MobileSlipHeader totalOdds={totalOdds} averageProbability={averageProbability} {...(averageProbabilityText !== undefined ? { averageProbabilityText } : {})}
      selectionCount={selectionCount} {...(statusLabel ? { statusLabel } : {})}
      distinguishAverage={distinguishAverage} showProbability={showProbability} showNumber={showNumber}
      index={index} locale={locale} outcome={outcome} status={status} headingId={headingId ?? `${id}-heading`} headerOnly={!nativeDisclosure}
      showRank={showRank} hasAction={!!controlledAction} {...(!nativeDisclosure && controlledAction ? { action: controlledAction } : {})}
      {...((ordinaryTipster || browseHeader) && leadingContent ? { leadingContent } : {})}
      {...(publicationDay ? { publicationDay } : {})} {...(publishedAt !== undefined ? { publishedAt } : {})}
      {...(updatedAt !== undefined ? { updatedAt } : {})} {...(kickoffAt !== undefined ? { kickoffAt } : {})} />
    : nativeDisclosure ? <summary data-slip-toggle data-slip-summary aria-describedby={showProbability ? `${id}-average-note` : undefined}>{summary}</summary>
      : <header data-slip-summary aria-describedby={showProbability ? `${id}-average-note` : undefined}>{summary}</header>;
  const content = <div data-slip-content id={`${id}-content`} hidden={onExpandedChange && !expanded}>
    {hasWholeSlipEstimate && <p data-whole-slip-probability>{messages.text("slips.wholeSlipWinProbability")} <strong>{formatSlipProbability(estimatedProbability, messages)}</strong></p>}
    {children}
  </div>;
  return <CompactCard data-compact-slip={variant} data-slip-id={slipId} data-show-probability={showProbability ? "true" : "false"}
    data-guest-slip={guestHeader ? "" : undefined}
    data-ordinary-tipster={ordinaryTipster && variant === "clean-ledger" ? "" : undefined}
    data-browse-header={browseHeader ? "" : undefined}
    data-tipster-card-header={tipsterCardHeader ? "" : undefined}
    data-phone-shareable={nativeDisclosure && action && !inlineAction ? "" : undefined}>
    {showProbability && variant !== "clean-ledger" && <VisuallyHidden id={`${id}-average-note`}>{messages.text("slips.averageHint")}</VisuallyHidden>}
    {!tipsterCardHeader && !desktopBrowse && !(ordinaryTipster && variant === "clean-ledger") && leadingContent}
    {slipRiskLabel(Number(totalOdds)) && <div data-whole-slip-probability>{slipRiskLabel(Number(totalOdds))}</div>}
    {nativeDisclosure ? <details data-slip-disclosure open={initiallyOpen}>
      {header}
      {content}
    </details> : <>
      {header}
      {!desktopBrowse && !guestDesktopHeader && afterMetadata}
      {content}
    </>}
    {action && !onExpandedChange && !inlineAction && (variant !== "clean-ledger" || nativeDisclosure) && <div data-phone-share-action>{action}</div>}
  </CompactCard>;
}

/** Original selection snapshots are reused by Best slips, generated slips and completed history. */
export function CompactSlip({ slip, index, locale, estimatedProbability, variant = "clean-ledger", initiallyOpen = false, results, matchStates, analysisLinks = true, collapsible = true, showLogos = false, showRank = true,
  publicationDay, outcome: suppliedOutcome, status: suppliedStatus, preMatchExpired, action, footer, ...controls }: {
  slip: BuiltSlip; index: number; locale: string; estimatedProbability?: number | undefined; variant?: CompactSlipVariant; initiallyOpen?: boolean; results?: SlipResultView["results"];
  matchStates?: readonly SlipMatchState[]; analysisLinks?: boolean; collapsible?: boolean; showLogos?: boolean; showRank?: boolean;
  afterMetadata?: ReactNode; expanded?: boolean; onExpandedChange?: (open: boolean) => void;
  outcome?: SlipResultView["outcome"]; status?: SlipStatus; action?: ReactNode;
  preMatchExpired?: boolean; footer?: ReactNode;
} & SlipHeaderPublication) {
  const headingId = useId();
  const currentStates = useRefreshedSlipMatchStates() ?? matchStates;
  const { outcome, status } = slipHeaderState(slip, results, currentStates, suppliedOutcome, suppliedStatus, preMatchExpired, publicationDay !== undefined);
  return <CompactSlipDisclosure totalOdds={slip.totalOdds} averageProbability={slip.averageProbability} estimatedProbability={estimatedProbability} selectionCount={slip.selections.length}
    index={index} locale={locale} variant={variant} initiallyOpen={initiallyOpen} collapsible={collapsible} showRank={showRank} slipId={slip.id} headingId={headingId} outcome={outcome} status={status} action={action} {...controls}
    kickoffAt={earliestSlipKickoff(slip.selections.map(selection => selection.kickoffAt))}>
      <ul data-slip-selections aria-labelledby={headingId}>
        {slip.selections.map((selection, selectionIndex) => {
          const result = results?.find((item) => item.fixtureId === selection.fixtureId);
          return variant === "clean-ledger" ? <CleanLedgerSelection key={selection.fixtureId} selection={selection} position={selectionIndex + 1} locale={locale} analysisLinks={analysisLinks} {...(currentStates ? { matchStates: currentStates } : {})} {...(result ? { result } : {})} />
            : <SelectionRow key={selection.fixtureId} selection={selection} position={selectionIndex + 1} locale={locale} analysisLinks={analysisLinks} showLogos={showLogos} result={result} matchStates={currentStates} />;
        })}
      </ul>
    {footer}
  </CompactSlipDisclosure>;
}
