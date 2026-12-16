"use client";

import styled from "styled-components";
import { media } from "@/styles/theme";

/** In-page contents: a dense wrapped link list below desktop; desktop keeps the Inline row spacing. */
export const ContentsNav = styled.nav`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gh-spacing-1) var(--gh-spacing-3);
  min-inline-size: 0;

  > * { min-inline-size: 0; }

  ${media.belowDesktop} {
    > a {
      min-block-size: var(--form-control-height);
      font-size: ${({ theme }) => theme.typography.scale.body};
      line-height: var(--gh-leading-label);
    }
  }

  ${media.desktop} { gap: ${({ theme }) => theme.space.md}; }
`;

export const PolicyLayout = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--gh-spacing-4);
  min-inline-size: 0;

  ${media.desktop} {
    grid-template-columns: minmax(var(--gh-size-52), 0.28fr) minmax(0, 1fr);
    align-items: start;
    gap: ${({ theme }) => theme.space.lg};
  }
`;

export const PolicyContents = styled.nav`
  min-inline-size: 0;
  padding: var(--gh-spacing-3);
  background: ${({ theme }) => theme.color.surface};
  border: ${({ theme }) => theme.border.width} solid ${({ theme }) => theme.color.border};

  ${media.tablet} { padding: ${({ theme }) => theme.space.md}; }
  ${media.desktop} {
    position: sticky;
    inset-block-start: var(--gh-size-20);
    max-block-size: calc(100dvh - var(--gh-size-24));
    overflow: auto;
  }

  h2 {
    margin: 0 0 var(--gh-spacing-2);
    font-size: ${({ theme }) => theme.typography.scale.secondary};
    line-height: var(--gh-leading-label);
  }
`;

export const PolicyContentsList = styled.ol`
  display: grid;
  gap: var(--gh-spacing-1);
  margin: 0;
  padding-inline-start: var(--gh-spacing-4);

  li { min-inline-size: 0; padding-inline-start: var(--gh-spacing-0_5); }
  a { display: inline-flex; min-block-size: var(--form-control-height); align-items: center; }
`;

export const PolicyBody = styled.div`
  display: grid;
  gap: var(--gh-spacing-3);
  min-inline-size: 0;
  ${media.desktop} { gap: ${({ theme }) => theme.space.md}; }
`;

export const PolicySection = styled.section`
  display: grid;
  gap: var(--gh-spacing-2_5);
  min-inline-size: 0;
  scroll-margin-block-start: var(--gh-size-20);
  padding: var(--gh-spacing-3);
  background: ${({ theme }) => theme.color.section};
  border: ${({ theme }) => theme.border.width} solid ${({ theme }) => theme.color.border};

  ${media.tablet} { padding: ${({ theme }) => theme.space.md}; }
  ${media.desktop} { padding: ${({ theme }) => theme.space.lg}; }
  > :first-child { margin-block-start: 0; }
  > :last-child { margin-block-end: 0; }
  &:focus-visible {
    outline: ${({ theme }) => theme.border.accentWidth} solid ${({ theme }) => theme.color.accent.teal.solid};
    outline-offset: var(--gh-spacing-1);
  }
`;

export const PolicyHero = styled.section`
  display: grid;
  gap: var(--gh-spacing-2);
  padding: var(--gh-spacing-3);
  background: ${({ theme }) => theme.color.section};
  border-inline-start: ${({ theme }) => theme.border.accentWidth} solid ${({ theme }) => theme.color.accent.teal.solid};
  min-inline-size: 0;

  ${media.tablet} { padding: ${({ theme }) => theme.space.md}; }
  ${media.desktop} { padding: ${({ theme }) => theme.space.lg}; }
`;

export const PolicyMeta = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--gh-spacing-1) var(--gh-spacing-3);
  color: ${({ theme }) => theme.color.mutedText};
  font-size: ${({ theme }) => theme.typography.scale.secondary};
  line-height: var(--gh-leading-reading);
`;

/** Readable, compact guidance panels that share the information-page styling. */
export const HelpGrid = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--gh-spacing-2);
  ${media.desktop} { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gh-spacing-3); align-items: start; }
`;
export const HelpSection = styled.section`
  display: grid;
  gap: var(--gh-spacing-2_5);
  min-inline-size: 0;
  padding: var(--gh-spacing-3);
  background: ${({ theme }) => theme.color.surface};
  border: 0;
  border-block-start: 0;
  border-radius: ${({ theme }) => theme.radius.surface};
`;
export const HelpList = styled.dl`
  display: grid;
  gap: var(--gh-spacing-2_5);
  margin: 0;
  font-size: ${({ theme }) => theme.typography.scale.body};
  line-height: var(--gh-leading-normal);
  dt { font-weight: ${({ theme }) => theme.typography.weight.medium}; }
  dd { margin: var(--gh-spacing-0_5) 0 0; color: ${({ theme }) => theme.color.mutedText}; }
`;

