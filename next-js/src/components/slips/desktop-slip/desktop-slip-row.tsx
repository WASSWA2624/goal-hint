"use client";

import { DesktopMatchRow } from "@/components/match/desktop-match-row";
import { FittedCardText } from "@/components/match/fitted-card-text";
import { confidenceScoreLabel, FeaturedProbability } from "@/components/match/forecast-labels";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { snapshotCardPrediction } from "@/domain/match-card";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { matchHref } from "@/domain/navigation";
import type { SlipResultView } from "@/domain/slip-snapshot";
import { slipSelectionCard } from "@/domain/slip-card";
import type { SlipSelection } from "@/domain/slip-builder";
import { slipMatchStateForSelection, type SlipMatchState } from "@/domain/slip-match-state";
import { createMessages } from "@/i18n/messages";
import { formatSlipLegMarket, formatSlipProbability } from "../slip-format";
import { SlipMatchNumber } from "../slip-match-number";
import { SlipSelectionOdds } from "../slip-selection-odds";

export { TruncatedText } from "@/components/match/truncated-text";

/** Slip-specific authorization and immutable selection binding feed the shared desktop match renderer. */
export function DesktopSlipRow({ selection, locale, result, matchStates, analysisLinks = false, preview = false, position, clockInBadge = false }: {
  selection: SlipSelection; locale: string; result?: SlipResultView["results"][number]; matchStates?: readonly SlipMatchState[];
  analysisLinks?: boolean; preview?: boolean; position?: number; clockInBadge?: boolean;
}) {
  const m = createMessages(locale);
  const { fixture, snapshotPick } = slipSelectionCard(selection, result), prediction = snapshotCardPrediction(snapshotPick);
  const hasResult = result?.fixtureId === selection.fixtureId;
  const state = slipMatchStateForSelection(selection, matchStates), status = state?.status ?? "unknown";
  const showLiveBadge = clockInBadge && status === "live";
  const score = state ? state.score : hasResult ? fixture.score : null;
  const { market, pick, fullMarket, fullPick } = formatSlipLegMarket(m, selection);
  const probability = formatSlipProbability(selection.probability, m);
  const confidence = selection.confidence;
  const displayProbability = confidence === undefined ? probability
    : <FeaturedProbability value={probability} confidence={confidence} messages={m} parenthesized />;
  const description = [`${fullMarket}: ${fullPick}, ${m.text("slips.probability")}: ${probability}`,
    confidence !== undefined ? confidenceScoreLabel(confidence, m) : null].filter(Boolean).join(" · ");
  return <li data-slip-selection={selection.fixtureId} data-compact-selection={selection.fixtureId} data-preview-selection={preview ? selection.fixtureId : undefined}>
    <DesktopMatchRow fixtureId={selection.fixtureId} locale={locale} kickoffAt={fixture.kickoffAt}
      {...(position !== undefined ? { datePrefix: <SlipMatchNumber position={position} locale={locale} /> } : {})}
      homeTeam={selection.homeTeam} awayTeam={selection.awayTeam} competition={selection.competition}
      status={status} score={score} liveClock={state?.liveClock ?? null} outcome={state?.outcome ?? prediction.status}
      clockInBadge={showLiveBadge} compactMatch={showLiveBadge}
      {...(status === "unknown" && !state && hasResult ? { matchState: "snapshot" } : {})}
      savedScore={hasResult && score !== null} preview={preview} marketFamily={selection.family} copyActions
      marketDescription={description}
      market={<><span data-market-label data-row-market-label aria-hidden="true">{market}</span>
        <strong data-pick-label aria-hidden="true"><FittedCardText full={pick} probability={displayProbability} /></strong>
        <VisuallyHidden>{description}</VisuallyHidden></>}
      odds={<SlipSelectionOdds selection={selection} />} probabilityInMarket
      {...(analysisLinks ? { analysisHref: matchHref(selection.fixtureId, canonicalMatchSlug(selection.homeTeam.name, selection.awayTeam.name), locale) } : {})} />
  </li>;
}
