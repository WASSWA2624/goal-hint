"use client";

import { DesktopSlipRow } from "@/components/slips/desktop-slip/desktop-slip-row";
import { CleanLedgerSelection } from "@/components/slips/compact-slip/clean-ledger-selection";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import type { ReactNode } from "react";

export type { TipsterSlipSelectionView } from "@/domain/tipster-slips";

export function TipsterSlipSelectionRow({ selection, position, locale, selectionAction, compact = false, showForecastProbability = false }: {
  selection: TipsterSlipSelectionView; position: number; locale: string; selectionAction?: ReactNode; compact?: boolean; showForecastProbability?: boolean;
}) {
  const desktop = useDesktopLayout();
  return desktop && !compact ? <DesktopSlipRow tipsterSelection={selection} position={position} locale={locale} {...(selectionAction ? { selectionAction } : {})} showForecastProbability={showForecastProbability} />
    : <CleanLedgerSelection tipsterSelection={selection} position={position} locale={locale} {...(selectionAction ? { selectionAction } : {})} showForecastProbability={showForecastProbability} />;
}
