"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import styled, { css } from "styled-components";
import { createMessages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { Button } from "./controls";
import { CloseIcon, MaximizeIcon, ResetIcon, RestoreIcon } from "./icons";
import { dialogChromePadding, dialogFooterSurface, dialogHeaderSurface, dialogSurface } from "./dialog-surfaces";
import { controlRow } from "./control-layout";

const subscribe = () => () => {};
const serverSnapshot = () => false;
const supportsModalDialog = () => typeof HTMLDialogElement !== "undefined"
  && typeof HTMLDialogElement.prototype.showModal === "function";

const maximizedWindow = css`
  inline-size: 100%;
  max-inline-size: 100%;
  block-size: 100dvh;
  max-block-size: 100dvh;
  margin: 0;
  border-radius: ${({ theme }) => theme.radius.none};
  padding-left: env(safe-area-inset-left, 0px);
  padding-right: env(safe-area-inset-right, 0px);
  --criteria-dialog-safe-area-top: env(safe-area-inset-top, 0px);
  --criteria-dialog-safe-area-bottom: env(safe-area-inset-bottom, 0px);

  > header { padding-block-start: calc(var(--dialog-chrome-block-padding, var(--gh-spacing-1)) + var(--criteria-dialog-safe-area-top)); }
  > [data-criteria-dialog-body] { flex: 1 1 auto; }
  > footer { padding-block-end: calc(var(--dialog-chrome-block-padding, var(--gh-spacing-1)) + var(--criteria-dialog-safe-area-bottom)); }
`;

const Dialog = styled.dialog`
  position: fixed;
  inset: 0;
  box-sizing: border-box;
  inline-size: min(var(--gh-size-120), calc(100vw - var(--gh-size-6)));
  max-inline-size: calc(100vw - var(--gh-size-6));
  max-block-size: calc(100dvh - var(--gh-size-6));
  min-inline-size: 0;
  margin: auto;
  padding: 0;
  overflow: hidden;
  color: ${({ theme }) => theme.color.text};
  ${dialogSurface}
  box-shadow: ${({ theme }) => theme.shadow.popover};
  border: 0;
  border-radius: ${({ theme }) => theme.radius.overlay};
  font: inherit;

  &[open] { display: flex; flex-direction: column; }
  &::backdrop { background: ${({ theme }) => theme.color.scrim}; }
  &[data-embedded] {
    position: relative; inset: auto; margin: 0;
    inline-size: min(var(--gh-size-120), 100%); max-inline-size: 100%; max-block-size: 100%;
  }
  &[data-safe-viewport] {
    max-inline-size: calc(100vw - var(--gh-size-6) - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px));
    max-block-size: calc(100dvh - var(--gh-size-6) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
  }

  &[data-enhanced="true"][data-dialog-window] {
    ${media.belowDesktop} { ${maximizedWindow} }
    ${media.desktop} {
      &[data-dialog-maximized="true"] { ${maximizedWindow} }
    }
  }

  /* One successful input tree remains usable before hydration and without JavaScript. */
  &[data-enhanced="false"] {
    box-shadow: none;
    position: static;
    display: block;
    inline-size: auto;
    max-inline-size: none;
    max-block-size: none;
    margin: 0;
    overflow: visible;

  }
`;

const Header = styled.header`
  ${dialogHeaderSurface}
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--gh-spacing-2_5);
  min-inline-size: 0;
  ${dialogChromePadding}
  border-block-end: 0;

  > h2 { margin: 0; font-size: var(--gh-font-section); line-height: var(--gh-leading-label); font-weight: ${({ theme }) => theme.typography.weight.bold}; }
  [data-enhanced="false"] > & { padding: var(--gh-spacing-2_25) var(--gh-spacing-3); border: 0; }
`;

export const CriteriaDialogTitle = styled.span`
  display: inline-flex; align-items: center; gap: var(--gh-spacing-2);
  > svg { flex: none; inline-size: var(--gh-size-5); block-size: var(--gh-size-5); color: ${({ theme }) => theme.color.link}; }
`;

const HeaderButton = styled(Button)`
  && {
    flex: none;
    min-inline-size: var(--gh-size-9);
    min-block-size: var(--form-control-height);
    padding: 0;
    border: 0;
    border-radius: ${({ theme }) => theme.radius.control};
    color: ${({ theme }) => theme.color.mutedText};
    > svg { font-size: var(--gh-font-title); }
    @media (pointer: coarse) { min-inline-size: var(--gh-size-11); min-block-size: var(--form-control-height); }
  }
  [data-enhanced="false"] & { display: none; }
`;

const CloseButton = styled(HeaderButton)`margin-inline-start: auto;`;

const HeaderActions = styled.div`
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--gh-spacing-1);
  margin-inline-start: auto;
  [data-enhanced="false"] & { display: none; }
`;

const ResizeButton = styled(HeaderButton)`
  && {
    display: none;
    ${media.desktop} { display: inline-flex; }
  }
`;

const Body = styled.div<{ $hasBeforeBody: boolean }>`
  ${dialogSurface}
  min-inline-size: 0;
  min-block-size: 0;
  padding: var(--gh-spacing-3);
  ${({ $hasBeforeBody }) => $hasBeforeBody && css`padding-block-start: 0;`}
  overflow-y: auto;
  overscroll-behavior: contain;

  [data-enhanced="false"] > & { padding-block-start: 0; overflow: visible; }
`;

const Actions = styled.footer`
  ${dialogFooterSurface}
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--gh-spacing-2);
  ${dialogChromePadding}
  border-block-start: 0;

  ${controlRow}
  > [data-dialog-reset] { margin-inline-end: auto; flex: none; }
  [data-enhanced="false"] > & { display: none; }
`;

export const CriteriaDialogButton = styled(Button)`
  && {
    min-block-size: var(--form-control-height);
    padding: var(--gh-spacing-1) var(--gh-spacing-2_5);
    border-radius: ${({ theme }) => theme.radius.control};
    font-size: var(--gh-font-body);
    line-height: var(--gh-leading-label);
  }
`;

type ResetAction = { onReset: () => void; resetLabel: string } | { onReset?: never; resetLabel?: never };
type DialogActions = { footer?: never; onApply: () => void; applyLabel: string; cancelLabel: string }
  | { footer: ReactNode; onApply?: () => void; applyLabel?: never; cancelLabel?: never };

export type CriteriaDialogProps = Readonly<{
  id: string;
  group?: string;
  title: ReactNode;
  open: boolean;
  onCancel: () => void;
  closeLabel: string;
  closeButtonRef?: Ref<HTMLButtonElement>;
  beforeBody?: ReactNode;
  children: ReactNode;
  className?: string;
  locale?: string | undefined;
  windowControls?: boolean;
  embedded?: boolean;
  onOpened?: () => void;
  initialFocus?: string | undefined;
  mayOpen?: () => boolean;
  onDeferred?: () => void;
  dataAttributes?: Readonly<Record<`data-${string}`, string>>;
  busy?: boolean;
  dismissOnEscape?: boolean;
  hideClose?: boolean;
  hideFooter?: boolean;
  applyDisabled?: boolean;
} & ResetAction & DialogActions>;

/** Native modality and focus handling, retaining inline GET-form fields without JavaScript. */
export function CriteriaDialog({ id, group, title, open, onCancel, onApply, onReset, applyLabel, cancelLabel, closeLabel, closeButtonRef, resetLabel,
  beforeBody, children, className, locale, windowControls = false, dataAttributes, busy = false, dismissOnEscape = true, hideClose = false, hideFooter = false,
  applyDisabled = false, footer, embedded = false, initialFocus, onOpened, mayOpen, onDeferred }: CriteriaDialogProps) {
  const root = useRef<HTMLDialogElement>(null);
  const enhanced = useSyncExternalStore(subscribe, supportsModalDialog, serverSnapshot);
  const [maximized, setMaximized] = useState(false);
  if (!open && maximized) setMaximized(false);
  const titleId = `${id}-title`;
  const resizeLabel = windowControls && createMessages(locale).text(maximized ? "filters.restoreDialog" : "filters.maximizeDialog");
  const close = !hideClose && <CloseButton ref={closeButtonRef} type="button" variant="quiet" aria-label={closeLabel}
    disabled={busy} onClick={onCancel}><CloseIcon /></CloseButton>;

  const beforeOpen = useEffectEvent(() => {
    if (!mayOpen || mayOpen()) return true;
    onDeferred?.();
    return false;
  });
  const opened = useEffectEvent((element: HTMLDialogElement) => {
    onOpened?.();
    return initialFocus ? element.querySelector<HTMLElement>(initialFocus) : null;
  });

  useEffect(() => {
    const element = root.current;
    if (!element || !enhanced || embedded) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (open && !element.open) {
      if (!beforeOpen()) return;
      element.showModal();
      (opened(element) ?? element.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), select:not(:disabled):not([aria-hidden="true"]), textarea:not(:disabled), button[data-select-trigger]:not(:disabled)'))?.focus();
    } else if (!open && element.open) element.close();
    return () => {
      if (element.open) element.close();
      // React may already have removed a conditionally rendered dialog.
      if (open && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [embedded, enhanced, open]);

  return <Dialog {...dataAttributes} id={id} ref={root} className={className} open={embedded ? open : enhanced ? undefined : true}
    data-embedded={embedded ? "" : undefined}
    aria-labelledby={titleId} aria-busy={busy} data-criteria-dialog="" data-slip-criteria-group={group} data-enhanced={enhanced || embedded ? "true" : "false"}
    data-dialog-window={windowControls ? "" : undefined} data-dialog-maximized={windowControls ? maximized : undefined}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault(); event.stopPropagation();
      if (!busy && dismissOnEscape) onCancel();
    }}
    onKeyDown={(event) => {
      if (!enhanced || !open || !onApply || busy || applyDisabled || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== "Enter") return;
      const target = event.target;
      if (target instanceof Element && target.closest("dialog") !== event.currentTarget) return;
      if (!(target instanceof HTMLInputElement) || ["button", "submit", "reset"].includes(target.type)) return;
      event.preventDefault(); onApply();
    }}>
    <Header>
      <h2 id={titleId}>{title}</h2>
      {resizeLabel ? <HeaderActions>
        <ResizeButton type="button" variant="quiet" aria-label={resizeLabel} title={resizeLabel} data-dialog-resize=""
          disabled={busy} onClick={() => setMaximized(value => !value)}>
          {maximized ? <RestoreIcon /> : <MaximizeIcon />}
        </ResizeButton>
        {close}
      </HeaderActions> : close}
    </Header>
    {beforeBody}
    {children != null && <Body data-criteria-dialog-body="" $hasBeforeBody={beforeBody != null}>{children}</Body>}
    {!hideFooter && <Actions>
      {footer ?? <>
        {onReset && <CriteriaDialogButton type="button" variant="secondary" data-dialog-reset disabled={busy} onClick={onReset}><ResetIcon />{resetLabel}</CriteriaDialogButton>}
        <CriteriaDialogButton type="button" variant="secondary" disabled={busy} onClick={onCancel}>{cancelLabel}</CriteriaDialogButton>
        <CriteriaDialogButton type="button" disabled={busy || applyDisabled} onClick={onApply}>{applyLabel}</CriteriaDialogButton>
      </>}
    </Actions>}
  </Dialog>;
}
