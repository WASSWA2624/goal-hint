"use client";

import styled from "styled-components";
import { singleLineCardText } from "@/components/match/fitted-card-text";
import { teamStackStyles } from "@/components/match/team-stack-styles";
import { mobileStatusWidth } from "@/components/ui/status-badge";
import { media } from "@/styles/theme";

/** Slip teams share the feed stack, with room for the market and pick together. */
export const CleanLedgerRow = styled.div`
  ${teamStackStyles}
  --match-surface: ${({ theme }) => theme.phoneCardFrame.selection};
  grid-template-columns: minmax(0, 1fr) minmax(${mobileStatusWidth}, max-content);
  grid-template-areas: "meta status" "teams metrics" "teams pick";
  border: 0;
  border-radius: ${({ theme }) => theme.phoneCardFrame.radius};
  background: var(--match-surface);
  text-decoration: none;
  [data-ledger-facts] { display: contents; }
  [data-slip-leg-prediction] {
    ${singleLineCardText}
    grid-area: pick; display: flex; align-items: baseline; align-self: end; justify-self: end;
    gap: var(--gh-spacing-1);
    [data-ledger-field="market"] { align-self: auto; }
    [data-ledger-field="prediction"] { flex: none; }
  }
  @container compact-slip (max-width: ${({ theme }) => theme.viewport[22]}) {
    grid-template-columns: minmax(0, 1fr) minmax(0, ${mobileStatusWidth});
    grid-template-areas: "meta status" "teams metrics" "pick pick";
  }
  @container compact-slip (max-width: ${({ theme }) => theme.viewport[16]}) {
    grid-template-columns: minmax(0, 1fr) minmax(0, min(${mobileStatusWidth}, 65%));
    grid-template-areas: "status status" "meta meta" "teams metrics" "pick pick";
  }
  ${media.belowDesktop} {
    padding-block: var(--gh-spacing-1_25); row-gap: var(--gh-spacing-0_5);
    [data-ledger-teams] { row-gap: var(--gh-spacing-0_25); }
  }
  &:focus-visible { outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_5)); }
  @media (hover: hover) { &[href]:hover { background: ${({ theme }) => theme.color.rowHover}; } }
`;
