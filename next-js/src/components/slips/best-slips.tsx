"use client";

import { memo, useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AppBrandBar } from "@/components/navigation/app-brand-bar";
import { SubscriptionListOrigin } from "@/components/members/prediction-unlock";
import { Stack } from "@/components/ui/layout";
import { bestSlipsHref } from "@/domain/navigation";
import type { SlipsBrowseResult } from "@/domain/best-slips";
import { bestSlipsPageSearch } from "@/domain/best-slips-query";
import { bestSlipsBrowseBand, defaultBestSlipsBrowseBand } from "@/domain/best-slip-odds-bands";
import { createMessages } from "@/i18n/messages";
import { CriteriaPanel, SlipList, SlipStack } from "./slip-styles";
import { BestSlipCard } from "./best-slip-card";
import { SlipMatchRefreshProvider } from "./slip-match-refresh";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { BestSlipsFilters } from "./best-slips-filters";
import { BestSlipsPagination, BestSlipsSummary } from "./best-slips-browse-presentation";
import { slipViewKey } from "@/domain/slip-browse-window";
import { FilterButton } from "./best-slips-filter-styles";
import { useBestSlipsBrowse } from "./use-best-slips-browse";
import { useGoalHintCodeCounts } from "./goal-hint-code-actions";
import { useOrdinarySlipView } from "./use-ordinary-slip-view";

const MemoBestSlipCard = memo(BestSlipCard);
const MemoBestSlipsFilters = memo(BestSlipsFilters);

export function BestSlips({ result, locale, signedIn = false, initialRead = false, emptyNavigation }: {
  result: SlipsBrowseResult; locale: string; signedIn?: boolean; initialRead?: boolean;
  emptyNavigation?: ReactNode;
}) {
  const m = createMessages(locale), router = useRouter();
  const ordinary = useOrdinarySlipView();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const onToggle = useCallback((id: string, open: boolean) => setExpanded(current => ({ ...current, [id]: open })), []);
  const [, startRefresh] = useTransition();
  const recheckAccess = useCallback(() => { startRefresh(() => router.refresh()); }, [router]);
  const browse = useBestSlipsBrowse(result, recheckAccess, "/api/best-slips", initialRead);
  useMobileScreenRefresh({ refresh: browse.refresh, blocked: browse.initialLoading || browse.updating || browse.loadingMore });
  const content = browse.result;
  const codeIds = useMemo(() => {
    const params = new URLSearchParams();
    for (const view of content.slips) if (view.id && params.size < 120) params.append("id", view.id);
    return params.toString();
  }, [content.slips]);
  const booking = useGoalHintCodeCounts(codeIds, browse.entitled);
  const oddsRange = bestSlipsBrowseBand(browse.displayQuery.oddsBand ?? defaultBestSlipsBrowseBand).label, listWindow = content.browse;
  const searchContinues = listWindow?.total === null && browse.hasMore;
  const pageOutOfBounds = listWindow?.total != null && listWindow.query.page > 1
    && (listWindow.query.page - 1) * listWindow.pageSize >= listWindow.total;
  const watchedSlips = useMemo(() => content.slips.flatMap((view) => view.slip ? [view.slip] : []), [content.slips]);
  const initialStates = useMemo(() => content.slips.flatMap((view) => view.matchStates ?? []), [content.slips]);
  const countSummary = useMemo(() => content.state === "generated" || content.state === "awaiting-publication" && content.browse.bandTotal === 0
    ? <BestSlipsSummary result={content} locale={locale} /> : null, [content, locale]);
  const page = <SlipStack data-best-slips-page data-best-slips-initial-loading={browse.initialLoading ? "" : undefined}
    aria-busy={browse.initialLoading || undefined}>
    <AppBrandBar locale={locale} />
    <MemoBestSlipsFilters query={browse.displayQuery} today={content.day} locale={locale} busy={browse.updating} ordinary={ordinary}
      wonFirst={listWindow?.wonFirst === true || content.access?.tier === "free"}
      scannedDates={listWindow?.total === null ? listWindow : undefined}
      statistics={content.summary ? content.summary.statistics : content.statistics} countSummary={countSummary} onChange={browse.change} />
    {browse.readError && content.state !== "data-unavailable" && <CriteriaPanel role="alert" data-best-slips-update-failed><Stack $gap="sm">
      <h2>{m.text(browse.readError === "limited" ? "bestSlips.filters.rateLimited" : "bestSlips.filters.updateUnavailable")}</h2>
      <FilterButton type="button" onClick={browse.retry} disabled={browse.updating}>{m.text("bestSlips.filters.retry")}</FilterButton>
    </Stack></CriteriaPanel>}
    {browse.initialLoading ? null : content.state === "data-unavailable" ? <CriteriaPanel role="alert"><Stack $gap="sm">
      <h2>{m.text(browse.readError === "limited" ? "slips.state.rate-limited.description"
        : browse.readError === "access" ? "bestSlips.filters.accessUnconfirmed"
        : browse.readError === "changed" ? "bestSlips.filters.resultsChanged" : "bestSlips.filters.dataUnavailable")}</h2>
      <FilterButton type="button" onClick={browse.retry} disabled={browse.updating}>{m.text("bestSlips.filters.retry")}</FilterButton>
    </Stack></CriteriaPanel>
    : content.slips.length === 0 && listWindow && content.state === "generated" && listWindow.bandTotal !== 0 ? <CriteriaPanel role="status"><Stack $gap="sm">
      <h2>{m.text(searchContinues ? "bestSlips.filters.emptyPage" : "bestSlips.filters.empty", { oddsRange })}</h2>
      <p>{m.text(searchContinues ? "bestSlips.filters.emptyPageHint" : "bestSlips.filters.emptyHint")}</p>
      {pageOutOfBounds && <FilterButton type="button" onClick={browse.goToFirstPage} disabled={browse.updating}>{m.text("pagination.firstPage")}</FilterButton>}
    </Stack></CriteriaPanel>
    : content.slips.length === 0 ? <CriteriaPanel role="status"><Stack $gap="sm">
      <h2>{m.text("bestSlips.emptyTitle")}</h2>
      <p>{m.text(content.state === "odds-unavailable" ? "bestSlips.oddsUnavailable" : content.state === "model-unavailable"
        ? "bestSlips.modelUnavailable" : content.state === "awaiting-publication" || content.state === "generated" ? "bestSlips.awaitingPublication"
        : content.state === "rate-limited" ? "slips.state.rate-limited.description" : "bestSlips.insufficient", { oddsRange })}</p>
    </Stack></CriteriaPanel> :
      <SlipMatchRefreshProvider slips={watchedSlips} initialStates={initialStates} enabled={browse.entitled} editorial onAccessRevoked={browse.revokeAccess}
        {...(content.summary?.asOf !== undefined ? { initialAsOf: content.summary.asOf } : {})}>
        <SubscriptionListOrigin signedIn={content.access?.signedIn ?? signedIn} returnTo={bestSlipsHref(locale) + bestSlipsPageSearch(browse.displayQuery)}>
          <div tabIndex={-1} aria-busy={browse.updating}><SlipList data-slip-list>{content.slips.map(view => <div key={slipViewKey(view)} data-slip-key={slipViewKey(view)}>
            <MemoBestSlipCard view={view} onToggle={onToggle} expanded={expanded[slipViewKey(view)]} day={content.day} locale={locale} signedIn={content.access?.signedIn ?? signedIn}
              codeCount={view.id ? booking?.counts[view.id] ?? 0 : 0} codeAdmin={booking?.admin ?? false} />
          </div>)}</SlipList></div>
        </SubscriptionListOrigin>
      </SlipMatchRefreshProvider>}
    <BestSlipsPagination onShowMore={browse.showMore} hasMore={browse.hasMore} loading={browse.loadingMore}
      failed={browse.appendError} disabled={browse.updating} locale={locale} scope={bestSlipsPageSearch(browse.displayQuery)}
      retryable={browse.appendRetryable} retryAfter={browse.appendRetryAfter} />
  </SlipStack>;
  return emptyNavigation ? <Stack $gap="sm">{page}{!browse.initialLoading && content.slips.length === 0 && emptyNavigation}</Stack> : page;
}
