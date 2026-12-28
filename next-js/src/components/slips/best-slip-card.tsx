"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BookingFlag } from "@/components/ui/country-label";
import { MatchCard } from "@/components/match/match-card";
import { MatchCardLayoutContext } from "@/components/match/match-card-layout";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import type { SlipPreviewView } from "@/domain/best-slips";
import { earliestSlipKickoff } from "@/domain/slip-kickoff-order";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { publicBestSlipPath } from "@/domain/public-best-slip";
import { SlipCard, SlipCardSummary } from "./slip-card";
import { createSlipKickoffExpiry } from "./slip-match-observations";
import { LockedSurface, UnlockButton } from "@/components/members/prediction-unlock";
import { SlipMatchNumber } from "./slip-match-number";
import { SlipShareAction } from "./slip-share-action";
import { GoalHintCodeAction } from "./goal-hint-code-actions";

/** Both public previews and entitled slips retain the production disclosure and match layout. */
export function BestSlipCard({ view, day, locale, signedIn = false, codeCount = 0, codeAdmin = false, target = false, expanded, onToggle }: {
  view: SlipPreviewView; day: string; locale: string; signedIn?: boolean; codeCount?: number; codeAdmin?: boolean; target?: boolean; expanded?: boolean | undefined; onToggle?: (id: string, open: boolean) => void;
}) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    anchor.current?.focus({ preventScroll: true });
    anchor.current?.scrollIntoView({ block: "center" });
  }, [target]);
  const desktop = useDesktopLayout(), publicationDay = view.publicationDay ?? day;
  const open = expanded ?? choice ?? (target || !desktop);
  const setOpen = (next: boolean) => {
    setChoice(next);
    if (view.id) onToggle?.(view.id, next);
  };
  const kickoffAt = view.status === "not-started" || view.status === "pending"
    ? Math.min(...(view.slip?.selections.filter(selection =>
      !view.matchStates || view.matchStates.some(state => state.fixtureId === selection.fixtureId && state.status === "scheduled"))
      .map(selection => selection.kickoffAt)
      ?? view.preview?.filter(({ fixture }) => fixture.status === "scheduled").map(({ fixture }) => fixture.kickoffAt ?? Infinity) ?? []))
    : Infinity;
  const expiry = useMemo(() => createSlipKickoffExpiry(kickoffAt), [kickoffAt]);
  const preMatchExpired = useSyncExternalStore(expiry.subscribe, expiry.getSnapshot, () => false);
  const status = preMatchExpired && view.status === "not-started" ? "pending" : view.status;
  const returnTo = publicBestSlipPath(locale, publicationDay, view.rank);
  const codeAction = view.id && (codeAdmin || codeCount > 0) ? <GoalHintCodeAction id={view.id} locale={locale} admin={codeAdmin} compact={desktop}
    {...(view.slip ? { slip: view.slip } : {})} /> : null;
  const publication = { ...(view.publicationDay ? { publicationDay: view.publicationDay } : {}),
    ...(view.publishedAt !== undefined ? { publishedAt: view.publishedAt } : {}),
    ...(view.outcome ? { outcome: view.outcome } : {}), ...(status ? { status } : {}) };
  const card = view.slip ? <SlipCard index={view.rank - 1} locale={locale} {...publication}
    wholeSlipProbability={view.estimatedProbability} preMatchExpired={preMatchExpired} afterMetadata={desktop ? undefined : <><BookingFlag scope={view.bookingCountry} />{codeAction}</>} desktopHeaderAction={<><BookingFlag scope={view.bookingCountry} />{desktop && codeAction}</>}
    publicShareHref={returnTo} expanded={open} onExpandedChange={setOpen}
    shareSource={{ source: "best", day: publicationDay, slipId: view.slip.id }} slip={view.slip}
    {...(view.matchStates ? { matchStates: view.matchStates } : {})} />
    : <LockedSurface data-locked-slip><SlipCardSummary locale={locale} index={view.rank - 1} {...publication}
    kickoffAt={earliestSlipKickoff(view.preview?.map(({ fixture }) => fixture.kickoffAt) ?? [])} browseHeader collapsible expanded={open} onExpandedChange={setOpen}
    totalOdds={view.totalOdds} averageProbability={view.averageProbability} estimatedProbability={view.estimatedProbability} selectionCount={view.matchCount}
    afterMetadata={<>{!desktop && <><BookingFlag scope={view.bookingCountry} />{codeAction}</>}<UnlockButton locale={locale} signedIn={signedIn} returnTo={returnTo} target="slip" compact /></>}
    desktopHeaderAction={<><BookingFlag scope={view.bookingCountry} />{desktop && codeAction}</>}
    headerAction={<SlipShareAction publicHref={returnTo} locale={locale} iconOnly={!desktop} />}>
    <MatchCardLayoutContext value={desktop}>
      {open && view.preview?.map(({ fixture, pick }, index) => <MatchCard key={fixture.fixtureId} fixture={fixture} locale={locale}
        interactive={!desktop} signedIn={signedIn} accessReturnTo={returnTo} {...(desktop ? { desktopDatePrefix: <SlipMatchNumber position={index + 1} locale={locale} /> } : { position: index + 1 })}
        headingLevel={3} lockedPrediction={pick === null} showCopyActions
        analysisSlug={canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name)} {...(pick ? { snapshotPick: pick } : {})} />)}
    </MatchCardLayoutContext>
  </SlipCardSummary></LockedSurface>;
  return target ? <div ref={anchor} tabIndex={-1}>{card}</div> : card;
}
