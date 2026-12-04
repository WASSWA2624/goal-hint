"use client";

import type { ReactNode } from "react";
import styled, { css } from "styled-components";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { toUtcIsoString, type UtcInstant } from "@/domain/calendar";
import { countryDisplayName } from "@/domain/country-code";
import type { Messages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { CompetitionCountryFlag, CompetitionLogo } from "./competition-media";
import { singleLineCardText } from "./fitted-card-text";

/** Match feed entries and compact slip selections share the same header and team rows. */
export const mobileMatchCardStyles = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "meta status" "teams teams" "facts facts";
  align-items: center;
  gap: var(--gh-spacing-1) var(--gh-spacing-1_5);
  min-inline-size: 0;
  padding: var(--gh-spacing-2);
  color: ${({ theme }) => theme.color.text};
  font-family: ${({ theme }) => theme.typography.family};
  font-size: var(--gh-font-body);
  line-height: var(--gh-leading-label);

  [data-desktop-only] { display: none; }
  [data-ledger-meta] {
    display: grid; grid-area: meta;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--gh-spacing-1);
    min-inline-size: 0;
    overflow: hidden;
    [data-match-copy] { --match-copy-hit-block-end: 0px; }
  }
  [data-mobile-kickoff] {
    display: flex; align-items: center;
    gap: var(--gh-spacing-1);
    color: ${({ theme }) => theme.color.mutedText};
    font-size: var(--gh-font-secondary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    time {
      display: flex; flex-wrap: wrap; min-inline-size: 0;
      gap: var(--gh-spacing-0_5) var(--gh-spacing-1);
    }
  }
  &[data-feed-grouping="league"] [data-mobile-kickoff] { font-size: var(--gh-font-body); }
  [data-ledger-meta] [data-match-number] {
    display: grid; flex: none; place-items: center;
    inline-size: var(--gh-size-4_5); block-size: var(--gh-size-4_5);
    background: ${({ theme }) => theme.color.brandSoft};
    color: ${({ theme }) => theme.color.link};
    font-size: min(var(--gh-font-section), calc(var(--gh-font-displaySmall) / var(--match-number-digits, 1)));
    font-weight: var(--gh-weight-bold);
    line-height: var(--gh-leading-solid);
  }
  [data-mobile-competition] {
    display: flex; align-items: center;
    gap: var(--gh-spacing-1);
    min-inline-size: 0;
    color: ${({ theme }) => theme.color.mutedText};
    font-size: var(--gh-font-caption);
  }
  [data-mobile-country], [data-mobile-league] { display: contents; }
  [data-mobile-country] > [data-country-flag], [data-mobile-league] > [data-competition-logo] { display: none; }
  [data-competition-separator] { flex: none; }
  [data-country-name], [data-league-name] { ${singleLineCardText} }
  [data-country-name] { flex: 0 1 auto; max-inline-size: 50%; }
  [data-league-name] { flex: 1 1 0; }

  [data-mobile-teams] {
    display: grid; grid-area: teams;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: "home home-score" "away away-score";
    align-items: center;
    gap: var(--gh-spacing-0_5) var(--gh-spacing-1_5);
    margin: 0;
    min-inline-size: 0;
    --gh-logo-size: var(--gh-size-4);
    --gh-logo-font: var(--gh-size-2);
  }
  [data-mobile-teams] > [data-team-side] {
    display: flex; align-items: center; gap: var(--gh-spacing-1_25);
    min-inline-size: 0; text-align: start;
  }
  [data-mobile-teams] > [data-team-side="home"] { grid-area: home; }
  [data-mobile-teams] > [data-team-side="away"] { grid-area: away; }
  [data-mobile-teams] [data-team-name] {
    flex: 1;
    ${singleLineCardText}
    font-size: var(--gh-font-reading);
    font-weight: var(--gh-weight-semibold);
  }
  [data-mobile-teams] [data-team-name]:has(+ [data-team-copy]) { flex: 0 1 auto; }
  [data-mobile-teams] [data-standing="ahead"] [data-team-name] { font-weight: var(--gh-weight-bold); }
  [data-mobile-teams] [data-result="loss"], [data-mobile-teams] [data-loss] { color: ${({ theme }) => theme.color.mutedText}; }
  [data-mobile-score], [data-mobile-score] :is([data-match-state], [data-score]) { display: contents; }
  [data-mobile-score] [data-score-home] { grid-area: home-score; }
  [data-mobile-score] [data-score-away] { grid-area: away-score; }
  [data-mobile-score] :is([data-score-home], [data-score-away]) { justify-self: end; text-align: end; }
  [data-mobile-score] :is([data-ledger-versus], [data-score-separator], [data-score-unavailable], [data-score-clock], [data-match-phase]) { display: none; }

  [data-mobile-prediction-row] {
    display: flex; grid-area: facts; align-items: baseline;
    gap: var(--gh-spacing-1_25);
    min-inline-size: 0;
    font-size: var(--gh-font-secondary);
    font-variant-numeric: tabular-nums;
  }
  [data-mobile-pick-method], [data-mobile-pick-probability] { display: contents; }
  [data-mobile-pick-probability] {
    :is([data-pick-selection], [data-pick-probability]) { font-weight: var(--gh-weight-heavy); }
    [data-pick-confidence] { font-weight: var(--gh-weight-body); }
  }
  :is([data-mobile-prediction-row], [data-mobile-pick-method], [data-mobile-pick-probability]) {
    > [data-ledger-field="market"] { flex: 0 2 auto; }
    > [data-ledger-field="prediction"] { flex: 0 1 auto; color: ${({ theme }) => theme.color.link}; }
    > :is([data-ledger-field="market"], [data-no-pick-label]) { color: ${({ theme }) => theme.color.mutedText}; }
    > :is([data-ledger-field="market"], [data-ledger-field="prediction"], [data-no-pick-label]) { ${singleLineCardText} }
    > [data-forecast-source] { align-self: center; }
    > :is([data-leg-probability], [data-leg-odds]) { flex: none; white-space: nowrap; }
  }
  [data-mobile-prediction-row] > [data-match-pick-odd] { margin-inline-start: var(--gh-spacing-1); }
  [data-leg-odds] { margin-inline-start: auto; }
  [data-leg-odds] [data-number-label] { color: ${({ theme }) => theme.color.mutedText}; }

  > [data-stack-result] {
    display: flex; grid-area: status; align-self: start; justify-content: flex-end; justify-self: end; min-inline-size: 0;
    [data-match-status] { inline-size: auto; min-block-size: var(--gh-size-5); font-size: var(--gh-font-caption); }
    [data-flat-match-status] { font-size: var(--gh-font-secondary); }
  }

  ${media.phone} {
    padding-block: var(--gh-spacing-1);
    row-gap: var(--gh-spacing-0_5);
    [data-ledger-meta] { row-gap: var(--gh-spacing-0_5); }
    [data-mobile-teams] { row-gap: 0; }
  }
`;

/** The grouped prediction's odds align with the card's phone end edge. */
export const groupedPhoneMatchCardStyles = css`
  grid-template-columns: minmax(0, 1fr) fit-content(40%);

  [data-mobile-score] :is([data-score-home], [data-score-away]) { margin-inline-end: 0; }

  [data-phone-facts-aligned] {
    > [data-market-label] {
      flex: 1 1 0;
      min-inline-size: var(--gh-size-4);
    }

    [data-mobile-pick-probability],
    [data-mobile-pick-method] {
      display: flex;
      align-items: baseline;
      min-inline-size: 0;
      gap: var(--gh-spacing-0_75);
    }
    [data-mobile-pick-method] > [data-forecast-source] { align-self: baseline; }
    [data-mobile-pick-method] > [data-pick-selection] {
      overflow: visible;
      white-space: normal;
      overflow-wrap: anywhere;
    }
    > [data-match-pick-odd] { flex: none; margin-inline-start: 0; }
  }
`;

/** Keep the team lines compact while their copy targets extend away from the shared edge. */
export const compactPhoneMatchSpacing = css`
  --match-team-line-size: calc(var(--gh-size-5) + var(--gh-spacing-0_25));
  --match-copy-block-margin: calc(var(--match-team-line-size) - var(--form-control-height));
  row-gap: var(--gh-spacing-0_25);

  [data-ledger-meta] { align-self: end; }
  [data-ledger-meta] [data-match-copy] { z-index: var(--gh-layer-control); }
  [data-mobile-teams] { row-gap: var(--gh-spacing-0_25); }
  [data-mobile-teams] > [data-team-side] { min-block-size: var(--match-team-line-size); }
  [data-mobile-teams] [data-team-name] { line-height: var(--match-team-line-size); }
  [data-mobile-score] :is([data-score-home], [data-score-away]) { line-height: var(--match-team-line-size); }
  [data-mobile-prediction-row] { line-height: var(--gh-size-5_5); }

  [data-team-side="home"] > [data-team-copy] {
    align-items: end;
    margin-block-start: var(--match-copy-block-margin);
    > svg { margin-block-end: var(--gh-spacing-0_5); }
  }
  [data-team-side="away"] > [data-team-copy] {
    align-items: start;
    margin-block-end: var(--match-copy-block-margin);
    > svg { margin-block-start: var(--gh-spacing-0_5); }
  }
`;

/** Refine the Matches feed on phones while preserving the shared copy control boxes. */
export const phoneMatchesCardStyles = css`
  --match-copy-block-gap: 0px;
  row-gap: var(--gh-spacing-0_25);

  &:not([data-feed-grouping="kickoff"]):has([data-team-side="home"] > [data-team-copy]):has([data-team-side="away"] > [data-team-copy]) {
    --match-copy-block-gap: var(--gh-spacing-0_5);
  }
  [data-mobile-teams] { row-gap: var(--match-copy-block-gap); }
  &[data-feed-grouping="kickoff"] { ${compactPhoneMatchSpacing} }
  &:not([data-feed-grouping="kickoff"]) [data-mobile-teams]:has([data-team-side="home"] > [data-team-copy]) {
    > [data-team-side="home"], [data-score-home] { --match-team-offset: calc(-1 * var(--gh-spacing-0_75)); }
  }
  &:not([data-feed-grouping="kickoff"]) [data-mobile-teams]:has([data-team-side="away"] > [data-team-copy]) {
    > [data-team-side="away"], [data-score-away] {
      --match-team-offset: calc(-1 * (var(--gh-spacing-2) + var(--match-copy-block-gap)));
    }
  }
  [data-team-side] > :is([data-team-logo], [data-team-name]), [data-team-copy] > svg {
    translate: 0 var(--match-team-offset, 0px);
  }
  [data-team-copy] > svg { pointer-events: none; }
  [data-mobile-score] :is([data-score-home], [data-score-away]) {
    /* Keep a consistent offset near the odds colon, even when odds are absent. */
    margin-inline-end: var(--gh-size-8);
    font-size: var(--gh-font-subheading);
    font-weight: var(--gh-weight-heavy);
    translate: 0 var(--match-team-offset, 0px);
  }

  &:not([data-feed-grouping="kickoff"]):has([data-mobile-prediction-row]) { padding-block-end: var(--gh-spacing-3); }
  &:not([data-feed-grouping="kickoff"]):has([data-team-side="away"] > [data-team-copy]) [data-mobile-prediction-row] {
    /* Use the space below the away label inside its full-height copy control. */
    margin-block-start: calc(-1 * (var(--gh-spacing-2_5) + var(--match-copy-block-gap)));
  }
`;

const LeagueCopyLine = styled.span`
  display: flex;
  align-items: center;
  gap: var(--gh-spacing-1);
  min-inline-size: 0;
  &[data-mobile-league-copy] [data-league-name] { flex: 0 1 auto; }
`;

export function MobileMatchKickoff({ kickoff, messages, prefix, desktopDateWithYear = false, copyAction }: {
  kickoff: UtcInstant | null; messages: Messages; prefix?: ReactNode; desktopDateWithYear?: boolean; copyAction?: ReactNode;
}) {
  return <div data-ledger-kickoff data-mobile-kickoff>
    {prefix}
    {kickoff === null ? <span data-kickoff-unknown data-mobile-date>{messages.text("match.kickoffUnknown")}</span>
      : <time data-kickoff dateTime={toUtcIsoString(kickoff)} title={messages.reportingInstant(kickoff)}>
        <VisuallyHidden>{messages.text("match.kickoff")}: </VisuallyHidden>
        <span data-kickoff-date data-date data-mobile-date data-mobile-only={desktopDateWithYear ? "" : undefined}>{messages.shortKickoffDate(kickoff, true, "weekday")}</span>
        {desktopDateWithYear && <span data-desktop-only data-desktop-kickoff-date>{messages.shortKickoffDate(kickoff, true, "numeric")}</span>}
        <span data-kickoff-time data-clock data-mobile-clock>{messages.kickoffTime(kickoff)}</span>
      </time>}
    {copyAction}
  </div>;
}

export function MobileMatchCompetition({ league, country, logo, flag, offline = false, allowLocalLogo = false, prefix, copyAction }: {
  league: string; country: string | null | undefined; logo: string | null | undefined; flag?: string | null; offline?: boolean;
  allowLocalLogo?: boolean; prefix?: ReactNode; copyAction?: ReactNode;
}) {
  const countryName = countryDisplayName(country);
  const leagueName = <span data-league-name data-ledger-name title={league}>{league}</span>;
  return <div data-ledger-competition data-mobile-competition>
    {prefix}
    {(countryName || flag) && <span data-ledger-country data-mobile-country data-country>
      <CompetitionCountryFlag country={country} url={flag} offline={offline} />
      {countryName && <span data-country-name title={countryName}>{countryName}</span>}
    </span>}
    {countryName && <span data-mobile-only data-competition-separator aria-hidden="true">-</span>}
    <span data-ledger-league data-mobile-league data-competition>
      <CompetitionLogo url={offline ? null : logo} country={country} allowLocal={allowLocalLogo} />
      {copyAction ? <LeagueCopyLine data-mobile-league-copy>{leagueName}{copyAction}</LeagueCopyLine> : leagueName}
    </span>
  </div>;
}

export function MobileMatchup({ home, away, center, heading, id }: {
  home: ReactNode; away: ReactNode; center?: ReactNode; heading?: string; id?: string;
}) {
  const Container = heading ? "h4" : "div";
  return <Container data-ledger-teams data-mobile-teams data-teams id={id} aria-label={heading}>
    {home}
    <span data-mobile-score>{center ?? <span data-mobile-versus data-ledger-versus data-versus aria-hidden="true">VS</span>}</span>
    {away}
  </Container>;
}

export function MobileMatchPrediction({ market, pick, source, probability, odds, title, description, id, note, reason, pickState, alignPhoneFacts = false }: {
  market?: string; pick?: string; source?: ReactNode; probability?: ReactNode; odds?: ReactNode;
  title?: string | undefined; description?: string; id?: string; note?: string | undefined; reason?: string | null; pickState?: string;
  alignPhoneFacts?: boolean;
}) {
  const marketLabel = market && <span data-ledger-field="market" data-market-label title={market} aria-hidden={description ? true : undefined}>{market}</span>;
  const pickLabel = pick && <strong data-ledger-field="prediction" data-pick-label data-pick-selection title={title ?? pick} aria-hidden={description ? true : undefined}>{pick}</strong>;
  const probabilityLabel = probability && <span data-ledger-field="probability" data-leg-probability>{probability}</span>;
  return <div data-ledger-facts data-mobile-facts data-mobile-prediction-row data-pick-state={pickState}
    data-phone-facts-aligned={alignPhoneFacts || undefined} id={id} title={title}>
    {description && <VisuallyHidden>{description}</VisuallyHidden>}
    {marketLabel}
    {alignPhoneFacts ? <span data-mobile-pick-probability>
      <span data-mobile-pick-method>{source}{pickLabel}</span>{probabilityLabel && <> {probabilityLabel}</>}
    </span> : <>{source}{pickLabel}{probabilityLabel}</>}
    {odds}
    {note && <span data-no-pick-label data-ledger-field="prediction" data-no-pick={reason ?? undefined}>{note}</span>}
  </div>;
}
