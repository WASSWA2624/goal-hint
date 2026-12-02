"use client";

import { AppLoading } from "@/components/navigation/navigation-progress";

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import styled, { css, type DefaultTheme } from "styled-components";
import { CheckIcon, ChevronRightIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { ClockIcon } from "@/components/match/match-icons";
import { TeamLogo } from "@/components/match/team-logo";
import { pageOf } from "@/domain/match-insight-presentation";
import type { FormLetter, LiveStanding } from "@/domain/match-details";
import type { SubscriptionOffer } from "@/domain/subscription-offer";
import type { MatchDetailResponse } from "@/domain/match-detail";
import type { InsightsPreview } from "@/domain/match-insights";
import { defaultMatchView, type MatchView } from "@/domain/match-view";
import { createMessages } from "@/i18n/messages";
import { media, type AccentName } from "@/styles/theme";
import { desktopContentPadding } from "@/components/ui/layout";
import type { ViewNavigation, ViewUpdate } from "./use-match-view";

export type Messages = ReturnType<typeof createMessages>;
/** Values that change only with the data, never with the view. */
export type StableDetails = Readonly<{
  showAccount?: boolean; offer?: SubscriptionOffer | null;
  data: MatchDetailResponse; preview: InsightsPreview | null; locale: string; messages: Messages;
  go: (next: MatchView, mode?: ViewNavigation) => void; update: ViewUpdate;
  home: string; away: string; fixtureId: string; history: ReactNode;
}>;
export type DetailsContextValue = StableDetails & Readonly<{ view: MatchView }>;
const DetailsContext = createContext<StableDetails | null>(null);
export const DetailsProvider = DetailsContext.Provider;
/** The view as one card sees it; closed cards receive a value that only changes with the open section. */
const ViewContext = createContext<MatchView>(defaultMatchView);
export const ViewProvider = ViewContext.Provider;
/** For components that read no view: they skip every view-only change. Handlers use `update`. */
export function useStableDetails(): StableDetails {
  const value = useContext(DetailsContext);
  if (!value) throw new Error("Match details context is missing.");
  return value;
}
export function useDetails(): DetailsContextValue {
  return { ...useStableDetails(), view: useContext(ViewContext) };
}

export const desktop = media.desktop;
/** One step of the compact type scale (theme.typography.scale). */
export const size = (step: keyof DefaultTheme["typography"]["scale"]) => ({ theme }: { theme: DefaultTheme }) => theme.typography.scale[step];
export const focusRing = css`
  &:focus-visible { outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus}; outline-offset: var(--gh-size-0_5); }
`;
/** Focus targets clear the sticky desktop header and the phone tab bar. */
export const scrollClearance = css`
  scroll-margin-block: var(--gh-size-3) var(--gh-size-18);
  ${media.desktop} { scroll-margin-block: var(--gh-size-20) var(--gh-size-4); }
`;

/**
 * A section drawer: one ruled row (icon, title, one-line summary, chevron) in a list; opening it reveals the
 * section beneath the row. Phones run the list full bleed; desktop frames it in the page column.
 */
export const Card = styled.section`
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  min-inline-size: 0;
  padding: 0 ${({ theme }) => theme.layout.gutter};
  background: ${({ theme }) => theme.color.surface};
  border-block-end: 0;
  container: details-card / inline-size;
  ${scrollClearance}
  &[data-open] { padding-block-end: var(--gh-spacing-3); }
  /* Server-rendered open by the desktop default: phones show the row alone until they hydrate and close it. */
  ${media.belowDesktop} { &[data-open-by-default] { padding-block-end: 0; > div[id] { display: none; } } }
  ${desktop} {
    &[data-open] { padding-block-end: var(--gh-spacing-4); }
  }
  ${desktopContentPadding(true)}
`;

/** A premium drawer keeps the established row height and rule, with one plain line. */
export const PremiumRow = styled(Card)`min-block-size: var(--gh-size-11_5); align-content: center;`;

const HeadRow = styled.div`
  display: flex;
  align-items: center;
  gap: var(--gh-spacing-2);
  min-inline-size: 0;
  > h2 { flex: 1; min-inline-size: 0; margin: 0; font-size: inherit; }
`;
/**
 * Drawer row: plain teal icon, title, summary and a chevron that points down to open. Phones push the summary
 * to the end of the row; desktop gives the title its own column so every summary starts at the same line.
 */
const HeadButton = styled.button`
  display: flex;
  align-items: center;
  gap: var(--gh-spacing-2_5);
  inline-size: 100%;
  min-block-size: var(--form-control-height);
  padding: 0;
  color: ${({ theme }) => theme.color.text};
  background: none;
  border: 0;
  font: inherit;
  text-align: start;
  cursor: pointer;
  ${focusRing}
  > span[data-icon] { display: inline-grid; flex: none; place-items: center; inline-size: var(--gh-size-5); block-size: var(--gh-size-5); color: ${({ theme }) => theme.color.brand}; font-size: var(--gh-font-title); }
  > span[data-title] { flex: none; min-inline-size: 0; font-size: ${size("emphasis")}; font-weight: ${({ theme }) => theme.typography.weight.bold}; line-height: var(--gh-leading-snug); white-space: nowrap; }
  > small { min-inline-size: 0; margin-inline-start: auto; overflow: hidden; color: ${({ theme }) => theme.color.mutedText}; font-size: ${size("secondary")}; text-align: end; white-space: nowrap; text-overflow: ellipsis; }
  @container details-card (max-width: ${({ theme }) => theme.viewport[16]}) {
    > span[data-title] { flex-shrink: 1; white-space: normal; }
    > small { display: none; }
  }
  > svg:last-child { flex: none; margin-inline-start: auto; color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-reading); transform: rotate(90deg); transition: transform ${({ theme }) => theme.motion.surface} ${({ theme }) => theme.motion.easing}; }
  > small + svg:last-child { margin-inline-start: 0; }
  &[aria-expanded="true"] > svg:last-child { transform: rotate(-90deg); color: ${({ theme }) => theme.color.accent.blue.solid}; }
  ${media.hover} { &:hover > span[data-title] { color: ${({ theme }) => theme.color.accent.blue.text}; } }
  ${desktop} {
    display: grid;
    grid-template-columns: var(--gh-size-5) minmax(var(--gh-size-40), var(--gh-size-54)) minmax(0, 1fr) var(--gh-size-4);
    gap: var(--gh-spacing-3);
    min-block-size: var(--form-control-height);
    > span[data-title] { font-size: var(--gh-font-reading); }
    > small { grid-column: 3; margin: 0; font-size: ${size("body")}; text-align: start; }
    > svg:last-child { grid-column: 4; justify-self: end; }
  }
  @media (prefers-reduced-motion: reduce) { > svg:last-child { transition: none; } }
`;
export const IconBadge = styled.span<{ $accent: AccentName }>`
  display: inline-grid;
  flex: none;
  place-items: center;
  inline-size: var(--gh-size-5);
  block-size: var(--gh-size-5);
  color: ${({ theme, $accent }) => theme.color.accent[$accent].solid};
  background: ${({ theme, $accent }) => theme.color.accent[$accent].soft};
  border-radius: ${({ theme }) => theme.radius.small};
  font-size: ${size("secondary")};
  ${desktop} { inline-size: var(--gh-size-6_5); block-size: var(--gh-size-6_5); font-size: var(--gh-font-reading); }
`;

/** The section heading is a disclosure button; extra header controls sit beside it, never inside. */
export function CardHeader({ icon, title, meta, open, controls, onToggle, headingId, buttonRef, children }: {
  icon: ReactNode; title: string; meta?: ReactNode; open: boolean; controls: string; onToggle: () => void;
  headingId: string; buttonRef?: Ref<HTMLButtonElement>; children?: ReactNode;
}) {
  return <HeadRow>
    <h2 id={headingId}>
      <HeadButton ref={buttonRef} type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
        <span data-icon aria-hidden="true">{icon}</span><span data-title>{title}</span>{meta && <small>{meta}</small>}<ChevronRightIcon />
      </HeadButton>
    </h2>
    {children}
  </HeadRow>;
}

/** Text-like action; its arrow icon flows with the last line of wrapped text. */
export const LinkButton = styled.button`
  display: inline;
  justify-self: start;
  text-align: start;
  min-block-size: var(--form-control-height);
  padding: 0;
  color: ${({ theme }) => theme.color.accent.blue.solid};
  background: none;
  border: 0;
  font: inherit;
  font-size: ${size("secondary")};
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  cursor: pointer;
  > svg { margin-inline-start: var(--gh-spacing-1); font-size: ${size("emphasis")}; vertical-align: calc(-1 * var(--gh-relativeSize-0_15)); }
  ${media.hover} { &:hover { text-decoration: underline; } }
  ${focusRing}
`;

export const Breadcrumb = styled.nav`
  min-inline-size: 0;
  color: ${({ theme }) => theme.color.mutedText};
  font-size: ${size("caption")};
  > ol { display: flex; flex-wrap: wrap; gap: var(--gh-spacing-0_5) var(--gh-spacing-1_5); margin: 0; padding: 0; list-style: none; }
  > ol > li { display: inline-flex; gap: var(--gh-spacing-1_5); min-inline-size: 0; }
  > ol > li + li::before { content: "/"; color: ${({ theme }) => theme.color.border}; }
  button { padding: 0; color: ${({ theme }) => theme.color.accent.blue.solid}; background: none; border: 0; font: inherit; cursor: pointer; ${focusRing} }
  [aria-current] { color: ${({ theme }) => theme.color.text}; font-weight: ${({ theme }) => theme.typography.weight.bold}; overflow-wrap: anywhere; }
  /* An open drawer already names its section, so the trail shows only inside an item. */
  &[data-shallow] { display: none; }
  ${desktop} { font-size: ${size("secondary")}; }
`;
export function Crumbs({ items, shallow = false }: { items: readonly { label: string; onSelect?: () => void }[]; shallow?: boolean }) {
  const { messages } = useStableDetails();
  return <Breadcrumb aria-label={messages.text("details.breadcrumb")} data-shallow={shallow || undefined}>
    <ol>{items.map((item, index) => <li key={index}>
      {item.onSelect ? <button type="button" onClick={item.onSelect}>{item.label}</button> : <span aria-current="location">{item.label}</span>}
    </li>)}</ol>
  </Breadcrumb>;
}

/** Heading of an opened panel; receives focus when the panel opens. */
export const PanelHeading = styled.h3`
  margin: 0;
  font-size: ${size("emphasis")};
  line-height: var(--gh-leading-heading);
  outline: none;
  overflow-wrap: anywhere;
  ${scrollClearance}
  ${desktop} { font-size: var(--gh-font-subheading); }
`;
/** Focus target for an opened section whose visible title is already the card heading. */
export const HiddenHeading = styled.h3`
  position: absolute;
  inline-size: var(--gh-size-0_25);
  block-size: var(--gh-size-0_25);
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  outline: none;
`;
export const Panel = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--gh-spacing-2_5);
  min-inline-size: 0;
  padding-block-start: var(--gh-spacing-2);
  border-block-start: 0;
`;
export const PanelBar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--gh-spacing-1_5) var(--gh-spacing-2_5);
  min-inline-size: 0;
`;

/** Filter choices: real buttons with pressed state, scrolling inside their own row when long. */
export const Choices = styled.div`
  display: flex;
  gap: var(--gh-spacing-1);
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: var(--gh-spacing-0_5);
  overflow-x: auto;
  scrollbar-width: none;
  &::-webkit-scrollbar { display: none; }
  > button {
    flex: none;
    min-block-size: var(--form-control-height);
    padding-inline: var(--gh-spacing-2_25);
    color: ${({ theme }) => theme.color.text};
    background: ${({ theme }) => theme.color.surfaceMuted};
    border: 0;
    border-radius: ${({ theme }) => theme.radius.control};
    font: inherit;
    font-size: ${size("caption")};
    font-weight: ${({ theme }) => theme.typography.weight.medium};
    white-space: nowrap;
    cursor: pointer;
    ${focusRing}
    ${media.hover} { &:hover {  } }
    &[aria-pressed="true"] { color: ${({ theme }) => theme.color.onBrand}; background: ${({ theme }) => theme.color.accent.blue.solid}; font-weight: ${({ theme }) => theme.typography.weight.bold}; }
    ${desktop} { font-size: ${size("secondary")}; }
  }
`;
export function ChoiceGroup<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  return <Choices role="group" aria-label={label}>
    {options.map((option) => <button key={String(option.value)} type="button" aria-pressed={option.value === value}
      onClick={() => { if (option.value !== value) onChange(option.value); }}>{option.label}</button>)}
  </Choices>;
}

export const Note = styled.p`
  margin: 0;
  color: ${({ theme }) => theme.color.mutedText};
  font-size: ${size("secondary")};
  line-height: var(--gh-leading-reading);
  ${desktop} { font-size: ${size("body")}; }
`;
export const Strong = styled.strong`font-weight: ${({ theme }) => theme.typography.weight.bold};`;

/** Section-level loading and failure; the preview above stays visible and only this section retries. */
export function SectionState({ loading, error, onRetry }: { loading: boolean; error: boolean; onRetry: () => void }) {
  const { messages } = useStableDetails();
  if (error) return <Note role="alert">{messages.text("details.sectionFailed")}{" "}
    <LinkButton type="button" onClick={onRetry}>{messages.text("feed.retry")}</LinkButton></Note>;
  return <AppLoading active={loading} />;
}

/** The fill width is a custom property, so every value shares one class per accent and direction. */
const Track = styled.span<{ $accent?: AccentName; $reverse?: boolean }>`
  position: relative;
  display: block;
  flex: 1;
  min-inline-size: var(--gh-size-8);
  block-size: var(--gh-size-1_5);
  overflow: hidden;
  background: ${({ theme }) => theme.color.surfaceMuted};
  border-radius: ${({ theme }) => theme.radius.small};
  &::after {
    content: "";
    position: absolute;
    inset-block: 0;
    ${({ $reverse }) => $reverse ? "inset-inline-end: 0;" : "inset-inline-start: 0;"}
    inline-size: calc(var(--track, 0) * 100%);
    background: ${({ theme, $accent = "orange" }) => theme.color.accent[$accent].gradient};
    border-radius: ${({ theme }) => theme.radius.small};
  }
`;
/** A probability or comparison bar; `value` is clamped to 0–1. */
export function Bar({ value, style, ...rest }: { value: number; $accent?: AccentName; $reverse?: boolean } & HTMLAttributes<HTMLSpanElement>) {
  return <Track {...rest} style={{ ...style, "--track": Math.max(0, Math.min(1, value)) } as CSSProperties} />;
}

const LetterChip = styled.abbr<{ $letter: FormLetter }>`
  display: inline-grid;
  place-items: center;
  inline-size: var(--gh-size-4_5);
  block-size: var(--gh-size-4_5);
  color: ${({ theme, $letter }) => $letter === "D" ? theme.color.text : theme.color.onBrand};
  background: ${({ theme, $letter }) => $letter === "W" ? theme.color.accent.emerald.solid : $letter === "L" ? theme.color.accent.red.solid : theme.color.border};
  border-radius: ${({ theme }) => theme.radius.circle};
  font-size: ${size("micro")};
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  text-decoration: none;
  cursor: default;
`;
const Letters = styled.span`display: inline-flex; flex-wrap: wrap; gap: var(--gh-spacing-0_75);`;
/** W/D/L letters, oldest first, with full words for assistive technology. */
export function FormLetters({ letters, label }: { letters: readonly FormLetter[]; label: string }) {
  const { messages } = useStableDetails();
  if (letters.length === 0) return <Note>{messages.text("details.noResults")}</Note>;
  return <Letters role="img" aria-label={`${label}: ${letters.map((letter) => messages.text(`details.result.${letter}`)).join(", ")}`}>
    {letters.map((letter, index) => <LetterChip key={index} $letter={letter} title={messages.text(`details.result.${letter}`)} aria-hidden="true">{letter}</LetterChip>)}
  </Letters>;
}

const MiniBars = styled.span`
  display: inline-flex;
  gap: var(--gh-spacing-0_5);
  vertical-align: calc(-1 * var(--gh-size-0_25));
  > i { inline-size: var(--gh-size-1_5); block-size: var(--gh-size-2_75); background: ${({ theme }) => theme.color.border}; }
  > i[data-letter="W"] { background: ${({ theme }) => theme.color.accent.emerald.solid}; }
  > i[data-letter="L"] { background: ${({ theme }) => theme.color.accent.red.solid}; }
`;
/** Five W/D/L ticks for a one-line drawer summary, oldest first; the label carries the words. */
export function MiniForm({ letters, label }: { letters: readonly FormLetter[]; label: string }) {
  const { messages } = useStableDetails();
  if (letters.length === 0) return null;
  return <MiniBars role="img" aria-label={`${label}: ${letters.map((letter) => messages.text(`details.result.${letter}`)).join(", ")}`}>
    {letters.map((letter, index) => <i key={index} data-letter={letter} />)}
  </MiniBars>;
}

const StandingMark = styled.span<{ $standing: LiveStanding }>`
  display: inline-flex;
  align-items: center;
  gap: var(--gh-spacing-0_75);
  color: ${({ theme, $standing }) => theme.color.outcome[$standing === "on-track" ? "correct" : "pending"].text};
  font-size: ${size("caption")};
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  white-space: nowrap;
  > svg { flex: none; font-size: var(--gh-font-emphasis); }
  &[data-compact] {
    display: inline-grid;
    place-items: center;
    inline-size: var(--gh-size-4_5);
    block-size: var(--gh-size-4_5);
    color: ${({ theme, $standing }) => $standing === "on-track" ? theme.color.onBrand : theme.color.outcome.pending.text};
    background: ${({ theme, $standing }) => $standing === "on-track" ? theme.color.outcome.correct.text : theme.color.outcome.pending.background};
    > svg { font-size: var(--gh-font-secondary); }
  }
`;
/** A live pick as it stands: a check when the current score satisfies it, a clock when it does not yet. */
export function Standing({ standing, compact = false }: { standing: LiveStanding; compact?: boolean }) {
  const { messages } = useStableDetails();
  const text = messages.text(`details.standing.${standing}`);
  return <StandingMark $standing={standing} data-standing={standing} data-compact={compact || undefined}
    title={compact ? messages.text("details.standingLabel", { standing: text }) : undefined}>
    {standing === "on-track" ? <CheckIcon aria-hidden="true" /> : <ClockIcon aria-hidden="true" />}
    {compact ? <VisuallyHidden>{messages.text("details.standingLabel", { standing: text })}</VisuallyHidden> : text}
  </StandingMark>;
}

const CrestBox = styled.span<{ $size: number }>`
  --gh-logo-size: ${({ $size }) => `${$size}px`};
  --gh-logo-font: ${({ $size }) => `${Math.max(9, Math.round($size / 2.6))}px`};
  --gh-logo-radius: 50%;
  display: inline-flex;
  flex: none;
`;
export function Crest({ name, url, size = 20, eager = false }: { name: string | null; url: string | null | undefined; size?: number; eager?: boolean }) {
  return <CrestBox $size={size}><TeamLogo name={name} url={url ?? undefined} eager={eager} size={size} /></CrestBox>;
}

/** Keep the addressable starting page and grow only the visible window within that section. */
export function useDetailListPages<T>(view: MatchView, items: readonly T[], pageSize: number) {
  const { fixtureId } = useStableDetails();
  const key = JSON.stringify([fixtureId, view.section, view.page, view.tab, view.team, view.venue, view.window, view.competition]);
  const [loaded, setLoaded] = useState({ key, additionalPages: 0 });
  const additionalPages = loaded.key === key ? loaded.additionalPages : 0;
  if (loaded.key !== key) setLoaded({ key, additionalPages });
  const page = pageOf(items, view.page, pageSize, additionalPages);
  return { items: page.items, more: {
    scope: key,
    hasMore: page.page + additionalPages < page.pages,
    onShowMore: () => setLoaded({ key, additionalPages: additionalPages + 1 }),
  } };
}

/** Rows that open nested panels are buttons laid out as compact grids. */
export const RowList = styled.ul`
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
  > li + li { border-block-start: 0; }
`;
export const RowButton = styled.button`
  display: grid;
  align-items: center;
  gap: var(--gh-spacing-1_5);
  inline-size: 100%;
  min-block-size: var(--form-control-height);
  padding: var(--gh-spacing-1) var(--gh-spacing-1);
  color: ${({ theme }) => theme.color.text};
  background: none;
  border: 0;
  border-radius: ${({ theme }) => theme.radius.none};
  font: inherit;
  font-size: ${size("secondary")};
  text-align: start;
  cursor: pointer;
  ${focusRing}
  ${scrollClearance}
  ${media.hover} { &:hover { background: ${({ theme }) => theme.color.rowHover}; } }
  > * { min-inline-size: 0; }
  ${desktop} { font-size: ${size("body")}; }
`;

export const Pill = styled.span<{ $accent?: AccentName; $solid?: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-self: start;
  max-inline-size: 100%;
  padding: var(--gh-spacing-0_25) var(--gh-spacing-1_75);
  overflow: hidden;
  color: ${({ theme, $accent = "blue", $solid }) => $solid ? theme.color.onBrand : theme.color.accent[$accent].text};
  background: ${({ theme, $accent = "blue", $solid }) => $solid ? theme.color.accent[$accent].solid : theme.color.accent[$accent].soft};
  border-radius: ${({ theme }) => theme.radius.small};
  font-size: ${size("caption")};
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  line-height: var(--gh-leading-normal);
  white-space: nowrap;
  text-overflow: ellipsis;
  ${desktop} { font-size: ${size("secondary")}; }
`;

const factColumns = css`
  grid-template-columns: fit-content(40%) minmax(0, 1fr);
  gap: var(--gh-spacing-1) var(--gh-spacing-3);
  > dt { font-size: inherit; }
  > dd { margin: 0; }
`;
/** Definition rows for facts with their own label; missing values say so explicitly. Label and value
 * sit side by side from 20rem, or 18rem below desktop (a full-width card on a 360px phone). */
export const Facts = styled.dl`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0 var(--gh-spacing-3);
  margin: 0;
  font-size: ${size("secondary")};
  > dt { color: ${({ theme }) => theme.color.mutedText}; font-size: ${size("caption")}; }
  > dd { margin: 0 0 var(--gh-spacing-1); min-inline-size: 0; overflow-wrap: anywhere; }
  ${media.belowDesktop} { @container details-card (min-width: ${({ theme }) => theme.viewport[18]}) { ${factColumns} } }
  @container details-card (min-width: ${({ theme }) => theme.viewport[20]}) { ${factColumns} }
  ${desktop} { font-size: ${size("body")}; }
`;

type PendingReveal = { restoration: ScrollRestoration; timer?: number; show?: (() => void) | undefined };
/** Focus and reveal an opened panel; on close, return focus to whatever opened it. */
export function useRevealOnOpen<T extends HTMLElement>(open: boolean, key: string | null, reveal: "card" | "self" | "focus" = "self") {
  const target = useRef<T>(null), previous = useRef<string | null>(null), first = useRef(true);
  useEffect(() => {
    const current = open ? key : null;
    // A deep-link reveal still waiting for `load` when the panel closes or the page leaves.
    let pending: PendingReveal | null = null;
    if (current !== null && current !== previous.current && target.current) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.current.focus({ preventScroll: true });
      if (reveal === "focus") { previous.current = current; first.current = false; return; }
      const element = reveal === "card" ? target.current.closest<HTMLElement>("[data-section]") ?? target.current : target.current;
      const initial = first.current;
      const scroll = () => element.scrollIntoView({ block: "start", behavior: reduce || initial ? "auto" : "smooth" });
      if (!initial) scroll();
      else {
        // A deep link wins over the browser restoring this URL's previous scroll position, once.
        const waiting: PendingReveal = { restoration: window.history.scrollRestoration };
        pending = waiting;
        window.history.scrollRestoration = "manual";
        const show = () => {
          waiting.show = undefined;
          waiting.timer = window.setTimeout(() => { scroll(); window.history.scrollRestoration = waiting.restoration; pending = null; }, 60);
        };
        if (document.readyState === "complete") show(); else { waiting.show = show; window.addEventListener("load", show, { once: true }); }
      }
    }
    previous.current = current; first.current = false;
    return () => {
      if (!pending) return;
      if (pending.show) window.removeEventListener("load", pending.show);
      window.clearTimeout(pending.timer);
      window.history.scrollRestoration = pending.restoration;
      // A re-run (Strict Mode, or the same panel reopening) schedules the reveal again.
      previous.current = null; first.current = true;
    };
  }, [key, open, reveal]);
  return target;
}
