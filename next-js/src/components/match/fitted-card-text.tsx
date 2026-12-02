import styled from "styled-components";

const Label = styled.span`
  display: block;
  min-inline-size: 0;
  max-inline-size: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  [data-pick-probability] { white-space: nowrap; font-variant-numeric: tabular-nums; }
`;

/** Preserve full wording in the existing track at every width. */
export function FittedCardText({ full, probability }: { full: string; probability?: string | null }) {
  return <Label title={full}>
    {probability ? <><span data-pick-selection>{full}</span>{" "}<span data-pick-probability>({probability})</span></> : full}
  </Label>;
}
