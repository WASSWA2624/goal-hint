import styled, { css } from "styled-components";

export const singleLineCardText = css`
  min-inline-size: 0;
  max-inline-size: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Label = styled.span`
  display: block;
  ${singleLineCardText}
`;

const PickWithProbability = styled(Label)`
  display: inline-flex;
  align-items: baseline;
  gap: var(--gh-spacing-1);

  > [data-pick-selection] { ${singleLineCardText} }
  > [data-pick-probability] { flex: none; font-variant-numeric: tabular-nums; }
`;

/** Keep the pick and any authorized percentage on the same baseline. */
export function FittedCardText({ full, probability }: { full: string; probability?: string | null }) {
  if (!probability) return <Label title={full}>{full}</Label>;
  return <PickWithProbability title={`${full} (${probability})`}>
    <span data-pick-selection>{full}</span>{" "}<span data-pick-probability>({probability})</span>
  </PickWithProbability>;
}
