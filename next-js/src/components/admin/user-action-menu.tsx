"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import styled from "styled-components";
import { anchoredPanel, useAnchoredPanel } from "@/components/ui/anchored-panel";
import { Button } from "@/components/ui/controls";
import { useOutsideDismiss } from "@/components/ui/use-outside-dismiss";
import { media } from "@/styles/theme";

export function UserActionMenu({ label, children, disabled, icon }: {
  label: string;
  children: (choose: () => void) => ReactNode;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  const id = useId(), root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  if (disabled && open) setOpen(false);
  const expanded = open && !disabled;
  const close = useCallback(() => setOpen(false), []);
  function closeAndFocus() {
    close();
    button.current?.focus({ preventScroll: true });
  }
  useOutsideDismiss({ enabled: expanded, root, onDismiss: close });
  useAnchoredPanel({ open: expanded, anchor: button, panel, overlay: true });
  useLayoutEffect(() => {
    if (expanded) panel.current?.querySelector<HTMLElement>("button:not(:disabled), a[href]")?.focus({ preventScroll: true });
  }, [expanded]);

  return <MenuRoot ref={root} onKeyDown={event => {
    if (expanded && event.key === "Escape") { event.preventDefault(); closeAndFocus(); }
  }} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(); }}>
    <Trigger ref={button} variant="secondary" aria-label={label} title={label}
      aria-expanded={expanded} aria-controls={expanded ? id : undefined} disabled={disabled} onClick={() => setOpen(!expanded)}>
      {icon}<span>{label}</span>
    </Trigger>
    {expanded && <Popup id={id} ref={panel} role="group" aria-label={label} onClick={event => {
      if (event.target instanceof Element && event.target.closest("button, a[href]")) closeAndFocus();
    }}>{children(close)}</Popup>}
  </MenuRoot>;
}

const MenuRoot = styled.div`position: relative; flex: none;`;
const Trigger = styled(Button)`
  && { inline-size: var(--form-control-height); min-inline-size: var(--form-control-height); padding-inline: 0; }
  > svg { flex: none; }
  > span { display: none; }
  ${media.desktop} {
    @container search-row (min-width: ${({ theme }) => theme.viewport[36]}) {
      && { inline-size: auto; gap: var(--gh-spacing-1_5); padding-inline: var(--gh-spacing-2); font-size: var(--gh-font-secondary); white-space: nowrap; }
      > span { display: inline; }
    }
  }
`;
const Popup = styled.div`
  ${anchoredPanel}
  z-index: var(--gh-layer-tooltip);
  display: grid;
  inline-size: max-content;
  min-inline-size: var(--gh-size-40);
  max-block-size: var(--anchored-panel-space, 60dvh);
  overflow: auto;
  padding: var(--gh-spacing-1);
  border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control};
  background: ${({ theme }) => theme.color.surface};
  box-shadow: ${({ theme }) => theme.shadow.popover};
  > :is(a, button) { justify-content: flex-start; text-align: start; white-space: normal; }
`;

export const UserMenuButton = styled(Button).attrs({ variant: "quiet" })``;
