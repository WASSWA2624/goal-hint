import { memo, type ReactNode } from "react";
import { availabilityLabels } from "@/domain/bookmaker-availability";
import { parseReportingDate } from "@/domain/calendar";
import { fullDayKickoffTime } from "@/domain/kickoff-time";
import { formatOddsHundredths } from "@/domain/odds";
import { publicPolicy } from "@/domain/public-policy";
import type { SlipCriteria } from "@/domain/slip-builder";
import { createMessages } from "@/i18n/messages";
import { CriteriaSummary } from "./slip-builder-settings-styles";
import { slipMarketFilterSummary } from "./slip-market-filter-fields";

function Setting({ field, label, value }: { field: string; label: string; value: ReactNode }) {
  return <div data-settings-field={field}><dt>{label}</dt><dd>{value}</dd></div>;
}

export const SlipCriteriaSummary = memo(function SlipCriteriaSummary({ criteria, locale, showJoint }: {
  criteria: SlipCriteria; locale: string; showJoint: boolean;
}) {
  const m = createMessages(locale), any = m.text("slips.any");
  const number = (value: number) => m.number(value);
  const percent = (value: number) => `${number(value)}%`;
  function range(minimum: number | undefined, maximum: number | undefined, format = number) {
    const min = minimum === undefined ? any : format(minimum);
    return minimum === maximum ? min : `${min} – ${maximum === undefined ? any : format(maximum)}`;
  }
  const totalOdds = criteria.totalMin === criteria.totalMax
    ? m.text("slips.summary.exactOdds", { odds: formatOddsHundredths(criteria.totalMin) })
    : range(criteria.totalMin, criteria.totalMax, formatOddsHundredths);
  const dateFrom = m.reportingDateShort(parseReportingDate(criteria.dateFrom));
  const dateTo = m.reportingDateShort(parseReportingDate(criteria.dateTo));
  const timeFrom = criteria.timeFrom || fullDayKickoffTime.from, timeTo = criteria.timeTo || fullDayKickoffTime.to;
  const zone = criteria.interval?.zone ?? publicPolicy.reportingTimeZone;
  const zoneLabel = zone === publicPolicy.reportingTimeZone ? "EAT" : zone.replaceAll("_", " ");
  const kickoff = criteria.dateFrom === criteria.dateTo
    ? `${dateFrom} · ${timeFrom === timeTo ? timeFrom : `${timeFrom}–${timeTo}`} ${zoneLabel}`
    : `${dateFrom} ${timeFrom} – ${dateTo} ${timeTo} ${zoneLabel}`;
  const markets = slipMarketFilterSummary(m, criteria.markets, criteria.outcomes ?? {}, criteria.automaticTeamGoals);

  return <CriteriaSummary data-slip-criteria-summary>
    <Setting field="slips" label={m.text("slips.totalSlips")} value={number(criteria.slips)} />
    <Setting field="total-odds" label={m.text("slips.summary.totalOdds")} value={totalOdds} />
    <Setting field="matches" label={m.text("slips.selectionsRange")} value={range(criteria.teamsMin, criteria.teamsMax)} />
    <Setting field="individual-odds" label={m.text("slips.individualOdds")} value={range(criteria.oddsMin, criteria.oddsMax, formatOddsHundredths)} />
    <Setting field="probability" label={m.text("slips.summary.pickProbability")} value={range(criteria.probMin, criteria.probMax, percent)} />
    {criteria.availability && <Setting field="availability" label="Bookmaker availability" value={availabilityLabels[criteria.availability]} />}
    <Setting field="reuse" label={m.text("slips.summary.reuseLabel")}
      value={m.text(criteria.reuse ? "slips.summary.reuseEnabled" : "slips.summary.reuseDisabled")} />
    <Setting field="kickoff" label={m.text("slips.summary.kickoffLabel")} value={kickoff} />
    <Setting field="markets" label={m.text("slips.summary.marketsLabel")} value={markets} />
    {showJoint && <Setting field="joint" label={m.text("slips.combinedProbabilityPercent")}
      value={range(criteria.totalProbMin, criteria.totalProbMax, percent)} />}
  </CriteriaSummary>;
});
