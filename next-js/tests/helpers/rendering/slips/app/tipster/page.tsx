import { PublicShell } from "@/app/_components/public-shell";
import { SlipCardSummary } from "@/components/slips/slip-card";
import { TipsterSlipSelectionRow } from "@/components/slips/tipster-slip-selection-row";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import { today } from "../stored";

const selection: TipsterSlipSelectionView = {
  fixtureId: "00000000-0000-4000-8000-00000000b201", kickoffAt: "2026-12-18T16:30:00.000Z",
  homeTeam: "Kampala City FC", awayTeam: "Entebbe United", competition: "Uganda Premier League",
  marketFamily: "match-result", outcome: "home-win", line: null, oddsDecimal: "1.8567",
  homeTeamLogoUrl: null, awayTeamLogoUrl: null, competitionLogoUrl: null, competitionCountry: "UG",
  competitionCountryFlagUrl: null, fixtureStatus: "finished-regulation", score: { home: 2, away: 1 }, selectionResult: "correct",
};

export default function TipsterSlipRenderingFixture() {
  return <PublicShell locale="en" today={today} current="slips" app compact>
    <h1>Tipster slip row rendering fixture</h1>
    <SlipCardSummary totalOdds="1.85" averageProbability={null} showProbability={false} selectionCount={1} index={0} locale="en"
      slipId="TS20261218B201" updatedAt={Date.parse("2026-12-17T09:12:00.000Z")} status="pending" outcome="pending"
      statusLabel="Published" showRank={false} collapsible initiallyOpen>
      <ol data-slip-selections aria-label="Tipster slip selections">
        <TipsterSlipSelectionRow selection={selection} position={1} locale="en" />
      </ol>
    </SlipCardSummary>
  </PublicShell>;
}
