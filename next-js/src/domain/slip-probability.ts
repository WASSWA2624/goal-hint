import type { SlipSelection } from "./slip-builder.ts";

export const minimumConfigurablePickPercent = 50;
export const defaultPickPercent = 80;
export const minimumGeneratedLegProbability = defaultPickPercent / 100;

/** Fréchet lower bound for all selections winning, without assuming independence. */
export function slipProbabilityLowerBound(sumOfProbabilities: number, selectionCount: number): number {
  return Math.max(0, sumOfProbabilities - (selectionCount - 1));
}

/** Chance of every selected prediction winning, assuming independent matches. Keep source precision until display. */
export function independentSlipProbability(selections: readonly Pick<SlipSelection, "probability">[]): number | null {
  if (selections.length === 0) return null;
  let combined = 1;
  for (const selection of selections) {
    const probability = selection?.probability;
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) return null;
    combined *= probability;
  }
  return combined;
}
