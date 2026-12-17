import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";

export const tipsterMarketLabels = {
  "match-result": "Match result",
  "double-chance": "Double chance",
  "total-goals": "Match goals",
  "both-teams-to-score": "Both teams to score",
} as const;

const pickLabels: Readonly<Record<string, string>> = {
  "home-win": "Home win", draw: "Draw", "away-win": "Away win",
  "home-or-draw": "Home or draw", "away-or-draw": "Away or draw", "home-or-away": "Home or away",
  yes: "Yes", no: "No",
};

export function tipsterSelectionPick(selection: TipsterSlipSelectionView) {
  const known = pickLabels[selection.outcome];
  if (known) return known;
  if (selection.marketFamily === "total-goals" && selection.line !== null) {
    const side = selection.outcome.replace(/[-_]?2\.5$/u, "");
    return `${side === "under" ? "Under" : "Over"} ${selection.line}`;
  }
  return selection.outcome.replaceAll("-", " ").replace(/\b\w/gu, (letter) => letter.toLocaleUpperCase());
}
