"use client";

import styled from "styled-components";
import type { GoalHintTheme, OutcomeTone } from "@/styles/theme";

/** Team stacks reserve additional space for their adjacent selection facts. */
export const mobileStatusWidth = "var(--gh-size-32)";
export const statusCardWidth = "var(--gh-size-24)";

export type StatusTone = OutcomeTone | "upcoming" | "live" | "paused";

function statusColors(theme: GoalHintTheme, tone: StatusTone) {
  if (tone === "upcoming" || tone === "live" || tone === "paused") {
    const colors = tone === "live" ? theme.color.live : theme.color.accent[tone === "upcoming" ? "blue" : "orange"];
    return { text: colors.text, background: colors.soft };
  }
  return theme.color.outcome[tone];
}

/** Match and slip statuses use the same themed palette and card width. */
export const StatusBadge = styled.span<{ $tone: StatusTone }>`
  display: inline-flex; flex: none; align-items: center; justify-content: center;
  inline-size: ${statusCardWidth}; max-inline-size: 100%; min-block-size: var(--gh-size-6);
  padding: var(--gh-spacing-0_75) var(--gh-spacing-1_25); box-sizing: border-box;
  border: 0; border-radius: ${({ theme }) => theme.radius.small};
  background: ${({ theme, $tone }) => statusColors(theme, $tone).background};
  color: ${({ theme, $tone }) => statusColors(theme, $tone).text};
  font-size: var(--gh-font-secondary); font-weight: ${({ theme }) => theme.typography.weight.bold};
  line-height: var(--gh-leading-control); text-align: center; white-space: normal; overflow-wrap: anywhere;
`;
