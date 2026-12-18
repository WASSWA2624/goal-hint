import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";

export const tipsterMarketLabels = {
  "match-result": "Match result",
  "double-chance": "Double chance",
  "total-goals": "Match goals",
  "both-teams-to-score": "Both teams to score",
  "team-goals": "Team goals",
  "result-total-2.5": "Match result and match goals",
  "double-chance-total-2.5": "Double chance and match goals",
} as const;

const pickLabels: Readonly<Record<string, string>> = {
  "home-win": "Home win", draw: "Draw", "away-win": "Away win",
  "home-or-draw": "Home or draw", "away-or-draw": "Away or draw", "home-or-away": "Home or away",
  yes: "Yes", no: "No",
};

export function tipsterSelectionPick(selection: Pick<TipsterSlipSelectionView, "marketFamily" | "outcome" | "line">) {
  const known = pickLabels[selection.outcome];
  if (known) return known;
  return selection.outcome.replaceAll("-", " ").replace(/\b\w/gu, (letter) => letter.toLocaleUpperCase());
}
