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

const settingTargets = {
  slips: '[name="slips"]', "total-odds": '[name="totalMin"]', matches: '[name="teamsMin"]',
  "individual-odds": '[name="oddsMin"]', probability: '[name="probMin"]', joint: '[name="totalProbMin"]',
  availability: '[data-availability] [data-select-trigger]', reuse: '[type="checkbox"][name="reuse"]',
  kickoff: '[data-criteria-field="kickoff"] [data-date-part]', markets: '[data-market-trigger]',
} as const;

type EditSettings = { dialogId: string; disabled: boolean; onEdit: (target: string) => void };

export const SlipCriteriaSummary = memo(function SlipCriteriaSummary({ criteria, locale, showJoint, edit }: {
  criteria: SlipCriteria; locale: string; showJoint: boolean; edit?: EditSettings;
}) {
  function setting(field: keyof typeof settingTargets, label: string, value: ReactNode) {
    const description = edit && `${edit.dialogId}-summary-${field}`;
    return <div data-settings-field={field}>
      <dt>{edit ? <button type="button" disabled={edit.disabled} aria-haspopup="dialog" aria-controls={edit.dialogId}
        aria-describedby={description} onClick={() => edit.onEdit(settingTargets[field])}>{label}</button> : label}</dt>
      <dd id={description}>{value}</dd>
    </div>;
  }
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
    {setting("slips", m.text("slips.totalSlips"), number(criteria.slips))}
    {setting("total-odds", m.text("slips.summary.totalOdds"), totalOdds)}
    {setting("matches", m.text("slips.selectionsRange"), range(criteria.teamsMin, criteria.teamsMax))}
    {setting("individual-odds", m.text("slips.individualOdds"), range(criteria.oddsMin, criteria.oddsMax, formatOddsHundredths))}
    {setting("probability", m.text("slips.summary.pickProbability"), range(criteria.probMin, criteria.probMax, percent))}
    {criteria.availability && setting("availability", "Bookmaker availability", availabilityLabels[criteria.availability])}
    {setting("reuse", m.text("slips.summary.reuseLabel"), m.text(criteria.reuse ? "slips.summary.reuseEnabled" : "slips.summary.reuseDisabled"))}
    {setting("kickoff", m.text("slips.summary.kickoffLabel"), kickoff)}
    {setting("markets", m.text("slips.summary.marketsLabel"), markets)}
    {showJoint && setting("joint", m.text("slips.combinedProbabilityPercent"), range(criteria.totalProbMin, criteria.totalProbMax, percent))}
  </CriteriaSummary>;
});
