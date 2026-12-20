import "server-only";

import type { SubscriptionSummary } from "../../domain/owner-members.ts";
import type { Prisma } from "../generated/prisma/client.ts";

type Period = keyof SubscriptionSummary;
type SummaryRow = Readonly<{ period: Period; subscribers: bigint; revenue: Prisma.Decimal | null }>;

/** Count each subscribing account once per period. Top-ups bring in cash, and spending that credit can buy access later. */
export async function readSubscriptionSummary(tx: Prisma.TransactionClient, at: Date,
  starts: Readonly<Record<Period, Date>>): Promise<SubscriptionSummary> {
  const earliest = starts.week < starts.month ? starts.week : starts.month;
  const rows = await tx.$queryRaw<SummaryRow[]>`
    WITH SubscriptionActivity AS (
      SELECT accountId, decidedAt AS occurredAt, CASE WHEN currency = 'UGX' THEN amountReceivedUgx ELSE 0 END AS revenue,
        purpose = 'plan' AND priceUgx > 0 AS subscribed
      FROM PaymentSubmission
      WHERE status = 'approved' AND reversedAt IS NULL AND decidedAt BETWEEN ${earliest} AND ${at}
      UNION ALL
      SELECT accountId, createdAt, CASE WHEN source = 'manual' THEN amountReceivedUgx ELSE 0 END, TRUE
      FROM AccessCode
      WHERE createdAt BETWEEN ${earliest} AND ${at}
        AND ((source = 'manual' AND amountReceivedUgx > 0) OR (source IN ('credit', 'renewal') AND priceUgx > 0))
    ), Periods AS (
      SELECT 'today' AS period, ${starts.today} AS startsAt
      UNION ALL SELECT 'week', ${starts.week}
      UNION ALL SELECT 'month', ${starts.month}
    )
    SELECT p.period, COUNT(DISTINCT CASE WHEN a.subscribed THEN a.accountId END) AS subscribers, SUM(a.revenue) AS revenue
    FROM Periods p LEFT JOIN SubscriptionActivity a ON a.occurredAt >= p.startsAt
    GROUP BY p.period`;

  const summary = {
    today: { subscribers: 0, revenue: 0 },
    week: { subscribers: 0, revenue: 0 },
    month: { subscribers: 0, revenue: 0 },
  };
  for (const { period, subscribers, revenue } of rows) {
    summary[period] = { subscribers: Number(subscribers), revenue: Number(revenue ?? 0) };
  }
  const local = await tx.$queryRaw<{ currency: string; today: Prisma.Decimal; week: Prisma.Decimal; month: Prisma.Decimal }[]>`
    SELECT currency,
      SUM(IF(decidedAt >= ${starts.today}, amountReceivedUgx, 0)) AS today,
      SUM(IF(decidedAt >= ${starts.week}, amountReceivedUgx, 0)) AS week,
      SUM(IF(decidedAt >= ${starts.month}, amountReceivedUgx, 0)) AS month
    FROM PaymentSubmission
    WHERE status = 'approved' AND reversedAt IS NULL AND currency <> 'UGX' AND decidedAt BETWEEN ${earliest} AND ${at}
    GROUP BY currency`;
  for (const period of Object.keys(summary) as Period[]) {
    const totals = Object.fromEntries(local.filter(row => Number(row[period]) > 0).map(row => [row.currency, Number(row[period])]));
    if (Object.keys(totals).length) Object.assign(summary[period], { localRevenue: totals });
  }
  return summary;
}
