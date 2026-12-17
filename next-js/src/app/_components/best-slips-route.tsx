import "server-only";

import { Suspense } from "react";
import { ServerThemeUntilHydrated } from "@/styles/provider";
import { BestSlipsLoading } from "@/components/slips/best-slips-loading";

import { BestSlips } from "@/components/slips/best-slips";
import { CriteriaPanel } from "@/components/slips/slip-styles";
import { TextLink } from "@/components/ui/controls";
import { Inline, Stack } from "@/components/ui/layout";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { redirect } from "next/navigation";
import { BestSlipsQueryError, parseBestSlipsQuery, type BestSlipsQuery } from "@/domain/best-slips-query";
import { prefersWonFirst } from "@/domain/paywall";
import type { ReportingDate } from "@/domain/calendar";
import { bestSlipsHref } from "@/domain/navigation";
import { emptySlipBrowsePage } from "@/domain/slip-browse-window";
import { createMessages } from "@/i18n/messages";
import { homeBrowseLinks } from "@/server/seo/home-query";
import { resolveViewerContentAccessFresh, type ViewerAccess } from "@/server/members/viewer-access";
import { timedRequestPhase, withDocumentTiming } from "@/server/http/request-timing";
import { readBestSlipsBrowseSnapshot } from "@/server/slips/best-slips-browse";
import { gateBestSlips } from "@/server/slips/slip-preview";
import { bestSlipsMetadata } from "@/server/seo/metadata";
import { getDiscoveryPolicy } from "@/server/seo/policy";
import { isDocumentRequest } from "@/server/seo/read-status";
import { tipsterIdSchema } from "@/domain/tipster-id";
import { getShellDate, PublicShell } from "./public-shell";
import { SlipSourceSwitch, TipsterSlips } from "@/components/slips/tipster-slips";

type Props = Readonly<{ params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }>;
function BrowsePredictions({ day, locale }: { day: ReportingDate; locale: string }) {
  const m = createMessages(locale), links = homeBrowseLinks({ day, slips: [] }, locale);
  return <CriteriaPanel as="nav" aria-labelledby="browse-predictions"><Stack $gap="sm">
    <h2 id="browse-predictions">{m.text("bestSlips.browseTitle")}</h2>
    <Inline>{links.map(([href, label]) => <TextLink key={href} href={href} prefetch={false}>{m.text(label)}</TextLink>)}</Inline>
  </Stack></CriteriaPanel>;
}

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
    return <BestSlips result={result} locale={locale} signedIn={result.access?.signedIn ?? false}
      emptyNavigation={<BrowsePredictions day={result.day} locale={locale} />} />;
  }
  return {
    async generateMetadata({ params, searchParams }: Props) {
      const [{ locale }, query] = await Promise.all([params, searchParams]);
      return bestSlipsMetadata(locale, query, policy);
    },
    async Page({ params, searchParams }: Props) {
      const [{ locale }, values, today] = await Promise.all([params, searchParams, getShellDate()]);
      const hasGoalHintFilters = ["period", "status", "oddsBand", "from", "to", "page", "cursor", "summary",
        "probMin", "probMax", "matchesMin", "matchesMax"].some(key => values[key] !== undefined);
      if (values.source === "tipster" || values.source === undefined && !hasGoalHintFilters) {
        const code = typeof values.slip === "string" && /^TS[A-F0-9]{16}$/u.test(values.slip) ? values.slip : undefined;
        const tipsterId = typeof values.tipster === "string" && tipsterIdSchema.safeParse(values.tipster).success ? values.tipster : undefined;
        return <PublicShell locale={locale} today={today} current="best-slips" app compact>
          <SlipSourceSwitch tipsterSelected />
          <TipsterSlips locale={locale} today={today} {...(code ? { initialCode: code } : {})}
            {...(tipsterId ? { initialTipsterId: tipsterId } : {})} />
        </PublicShell>;
      }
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
      return <PublicShell locale={locale} today={today} current="best-slips" app compact>
        <SlipSourceSwitch tipsterSelected={false} />
        <VisuallyHidden as="h1">{createMessages(locale).text("bestSlips.title")}</VisuallyHidden>
        {direct ? <Suspense fallback={<BestSlipsLoading locale={locale} today={today} query={query} heading={false} />}>
          <ServerThemeUntilHydrated><Content locale={locale} query={query} today={today} viewer={viewer} /></ServerThemeUntilHydrated>
        </Suspense> : <BestSlips result={emptySlipBrowsePage(today, query, "data-unavailable")} locale={locale} initialRead
          emptyNavigation={<BrowsePredictions day={today} locale={locale} />} />}
      </PublicShell>;
    },
  };
}
