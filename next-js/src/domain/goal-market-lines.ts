/** Reviewed half-goal lines shared by forecast definitions and priced slips. */
export const binaryGoalLines = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5] as const;

// Used only after the measured probabilities and evidence have tied.
export function goalLineOrder({ selection }: { selection: string }) {
  const match = /^(?:(?:home|away)-)?(over|under)-(\d+\.5)$/u.exec(selection);
  if (!match) return 0;
  return (Number(match[2]) - 3.5) * (match[1] === "over" ? 1 : -1);
}
export function compareGoalLines(a: { selection: string }, b: { selection: string }) {
  return goalLineOrder(a) - goalLineOrder(b);
}
export const slipLineOrder = (picks: readonly { selection: string }[]) =>
  picks.reduce((sum, pick) => sum + goalLineOrder(pick), 0);
