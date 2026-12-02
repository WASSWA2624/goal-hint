"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import styled, { keyframes } from "styled-components";
import type { Messages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { geometryTokens } from "@/styles/theme-tokens";
import { Button } from "./controls";
import { ChevronDownIcon, Icon } from "./icons";

const Frame = styled.div`
  display: grid;
  justify-items: stretch;
  inline-size: 100%;
  gap: var(--gh-spacing-1);
  padding-block: var(--gh-spacing-1);
  overflow-anchor: none;
`;
const Action = styled(Button)`
  && {
    inline-size: 100%;
    background: transparent;
    border: var(--gh-stroke-thin) solid ${({ theme }) => theme.textField.borderColor};
  }
  &&:hover:not([aria-disabled="true"]) { background: ${({ theme }) => theme.color.rowHover}; }
  &[aria-disabled="true"] { cursor: wait; }
  > svg { flex: none; }
`;
const turn = keyframes`to { transform: rotate(360deg); }`;
const Progress = styled(Icon)`
  @media (prefers-reduced-motion: no-preference) {
    animation: ${turn} var(--gh-duration-spin) var(--gh-easing-linear) infinite;
  }
`;
const pulse = keyframes`
  0%, 60%, 100% { opacity: var(--load-more-dot-opacity); }
  30% { opacity: 1; }
`;
const Dots = styled.span`
  --load-more-dot-opacity: ${({ theme }) => theme.opacity[35]};
  margin-inline-start: var(--gh-spacing-0_75);
  @media (prefers-reduced-motion: no-preference) {
    > span { animation: ${pulse} var(--gh-duration-spin) var(--gh-easing-linear) infinite; }
    > span:nth-child(2) { animation-delay: calc(var(--gh-duration-spin) / 6); }
    > span:nth-child(3) { animation-delay: calc(var(--gh-duration-spin) / 3); }
  }
`;
const Status = styled.span`
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-secondary);
  text-align: center;
  ${media.desktop} { max-inline-size: ${({ theme }) => theme.layout.readingMaxWidth}; }
`;

const retryDelays = [1_000, 2_000, 4_000, 8_000];

function nearestScrollRoot(element: HTMLElement) {
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (["auto", "scroll", "overlay"].includes(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

export function ShowMore({ hasMore, onShowMore, messages, loading = false, failed = false, disabled = false, className, label, loadingLabel,
  scope, retryable = true, retryAfter, onRetry = onShowMore }: {
  hasMore: boolean;
  onShowMore: () => void;
  onRetry?: () => void;
  messages: Messages;
  loading?: boolean;
  failed?: boolean;
  disabled?: boolean;
  className?: string;
  label?: string;
  loadingLabel?: string;
  scope?: unknown;
  retryable?: boolean;
  retryAfter?: number | undefined;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const retryCount = useRef(0);
  const blocked = disabled || loading;
  const advance = useEffectEvent(() => {
    if (!hasMore || blocked || failed || document.hidden || !navigator.onLine) return false;
    onShowMore();
    return true;
  });
  const retry = useEffectEvent(() => {
    if (!hasMore || blocked || !failed || !retryable || document.hidden || !navigator.onLine) return;
    retryCount.current += 1;
    onRetry();
  });

  useEffect(() => { retryCount.current = 0; }, [scope]);
  useEffect(() => {
    if (!failed && !loading) retryCount.current = 0;
  }, [failed, loading]);

  useEffect(() => {
    const sentinel = frame.current;
    if (!hasMore || !sentinel || typeof IntersectionObserver === "undefined") return;
    const root = nearestScrollRoot(sentinel);
    let scrollPosition = root?.scrollTop ?? window.scrollY;
    let windowPosition = window.scrollY;
    let approaching = false;
    let nearby = false;
    const maybeAdvance = () => {
      if (nearby && approaching) {
        approaching = false;
        advance();
      }
    };
    const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const margin = Number.parseFloat(geometryTokens.size[48]) * rootFontSize;
    const observer = new IntersectionObserver(([entry]) => {
      nearby = !!entry?.isIntersecting;
      maybeAdvance();
    }, { root, rootMargin: `0px 0px ${margin}px 0px` });
    const observeScroll = () => {
      const current = root?.scrollTop ?? window.scrollY;
      const windowCurrent = window.scrollY;
      if (current > scrollPosition || windowCurrent > windowPosition) {
        approaching = true;
        maybeAdvance();
      } else if (current < scrollPosition || windowCurrent < windowPosition) {
        approaching = false;
      }
      scrollPosition = current;
      windowPosition = windowCurrent;
    };
    observer.observe(sentinel);
    root?.addEventListener("scroll", observeScroll, { passive: true });
    window.addEventListener("scroll", observeScroll, { passive: true });
    return () => {
      observer.disconnect();
      root?.removeEventListener("scroll", observeScroll);
      window.removeEventListener("scroll", observeScroll);
    };
  }, [hasMore, scope]);

  useEffect(() => {
    if (!hasMore || !failed || blocked || !retryable) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      const delay = retryDelays[retryCount.current];
      if (delay !== undefined && !document.hidden && navigator.onLine) {
        timer = setTimeout(() => { retry(); schedule(); }, Math.max(delay, (retryAfter ?? 0) - Date.now()));
      }
    };
    schedule();
    window.addEventListener("online", schedule);
    window.addEventListener("offline", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", schedule);
      window.removeEventListener("offline", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [blocked, failed, hasMore, retryable, retryAfter, scope]);

  if (!hasMore) return null;
  return <Frame ref={frame} className={className}>
    {failed && !loading && <Status role="status" data-show-more-status>{messages.text("pagination.loadFailed")}</Status>}
    <Action variant="quiet" type="button" data-show-more aria-disabled={blocked || undefined} aria-busy={loading || undefined}
      onClick={() => {
        if (blocked) return;
        if (failed) {
          retryCount.current = 0;
          onRetry();
        } else onShowMore();
      }}>
      {loading ? <Progress><path d="M12 3a9 9 0 1 1-9 9" /></Progress> : <ChevronDownIcon />}
      <span aria-live="polite">{loading ? <>{loadingLabel ?? messages.text("pagination.loadingMore")}
        <Dots aria-hidden="true"><span>.</span><span>.</span><span>.</span></Dots></>
        : failed ? messages.text("pagination.retryMore") : label ?? messages.text("pagination.showMore")}</span>
    </Action>
  </Frame>;
}
