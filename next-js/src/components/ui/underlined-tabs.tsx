"use client";

import Link from "@/components/navigation/navigation-link";
import styled from "styled-components";
import { focusRing } from "./filter-chrome";
import { media } from "@/styles/theme";

const TabBar = styled.nav`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  inline-size: 100%;
  min-inline-size: 0;
  border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
`;

const Tab = styled(Link)<{ $active: boolean }>`
  display: flex;
  align-items: center;
  min-inline-size: 0;
  min-block-size: var(--form-control-height);
  padding: var(--gh-spacing-1_5) var(--gh-spacing-2);
  border: 0;
  border-block-end: var(--gh-stroke-strong) solid ${({ theme, $active }) => $active ? theme.color.brand : "transparent"};
  margin-block-end: calc(-1 * var(--gh-stroke-thin));
  color: ${({ theme, $active }) => $active ? theme.color.text : theme.color.mutedText};
  background: ${({ theme, $active }) => $active ? theme.color.brandSoft : "transparent"};
  font: inherit;
  font-weight: ${({ theme, $active }) => $active ? theme.typography.weight.bold : theme.typography.weight.medium};
  text-decoration: none;
  overflow-wrap: anywhere;
  ${focusRing}
  ${media.hover} { &:hover:not([aria-current="page"]) { color: ${({ theme }) => theme.color.text}; background: ${({ theme }) => theme.color.rowHover}; } }
`;

export function UnderlinedTabs({ label, tabs }: { label: string; tabs: readonly { label: string; href: string; active: boolean }[] }) {
  return <TabBar aria-label={label} role="tablist">
    {tabs.map(tab => <Tab key={tab.href} href={tab.href} role="tab" aria-selected={tab.active}
      aria-current={tab.active ? "page" : undefined} $active={tab.active}>{tab.label}</Tab>)}
  </TabBar>;
}
