"use client";

import styled from "styled-components";
import { createContext, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import Link from "@/components/navigation/navigation-link";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { ButtonLink } from "@/components/ui/controls";
import { LockIcon } from "@/components/ui/icons";
import { subscriptionHref } from "@/domain/subscription-navigation";
import { createMessages, type Messages } from "@/i18n/messages";
import { rememberSubscriptionOrigin } from "./subscription-origin";

type UnlockTarget = "prediction" | "slip" | "builder";
type UnlockActionProps = { locale?: string; signedIn?: boolean; returnTo?: string; target?: UnlockTarget };

const UnlockOrigin = createContext<{ href: string; onClick(event: MouseEvent<HTMLAnchorElement>): void } | null>(null);
export const useSubscriptionListOrigin = () => useContext(UnlockOrigin);

/** List cards share the current list's checkout destination. Detail links retain their own destination. */
export function SubscriptionListOrigin({ signedIn, returnTo, children }: { signedIn: boolean; returnTo: string; children: ReactNode }) {
  const value = useMemo(() => ({ href: subscriptionHref(signedIn, returnTo), onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) rememberSubscriptionOrigin(returnTo);
  } }), [signedIn, returnTo]);
  return <UnlockOrigin value={value}>{children}</UnlockOrigin>;
}

export function unlockLabel(messages: Messages, target: UnlockTarget, signedIn: boolean) {
  return messages.text(target === "builder" ? "paywall.unlockSlipBuilder"
    : signedIn ? `paywall.subscribeToUnlock.${target}` : `paywall.signInToUnlock.${target}`);
}

const Action = styled(Link)<{ $stretch: boolean; $overlay: boolean }>`
  display: inline-flex; align-items: center; gap: var(--gh-spacing-1_5);
  min-block-size: var(--form-control-height);
  color: ${({ theme }) => theme.color.link}; text-decoration: none;
  font-weight: ${({ theme }) => theme.typography.weight.medium};
  > svg { inline-size: var(--gh-size-4); block-size: var(--gh-size-4); flex: none; }
  &::after { content: ${({ $stretch }) => $stretch ? '""' : "none"}; position: absolute; inset: 0; z-index: var(--gh-layer-raised); cursor: pointer; }
  &:focus-visible { outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus}; outline-offset: ${({ theme }) => theme.border.focusWidth}; }
  ${({ $overlay }) => $overlay && `position: absolute; inset: 0; z-index: var(--gh-layer-raised);`}
  ${({ $stretch, theme }) => $stretch && `&:focus-visible { outline: none; } &:focus-visible::after { outline: ${theme.border.focusWidth} solid ${theme.color.focus}; outline-offset: calc(-1 * ${theme.border.focusWidth}); }`}
`;

/** A true link keeps pointer, keyboard and modified-click navigation consistent. */
export function UnlockLink({ locale = "en", signedIn = false, returnTo = "/en", target = "prediction", stretch = false, overlay = false }:
  UnlockActionProps & { stretch?: boolean; overlay?: boolean }) {
  const text = unlockLabel(createMessages(locale), target, signedIn);
  return <Action href={subscriptionHref(signedIn, returnTo)} prefetch={false} $stretch={stretch} $overlay={overlay} data-unlock-link>
    {overlay ? <VisuallyHidden>{text}</VisuallyHidden> : <Label><LockIcon aria-hidden="true" />{text}</Label>}
  </Action>;
}

const Label = styled.span`
  display: inline-flex; align-items: center; gap: var(--gh-spacing-1_5);
  color: ${({ theme }) => theme.color.link};
  svg { inline-size: var(--gh-size-4); block-size: var(--gh-size-4); flex: none; }
`;

export const LockedSurface = styled.div`
  position: relative; isolation: isolate; min-inline-size: 0;
`;

/** Used inside an existing protected content area, never as an extra feed banner. */
export function UnlockPanel(props: Parameters<typeof UnlockLink>[0]) {
  return <LockedSurface data-match-access-required><UnlockLink {...props} stretch /></LockedSurface>;
}

const AccessButton = styled(ButtonLink)<{ $embedded: boolean }>`
  position: relative; z-index: var(--gh-layer-raised); min-inline-size: 0;
  white-space: normal; text-align: start; line-height: var(--gh-leading-normal);
  > svg { flex: none; inline-size: var(--gh-size-3_5); block-size: var(--gh-size-3_5); }
  ${({ $embedded }) => $embedded && `&& { min-block-size: var(--slip-header-action-size); padding: var(--gh-spacing-0_75) var(--gh-spacing-1_5); font-size: var(--gh-font-secondary); }`}
  &&:is([data-slip-login], [data-slip-primary]) { inline-size: 100%; justify-content: center; text-align: center; }
  &&[data-unlock-card] {
    /* The stretched hit area sits below independent controls, including in flex containers. */
    position: static; z-index: auto;
    &::after { content: ""; position: absolute; inset: 0; z-index: var(--gh-layer-content); border-radius: inherit; }
    &:focus-visible::after {
      outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus};
      outline-offset: calc(-1 * ${({ theme }) => theme.border.focusWidth});
    }
  }
`;

/** Access actions reuse the shared button surface and control metric. */
export function UnlockButton({ locale = "en", signedIn = false, returnTo = "/en", target = "prediction", compact = false, cardTitle, label, prominent = false }:
  UnlockActionProps & { compact?: boolean; cardTitle?: string; label?: string; prominent?: boolean }) {
  const text = label ?? unlockLabel(createMessages(locale), target, signedIn);
  const origin = useSubscriptionListOrigin();
  return <AccessButton href={origin?.href ?? subscriptionHref(signedIn, returnTo)} {...(origin ? { onClick: origin.onClick } : {})} prefetch={false} variant={compact && target === "slip" && (!signedIn || prominent) ? "primary" : "secondary"} $embedded={compact && signedIn && !prominent}
    data-slip-login={target === "slip" && !signedIn ? "" : undefined}
    data-slip-primary={target === "slip" && prominent ? "" : undefined}
    data-unlock-button data-unlock-card={cardTitle ? "" : undefined} aria-label={cardTitle ? `${text}: ${cardTitle}` : undefined}>
    <LockIcon aria-hidden="true" /><span>{text}</span>
  </AccessButton>;
}
