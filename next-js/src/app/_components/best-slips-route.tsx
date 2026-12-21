import "server-only";

import { Suspense } from "react";
import { ServerThemeUntilHydrated } from "@/styles/provider";
import { BestSlipsLoading } from "@/components/slips/best-slips-loading";

import { BestSlips } from "@/components/slips/best-slips";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { redirect } from "next/navigation";
import { BestSlipsQueryError, parseBestSlipsQuery, type BestSlipsQuery } from "@/domain/best-slips-query";
import { prefersWonFirst } from "@/domain/paywall";
import { getReportingDate, type ReportingDate } from "@/domain/calendar";
import { bestSlipsHref } from "@/domain/navigation";
import { emptySlipBrowsePage } from "@/domain/slip-browse-window";
import { createMessages } from "@/i18n/messages";
import { resolveViewerContentAccessFresh, type ViewerAccess } from "@/server/members/viewer-access";
import { timedRequestPhase, withDocumentTiming } from "@/server/http/request-timing";
import { readBestSlipsBrowseSnapshot } from "@/server/slips/best-slips-browse";
import { gateBestSlips } from "@/server/slips/slip-preview";
import { bestSlipsMetadata } from "@/server/seo/metadata";
import { getDiscoveryPolicy } from "@/server/seo/policy";
import { isDocumentRequest } from "@/server/seo/read-status";
import { tipsterFeedCriteria } from "@/domain/tipster-feed";
import { tipsterIdSchema } from "@/domain/tipster-id";
import { getShellInstant, PublicShell } from "./public-shell";
import { SlipSourceSwitch, TipsterSlips } from "@/components/slips/tipster-slips";

type Props = Readonly<{ params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }>;
export function createBestSlipsRoute({ read = readBestSlipsBrowseSnapshot, access = resolveViewerContentAccessFresh,
  policy = getDiscoveryPolicy, document = isDocumentRequest } = {}) {
  function readVerified(locale: string, query: BestSlipsQuery, today: ReportingDate, initial: ViewerAccess) {
    return withDocumentTiming("best-slips-document", async () => {
      const published = await read(query, locale, prefersWonFirst(initial));
      if (published.state === "data-unavailable") return emptySlipBrowsePage(today, query, "data-unavailable");
      // Confirm access after the viewer-independent read before any selections enter the HTML.
      const viewer = await timedRequestPhase("access", access);
      return prefersWonFirst(initial) === prefersWonFirst(viewer) ? gateBestSlips(published, viewer)
        : emptySlipBrowsePage(today, query, "data-unavailable");
    }, result => result.state === "data-unavailable").catch(() => emptySlipBrowsePage(today, query, "data-unavailable"));
  }
  async function Content({ locale, query, today, viewer }: { locale: string; query: BestSlipsQuery; today: ReportingDate; viewer: ViewerAccess }) {
    const result = await readVerified(locale, query, today, viewer);
    return <BestSlips result={result} locale={locale} signedIn={result.access?.signedIn ?? false} />;
  }
  return {
    async generateMetadata({ params, searchParams }: Props) {
      const [{ locale }, query] = await Promise.all([params, searchParams]);
      return bestSlipsMetadata(locale, query, policy);
    },
    async Page({ params, searchParams }: Props) {
      const [{ locale }, values, instant] = await Promise.all([params, searchParams, getShellInstant()]);
      const civilToday = getReportingDate(instant);
      const hasGoalHintFilters = ["period", "status", "oddsBand", "from", "to", "page", "cursor", "summary",
        "probMin", "probMax", "matchesMin", "matchesMax"].some(key => values[key] !== undefined);
      const hasTipsterFilters = ["slip", "tipster", "q", "sort", "filters"].some(key => values[key] !== undefined);
      if (values.source === "tipster" || values.source === undefined && hasTipsterFilters && !hasGoalHintFilters) {
        const code = typeof values.slip === "string" && /^TS[A-F0-9]{16}$/u.test(values.slip) ? values.slip : undefined;
        const tipsterId = typeof values.tipster === "string" && tipsterIdSchema.safeParse(values.tipster).success ? values.tipster : undefined;
        const criteria = tipsterFeedCriteria(code ? {} : values);
        return <PublicShell locale={locale} today={civilToday} current="best-slips" app compact>
          <SlipSourceSwitch tipsterSelected locale={locale} />
          <TipsterSlips key={JSON.stringify([criteria, tipsterId, code])} initial={criteria} locale={locale} today={civilToday} {...(code ? { initialCode: code } : {})}
            {...(tipsterId ? { initialTipsterId: tipsterId } : {})} />
        </PublicShell>;
      }
      const today = civilToday;
      const viewer = await timedRequestPhase("access", access).catch(() => ({ tier: "free", signedIn: false, mode: "free" } as const));
      let query: BestSlipsQuery;
      try {
        query = parseBestSlipsQuery(values, today, prefersWonFirst(viewer) ? "all" : undefined);
      }
      catch (error) {
        if (error instanceof BestSlipsQueryError) redirect(`${bestSlipsHref(locale)}?source=goalhint`);
        throw error;
      }
      const direct = await document();
      // Flight navigation can commit the controls without carrying the archive
      // stream. The mounted screen reads the same gated archive endpoint once.
      return <PublicShell locale={locale} today={civilToday} current="best-slips" app compact>
        <SlipSourceSwitch tipsterSelected={false} locale={locale} />
        <VisuallyHidden as="h1">{createMessages(locale).text("bestSlips.title")}</VisuallyHidden>
        {direct ? <Suspense fallback={<BestSlipsLoading locale={locale} today={today} query={query} heading={false} />}>
          <ServerThemeUntilHydrated><Content locale={locale} query={query} today={today} viewer={viewer} /></ServerThemeUntilHydrated>
        </Suspense> : <BestSlips result={emptySlipBrowsePage(today, query, "data-unavailable")} locale={locale} initialRead />}
      </PublicShell>;
    },
  };
}
