import "server-only";
import { z } from "zod";
import type { SettlementContext } from "../../domain/market-settlement.ts";

// Internal evidence, never a wire schema. A catalogue event or code verdict cannot produce this authority.
const occurrence = z.object({ fixtureId: z.string().min(1), kickoffAt: z.int().positive(),
  homeTeamId: z.string().min(1), awayTeamId: z.string().min(1) });
const binding = occurrence.extend({ scoreFixtureId: z.string().min(1), feed: z.string().min(1),
  evidence: z.string().regex(/^[a-f0-9]{64}$/u), validFrom: z.int(), expiresAt: z.int(),
  statusCoverage: z.literal(true), regulationCoverage: z.literal(true) }).strict();
const observed = occurrence.extend({ feed: z.string(), scoreFixtureId: z.string(), observedAt: z.int(), receivedAt: z.int(),
  conflict: z.literal(false), status: z.enum(["scheduled", "live", "finished-regulation"]),
  startedAt: z.int().nullable(), regulation: z.strictObject({ period: z.literal("regulation-including-stoppage-time"),
    home: z.int().nonnegative(), away: z.int().nonnegative() }).nullable() }).strict();
type Occurrence = z.infer<typeof occurrence>;

/** Only a reviewed feed binding and a trusted point-in-time observation can establish coverage.
 * Live feeds and corrections still require the ordinary result writer and cycle authority. */
export function occurrenceCoverage(fixture: Occurrence, at: number, authority?: {
  binding: unknown; observation: unknown; cycleEligibility: SettlementContext["cycleEligibility"]; maximumAgeMs: number; verify(evidence: string): boolean;
}) {
  const pending = { ready: false, reason: "mbc-status-and-settlement-unverified", context: null } as const;
  if (!authority || !Number.isSafeInteger(at) || !Number.isSafeInteger(authority.maximumAgeMs) || authority.maximumAgeMs < 0) return pending;
  const ref = binding.safeParse(authority.binding).data, row = observed.safeParse(authority.observation).data;
  const same = (value: Occurrence) => value.fixtureId === fixture.fixtureId && value.kickoffAt === fixture.kickoffAt &&
    value.homeTeamId === fixture.homeTeamId && value.awayTeamId === fixture.awayTeamId;
  if (!ref || !row || !same(ref) || !same(row) || ref.scoreFixtureId !== row.scoreFixtureId || ref.feed !== row.feed ||
    row.observedAt < ref.validFrom || row.receivedAt > at || row.observedAt > row.receivedAt || at >= ref.expiresAt ||
    at - row.observedAt > authority.maximumAgeMs || !authority.verify(ref.evidence)) return pending;
  if (authority.cycleEligibility.eligible && row.status === "scheduled" && row.startedAt === null && !row.regulation && at < fixture.kickoffAt)
    return { ready: true, reason: "verified-pre-match", context: null } as const;
  if (row.startedAt !== null && row.startedAt <= row.observedAt) {
    if (row.status === "finished-regulation" && row.regulation && row.observedAt > row.startedAt) {
      const context: SettlementContext = { status: row.status, cycleEligibility: authority.cycleEligibility,
        regulationScore: { verified: true, ...row.regulation } };
      return { ready: false, reason: "verified-regulation", context } as const;
    }
    return { ...pending, reason: "mbc-play-started" } as const;
  }
  return pending;
}
