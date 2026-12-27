"use client";

import { useId, type ComponentPropsWithRef, type MouseEvent, type ReactNode, type Ref } from "react";
import styled, { css } from "styled-components";
import { controlBodyHeight, controlRow } from "./control-layout";
import { floatingControl, floatingFieldState, floatingLabel, floatingOutline } from "./floating-field-styles";
import { FloatingOutline } from "./floating-outline";
import { textFieldSurface } from "./filled-surfaces";
import { FilterDialogTrigger } from "./filter-dialog-trigger";
import { filterButtonColors, focusRing } from "./filter-chrome";
import { SearchIcon } from "./icons";
import { media } from "@/styles/theme";

type SearchAction = {
  label: string;
  icon: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  id?: string;
  expanded?: boolean;
  controls?: string;
  hasPopup?: "dialog" | "menu";
};

export type SearchBarProps = Omit<ComponentPropsWithRef<"input">, "type" | "children"> & {
  label: string;
  /** Omit for immediate filtering within an existing list or option picker. */
  submitLabel?: string;
  submitDisabled?: boolean;
  /** Local actions inside another form use a button instead of submitting that form. */
  onSearch?: () => void;
  actions?: readonly SearchAction[];
  trailingAction?: ReactNode;
  filterButtonRef?: Ref<HTMLButtonElement>;
  filters?: {
    label: string;
    accessibleLabel?: string;
    description?: string;
    dialogId: string;
    open: boolean;
    onOpen: () => void;
    count?: number;
    showLabel?: boolean;
    mobileIconOnly?: boolean;
  };
};

const Row = styled.div`
  container: search-row / inline-size;
  display: flex; flex-wrap: nowrap; gap: var(--gh-spacing-1_5); min-inline-size: 0;
  ${controlRow}
  > button {
    flex: none;
    > span, > b { display: none; }
    ${media.desktop} {
      @container search-row (min-width: ${({ theme }) => theme.viewport[36]}) { > span, > b { display: inline; } }
    }
  }
  &[data-search-filter-label] > [data-search-filters] > :is(span, b) { display: inline; }
  ${media.belowDesktop} {
    &[data-search-filter-mobile-icon] > [data-search-filters] > :is(span, b) { display: none; }
  }
`;
const Field = styled.div`
  container: search-field / inline-size;
  position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: minmax(0, 1fr);
  flex: 1; min-inline-size: 0; margin-block-start: var(--floating-label-space);
  ${controlBodyHeight}
  ${textFieldSurface}
  border: var(--gh-stroke-thin) solid transparent;
  border-radius: ${({ theme }) => theme.radius.control};
  && > label { ${floatingLabel} grid-column: 1; grid-row: 1; max-inline-size: calc(100% - var(--gh-spacing-5)); }
  /* Page-level control rules must not enlarge this embedded input beyond its field. */
  &&& > input[type="search"] {
    ${floatingControl}
    inline-size: 100%; min-inline-size: 0;
    min-block-size: 0; block-size: 100%; max-block-size: 100%; padding-inline: var(--gh-spacing-2_5);
    border: 0; border-radius: ${({ theme }) => theme.radius.none};
    color: ${({ theme }) => theme.color.text}; background: transparent; font: inherit;
    font-size: var(--gh-font-section);
    &:focus-visible { outline: none; }
    &:disabled { color: ${({ theme }) => theme.color.disabledText}; cursor: not-allowed; }
  }
  > [data-floating-outline] { ${floatingOutline} }
  ${floatingFieldState}
  &:has(> input:disabled) { background: ${({ theme }) => theme.textField.disabledBackground}; }
`;
const actionFeedback = css`
  transition: background-color ${({ theme }) => theme.motion.fast} ${({ theme }) => theme.motion.easing},
    color ${({ theme }) => theme.motion.fast} ${({ theme }) => theme.motion.easing};
  ${media.hover} { &:hover:not(:disabled) {
    color: ${({ theme }) => theme.color.text};
    background: ${({ theme }) => `color-mix(in srgb, ${theme.color.link} ${theme.opacity[18]! * 100}%, ${theme.color.brandSoft})`};
  } }
  &:active:not(:disabled) {
    color: ${({ theme }) => theme.color.text};
    background: ${({ theme }) => `color-mix(in srgb, ${theme.color.link} ${theme.opacity[25]! * 100}%, ${theme.color.brandSoft})`};
  }
  &:focus-visible:not(:disabled) { background: ${({ theme }) => theme.color.brandSoft}; }
  &:disabled { color: ${({ theme }) => theme.color.disabledText}; background: ${({ theme }) => theme.color.disabledSurface}; cursor: not-allowed; }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
const Submit = styled.button`
  display: inline-flex; align-items: center; justify-content: center; gap: var(--gh-spacing-1_5);
  box-sizing: border-box; min-block-size: 0; block-size: 100%; max-block-size: 100%; align-self: stretch;
  min-inline-size: calc(var(--form-control-height) - var(--gh-size-0_5));
  padding: 0 var(--gh-spacing-2_5); margin: 0; border: 0;
  && {
    border-radius: ${({ theme }) => theme.radius.none};
    border-start-end-radius: ${({ theme }) => `max(0px, calc(${theme.radius.control} - var(--gh-stroke-thin)))`};
    border-end-end-radius: ${({ theme }) => `max(0px, calc(${theme.radius.control} - var(--gh-stroke-thin)))`};
  }
  color: ${({ theme }) => theme.color.link}; background: ${({ theme }) => theme.color.brandSoft};
  font: inherit; font-size: var(--gh-font-secondary); font-weight: var(--gh-weight-medium);
  white-space: nowrap; cursor: pointer;
  > svg { flex: none; font-size: var(--gh-font-section); }
  > span { display: none; }
  ${media.desktop} { @container search-field (min-width: ${({ theme }) => theme.size[64]}) { > span { display: inline; } } }
  ${actionFeedback}
  &:focus-visible { outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-1)); }
`;
const ExtraAction = styled.button`
  ${controlBodyHeight}
  ${filterButtonColors}
  display: inline-flex; align-items: center; justify-content: center; gap: var(--gh-spacing-1_5);
  min-inline-size: var(--form-control-height); padding: 0 var(--gh-spacing-2);
  border-radius: ${({ theme }) => theme.radius.control};
  font: inherit; font-size: var(--gh-font-secondary); font-weight: var(--gh-weight-medium);
  white-space: nowrap; cursor: pointer;
  > svg { flex: none; font-size: var(--gh-font-section); }
  ${media.hover} { &:hover:not(:disabled) { background: ${({ theme }) => theme.color.fieldHover}; } }
  &:active:not(:disabled) { background: ${({ theme }) => theme.color.rowHover}; }
  &:disabled { color: ${({ theme }) => theme.color.disabledText}; background: ${({ theme }) => theme.color.disabledSurface}; cursor: not-allowed; }
  ${focusRing}
`;

/** Search forms own submission and locally filtered lists can handle activation directly. */
export function SearchBar({ label, submitLabel, submitDisabled, onSearch, actions, filters, filterButtonRef, trailingAction, className, onKeyDown,
  "aria-label": accessibleLabel, placeholder = " ", ...input }: SearchBarProps) {
  const generated = useId(), id = input.id ?? generated;
  const actionLabel = submitLabel ?? "Search";
  const submitForm = !!submitLabel && !onSearch;
  const blocked = input.disabled || submitDisabled;
  return <Row className={className} data-search-bar data-control-field data-search-filter-label={filters?.showLabel ? "" : undefined}
    data-search-filter-mobile-icon={filters?.mobileIconOnly ? "" : undefined}>
    <Field data-feed-search data-floating-control data-text-field-frame data-search-action>
      <label htmlFor={id} title={label}>{label}</label><FloatingOutline label={label} />
      <input {...input} id={id} type="search" placeholder={placeholder || " "} aria-label={accessibleLabel ?? label} enterKeyHint="search" onKeyDown={event => {
        onKeyDown?.(event);
        if (!submitForm && event.key === "Enter" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!blocked) onSearch?.();
        }
      }} />
      <Submit type={submitForm ? "submit" : "button"} onClick={onSearch} form={input.form} aria-label={actionLabel} title={actionLabel} data-feed-search-submit disabled={blocked}>
        <SearchIcon aria-hidden="true" /><span>{actionLabel}</span>
      </Submit>
    </Field>
    {filters && <FilterDialogTrigger ref={filterButtonRef} aria-label={filters.accessibleLabel ?? filters.label}
      title={filters.accessibleLabel ?? filters.label} aria-description={filters.description} dialogId={filters.dialogId} open={filters.open}
      count={filters.count} compact={!filters.showLabel} disabled={input.disabled} onClick={filters.onOpen} data-search-filters>
      {filters.label}
    </FilterDialogTrigger>}
    {trailingAction}
    {actions?.map(action => <ExtraAction key={action.id ?? action.label} id={action.id} type="button" aria-label={action.label}
      title={action.label} aria-controls={action.controls} aria-expanded={action.expanded} aria-haspopup={action.hasPopup}
      disabled={input.disabled || action.disabled} onClick={action.onClick} data-search-action-button>
      {action.icon}<span>{action.label}</span>
    </ExtraAction>)}
  </Row>;
}
