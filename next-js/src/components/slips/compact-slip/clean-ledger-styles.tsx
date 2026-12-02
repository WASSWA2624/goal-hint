"use client";

import styled from "styled-components";
import { mobileMatchCardStyles } from "@/components/match/mobile-match-card";

export const CleanLedgerRow = styled.div`
  ${mobileMatchCardStyles}
  --match-surface: ${({ theme }) => theme.phoneCardFrame.selection};
  border: 0;
  border-radius: ${({ theme }) => theme.phoneCardFrame.radius};
  background: var(--match-surface);
  text-decoration: none;
  &:focus-visible { outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_5)); }
  @media (hover: hover) { &[href]:hover { background: ${({ theme }) => theme.color.rowHover}; } }
`;
