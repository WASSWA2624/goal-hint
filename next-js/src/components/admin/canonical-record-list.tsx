"use client";

import type { MouseEvent, ReactNode } from "react";
import styled from "styled-components";
import { Button } from "@/components/ui/controls";
import { ChevronRightIcon } from "@/components/ui/icons";
import { Inline } from "@/components/ui/layout";
import { RecordItem, RecordList, RecordListFooter, RecordListScroll, RecordListTools, RecordRowContent } from "./record-workspace";

const Row = styled.li`
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center;
  padding-inline-start: var(--gh-spacing-2); min-inline-size: 0;
  &:not(:has(input)) { grid-template-columns: minmax(0, 1fr); padding-inline-start: 0; }
`;
const CountRow = styled(Inline)`justify-content: space-between;`;

export function CanonicalRecordList<T>({ items, identify, summary, count, label, toolbar, selected, focused, onSelect, onOpen,
  hasMore, page, onPage, busy, footer }: {
  items: readonly T[]; identify: (item: T) => string; summary: (item: T) => { title: ReactNode; label: string; detail?: ReactNode; end?: ReactNode; icon?: ReactNode };
  count: number; label: string; toolbar?: ReactNode; footer?: ReactNode; selected?: ReadonlySet<string>; focused?: string | null;
  onSelect?: (selection: ReadonlySet<string>) => void; onOpen: (item: T, event: MouseEvent<HTMLButtonElement>) => void;
  hasMore: boolean; page: number; onPage: (page: number) => void; busy: boolean;
}) {
  const ids = items.map(identify), checked = ids.length > 0 && ids.every(id => selected?.has(id));
  const select = (id: string, setting: boolean) => {
    const next = new Set(selected);
    if (setting) next.add(id); else next.delete(id);
    onSelect?.(next);
  };
  return <RecordList aria-label={label} aria-busy={busy}>
    <RecordListTools>{toolbar}<CountRow>
      {onSelect && <label><input type="checkbox" checked={checked} disabled={!ids.length} onChange={event => {
        const next = new Set(selected), checking = event.target.checked;
        ids.forEach(id => checking ? next.add(id) : next.delete(id)); onSelect(next);
      }} /> Select all</label>}
      <small>{count} {label.toLocaleLowerCase("en")}</small>
    </CountRow></RecordListTools>
    <RecordListScroll aria-label={label} tabIndex={0}>
      {items.map(item => {
        const id = identify(item), { title, label, detail, end, icon } = summary(item);
        return <Row key={id}>{onSelect && <input type="checkbox" aria-label={"Select " + label}
          checked={selected?.has(id) ?? false} onChange={event => select(id, event.currentTarget.checked)} />}
          <RecordItem type="button" aria-current={focused === id || undefined} aria-label={label} onClick={event => onOpen(item, event)}>
            <RecordRowContent primary={title} secondary={detail} icon={icon} />{end}<ChevronRightIcon />
          </RecordItem></Row>;
      })}
      {!items.length && !busy && <li>No {label.toLocaleLowerCase("en")} found.</li>}
    </RecordListScroll>
    {(footer || page > 1 || hasMore) && <RecordListFooter>{footer}<Inline>
      {page > 1 && <Button variant="secondary" type="button" disabled={busy} onClick={() => onPage(page - 1)}>Previous</Button>}
      {hasMore && <Button variant="secondary" type="button" disabled={busy} onClick={() => onPage(page + 1)}>Next</Button>}
    </Inline></RecordListFooter>}
  </RecordList>;
}
