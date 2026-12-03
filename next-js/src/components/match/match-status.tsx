"use client";

import styled from "styled-components";
import { LiveDot } from "@/components/ui/live-dot";
import { StatusBadge } from "@/components/ui/status-badge";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { cardResultStatus } from "@/domain/match-card";
import { liveClockLabel } from "@/domain/match-clock";
import type { ExtendedSettlementStatus } from "@/domain/extended-markets";
import type { FixtureSnapshot } from "@/domain/fixture-snapshot";
import { isPlayedFinalStatus } from "@/domain/market-settlement";
import type { Messages } from "@/i18n/messages";
import { media, type OutcomeTone } from "@/styles/theme";
import { LiveMatchTime } from "./score-presentation";

const Label = styled(StatusBadge)`
  --status-ink: ${({ theme }) => theme.color.outcome.unavailable.text};
  --status-fill: ${({ theme }) => theme.color.outcome.unavailable.background};
  box-shadow: inset 0 0 0 var(--gh-stroke-thin) color-mix(in srgb, var(--status-ink) 40%, var(--status-fill));
  ${media.belowDesktop} {
    background-color: color-mix(in srgb, var(--status-fill) calc(var(--gh-opacity-55) * 100%), transparent);
    box-shadow: inset 0 0 0 var(--gh-stroke-thin) color-mix(in srgb, var(--status-ink) calc(var(--gh-opacity-25) * 100%), transparent);
  }
  gap: var(--gh-spacing-1_5); font-size: var(--gh-font-body);
  &[data-match-status="upcoming"] { --status-ink: ${({ theme }) => theme.color.accent.blue.text}; --status-fill: ${({ theme }) => theme.color.accent.blue.soft}; }
  &[data-match-status="live"] { --status-ink: ${({ theme }) => theme.color.live.text}; --status-fill: ${({ theme }) => theme.color.live.soft}; }
  &[data-live-badge-clock] {
    display: inline-grid; grid-template-columns: minmax(var(--gh-size-1_25), 1fr) minmax(0, max-content) minmax(var(--gh-size-1_25), 1fr);
    gap: 0; font-size: var(--gh-font-emphasis);
    > [data-match-live-dot] { justify-self: start; }
    > [data-pick-value] { overflow: hidden; text-overflow: ellipsis; }
  }
  &[data-match-status="postponed"] {
    --status-ink: ${({ theme }) => theme.color.accent.orange.text}; --status-fill: ${({ theme }) => theme.color.accent.orange.soft};
  }
  &[data-match-status="correct"] { --status-ink: ${({ theme }) => theme.color.outcome.correct.text}; --status-fill: ${({ theme }) => theme.color.outcome.correct.background}; }
  &[data-match-status="incorrect"] { --status-ink: ${({ theme }) => theme.color.outcome.incorrect.text}; --status-fill: ${({ theme }) => theme.color.outcome.incorrect.background}; }
  &:is([data-match-status="pending"], [data-match-status="delayed"]) { --status-ink: ${({ theme }) => theme.color.outcome.pending.text}; --status-fill: ${({ theme }) => theme.color.outcome.pending.background}; }
  &[data-match-status="void"] { --status-ink: ${({ theme }) => theme.color.outcome.void.text}; --status-fill: ${({ theme }) => theme.color.outcome.void.background}; }
  &[data-flat-match-status] {
    inline-size: auto;
    min-inline-size: 0;
    padding: 0;
    border-radius: ${({ theme }) => theme.radius.none};
    background: transparent;
    box-shadow: none;
    font-size: var(--gh-font-emphasis);
    white-space: normal;
    overflow-wrap: anywhere;
    > [data-pick-value] { min-inline-size: 0; }
    ${media.belowDesktop} { justify-content: flex-end; text-align: end; }
  }
  ${media.phone} {
    [data-feed-match-results] & {
      justify-content: flex-end;
      padding-inline: 0;
      border-radius: ${({ theme }) => theme.radius.none};
      background: transparent;
      box-shadow: none;
      text-align: end;
      > [data-match-live-dot], [data-half-time-prefix] { display: none; }
      &[data-match-half-time] { --status-ink: ${({ theme }) => theme.color.accent.orange.text}; }
    }
  }
`;

/** Fixture progress takes precedence until a result can be shown. Saved results remain explicit snapshots. */
export function MatchStatus({ status, outcome, messages, snapshot = false, offline = false, liveClock, desktopClock = false, awaitingResult = false,
  compactMatch = false, regulationOnly = false, exactSettlement, kickoffPassed = false, flatText = false }: {
  status: FixtureSnapshot["status"]; outcome: OutcomeTone; messages: Messages; snapshot?: boolean; offline?: boolean;
  liveClock?: FixtureSnapshot["liveClock"];
  desktopClock?: boolean; awaitingResult?: boolean; compactMatch?: boolean; regulationOnly?: boolean; kickoffPassed?: boolean;
  exactSettlement?: ExtendedSettlementStatus | undefined;
  flatText?: boolean;
}) {
  const result = offline ? "saved" : snapshot ? outcome : cardResultStatus(status, outcome, awaitingResult, kickoffPassed);
  const isOutcome = result === "correct" || result === "incorrect" || result === "pending" || result === "void" || result === "unavailable";
  const specific = !offline && !snapshot && isPlayedFinalStatus(status) &&
    (exactSettlement === "half-win" || exactSettlement === "half-loss" || exactSettlement === "push") ? exactSettlement : null;
  const label = specific ? messages.text(`match.featuredSettlement.${specific}`)
    : result === "saved" ? "Saved" : result === "upcoming" || result === "delayed" ? messages.text(`match.result.${result}`)
    : result === "correct" ? messages.text("slips.result.won") : result === "incorrect" ? messages.text("slips.result.lost")
    : result === "unavailable" ? "—" : result === "unknown" ? messages.text("slips.match.unknown")
      : messages.text(isOutcome ? `outcome.${result}` : `match.status.${result}`);
  const clock = result === "live" && liveClock && (liveClock.minute !== null || liveClock.phase !== "in-play")
    ? liveClockLabel(liveClock, messages, undefined, compactMatch) : null;
  const extraTime = clock !== null && clock.minute !== null && liveClock?.phase === "extra-time";
  const halfTime = clock !== null && liveClock?.phase === "half-time";
  const finished = !offline && !snapshot && (status === "finished-regulation" || status === "finished-extra-time" || status === "finished-penalties");
  const finalPhase = finished ? messages.text(compactMatch && status === "finished-penalties"
    ? "match.final.shootoutCompact" : `match.final.${status}`) : null;
  const compactFinish = compactMatch && finalPhase !== null && (!desktopClock || status === "finished-penalties");
  const decided = result === "correct" || result === "incorrect";
  const visible = flatText && result === "finished-extra-time" ? label
    : compactFinish && decided && !desktopClock ? messages.text("match.resultWithPhase", { result: label, phase: finalPhase })
      : compactFinish && !isOutcome ? finalPhase : label;
  const spokenFinish = compactFinish ? [isOutcome ? label : null, messages.text(`match.status.${status}`),
    regulationOnly ? messages.text("match.regulationScoreNote") : null].filter(Boolean).join(", ") : undefined;
  const accessibleStatus = compactMatch ? clock?.spoken ?? spokenFinish : undefined;
  const statusTitle = result === "delayed" ? messages.text("match.result.delayedDetail")
    : awaitingResult && result === "pending" ? messages.text("slips.outcome.pending") : spokenFinish;
  return <Label data-match-status={result} data-match-label={!isOutcome ? "" : undefined} data-outcome-label={isOutcome ? "" : undefined}
    data-flat-match-status={flatText || undefined}
    data-match-half-time={halfTime || undefined}
    data-live-badge-clock={desktopClock && result === "live" && !compactMatch ? "" : undefined}
    aria-label={compactMatch ? undefined : clock?.spoken}
    title={clock?.spoken ?? statusTitle}>
    {result === "live" && !compactMatch && <LiveDot data-match-live-dot aria-hidden="true" />}
    <span data-pick-value="" aria-hidden={accessibleStatus ? true : undefined}>{clock ? desktopClock || compactMatch ? <span data-status-clock><LiveMatchTime clock={liveClock} messages={messages} badge showStoppageSeconds={compactMatch} /></span>
      : <><span data-mobile-only data-status-clock>{halfTime ? <span data-half-time-prefix>{label} </span> : <>{label} </>}
        {extraTime && <>{messages.text("match.clock.extra-timeShort")} </>}<LiveMatchTime clock={liveClock} messages={messages} /></span><span data-desktop-only>{label}</span></> : visible}</span>
    {!compactMatch && !desktopClock && liveClock !== undefined && finalPhase && <span data-mobile-only data-status-phase>{finalPhase}</span>}
    {accessibleStatus && <VisuallyHidden>{accessibleStatus}</VisuallyHidden>}
  </Label>;
}
