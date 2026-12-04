"use client";

import { useEffect, useRef, useState } from "react";
import styled from "styled-components";
import { TextAction, visuallyHidden } from "@/components/admin/desk-styles";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { RecordItemTitle, RecordRowContent } from "@/components/admin/record-workspace";
import { Button, TextLink } from "@/components/ui/controls";
import { CardIcon, ClockIcon, GiftIcon, ShieldIcon } from "@/components/ui/icons";
import { ShowMore } from "@/components/ui/show-more";
import { AppendResponseError, appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { accountPaymentHref, accountSectionHref } from "@/domain/account-navigation";
import { isPaymentNotification, notificationCursor, notificationSection, type AccountNotification, type AccountNotificationPage } from "@/domain/account-notifications";
import { referralReviewReasonLabel } from "@/domain/referral-review-labels";
import { formatSubscriptionExpiry } from "@/domain/subscription-expiry";
import { createMessages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { AccountActionLink, AccountFine } from "./account-overview";
import { AccountRecords } from "./account-records";
import { accountRequest } from "./account-request";
import { AccountError } from "./account-styles";
import { AccountSectionActions } from "./account-workspace";
import { acceptNotificationUnread, refreshNotificationUnread, subscribeNotificationPage } from "./notification-state";
import { getMemberSessionSnapshot } from "./member-session";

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
const NoticeWorkspace = styled.div`
  [data-record-detail-scroll] p { margin: 0; }
  ${media.belowDesktop} {
    [data-account-records][data-record-detail-open] {
      block-size: auto;
      max-block-size: calc(100dvh - var(--app-header-height) - var(--app-mobile-tab-height) - env(safe-area-inset-bottom));
    }
  }
`;
const NoticeActions = styled.div`
  display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--gh-spacing-2);
`;
const NoticeLink = styled(TextLink)`
  display: inline-flex; align-items: center; min-block-size: var(--form-control-height); padding-inline: var(--gh-spacing-1);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
`;
type NoticeAction = "read" | "dismiss" | "read-all";

function updateNoticeItems(items: readonly AccountNotification[], action: NoticeAction, id?: string) {
  return action === "dismiss" ? items.filter(item => item.id !== id)
    : items.map(item => !item.read && (action === "read-all" || item.id === id) ? { ...item, read: true } : item);
}

export function AccountNotifications({ locale, initial, before, returnTo }: {
  locale: string; initial: AccountNotificationPage | null; before: string | null; returnTo?: string | null;
}) {
  const m = createMessages(locale), interactive = useRef(false);
  const open = useRef(true), writes = useRef<Promise<void>>(Promise.resolve()), writeCount = useRef(0);
  const markingRead = useRef(new Set<string>());
  const [head, setHead] = useState({ before, page: initial });
  const [tail, setTail] = useState<{ items: readonly AccountNotification[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const continuation = useAppendRequest(before, 20_000);
  const { cancel } = continuation;
  useMobileScreenRefresh({ refresh: refreshNotificationUnread, blocked: () => writeCount.current > 0 || continuation.loading });
  if (head.before !== before) {
    setHead({ before, page: initial }); setTail(null);
  }
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  useEffect(() => subscribeNotificationPage({ before, accept: page => {
    if (!page) { cancel(); setTail(null); }
    setHead(previous => previous.before === before && JSON.stringify(previous.page) === JSON.stringify(page) ? previous : { before, page });
  } }), [before, cancel]);

  const page = head.before === before ? head.page : initial;
  const cursor = tail ? tail.next : page?.next;
  const items = page ? appendUniqueRecords(page.items, tail?.items ?? [], item => item.id) : [];

  function loadMore() {
    if (!cursor || interactive.current) return;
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

  function update(action: NoticeAction, id?: string) {
    if (action === "read") {
      if (!id || markingRead.current.has(id)) return;
      markingRead.current.add(id);
    } else {
      if (interactive.current) return;
      cancel();
      interactive.current = true;
      setBusy(true);
    }
    writeCount.current++;
    const owner = getMemberSessionSnapshot();
    setError("");
    writes.current = writes.current.then(async () => {
      try {
        if (!open.current || owner && owner !== getMemberSessionSnapshot()) return;
        const { unread } = await accountRequest<{ unread: number }>("notifications", { action, ...(id ? { id } : {}) });
        if (owner && owner !== getMemberSessionSnapshot()) return;
        acceptNotificationUnread(unread);
        if (!open.current) return;
        setHead(previous => previous.page ? { ...previous, page: { ...previous.page,
          items: updateNoticeItems(previous.page.items, action, id), unread: Number.isSafeInteger(unread) && unread >= 0 ? unread : previous.page.unread } } : previous);
        setTail(previous => previous ? { ...previous, items: updateNoticeItems(previous.items, action, id) } : previous);
      } catch { if (open.current) setError(m.text("notifications.updateFailed")); }
      finally {
        if (action === "read" && id) markingRead.current.delete(id);
        if (action !== "read") {
          interactive.current = false;
          if (open.current) setBusy(false);
        }
        if (--writeCount.current === 0) void refreshNotificationUnread({ afterMutation: true });
      }
    });
  }

  const inboxHref = accountSectionHref(locale, "notifications", returnTo);
  return <NoticeWorkspace data-account-notification-feed>
    <AccountRecords locale={locale} title={m.text("notifications.inbox")} items={items} busy={busy}
      onOpen={item => { if (!item.read) update("read", item.id); }}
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
        {item.paymentReference && <AccountFine>{m.text("notifications.reference", { reference: item.paymentReference })}</AccountFine>}
        {isPaymentNotification(item.kind) && <p>{m.text(item.memberCancelled ? "notifications.body.member-cancelled" : `notifications.body.${item.kind}`)}</p>}
        {item.kind === "access-activated" && <p>{m.text("notifications.body.access-activated")}</p>}
        {item.reason && <AccountFine>Reason: {referralReviewReasonLabel[item.reason]}</AccountFine>}
        {item.kind === "access-expiring" && item.expiresAt && <AccountFine>{m.text("notifications.expiry", { date: formatSubscriptionExpiry(new Date(item.expiresAt)) })}</AccountFine>}
        <AccountFine><time dateTime={item.occurredAt}>{formatSubscriptionExpiry(new Date(item.occurredAt))}</time></AccountFine>
      </>}
      actions={item => {
        const section = notificationSection(item.kind);
        const href = accountSectionHref(locale, section, returnTo);
        const destination = item.relatedPaymentId ? accountPaymentHref(locale, item.relatedPaymentId)
          : item.relatedCaseId ? `${href}#review-${item.relatedCaseId}` : href;
        return <NoticeActions>
          <NoticeLink href={destination} prefetch={false}>{m.text(`notifications.view.${section}`)}</NoticeLink>
          <TextAction type="button" disabled={busy} onClick={() => update("dismiss", item.id)}>{m.text("notifications.dismiss")}</TextAction>
        </NoticeActions>;
      }}
      continuation={page && cursor && <ShowMore hasMore messages={m} scope={before} disabled={busy}
        loading={continuation.loading} failed={continuation.failed} retryable={continuation.retryable} onShowMore={loadMore} />}
      pagination={page && before && <AccountSectionActions as="nav" aria-label={m.text("notifications.pages")}>
        <AccountActionLink href={inboxHref} prefetch={false}>{m.text("notifications.latest")}</AccountActionLink>
      </AccountSectionActions>}
    />
  </NoticeWorkspace>;
}
