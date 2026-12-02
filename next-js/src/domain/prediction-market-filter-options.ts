import type { Messages } from "../i18n/messages.ts";
import { periodShortForms } from "./betting-short-forms.ts";
import { feedAutomaticMarketFamily, feedMarketPickIdentity, type FeedMarketPick, type FeedMarketPickIdentity } from "./feed-market-picks.ts";
import { binaryGoalLines } from "./goal-market-lines.ts";
import { marketRegistry, type RegisteredMarketFamily } from "./market-registry.ts";
import { isMarketFamily } from "./markets.ts";
import { marketDisplayName, marketDisplayPick, predictionLabel } from "./prediction-label.ts";
import { publicPolicy } from "./public-policy.ts";
import { goalMarketPeriods, type GoalRule } from "./score-distribution-markets.ts";

const periods = {
  "full-time": "feed.filters.marketPeriodFull", "half-time": "feed.filters.marketPeriodFirst", "second-half": "feed.filters.marketPeriodSecond",
} as const;
const orderedFamilies = [...new Set<RegisteredMarketFamily>([...publicPolicy.markets, "team-goals", ...Object.keys(marketRegistry) as RegisteredMarketFamily[]])];

const familyTitle = (messages: Messages, family: RegisteredMarketFamily) => family === "match-result" ? messages.text("market.family.match-result")
  : isMarketFamily(family) ? marketDisplayName(messages, { market: family }) : marketRegistry[family].name;

function numericTerms(rule: GoalRule): { line: number | null; direction: "over" | "under" | null } {
  switch (rule.kind) {
    case "total": case "asian-total": return { line: rule.line, direction: rule.direction };
    case "asian-handicap": return { line: rule.line, direction: null };
    case "handicap-result": return { line: rule.homeHandicap, direction: null };
    case "all": case "none": return rule.rules.map(numericTerms).find(({ line }) => line !== null) ?? { line: null, direction: null };
    default: return { line: null, direction: null };
  }
}

function filterOption(messages: Messages, { definition, family, id, marketKey, selection }: FeedMarketPickIdentity) {
  const choice = definition.selections.find(({ key }) => key === selection)!;
  const rule = choice.rule, context = { marketKey, rule, label: choice.label };
  const period = messages.text(periods[definition.period]), familyLabel = familyTitle(messages, family);
  const bareName = definition.label.split(" · ").slice(1).join(" · ") || definition.label;
  const totals = rule.kind === "total" || rule.kind === "asian-total";
  const subject = totals ? rule.metric === "total" ? messages.text("feed.filters.marketGoals")
    : marketDisplayName(messages, { market: "total-goals", scope: rule.metric })
    : bareName === familyLabel ? "" : bareName;
  const scopeKey = totals ? `${definition.period}:${rule.metric}` : definition.key;
  const label = marketDisplayPick(messages, selection, context), short = predictionLabel(messages, selection, context);
  const qualifier = rule.kind === "asian-total" ? messages.text("feed.filters.marketAsianTotal") : "";
  const code = periodShortForms[definition.period];
  return { id, family, familyLabel, marketKey, definition, period, marketLabel: bareName, subject, scopeKey, label, qualifier, ...numericTerms(rule),
    category: feedAutomaticMarketFamily({ family, definition }),
    side: totals && rule.metric !== "total" ? rule.metric : null,
    selectionOrder: definition.selections.indexOf(choice),
    detail: [family, familyLabel, bareName, period, code.code, code.label, definition.period === "half-time" ? "HT" : "", subject, definition.code, short, qualifier].join(" "),
    accessibleLabel: [familyLabel, period, subject, qualifier, label].filter(Boolean).join(" · ") };
}
export type PredictionMarketFilterOption = ReturnType<typeof filterOption>;

export function predictionMarketFilterOptions(messages: Messages, ids: readonly FeedMarketPick[]) {
  return [...new Set(ids)].flatMap((id) => {
    const identity = feedMarketPickIdentity(id);
    return identity ? [filterOption(messages, identity)] : [];
  }).sort((left, right) => orderedFamilies.indexOf(left.family) - orderedFamilies.indexOf(right.family)
    || goalMarketPeriods.indexOf(left.definition.period) - goalMarketPeriods.indexOf(right.definition.period)
    || left.scopeKey.localeCompare(right.scopeKey) || (left.line ?? 0) - (right.line ?? 0)
    || left.marketKey.localeCompare(right.marketKey) || left.selectionOrder - right.selectionOrder);
}

const marketDialogGoalLines: ReadonlySet<number> = new Set(binaryGoalLines);

export function marketDialogPickOptions(messages: Messages, ids: readonly FeedMarketPick[]) {
  return predictionMarketFilterOptions(messages, ids).filter(({ family, direction, line }) =>
    (family !== "total-goals" && family !== "team-goals") || direction === null ||
    (line !== null && marketDialogGoalLines.has(line)));
}

export function groupPredictionMarketOptions(options: readonly PredictionMarketFilterOption[]) {
  const rows = new Map<string, PredictionMarketFilterOption[]>();
  for (const option of options) {
    const row = rows.get(option.marketKey);
    if (row) row.push(option);
    else rows.set(option.marketKey, [option]);
  }
  return [...rows.values()];
}

export type PredictionMarketRow = readonly PredictionMarketFilterOption[];

export function orderPredictionMarketRows(rows: readonly PredictionMarketRow[]) {
  return goalMarketPeriods.flatMap((period) => rows.filter((row) => row[0]?.definition.period === period));
}

export function sectionPredictionMarketRows(rows: readonly PredictionMarketRow[]) {
  const sections = new Map<string, Map<string, PredictionMarketRow[]>>();
  for (const row of rows) {
    const option = row[0];
    if (!option) continue;
    let families = sections.get(option.period);
    if (!families) sections.set(option.period, families = new Map());
    const market = families.get(option.familyLabel);
    if (market) market.push(row);
    else families.set(option.familyLabel, [row]);
  }
  return sections;
}
