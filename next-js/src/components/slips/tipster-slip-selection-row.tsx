"use client";

import { DesktopSlipRow } from "@/components/slips/desktop-slip/desktop-slip-row";
import { CleanLedgerSelection } from "@/components/slips/compact-slip/clean-ledger-selection";
import { Button } from "@/components/ui/controls";
import { AlertIcon, CheckIcon, CopyIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { useCopyFeedback } from "@/components/ui/use-copy-feedback";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import { tipsterMarketLabels, tipsterSelectionPick } from "./tipster-slip-selection-format";
import type { ReactNode } from "react";

export type { TipsterSlipSelectionView } from "@/domain/tipster-slips";

export function TipsterSlipSelectionRow({ selection, position, locale, selectionAction, compact = false, showForecastProbability = false, hideCopy = false }: {
  selection: TipsterSlipSelectionView; position: number; locale: string; selectionAction?: ReactNode; compact?: boolean; showForecastProbability?: boolean; hideCopy?: boolean;
}) {
  const desktop = useDesktopLayout();
  const market = tipsterMarketLabels[selection.marketFamily], pick = tipsterSelectionPick(selection);
  const copiedSelection = `${selection.homeTeam} vs ${selection.awayTeam} · ${selection.competition} · ${market} · ${pick}`;
  const { copy, status } = useCopyFeedback(copiedSelection, 2_000);
  const copyAction = <>
    <Button type="button" variant="quiet" data-tipster-selection-copy onClick={() => void copy()} aria-label="Copy selection">
      {status === "copied" ? <CheckIcon /> : status === "failed" ? <AlertIcon /> : <CopyIcon />}
      {status === "copied" ? "Selection copied" : status === "failed" ? "Copy failed" : "Copy selection"}
    </Button>
    {status && <VisuallyHidden role="status" aria-atomic="true">{status === "copied" ? "Selection copied." : "Could not copy selection."}</VisuallyHidden>}
  </>;
  const action = hideCopy ? undefined : selectionAction ?? copyAction;

  return desktop && !compact ? <DesktopSlipRow tipsterSelection={selection} position={position} locale={locale} hideOuterNumber={hideCopy} {...(action ? { selectionAction: action } : {})} showForecastProbability={showForecastProbability} />
    : <CleanLedgerSelection tipsterSelection={selection} position={position} locale={locale} {...(action ? { selectionAction: action } : {})} showForecastProbability={showForecastProbability} />;
}
