"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import styled, { css } from "styled-components";
import { fitNavigationItems } from "@/components/navigation/navigation-fit";
import { anchoredPanel, useAnchoredPanel } from "@/components/ui/anchored-panel";
import { controlBodyHeight } from "@/components/ui/control-layout";
import { MoreIcon } from "@/components/ui/icons";
import { useOutsideDismiss } from "@/components/ui/use-outside-dismiss";
import { media } from "@/styles/theme";

type Tab<T extends string> = Readonly<{ key: T; label: string }>;

/** The overflow is part of the same tab list, so every tab has one stable panel association. */
export function UserDetailTabs<T extends string>({ tabs, current, id, onSelect }: {
  tabs: readonly Tab<T>[]; current: T; id: string; onSelect: (tab: T) => void;
}) {
  const root = useRef<HTMLDivElement>(null), measurements = useRef<HTMLDivElement>(null), more = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(1), [open, setOpen] = useState(false);
  const measuredCount = useRef(1), pendingFocus = useRef<string | null>(null), resizedFocus = useRef<string | null>(null);
  const visible = tabs.slice(0, count), overflow = tabs.slice(count), expanded = open && overflow.length > 0;
  const overflowCurrent = overflow.find(tab => tab.key === current);
  const moreId = `${id}-more-tabs`;

  const dismiss = useCallback(() => {
    if (popup.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  useOutsideDismiss({ enabled: expanded, root: more, onDismiss: dismiss });
  useAnchoredPanel({ open: expanded, anchor: trigger, panel: popup, overlay: true });

  useEffect(() => {
    if (!expanded) return;
    window.addEventListener("popstate", dismiss);
    return () => window.removeEventListener("popstate", dismiss);
  }, [dismiss, expanded]);

  useLayoutEffect(() => {
    const row = root.current, sizes = measurements.current;
    if (!row || !sizes) return;
    let frame = 0, active = true;
    const measure = () => {
      frame = 0;
      const availableWidth = row.getBoundingClientRect().width;
      if (availableWidth <= 0) return;
      const widths = Array.from(sizes.querySelectorAll<HTMLElement>("[data-tab-size]"), item => item.getBoundingClientRect().width);
      const moreWidth = sizes.querySelector("[data-more-size]")?.getBoundingClientRect().width ?? 0;
      const next = fitNavigationItems({ widths, moreWidth, availableWidth, maximumVisible: widths.length });
      if (next === measuredCount.current) return;
      measuredCount.current = next;
      const focused = document.activeElement;
      if (row.contains(focused) && focused instanceof HTMLElement) {
        resizedFocus.current = focused.dataset.userTabKey ?? (more.current?.contains(focused) ? "more" : null);
      }
      if (next === widths.length) setOpen(false);
      setCount(next);
    };
    const schedule = () => { if (active && !frame) frame = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(row);
    for (const item of sizes.querySelectorAll<HTMLElement>("[data-tab-size], [data-more-size]")) observer.observe(item);
    const fonts = row.ownerDocument.fonts;
    void fonts.ready.then(schedule);
    fonts.addEventListener("loadingdone", schedule);
    measure();
    return () => { active = false; cancelAnimationFrame(frame); observer.disconnect(); fonts.removeEventListener("loadingdone", schedule); };
  }, [tabs]);

  useLayoutEffect(() => {
    if (expanded && pendingFocus.current) {
      const key = pendingFocus.current;
      pendingFocus.current = null;
      (findTab(root.current, key) ?? popup.current?.querySelector("button"))?.focus({ preventScroll: true });
    }
    const key = resizedFocus.current;
    resizedFocus.current = null;
    if (!key || document.activeElement !== document.body) return;
    const tab = findTab(root.current, key);
    (tab?.getClientRects().length ? tab : trigger.current ?? findTab(root.current, current))?.focus({ preventScroll: true });
  }, [count, current, expanded]);

  function openMore(target = overflowCurrent?.key ?? overflow[0]?.key) {
    if (!target) return;
    pendingFocus.current = target;
    setOpen(true);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
    if (expanded && event.key === "Escape" && more.current?.contains(event.target)) {
      event.preventDefault();
      dismiss();
      trigger.current?.focus({ preventScroll: true });
      return;
    }
    if (event.target === trigger.current && event.key === "ArrowDown" && !expanded) {
      event.preventDefault();
      openMore();
      return;
    }
    const key = event.target.dataset.userTabKey;
    const choices = popup.current?.contains(event.target) && ["ArrowUp", "ArrowDown"].includes(event.key) ? overflow : tabs;
    const position = choices.findIndex(tab => tab.key === key);
    if (position < 0) return;
    const offset = event.key === "ArrowRight" || event.key === "ArrowDown" && choices === overflow ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp" && choices === overflow ? -1 : 0;
    const next = event.key === "Home" ? choices[0] : event.key === "End" ? choices.at(-1)
      : offset ? choices[(position + offset + choices.length) % choices.length] : undefined;
    if (!next) return;
    event.preventDefault();
    const nextTab = findTab(root.current, next.key);
    if (nextTab?.getClientRects().length) {
      nextTab.focus({ preventScroll: true });
      if (expanded && !popup.current?.contains(nextTab)) setOpen(false);
    } else openMore(next.key);
  }

  function renderTab(tab: Tab<T>, inMore = false) {
    return <TabButton key={tab.key} type="button" role="tab" id={`${id}-${tab.key}-tab`} aria-controls={`${id}-${tab.key}-panel`}
      aria-selected={current === tab.key} tabIndex={inMore ? -1 : (overflowCurrent ? visible[0]?.key : current) === tab.key ? 0 : -1}
      data-user-tab-key={tab.key} onClick={() => { onSelect(tab.key); if (inMore) dismiss(); }}>{tab.label}</TabButton>;
  }
  return <TabRow ref={root} role="tablist" aria-label="User details" onKeyDown={keyDown} data-user-tabs>
    {visible.map(tab => renderTab(tab))}
    {overflow.length > 0 && <MoreRoot ref={more} onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <MoreButton ref={trigger} type="button" title="More tabs" aria-label="More tabs"
        aria-description={overflowCurrent ? `${overflowCurrent.label} selected` : undefined}
        aria-expanded={expanded} aria-controls={moreId} data-more-active={!!overflowCurrent || undefined} data-user-tab-more
        onClick={() => { if (expanded) dismiss(); else openMore(); }}><MoreIcon aria-hidden="true" /><span>More</span></MoreButton>
      <MorePanel ref={popup} hidden={!expanded} id={moreId} role="group" aria-label="More tabs">
        {overflow.map(tab => renderTab(tab, true))}
      </MorePanel>
    </MoreRoot>}
    <Measurements ref={measurements} aria-hidden="true" inert><div>
      {tabs.map(tab => <TabButton as="span" key={tab.key} data-tab-size>{tab.label}</TabButton>)}
      <MoreButton as="span" data-more-size><MoreIcon aria-hidden="true" /><span>More</span></MoreButton>
    </div></Measurements>
  </TabRow>;
}

function findTab(root: HTMLElement | null, key: string) {
  return root?.querySelector<HTMLButtonElement>(`[data-user-tab-key="${CSS.escape(key)}"]`);
}

const TabRow = styled.div`
  position: relative; display: flex; flex-wrap: nowrap; min-inline-size: 0; inline-size: 100%;
  border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
`;
const tabControl = css`
  ${controlBodyHeight}
  display: inline-flex; flex: none; align-items: center; justify-content: center;
  padding-inline: var(--gh-spacing-1_5);
  border: 0; border-block-end: var(--gh-stroke-strong) solid transparent;
  border-radius: ${({ theme }) => theme.radius.none};
  color: ${({ theme }) => theme.color.mutedText}; background: transparent;
  font: inherit; font-size: var(--gh-font-secondary); font-weight: var(--gh-weight-medium);
  white-space: nowrap; cursor: pointer;
  &[aria-selected="true"], &[data-more-active] {
    color: ${({ theme }) => theme.color.link};
    border-block-end-color: currentColor;
  }
  ${media.desktop} { padding-inline: var(--gh-spacing-2_5); }
  ${media.hover} { &:hover { color: ${({ theme }) => theme.color.link}; } }
  &:focus-visible { outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_5)); }
`;
const TabButton = styled.button`${tabControl}`;
const MoreRoot = styled.div`position: relative; flex: none;`;
const MoreButton = styled.button`
  ${tabControl}
  min-inline-size: var(--form-control-height); gap: var(--gh-spacing-1);
  > svg { flex: none; font-size: var(--gh-font-section); }
  > span { display: none; }
  ${media.desktop} { > span { display: inline; } }
`;
const MorePanel = styled.div`
  ${anchoredPanel}
  z-index: var(--gh-layer-menu); display: grid; inline-size: max-content; min-inline-size: var(--gh-size-32);
  max-block-size: var(--anchored-panel-space, 60dvh); overflow: auto; padding: var(--gh-spacing-1);
  border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control}; background: ${({ theme }) => theme.color.surface}; box-shadow: ${({ theme }) => theme.shadow.popover};
  &[hidden] { display: none; }
  > button { min-inline-size: 0; justify-content: flex-start; }
`;
const Measurements = styled.div`
  position: absolute; inline-size: 0; block-size: 0; overflow: hidden; visibility: hidden; pointer-events: none;
  > div { display: flex; inline-size: max-content; }
`;
