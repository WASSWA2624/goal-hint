"use client";

import { useId, type ReactNode } from "react";
import type { BuiltSlip } from "@/domain/slip-builder";
import type { SlipResultView } from "@/domain/slip-snapshot";
import type { SlipMatchState } from "@/domain/slip-match-state";
import type { SlipStatus } from "@/domain/slip-status";
import type { SharedSlip, ShareSlipSource } from "@/domain/shared-slips";
import { CompactSlipDisclosure } from "../compact-slip/compact-slip";
import { DesktopSlipRow } from "./desktop-slip-row";
import { DesktopSlipLayout } from "./desktop-slip-styles";
import { useRefreshedSlipMatchStates } from "../slip-match-refresh";
import { SlipShareAction } from "../slip-share-action";
import type { SlipHeaderPublication } from "../slip-header-meta";
import { slipHeaderState } from "../slip-header-outcome";

export type DesktopSlipDisclosureProps = {
  totalOdds: string; averageProbability: number | null; estimatedProbability?: number | undefined; selectionCount: number; index: number; locale: string;
  statusLabel?: string;
  initiallyOpen?: boolean; collapsible?: boolean; showRank?: boolean; showProbability?: boolean; slipId?: string; headingId?: string; children: ReactNode; headerAction?: ReactNode;
  outcome?: SlipResultView["outcome"]; status?: SlipStatus;
} & SlipHeaderPublication;

/** Public aggregate previews and full desktop slips use the same selected native disclosure. */
export function DesktopSlipDisclosure({ children, headerAction, collapsible = true, ...props }: DesktopSlipDisclosureProps) {
  return <DesktopSlipLayout data-desktop-design="aligned-ledger" data-production-desktop-slip data-shareable={headerAction ? "true" : undefined}>
    <CompactSlipDisclosure {...props} variant="inline-ledger" fullProbabilityLabel collapsible={collapsible}
      hasHeaderAction={collapsible && !!headerAction} action={collapsible ? undefined : headerAction}>{children}</CompactSlipDisclosure>
    {collapsible && headerAction && <div data-slip-header-action>{headerAction}</div>}
  </DesktopSlipLayout>;
}

/** Original snapshot facts and any supplied regulation results remain unchanged by desktop presentation. */
export function DesktopSlip({ slip, index, locale, estimatedProbability, results, matchStates, initiallyOpen = false, shareSource, sharedSlip, publicShareHref,
  publicationDay, publishedAt, outcome: suppliedOutcome, status: suppliedStatus, preMatchExpired }: {
  slip: BuiltSlip; index: number; locale: string; estimatedProbability?: number | undefined; results?: SlipResultView["results"]; matchStates?: readonly SlipMatchState[]; initiallyOpen?: boolean;
  publicShareHref?: string; shareSource?: ShareSlipSource; sharedSlip?: SharedSlip; outcome?: SlipResultView["outcome"]; status?: SlipStatus;
  preMatchExpired?: boolean;
} & SlipHeaderPublication) {
  const headingId = useId();
  const currentStates = useRefreshedSlipMatchStates() ?? matchStates;
  const { outcome, status } = slipHeaderState(slip, results, currentStates, suppliedOutcome, suppliedStatus, preMatchExpired);
  return <DesktopSlipDisclosure index={index} locale={locale} initiallyOpen={initiallyOpen} headingId={headingId} showRank={!sharedSlip}
    totalOdds={slip.totalOdds} averageProbability={slip.averageProbability} estimatedProbability={estimatedProbability}
    selectionCount={slip.selections.length} slipId={slip.id} outcome={outcome} status={status}
    {...(publicationDay ? { publicationDay } : {})} {...(publishedAt !== undefined ? { publishedAt } : {})}
    headerAction={shareSource || sharedSlip ? <SlipShareAction key={sharedSlip?.id ?? slip.id} localSlip={slip} {...(shareSource ? { source: shareSource } : {})}
      {...(sharedSlip ? { sharedSlip } : {})} locale={locale} status={status} outcome={outcome} {...(preMatchExpired ? { preMatchExpired } : {})}
      {...(publishedAt !== undefined ? { publishedAt } : {})} {...(currentStates ? { matchStates: currentStates } : {})} {...(results ? { results } : {})}
      {...(publicShareHref ? { publicHref: publicShareHref } : {})} /> : undefined}>
    <ul data-slip-selections aria-labelledby={headingId}>{slip.selections.map((selection, selectionIndex) => {
      const result = results?.find((item) => item.fixtureId === selection.fixtureId);
      return <DesktopSlipRow key={selection.fixtureId} selection={selection} position={selectionIndex + 1} locale={locale} analysisLinks
        clockInBadge={shareSource?.source === "best"} {...(result ? { result } : {})}
        {...(currentStates ? { matchStates: currentStates } : {})} />;
    })}</ul>
  </DesktopSlipDisclosure>;
}
