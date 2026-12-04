"use client";

import styled from "styled-components";
import { compactPhoneMatchSpacing, mobileMatchCardStyles } from "@/components/match/mobile-match-card";
import { media } from "@/styles/theme";

export const CleanLedgerRow = styled.div`
  ${mobileMatchCardStyles}
  --match-surface: ${({ theme }) => theme.phoneCardFrame.selection};
  position: relative;
  border: 0;
  border-radius: ${({ theme }) => theme.phoneCardFrame.radius};
  background: var(--match-surface);
  ${media.phone} { ${compactPhoneMatchSpacing} }

  > [data-match-analysis-link] {
    position: absolute;
    inset: 0;
    z-index: var(--gh-layer-content);
    &:focus-visible { outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_5)); }
  }
`;
