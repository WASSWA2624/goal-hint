"use client";

import { useId, type ComponentPropsWithRef, type ReactNode } from "react";
import styled, { css } from "styled-components";
import { toUtcIsoString } from "@/domain/calendar";
import type { FeedMatchGroup } from "@/domain/feed-grouping";
import type { FeedLifecyclePhase } from "@/domain/feed-lifecycle-phase";
import type { FixtureSnapshot } from "@/domain/fixture-snapshot";
import { createMessages } from "@/i18n/messages";
import { useMessages } from "@/i18n/use-messages";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import { media } from "@/styles/theme";
import { DesktopContent } from "@/components/ui/layout";
import { ClockIcon } from "@/components/ui/icons";
import { SectionHeader, sectionHeaderMetadata } from "@/components/ui/section-header";
import { CompetitionCountryFlag, CompetitionLogo } from "./competition-media";
import { alignedLedgerStyles, desktopMatchBaseStyles, feedMatchColumns } from "./desktop-match-styles";
import { MatchCardLayoutContext } from "./match-card-layout";

export type MatchCardListProps = Omit<ComponentPropsWithRef<"ul">, "role"> & {
  locale?: string; rowNumberMaximum?: number;
};

const Board = styled.div<{ $indexLength: number }>`
  min-inline-size: 0;
  --match-card-hover: ${({ theme }) => `color-mix(in srgb, ${theme.color.rowHover} 30%, ${theme.color.surface})`};
  /* Root-relative tracks stay identical across bold header digits and regular row digits. */
  ${({ $indexLength }) => $indexLength > 0 && css`--match-index-width: max(var(--gh-size-6), calc(${$indexLength} * var(--gh-size-2) + var(--gh-size-0_5)));`}
  ${media.desktop} {
    ${desktopMatchBaseStyles}
    ${alignedLedgerStyles}
    [data-row-market] > [data-market-label] { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
    [data-row-market] > [data-pick-line] { flex: none; }
    [data-row-odds] { justify-content: flex-start; }
    [data-row-market], [data-row-odds], [data-row-probability] { gap: var(--gh-spacing-0_75); }
    [data-row-odds] > [data-number-label] { flex: none; }
    [data-row-odds] > strong { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; text-align: end; }
    [data-desktop-row][data-row-hide-metrics] {
      --review-centre-width: var(--gh-size-12);
      ${feedMatchColumns}
      [data-row-unlock] { grid-column: span 2; }
      [data-row-status] { padding-inline-start: 0; }
      [data-row-market] { color: ${({ theme }) => theme.color.mutedText}; }
      [data-row-pick] {
        display: flex;
        align-items: center;
        column-gap: var(--gh-spacing-2);
        color: ${({ theme }) => theme.color.link};
        font-weight: var(--gh-weight-bold);
      }
      [data-row-pick] > [data-pick-line] { flex: 0 1 auto; }
      [data-row-pick-odd] { flex: none; white-space: nowrap; }
      [data-row-pick] > [data-no-pick-label] { color: ${({ theme }) => theme.color.mutedText}; font-weight: var(--gh-weight-body); }
    }
    [data-desktop-row][data-manual-selection] {
      --desktop-columns: var(--gh-size-23) var(--gh-size-29) minmax(0, 1fr) var(--gh-size-26) var(--gh-size-40);
      [data-row-status] > [data-manual-pick-actions] { inline-size: 100%; }
      [data-row-status] > [data-manual-pick-actions] button {
        flex: 1 1 0; min-inline-size: 0; padding-inline: var(--gh-spacing-0_75);
        white-space: nowrap; overflow-wrap: normal;
      }
      [data-row-status] > button { inline-size: 100%; min-inline-size: 0; padding-inline: var(--gh-spacing-1);
        white-space: nowrap; overflow-wrap: normal; }
    }
    background: ${({ theme }) => theme.color.page};
    border: 0;
    border-radius: ${({ theme }) => theme.radius.none};
    box-shadow: none;
  }
`;
const List = styled.ul<{ $joined?: boolean }>`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  padding: 0;
  margin: 0;
  list-style: none;
  min-inline-size: 0;
  border: ${({ theme, $joined }) => $joined ? "0" : `${theme.phoneCardFrame.ruleWidth} solid ${theme.phoneCardFrame.separator}`};

  > li { display: grid; min-inline-size: 0; }
  /* A row owns the separator even when its contents change layout or include a wrapper. */
  > li ~ li {
    border-block-start: ${({ theme }) => theme.phoneCardFrame.ruleWidth} solid
      ${({ theme, $joined }) => $joined ? theme.phoneCardFrame.separator : `color-mix(in srgb, ${theme.phoneCardFrame.separator}, ${theme.color.controlBorder} 40%)`};
  }
  > li > :is(article, [data-desktop-row]) {
    border-radius: ${({ theme }) => theme.radius.none};
    background: ${({ theme }) => theme.color.surface};
    ${media.hover} { &:hover { background: var(--match-card-hover); } }
    &:has([data-unlock-card]) { cursor: pointer; }
  }
  > li > article > [data-match-open], > li > [data-desktop-row] > [data-match-analysis-link] { border-radius: inherit; }
  ${media.belowDesktop} {
    /* Keep every match searchable and accessible while deferring offscreen layout.
     * Remember measured heights as visitors scroll; the item shares the card's phone-frame tokens. */
    > li { container-type: inline-size; content-visibility: auto; contain-intrinsic-block-size: auto var(--gh-size-28); }
    > li:has(> article) { box-shadow: ${({ theme }) => theme.phoneCardFrame.shadow}; }
  }
  ${media.desktop} {
    grid-template-columns: minmax(0, 1fr);
    > li { background: ${({ theme }) => theme.color.surface}; }
  }
`;
const Group = styled.section`
  min-inline-size: 0;
  & + &, & + [data-list-divider] { margin-block-start: var(--gh-spacing-5); }
  ${media.phone} {
    & + &, & + [data-list-divider] { margin-block-start: var(--gh-spacing-3); }
    [data-phone-matches-cards] &[data-match-group-kind="kickoff"] + &[data-match-group-kind="kickoff"] {
      margin-block-start: var(--gh-spacing-8);
    }
    [data-phone-matches-cards] &[data-match-group-kind="kickoff"] > [data-match-list] > li:has(+ li) > [data-phone-feed-card] {
      padding-block-end: var(--gh-spacing-5);
    }
  }
`;
const GroupHeader = styled(SectionHeader)`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  padding-block: var(--gh-spacing-1_5);
  background: ${({ theme }) => theme.phoneCardFrame.header};
  border-block-end: ${({ theme }) => theme.phoneCardFrame.ruleWidth} solid ${({ theme }) => theme.phoneCardFrame.separator};
  font-size: var(--gh-font-body);
  ${media.desktop} {
    background: ${({ theme }) => `color-mix(in srgb, ${theme.color.brandSoft} 70%, ${theme.color.surface})`};
  }
  > h2 {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--gh-spacing-0_5) var(--gh-spacing-2);
    min-inline-size: 0;
    font-weight: var(--gh-weight-bold);
    overflow-wrap: anywhere;
  }
`;
const GroupDetail = styled.span`
  ${sectionHeaderMetadata}
  display: inline-flex;
  align-items: center;
  min-inline-size: 0;
  gap: var(--gh-spacing-1);
  font-size: var(--gh-font-caption);
`;
const GroupLeague = styled.span`
  display: inline-flex;
  align-items: center;
  min-inline-size: 0;
  gap: var(--gh-spacing-1);
  > [data-competition-logo] > img { background: ${({ theme }) => theme.mode === "dark" ? theme.media.paper : "transparent"}; }
`;
const GroupKickoff = styled.time`
  display: inline-flex;
  align-items: center;
  gap: var(--gh-spacing-1);
  font-size: var(--gh-font-emphasis);
  font-variant-numeric: tabular-nums;
  > svg {
    flex: none;
    inline-size: var(--gh-size-3);
    block-size: var(--gh-size-3);
    color: ${({ theme }) => theme.color.mutedText};
  }
`;
const GroupCount = styled.span`
  ${sectionHeaderMetadata}
  font-size: var(--gh-font-caption);
  white-space: nowrap;
`;
const Divider = styled.li`
  && {
    display: grid;
    gap: var(--gh-spacing-0_5);
    padding: var(--gh-spacing-2_5) var(--gh-spacing-0_5) var(--gh-spacing-0_5);
    content-visibility: visible;
    contain-intrinsic-block-size: none;
  }
  > h2 { color: ${({ theme }) => theme.color.text}; font-size: ${({ theme }) => theme.typography.scale.emphasis}; }
  > p { color: ${({ theme }) => theme.color.mutedText}; font-size: ${({ theme }) => theme.typography.scale.secondary}; }
  ${media.desktop} {
    && { padding: var(--gh-spacing-2_5) var(--gh-spacing-4); background: ${({ theme }) => theme.color.brandSoft}; }
    > h2 { font-size: var(--gh-font-reading); }
  }
`;

/** A titled break inside the list, such as the start of similar search results. Its heading shares the level of the
 * cards' own titles, so heading navigation meets it between the last exact match and the first similar one. */
export function MatchListDivider({ title, note, as = "li" }: { title: string; note?: string | null; as?: "li" | "div" }) {
  return <Divider as={as} data-list-divider=""><h2>{title}</h2>{note && <p>{note}</p>}</Divider>;
}

/** Select the compact fixture cards below 64rem and the aligned ledger rows above it. */
export function MatchCardList({ locale, rowNumberMaximum, ...props }: MatchCardListProps) {
  return <DesktopContent data-match-section><MatchCardBoard locale={locale} rowNumberMaximum={rowNumberMaximum}>
    <List role="list" data-match-list {...props} />
  </MatchCardBoard></DesktopContent>;
}

/** Keep one responsive layout subscription for every group in Matches. */
export function MatchCardBoard({ locale, rowNumberMaximum, children }: { locale?: string | undefined; rowNumberMaximum?: number | undefined; children: ReactNode }) {
  const desktop = useDesktopLayout();
  const messages = createMessages(locale);
  const indexLabel = rowNumberMaximum !== undefined && Number.isSafeInteger(rowNumberMaximum) && rowNumberMaximum > 0
    ? messages.number(Math.min(rowNumberMaximum, 9_999)) : "";
  return <MatchCardLayoutContext.Provider value={desktop}><Board $indexLength={indexLabel.length} data-match-board>
    {children}
  </Board></MatchCardLayoutContext.Provider>;
}

export function MatchFeedGroup({ group, locale, phase, children }: {
  group: FeedMatchGroup<FixtureSnapshot>; locale: string; phase?: FeedLifecyclePhase | undefined; children: ReactNode;
}) {
  const messages = useMessages(locale), headingId = useId();
  const heading = group.kind === "kickoff" ? group.kickoffAt === null ? messages.text("match.kickoffUnknown") : <>
    <GroupKickoff dateTime={toUtcIsoString(group.kickoffAt)} title={messages.reportingInstant(group.kickoffAt)}>
      <ClockIcon data-feed-group-clock aria-hidden="true" focusable="false" />
      {messages.reportingTime(group.kickoffAt)}
    </GroupKickoff>
    <GroupDetail>{messages.shortKickoffDate(group.kickoffAt, true, "weekday")}</GroupDetail>
  </> : <>
    <GroupLeague><CompetitionLogo country={group.competition.country} url={group.competition.logoUrl} />{group.league}</GroupLeague>
    {group.country && <GroupDetail><CompetitionCountryFlag country={group.competition.country} url={group.competition.countryFlagUrl} />{group.country}</GroupDetail>}
  </>;
  return <Group data-feed-phase={phase} data-feed-group={group.key} data-match-group-kind={group.kind} aria-labelledby={headingId}>
    <GroupHeader data-feed-group-header>
      <h2 id={headingId}>{heading}</h2>
      <GroupCount>{messages.plural("feed.matchCount", group.records.length)}</GroupCount>
    </GroupHeader>
    <List $joined role="list" data-match-list aria-labelledby={headingId}>{children}</List>
  </Group>;
}
