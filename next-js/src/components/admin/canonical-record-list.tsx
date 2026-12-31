"use client";

import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import styled from "styled-components";
import { ShowMore } from "@/components/ui/show-more";
import { createMessages } from "@/i18n/messages";
import { DirectoryCheckbox } from "./user-styles";
import { ChevronRightIcon } from "@/components/ui/icons";
import { Inline } from "@/components/ui/layout";
import { RecordItem, RecordList, RecordListFooter, RecordListScroll, RecordListTools, RecordRowContent } from "./record-workspace";

const messages = createMessages("en");
const Row = styled.li`
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center;
  padding-inline-start: var(--gh-spacing-2); min-inline-size: 0;
  &:has(:checked, [aria-current="true"]) { background: ${({theme}) => theme.color.brandSoft}; }
  &:has(:checked) > button { background: transparent; }
  && > button:has(> [data-record-row-content]) {
    display: flex; align-items: center; gap: var(--gh-spacing-2); padding-inline: var(--gh-spacing-2);
    > [data-record-row-content] { flex: 1 1 0; align-items: center; }
    [data-record-row-primary] { font-weight: var(--gh-weight-semibold); font-size: var(--gh-font-body); }
    [data-record-row-secondary] { font-size: var(--gh-font-caption); }
    > svg { flex: none; color: ${({theme}) => theme.color.link}; }
  }
  &:not(:has(input)) { grid-template-columns: minmax(0, 1fr); padding-inline-start: 0; }
`;
const CountRow = styled(Inline)`justify-content: space-between; padding-inline: var(--gh-spacing-2); label { display: inline-flex; align-items: center; gap: var(--gh-spacing-1); } small { margin-inline-start: auto; }`;

export function CanonicalRecordList<T>({ items, identify, summary, count, label, toolbar, selected, focused, onSelect, onOpen,
  hasMore, paging, busy, footer }: {
  items: readonly T[]; identify: (item: T) => string; summary: (item: T) => { title: ReactNode; label: string; detail?: ReactNode; end?: ReactNode; icon?: ReactNode };
  count: number; label: string; toolbar?: ReactNode; footer?: ReactNode; selected?: ReadonlySet<string>; focused?: string | null;
  onSelect?: (selection: ReadonlySet<string>) => void; onOpen: (item: T, event: MouseEvent<HTMLButtonElement>) => void;
  hasMore: boolean; paging?: { scope: string; page: number; failed: boolean; more: () => void }; busy: boolean;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const node = list.current;
    if (!node || !paging || busy || !hasMore || paging.failed) return;
    // Users' sentinel handles scrolling. Fill a viewport that cannot yet scroll.
    const fill = () => {
      if (node.clientHeight > 0 && node.scrollHeight <= node.clientHeight) paging.more();
    };
    const observer = new ResizeObserver(fill);
    observer.observe(node);
    return () => observer.disconnect();
  },[paging,busy,hasMore]);
  const ids = items.map(identify), checked = ids.length > 0 && ids.every(id => selected?.has(id));
  const select = (id: string, setting: boolean) => {
    const next = new Set(selected);
    if (setting) next.add(id); else next.delete(id);
    onSelect?.(next);
  };
  return <RecordList aria-label={label} aria-busy={busy}>
    <RecordListTools>{toolbar}<CountRow>
      {onSelect && <label><DirectoryCheckbox type="checkbox" checked={checked} disabled={!ids.length} onChange={event => {
        const next = new Set(selected), checking = event.target.checked;
        ids.forEach(id => checking ? next.add(id) : next.delete(id)); onSelect(next);
      }} /> Select All</label>}
      <small>{count} {label.toLocaleLowerCase("en")}</small>
    </CountRow></RecordListTools>
    <RecordListScroll ref={list} key={paging?.scope} aria-label={label} tabIndex={0}>
      {items.map(item => {
        const id = identify(item), { title, label, detail, end, icon } = summary(item);
        return <Row key={id}>{onSelect && <DirectoryCheckbox type="checkbox" aria-label={"Select " + label}
          checked={selected?.has(id) ?? false} onChange={event => select(id, event.currentTarget.checked)} />}
          <RecordItem type="button" aria-current={focused === id || undefined} aria-label={label} onClick={event => onOpen(item, event)}>
            <RecordRowContent primary={title} secondary={detail} icon={icon} />{end}<ChevronRightIcon />
          </RecordItem></Row>;
      })}
      {paging && (hasMore || paging.failed) && <li><ShowMore messages={messages} scope={paging.scope} loading={busy} failed={paging.failed} hasMore onShowMore={paging.more} /></li>}
      {!items.length && !busy && !paging?.failed && <li>No {label.toLocaleLowerCase("en")} found.</li>}
    </RecordListScroll>
    {footer && <RecordListFooter>{footer}</RecordListFooter>}
  </RecordList>;
}
