"use client";

import { useLayoutEffect, type RefObject } from "react";
import { css } from "styled-components";

/** Keep local pickers beside their trigger while allowing either opening direction. */
export const anchoredPanel = css`
  --anchored-panel-edge: var(--gh-spacing-2);
  --anchored-panel-gap: var(--gh-spacing-1_5);
  position: absolute;
  inset-block-start: calc(100% + var(--anchored-panel-gap));
  left: 0px;
  right: auto;
  max-inline-size: calc(100vw - 2 * var(--anchored-panel-edge));
  &[data-panel-above] {
    inset-block-start: auto;
    inset-block-end: calc(100% + var(--anchored-panel-gap));
  }
  &[data-panel-overlay] {
    position: fixed;
    inset: auto;
    margin: 0;
    &::backdrop { background: transparent; pointer-events: none; }
  }
`;

/** Promote menus without moving them out of their dialog, form or focus scope. */
export function useAnchoredPanel({ open, anchor, panel, overlay = false, keepControlsVisible = false }: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  panel: RefObject<HTMLElement | null>;
  overlay?: boolean;
  /** Keep searchable menus usable when their trigger sits close to the keyboard or viewport edge. */
  keepControlsVisible?: boolean;
}) {
  useLayoutEffect(() => {
    const trigger = anchor.current, popup = panel.current;
    if (!open || !trigger || !popup) return;
    if (overlay) {
      popup.setAttribute("data-panel-overlay", "");
      if (typeof popup.showPopover === "function") {
        popup.setAttribute("popover", "manual");
        try { popup.showPopover(); }
        catch { popup.removeAttribute("popover"); }
      }
    }
    const viewport = window.visualViewport;
    const search = keepControlsVisible ? popup.querySelector('input[type="search"]') : null;
    const options = keepControlsVisible ? popup.querySelector<HTMLElement>('[role="listbox"]') : null;
    let frame = 0, previousWidth = 0, largestHeight = 0;
    let above: boolean | null = null;
    const position = () => {
      frame = 0;
      const style = getComputedStyle(popup);
      const edge = Number.parseFloat(style.getPropertyValue("--anchored-panel-edge")) || 0;
      const gap = Number.parseFloat(style.getPropertyValue("--anchored-panel-gap")) || 0;
      const documentRoot = document.documentElement;
      // A protruding panel can enlarge a mobile visual viewport; never use that overflow as available room.
      const width = Math.min(documentRoot.clientWidth, viewport?.width ?? documentRoot.clientWidth);
      const height = Math.min(documentRoot.clientHeight, viewport?.height ?? documentRoot.clientHeight);
      largestHeight = width === previousWidth ? Math.max(height, largestHeight) : height;
      previousWidth = width;
      let left = Math.max(0, Math.min(viewport?.offsetLeft ?? 0, documentRoot.clientWidth - width)) + edge;
      let top = Math.max(0, Math.min(viewport?.offsetTop ?? 0, documentRoot.clientHeight - height)) + edge;
      let right = left + width - edge * 2, bottom = top + height - edge * 2;
      for (let ancestor = overlay ? null : popup.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const computed = getComputedStyle(ancestor), bounds = ancestor.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/u.test(computed.overflowY)) {
          top = Math.max(top, bounds.top + ancestor.clientTop + edge);
          bottom = Math.min(bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight - edge);
        }
        if (/(auto|scroll|hidden|clip)/u.test(computed.overflowX)) {
          left = Math.max(left, bounds.left + ancestor.clientLeft + edge);
          right = Math.min(right, bounds.left + ancestor.clientLeft + ancestor.clientWidth - edge);
        }
      }
      // Panel-only geometry must not invalidate inherited custom properties on every option row.
      const availableWidth = `${Math.max(0, right - left)}px`;
      popup.style.setProperty("max-inline-size", availableWidth);
      if (overlay) popup.style.setProperty("--anchored-panel-width", availableWidth);
      popup.style.removeProperty("--anchored-panel-space");
      popup.removeAttribute("data-panel-above");
      const triggerBounds = trigger.getBoundingClientRect();
      const lowerEdge = overlay ? Math.max(top, triggerBounds.bottom + gap) : triggerBounds.bottom + gap;
      const upperEdge = overlay ? Math.min(bottom, triggerBounds.top - gap) : triggerBounds.top - gap;
      const below = Math.max(0, bottom - lowerEdge);
      const upperSpace = Math.max(0, upperEdge - top);
      if (overlay) popup.style.setProperty("--anchored-panel-trigger-width", `${triggerBounds.width}px`);
      // Keep the opening direction stable while hovering or searching; moving an option under a pointer loses the first click.
      if (above === null || (above ? upperSpace : below) === 0) above = popup.getBoundingClientRect().height > below && upperSpace > below;
      popup.toggleAttribute("data-panel-above", above);
      popup.style.setProperty("--anchored-panel-space", `${above ? upperSpace : below}px`);
      // A focused search needs room to browse as well as room for the controls.
      const keyboardReduced = search !== null && popup.contains(document.activeElement)
        && height < Math.max(largestHeight, documentRoot.clientHeight);
      const first = options?.firstElementChild, third = options?.children[Math.min(2, options.children.length - 1)];
      const optionsTooShort = options && first && third && options.clientHeight + 1 <
        third.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
      const useViewport = overlay && keepControlsVisible && (keyboardReduced || optionsTooShort || popup.scrollHeight > popup.clientHeight);
      if (useViewport) popup.style.setProperty("--anchored-panel-space", `${Math.max(0, bottom - top)}px`);
      const bounds = popup.getBoundingClientRect();
      const desired = getComputedStyle(trigger).direction === "rtl" ? triggerBounds.right - bounds.width : triggerBounds.left;
      const x = Math.max(left, Math.min(desired, right - bounds.width));
      if (overlay) {
        popup.style.setProperty("left", `${x}px`);
        const anchoredTop = above ? upperEdge - bounds.height : lowerEdge;
        const y = keyboardReduced ? Math.max(top, bottom - bounds.height)
          : useViewport ? Math.max(top, Math.min(anchoredTop, bottom - bounds.height)) : anchoredTop;
        popup.style.setProperty("top", `${y}px`);
        return;
      }
      const parent = popup.offsetParent;
      const origin = parent ? parent.getBoundingClientRect().left + parent.clientLeft - parent.scrollLeft : 0;
      popup.style.setProperty("left", `${x - origin}px`);
    };
    const schedule = (event?: Event) => {
      if (event?.type === "resize") above = null;
      if (event?.type === "scroll" && event.target instanceof Node && popup.contains(event.target)) return;
      if (!frame) frame = requestAnimationFrame(position);
    };
    position();
    const observer = new ResizeObserver(() => schedule());
    observer.observe(trigger);
    observer.observe(popup);
    if (options) observer.observe(options);
    popup.addEventListener("focusin", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      popup.removeEventListener("focusin", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      if (overlay) {
        if (popup.hasAttribute("popover") && popup.matches(":popover-open")) popup.hidePopover();
        popup.removeAttribute("popover");
        popup.removeAttribute("data-panel-overlay");
        popup.removeAttribute("data-panel-above");
        for (const property of ["left", "top", "max-inline-size", "--anchored-panel-space", "--anchored-panel-trigger-width", "--anchored-panel-width"]) {
          popup.style.removeProperty(property);
        }
      }
    };
  }, [open, anchor, panel, overlay, keepControlsVisible]);
}
