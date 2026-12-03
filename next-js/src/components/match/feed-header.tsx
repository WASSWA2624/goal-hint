"use client";

import { AppBrandBar } from "@/components/navigation/app-brand-bar";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import type { ReportingDate } from "@/domain/calendar";
import type { FeedQuery } from "@/domain/feed-query";
import { feedHeading } from "@/domain/feed-presentation";
import { createMessages } from "@/i18n/messages";

/** Page branding stays outside the single search/filter row. */
export function FeedHeader({ query, today, showAccount = false }: {
  query: FeedQuery; today: ReportingDate; showAccount?: boolean;
}) {
  return <>
    <AppBrandBar locale={query.locale} showAccount={showAccount} />
    <VisuallyHidden as="h1">{feedHeading(query, today, createMessages(query.locale))}</VisuallyHidden>
  </>;
}
