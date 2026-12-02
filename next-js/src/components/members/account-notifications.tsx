"use client";

import { useEffect, useRef, useState } from "react";
import styled from "styled-components";
import { visuallyHidden } from "@/components/admin/desk-styles";
import { RecordItemTitle, RecordRowContent } from "@/components/admin/record-workspace";
import { Button } from "@/components/ui/controls";
import { CardIcon, ClockIcon, GiftIcon, ShieldIcon } from "@/components/ui/icons";
import { ShowMore } from "@/components/ui/show-more";
import { AppendResponseError, appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { accountSectionHref } from "@/domain/account-navigation";
import { notificationCursor, notificationSection, type AccountNotification, type AccountNotificationPage } from "@/domain/account-notifications";
import { referralReviewReasonLabel } from "@/domain/referral-review-labels";
import { formatSubscriptionExpiry } from "@/domain/subscription-expiry";
import { createMessages } from "@/i18n/messages";
import { AccountActionLink, AccountFine } from "./account-overview";
import { AccountRecords } from "./account-records";
import { accountRequest } from "./account-request";
import { AccountError } from "./account-styles";
import { AccountSectionActions } from "./account-workspace";
import { refreshNotificationUnread, subscribeNotificationPage } from "./notification-state";

const NoticeTitle = styled(RecordItemTitle)`
  &[data-unread]::before {
    content: "";
    display: inline-block;
    inline-size: var(--gh-size-1_5);
    block-size: var(--gh-size-1_5);
    margin-inline-end: var(--gh-spacing-1_5);
    vertical-align: middle;
    border-radius: ${({ theme }) => theme.radius.small};
    background: ${({ theme }) => theme.color.brand};
  }
`;
const UnreadLabel = styled.span`${visuallyHidden}`;

export function AccountNotifications({ locale, initial, before, returnTo }: {
  locale: string; initial: AccountNotificationPage | null; before: string | null; returnTo?: string | null;
}) {
  const m = createMessages(locale), inFlight = useRef(false);
  const [head, setHead] = useState({ before, page: initial });
  const [tail, setTail] = useState<{ items: readonly AccountNotification[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const continuation = useAppendRequest(before, 20_000);
  const { cancel } = continuation;
  if (head.before !== before) {
    setHead({ before, page: initial }); setTail(null);
  }
  useEffect(() => subscribeNotificationPage({ before, accept: page => {
    if (!page) { cancel(); setTail(null); }
    setHead(previous => previous.before === before && JSON.stringify(previous.page) === JSON.stringify(page) ? previous : { before, page });
  } }), [before, cancel]);

  const page = head.before === before ? head.page : initial;
  const cursor = tail ? tail.next : page?.next;
  const items = page ? appendUniqueRecords(page.items, tail?.items ?? [], item => item.id) : [];

  function loadMore() {
    if (!cursor || inFlight.current) return;
    void continuation.append(async signal => {
      const response = await fetch(`/api/account/notifications?${new URLSearchParams({ before: cursor })}`,
        { cache: "no-store", headers: { Accept: "application/json" }, signal });
      if (!response.ok) throw new AppendResponseError(response.status);
      const batch = await response.json() as AccountNotificationPage;
      signal.throwIfAborted();
      if (!Array.isArray(batch?.items) || batch.next === cursor || (batch.next !== null && !notificationCursor(batch.next))) throw new Error("Unable to load notifications.");
      setTail(previous => ({ items: appendUniqueRecords(previous?.items ?? [], batch.items, item => item.id), next: batch.next }));
    });
  }

  async function update(action: "read" | "dismiss" | "read-all", id?: string) {
    if (inFlight.current) return;
    cancel();
    inFlight.current = true; setBusy(true); setError("");
    try {
      await accountRequest("notifications", { action, ...(id ? { id } : {}) });
      setTail(previous => {
        if (!previous) return previous;
        const items = action === "dismiss" ? previous.items.filter(item => item.id !== id)
          : previous.items.map(item => action === "read-all" || item.id === id ? { ...item, read: true } : item);
        return { ...previous, items };
      });
      await refreshNotificationUnread({ afterMutation: true });
    } catch { setError(m.text("notifications.updateFailed")); }
    finally { inFlight.current = false; setBusy(false); }
  }

  const inboxHref = accountSectionHref(locale, "notifications", returnTo);
  return <div data-account-notification-feed>
    <AccountRecords locale={locale} title={m.text("notifications.inbox")} items={items} busy={busy}
      toolbar={!!page?.unread && <Button type="button" variant="quiet" disabled={busy} onClick={() => void update("read-all")}>{m.text("notifications.readAll")}</Button>}
      feedback={error && <AccountError role="alert">{error}</AccountError>}
      empty={<AccountFine role="status">{m.text(page ? "notifications.empty" : "notifications.unavailable")}</AccountFine>}
      row={item => {
        const section = notificationSection(item.kind);
        const Icon = section === "payments" ? CardIcon : section === "referrals" ? GiftIcon : item.kind === "access-activated" ? ShieldIcon : ClockIcon;
        return <RecordRowContent icon={<Icon />} primary={<NoticeTitle data-notification-id={item.id} data-unread={!item.read || undefined}>
          {m.text(`notifications.${item.kind}`)}
          {!item.read && <UnreadLabel> • {m.plural("notifications.unread", 1)}</UnreadLabel>}
        </NoticeTitle>} secondary={<time dateTime={item.occurredAt}>{formatSubscriptionExpiry(new Date(item.occurredAt))}</time>} />;
      }}
      detail={item => <>
        <h3>{m.text(`notifications.${item.kind}`)}</h3>
        {item.reason && <AccountFine>Reason: {referralReviewReasonLabel[item.reason]}</AccountFine>}
        {item.kind === "access-expiring" && item.expiresAt && <AccountFine>{m.text("notifications.expiry", { date: formatSubscriptionExpiry(new Date(item.expiresAt)) })}</AccountFine>}
        <AccountFine><time dateTime={item.occurredAt}>{formatSubscriptionExpiry(new Date(item.occurredAt))}</time></AccountFine>
      </>}
      actions={item => {
        const section = notificationSection(item.kind);
        const href = accountSectionHref(locale, section, returnTo);
        return <AccountSectionActions data-record-actions>
          <AccountActionLink href={item.relatedCaseId ? `${href}#review-${item.relatedCaseId}` : href} prefetch={false}>{m.text(`notifications.view.${section}`)}</AccountActionLink>
          {!item.read && <Button type="button" variant="quiet" disabled={busy} onClick={() => void update("read", item.id)}>{m.text("notifications.read")}</Button>}
          <Button type="button" variant="quiet" disabled={busy} onClick={() => void update("dismiss", item.id)}>{m.text("notifications.dismiss")}</Button>
        </AccountSectionActions>;
      }}
      continuation={page && cursor && <ShowMore hasMore messages={m} scope={before} disabled={busy}
        loading={continuation.loading} failed={continuation.failed} retryable={continuation.retryable} onShowMore={loadMore} />}
      pagination={page && before && <AccountSectionActions as="nav" aria-label={m.text("notifications.pages")}>
        <AccountActionLink href={inboxHref} prefetch={false}>{m.text("notifications.latest")}</AccountActionLink>
      </AccountSectionActions>}
    />
  </div>;
}
