"use client";

import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import styled, { css } from "styled-components";
import { searchFilterOptions } from "@/domain/filter-option-search";
import { indexSelectOptions } from "@/domain/select-options";
import { CheckIcon, ChevronDownIcon } from "./icons";
import { FloatingOutline } from "./floating-outline";
import { FloatingField } from "./floating-field";
import { Button } from "./controls";
import { controlRow } from "./control-layout";
import { SearchBar } from "./search-bar";
import { SelectMenuRoot, SelectMenuTrigger, SelectMenuOptions, useSelectOptionReveal } from "./select-menu";
import { useAnchoredPanel } from "./anchored-panel";
import { useOutsideDismiss } from "./use-outside-dismiss";

export type SearchableSelectOption = Readonly<{ value: string; label: string; detail?: string | null; icon?: ReactNode }>;
type SelectionConfirmation = Readonly<{
  scope: string; applyLabel: string; cancelLabel: string; selectionLabel: (count: number) => string;
  validate?: (values: string[]) => string | undefined;
}>;
const Search = styled.div`
  padding-block-end: var(--gh-spacing-2); background: ${({ theme }) => theme.color.surface};
`;
const Popup = styled(SelectMenuOptions)<{ $searchable: boolean; $confirm: boolean }>`
  grid-template-rows: ${({ $searchable, $confirm }) => `${$searchable ? "auto " : ""}minmax(var(--form-control-height), 1fr)${$confirm ? " auto" : ""}`};
  /* Keep an option row reachable when a very small viewport needs the outer scrollbar. */
  block-size: min(var(--gh-size-80), var(--anchored-panel-space, 100dvh));
  max-block-size: none;
  overflow-y: auto;
  ${({ $confirm }) => $confirm && css`inline-size: max(var(--anchored-panel-trigger-width, 100%), var(--gh-size-56));`}
`;
const List = styled(SelectMenuOptions)`
  min-block-size: 0; block-size: 100%; overflow-y: auto; align-content: start;
`;
const Detail = styled.span`
  display: flex; align-items: center; gap: var(--gh-spacing-2); min-inline-size: 0;
  > span { min-inline-size: 0; overflow-wrap: anywhere; }
  small { display: block; color: ${({ theme }) => theme.color.mutedText}; font-weight: var(--gh-weight-body); }
`;
const Empty = styled.p`
  margin: 0; padding: var(--gh-spacing-2); color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
`;
const Footer = styled.div`
  display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1); padding-block-start: var(--gh-spacing-1);
  ${controlRow}
  align-items: center; justify-content: flex-end;
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  > [role="status"] {
    margin-inline-end: auto; padding-inline: var(--gh-spacing-1);
    color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
  }
`;
const SelectionError = styled.p`
  flex-basis: 100%; margin: 0; padding: var(--gh-spacing-1);
  color: ${({ theme }) => theme.color.outcome.incorrect.text}; font-size: var(--gh-font-secondary);
`;
const emptyValues: readonly string[] = [];
const subscribe = () => () => {};
const browserSnapshot = () => true, serverSnapshot = () => false;

/** Moving keyboard/pointer focus updates only the two affected rows, even in large league/team lists. */
const SearchableOption = memo(function SearchableOption({ option, id, selected, blocked, active, onChoose, onActive }: {
  option: SearchableSelectOption; id: string; selected: boolean; blocked: boolean; active: boolean;
  onChoose: (value: string) => void; onActive: (value: string) => void;
}) {
  return <li id={id} role="option" aria-selected={selected} aria-disabled={blocked || undefined}
    data-active={active || undefined} data-select-option={option.value}
    onPointerDown={event => event.preventDefault()} onPointerMove={event => { if (event.pointerType === "mouse" && !blocked) onActive(option.value); }}
    onClick={() => onChoose(option.value)}><Detail>{option.icon}<span>{option.label}{option.detail && <small>{option.detail}</small>}</span></Detail><CheckIcon /></li>;
});

/** Searchable multi-selection with immediate changes or an explicit confirmation. */
export function SearchableSelect({ label, values: appliedValues, options, onValuesChange, allLabel, searchLabel, emptyLabel, noOptionsLabel, name, confirmation,
  maximum = Infinity, minimum = 0, allValues = emptyValues, searchable = true, disabled = false, fitOptions = false }: {
  label: string; values: readonly string[]; options: readonly SearchableSelectOption[]; onValuesChange: (values: string[]) => void;
  allLabel: string; searchLabel: string; emptyLabel: string; noOptionsLabel?: string; name?: string; maximum?: number; minimum?: number;
  allValues?: readonly string[]; searchable?: boolean; disabled?: boolean; fitOptions?: boolean;
  confirmation?: SelectionConfirmation;
}) {
  const id = useId(), [open, setOpen] = useState(false), [search, setSearch] = useState(""), [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ scope: string; values: string[] } | null>(null);
  if (open && confirmation && (disabled || draft?.scope !== confirmation.scope)) {
    setOpen(false); setDraft(null);
  }
  const values = open && draft ? draft.values : appliedValues;
  const enhanced = useSyncExternalStore(subscribe, browserSnapshot, serverSnapshot);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = useCallback(() => { setOpen(false); setDraft(null); }, []);
  useOutsideDismiss({ enabled: open, root, onDismiss: close });
  useAnchoredPanel({ open, anchor: trigger, panel: popup, overlay: true, keepControlsVisible: true });
  const optionsByValue = useMemo(() => indexSelectOptions(options), [options]);
  const available = useMemo<readonly SearchableSelectOption[]>(() => {
    const missing = appliedValues.filter(value => !optionsByValue.has(value)).map(value => ({ value, label: value }));
    return missing.length ? [...options, ...missing] : options;
  }, [options, optionsByValue, appliedValues]);
  const availableByValue = useMemo(() => available === options ? optionsByValue : indexSelectOptions(available), [available, options, optionsByValue]);
  const selectedValues = useMemo(() => new Set(values), [values]);
  const all = useMemo(() => new Set(allValues), [allValues]);
  const isAll = (selection: readonly string[]) => selection.length === allValues.length && selection.every(value => all.has(value));
  const allSelected = isAll(values);
  const matches = useMemo(() => searchFilterOptions(available, search), [available, search]);
  const shown = useMemo(() => [...matches.exact, ...matches.similar], [matches]);
  const blocked = useCallback((value: string) => value !== "" && (selectedValues.has(value) ? values.length <= minimum : values.length >= maximum),
    [maximum, minimum, selectedValues, values.length]);
  const enabled = useMemo(() => ["", ...shown.filter(option => !blocked(option.value)).map(option => option.value)], [blocked, shown]);
  const enabledValues = useMemo(() => new Set(enabled), [enabled]);
  const activeValue = active !== null && enabledValues.has(active) ? active : search ? enabled[1] ?? "" : "";
  const display = isAll(appliedValues) ? allLabel : confirmation ? confirmation.selectionLabel(appliedValues.length)
    : appliedValues.map(value => availableByValue.get(value)?.option.label ?? value).join(", ");
  const validate = confirmation?.validate;
  const error = useMemo(() => open && draft ? validate?.(draft.values) : undefined, [draft, open, validate]);
  const optionId = (value: string) => `${id}-option-${value === "" ? 0 : (availableByValue.get(value)?.index ?? -1) + 1}`;
  const allOption = useMemo<SearchableSelectOption>(() => ({ value: "", label: allLabel }), [allLabel]);
  useLayoutEffect(() => { if (open && searchable) popup.current?.querySelector("input")?.focus({ preventScroll: true }); }, [open, searchable]);
  const activate = useSelectOptionReveal(list, open, activeValue, setActive);
  const hoverOption = useCallback((value: string) => activate(value, true), [activate]);
  const scope = confirmation?.scope;
  const choose = useCallback((value: string) => {
    if (disabled || blocked(value)) return;
    const next = value === "" ? [...allValues] : selectedValues.has(value) ? values.filter(item => item !== value) : [...values, value].sort();
    if (scope !== undefined) setDraft({ scope, values: next });
    else onValuesChange(next);
  }, [allValues, blocked, disabled, onValuesChange, scope, selectedValues, values]);
  function show() {
    if (scope !== undefined) setDraft({ scope, values: [...appliedValues] });
    setSearch(""); activate(null); setOpen(true);
  }
  function finish() {
    close(); trigger.current?.focus({ preventScroll: true });
  }
  function keyboard(event: KeyboardEvent) {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); finish(); return; }
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.target instanceof HTMLButtonElement && event.target !== trigger.current) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); show(); }
      return;
    }
    if (confirmation && event.target === trigger.current && (event.key === "Enter" || event.key === " ")) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      if (searchable && (event.key === "Home" || event.key === "End")) return;
      event.preventDefault();
      const index = enabled.indexOf(activeValue);
      activate(enabled[event.key === "Home" ? 0 : event.key === "End" ? enabled.length - 1
        : Math.max(0, Math.min(enabled.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]!);
    } else if (event.key === "Enter" || !searchable && event.key === " ") { event.preventDefault(); choose(activeValue); }
  }
  if (!enhanced && (!confirmation || name)) return <FloatingField label={label}><select name={name} multiple required={minimum > 0} disabled={disabled}
    value={[...appliedValues]} onChange={event => onValuesChange(Array.from(event.target.selectedOptions, option => option.value))}>
    {available.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select></FloatingField>;
  return <SelectMenuRoot ref={root} data-searchable-select onKeyDown={keyboard} onFocusLeave={close}>
    {name && appliedValues.map(value => <input key={value} type="hidden" name={name} value={value} />)}
    <SelectMenuTrigger ref={trigger} type="button" data-select-trigger disabled={disabled}
      aria-label={`${label}: ${display}`} title={fitOptions ? display : undefined} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { if (open) close(); else show(); }}>
      <span data-select-label aria-hidden="true">{label}</span><span aria-hidden="true"><span data-current>{display}</span></span><ChevronDownIcon />
    </SelectMenuTrigger>
    <FloatingOutline label={label} />
    {open && <Popup as="div" $searchable={searchable} $confirm={!!confirmation} $fitOptions={fitOptions} ref={element => { popup.current = element; }} id={id} role="dialog" aria-label={label} data-select-popup>
      {searchable && <Search data-select-search><SearchBar label={searchLabel} value={search} role="combobox" aria-expanded="true"
        aria-autocomplete="list" aria-controls={`${id}-list`} aria-activedescendant={optionId(activeValue)}
        onSearch={() => { activate(activeValue); popup.current?.querySelector("input")?.focus({ preventScroll: true }); }}
        onKeyDown={event => { if (event.key === "Enter") keyboard(event); }}
        onChange={event => { setSearch(event.target.value); activate(null); }} /></Search>}
      <List $inline ref={list} id={`${id}-list`} role="listbox" aria-label={label} aria-multiselectable="true">
        {[allOption, ...shown].map(option => <SearchableOption key={option.value} option={option} id={optionId(option.value)}
          selected={option.value === "" ? allSelected : selectedValues.has(option.value)} blocked={blocked(option.value)}
          active={activeValue === option.value} onChoose={choose} onActive={hoverOption} />)}
        {options.length === 0 && noOptionsLabel ? <li role="presentation"><Empty>{noOptionsLabel}</Empty></li>
          : shown.length === 0 && <li role="presentation"><Empty>{emptyLabel}</Empty></li>}
      </List>
      {confirmation && draft && <Footer>
        <span role="status">{confirmation.selectionLabel(draft.values.length)}</span>
        <Button variant="secondary" onClick={finish}>{confirmation.cancelLabel}</Button>
        <Button disabled={disabled || !!error} onClick={() => { finish(); onValuesChange(draft.values); }}>{confirmation.applyLabel}</Button>
        {error && <SelectionError role="alert">{error}</SelectionError>}
      </Footer>}
    </Popup>}
  </SelectMenuRoot>;
}
