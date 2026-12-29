import "server-only";

import { bestSlipsMetadata } from "@/server/seo/metadata";
import { getDiscoveryPolicy } from "@/server/seo/policy";
import { tipsterFeedCriteria } from "@/domain/tipster-feed";
import { tipsterIdSchema } from "@/domain/tipster-id";
import { parseBestSlipsQuery, resolveBestSlipsDates } from "@/domain/best-slips-query";
import type { BestSlipsBrowseFilterBand } from "@/domain/best-slip-odds-bands";
import type { BestSlipsPeriod } from "@/domain/best-slips-query";
import { getShellInstant, PublicShell } from "./public-shell";
import { TipsterSlips } from "@/components/slips/tipster-slips";
import { getReportingDate } from "@/domain/calendar";
import { defaultSlipKickoffInterval } from "@/domain/slip-filter-window";
import type { DateTimeInterval } from "@/domain/date-time";
import { parseReportingDate } from "@/domain/calendar";

type Props = Readonly<{ params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }>;

/** One feed combines Goal Hint and member Tipster publications through the shared card template. */
export function createBestSlipsRoute({ policy = getDiscoveryPolicy } = {}) {
  return {
    async generateMetadata({ params, searchParams }: Props) {
      const [{ locale }, query] = await Promise.all([params, searchParams]);
      return bestSlipsMetadata(locale, query, policy);
    },
    async Page({ params, searchParams }: Props) {
      const [{ locale }, values, instant] = await Promise.all([params, searchParams, getShellInstant()]);
      const today = getReportingDate(instant);
      const code = typeof values.slip === "string" && /^TS[A-F0-9]{16}$/u.test(values.slip) ? values.slip : undefined;
      const tipsterId = typeof values.tipster === "string" && tipsterIdSchema.safeParse(values.tipster).success ? values.tipster : undefined;
      let initial = tipsterFeedCriteria(code ? {} : values), initialBestPage = 1, initialBand: BestSlipsBrowseFilterBand = "all";
      let initialPeriod: BestSlipsPeriod = "upcoming";
      let initialInterval: DateTimeInterval | undefined;
      try {
        const legacyDates = values.from !== undefined && values.to === undefined ? { ...values, to: values.from } : values;
        const query = parseBestSlipsQuery(legacyDates.period === undefined && (legacyDates.from !== undefined || legacyDates.to !== undefined)
          ? { ...legacyDates, period: "custom" } : legacyDates, today, "all"), range = resolveBestSlipsDates(query, today);
        initialInterval = query.interval;
        if (values.period !== undefined) initialPeriod = query.period;
        else if (values.from !== undefined || values.to !== undefined) initialPeriod = "custom";
        if (values.period !== undefined || values.from !== undefined || values.to !== undefined) {
          initial = { ...initial, dates: initialPeriod === "upcoming" && values.from === undefined ? undefined
            : range.from && range.to ? { from: range.from, to: range.to } : null };
        }
        initialBestPage = query.page;
        if (values.oddsBand !== undefined) initialBand = query.oddsBand ?? initialBand;
        if (query.oddsBands?.length || query.bookmakers?.length || query.countries?.length || query.leagues?.length) initial = { ...initial, filters: { ...initial.filters,
          ...(query.oddsBands?.length && { oddsBands: [...query.oddsBands] }), ...(query.bookmakers?.length && { bookmakers: [...query.bookmakers] }),
          ...(query.countries?.length && { countries: [...query.countries] }), ...(query.leagues?.length && { leagues: [...query.leagues] }) } };
      } catch { /* Invalid legacy archive criteria keep the unified feed on today. */ }
      if (values.period === undefined && values.from === undefined && values.to === undefined && values.start === undefined && values.end === undefined) {
        initialInterval = defaultSlipKickoffInterval(today); initialPeriod = "custom";
        initial = { ...initial, dates: { from: parseReportingDate(initialInterval.from.slice(0, 10)), to: parseReportingDate(initialInterval.to.slice(0, 10)) } };
      }
      return <PublicShell locale={locale} today={today} current="best-slips" app compact>
        <TipsterSlips key={JSON.stringify([initial, initialBestPage, initialBand, initialPeriod, tipsterId, code])} initial={initial}
          initialBestPage={initialBestPage} initialBand={initialBand} initialPeriod={initialPeriod} initialInterval={initialInterval} locale={locale} today={today}
          {...(code ? { initialCode: code } : {})} {...(tipsterId ? { initialTipsterId: tipsterId } : {})} />
      </PublicShell>;
    },
  };
}
