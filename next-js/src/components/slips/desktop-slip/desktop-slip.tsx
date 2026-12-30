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
import { earliestSlipKickoff } from "@/domain/slip-kickoff-order";
import { slipHeaderState } from "../slip-header-outcome";

export type DesktopSlipDisclosureProps = {
  totalOdds: string; averageProbability: number | null; estimatedProbability?: number | undefined; selectionCount: number; index: number; locale: string;
  selectionCountLabel?: string;
  averageProbabilityText?: string;
  statusLabel?: string;
  initiallyOpen?: boolean; collapsible?: boolean; showRank?: boolean; showProbability?: boolean; slipId?: string; headingId?: string; children: ReactNode; headerAction?: ReactNode;
  desktopHeaderAction?: ReactNode;
  outcome?: SlipResultView["outcome"]; status?: SlipStatus; showNumber?: boolean;
  leadingContent?: ReactNode; afterMetadata?: ReactNode; expanded?: boolean; onExpandedChange?: (open: boolean) => void;
  metadataContent?: ReactNode;
  ordinaryTipster?: boolean; browseHeader?: boolean; tipsterHeader?: boolean; guestHeader?: boolean; subscriberHeader?: boolean;
} & SlipHeaderPublication;

/** Public aggregate previews and full desktop slips use the same selected native disclosure. */
export function DesktopSlipDisclosure({ children, headerAction, desktopHeaderAction, collapsible = true, ...props }: DesktopSlipDisclosureProps) {
  const separateAction = collapsible && !props.onExpandedChange;
  const groupedActions = props.tipsterHeader || props.browseHeader;
  const combinedHeaderAction = headerAction || desktopHeaderAction ? <>{headerAction}{desktopHeaderAction}</> : null;
  const hasHeaderAction = !!headerAction || !!desktopHeaderAction;
  return <DesktopSlipLayout data-desktop-design="aligned-ledger" data-production-desktop-slip data-shareable={separateAction && headerAction ? "true" : undefined}>
    <CompactSlipDisclosure {...props} variant="inline-ledger" fullProbabilityLabel collapsible={collapsible}
      hasHeaderAction={separateAction && hasHeaderAction} action={separateAction ? undefined : groupedActions ? headerAction : combinedHeaderAction}
      desktopHeaderAction={!separateAction && groupedActions ? desktopHeaderAction : null}>{children}</CompactSlipDisclosure>
    {separateAction && hasHeaderAction && <div data-slip-header-action>{combinedHeaderAction}</div>}
  </DesktopSlipLayout>;
}

/** Original snapshot facts and any supplied regulation results remain unchanged by desktop presentation. */
export function DesktopSlip({ slip, index, locale, estimatedProbability, results, matchStates, initiallyOpen = false, shareSource, sharedSlip, publicShareHref,
  publicationDay, publishedAt, outcome: suppliedOutcome, status: suppliedStatus, preMatchExpired, footer, ...controls }: {
  slip: BuiltSlip; index: number; locale: string; estimatedProbability?: number | undefined; results?: SlipResultView["results"]; matchStates?: readonly SlipMatchState[]; initiallyOpen?: boolean;
  publicShareHref?: string; shareSource?: ShareSlipSource; sharedSlip?: SharedSlip; outcome?: SlipResultView["outcome"]; status?: SlipStatus;
  preMatchExpired?: boolean; footer?: ReactNode;
  afterMetadata?: ReactNode; desktopHeaderAction?: ReactNode; expanded?: boolean; onExpandedChange?: (open: boolean) => void;
} & SlipHeaderPublication) {
  const headingId = useId();
  const currentStates = useRefreshedSlipMatchStates() ?? matchStates;
  const { outcome, status } = slipHeaderState(slip, results, currentStates, suppliedOutcome, suppliedStatus, preMatchExpired, publicationDay !== undefined);
  return <DesktopSlipDisclosure index={index} locale={locale} initiallyOpen={initiallyOpen} headingId={headingId} browseHeader={shareSource?.source === "best"} showRank={!sharedSlip} {...controls}
    totalOdds={slip.totalOdds} averageProbability={slip.averageProbability} estimatedProbability={estimatedProbability}
    selectionCount={slip.selections.length} slipId={slip.id} outcome={outcome} status={status}
    kickoffAt={earliestSlipKickoff(slip.selections.map(selection => selection.kickoffAt))}
    headerAction={shareSource || sharedSlip ? <SlipShareAction iconOnly key={sharedSlip?.id ?? slip.id} localSlip={slip} {...(shareSource ? { source: shareSource } : {})}
      {...(sharedSlip ? { sharedSlip } : {})} locale={locale} status={status} outcome={outcome} {...(preMatchExpired ? { preMatchExpired } : {})}
      {...(publishedAt !== undefined ? { publishedAt } : {})} {...(currentStates ? { matchStates: currentStates } : {})} {...(results ? { results } : {})}
      {...(publicShareHref ? { publicHref: publicShareHref } : {})} /> : undefined}>
    <ul data-slip-selections aria-labelledby={headingId}>{slip.selections.map((selection, selectionIndex) => {
      const result = results?.find((item) => item.fixtureId === selection.fixtureId);
      return <DesktopSlipRow key={selection.fixtureId} selection={selection} position={selectionIndex + 1} locale={locale} analysisLinks
        clockInBadge={shareSource?.source === "best"} {...(result ? { result } : {})}
        {...(currentStates ? { matchStates: currentStates } : {})} />;
    })}</ul>
    {footer}
  </DesktopSlipDisclosure>;
}
