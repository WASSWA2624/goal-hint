import "server-only";

import type { UtcInstant } from "../../domain/calendar.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { forecastLineupHash, forecastLineupObservationKey, forecastLineupWindow, observedForecastLineup, type ForecastLineupScope }
  from "../refresh/forecast-orchestration.ts";
import { reconcilesRegulationTimeline, type RegulationEventScope } from "./fixture-event-evidence.ts";
import type { FixtureDetailFacts } from "./fixture-match-details.ts";

export type FixtureFactObservation = Readonly<{ values: FixtureDetailFacts; retrievedAt: UtcInstant }>;
export const FIXTURE_FACTS_MAX_BYTES = 1_000_000;

function teamId(value: unknown): number | null {
  if (!value || typeof value !== "object" || !("team" in value)) return null;
  const team = value.team;
  return team && typeof team === "object" && "id" in team && typeof team.id === "number" ? team.id : null;
}

/** Fill missing archived team groups and fields while preserving saved values. */
function archiveTeamFacts(previous: unknown, incoming: readonly unknown[] | null, fields: readonly string[],
  target: FixtureFactTarget): readonly unknown[] | null {
  const retained = previous ?? [];
  if (!incoming?.length || incoming.length > 2 || !Array.isArray(retained) || retained.length > 2) return null;
  const ids = new Set(retained.map(teamId)), byTeam = new Map(incoming.map((row) => [teamId(row), row]));
  if (ids.has(null) || byTeam.has(null) || ids.size !== retained.length || byTeam.size !== incoming.length) return null;
  const { homeExternalId, awayExternalId } = target;
  if (homeExternalId !== undefined && awayExternalId !== undefined &&
    [...ids, ...byTeam.keys()].some((id) => id !== homeExternalId && id !== awayExternalId)) return null;
  const additions = incoming.filter((row) => !ids.has(teamId(row)));
  if (retained.length + additions.length > 2) return null;
  const combined: unknown[] = retained.map((row: Record<string, unknown>) => {
    const supplied = byTeam.get(teamId(row)) as Record<string, unknown> | undefined;
    if (!supplied) return row;
    const missing = fields.filter((field) => {
      const old = row[field], next = supplied[field];
      return (old == null || Array.isArray(old) && old.length === 0) && Array.isArray(next) && next.length > 0;
    });
    return missing.length ? { ...row, ...Object.fromEntries(missing.map((field) => [field, supplied[field]])) } : row;
  });
  return additions.length || combined.some((row, index) => row !== retained[index]) ? [...combined, ...additions] : null;
}

/** A scoped team response can correct supplied fields without replacing the other team's observations. */
function liveTeamFacts(previous: unknown, incoming: readonly unknown[] | null): readonly unknown[] | null {
  if (!incoming?.length) return null;
  if (!Array.isArray(previous) || previous.some(row => teamId(row) === null)) return incoming;
  const updates = new Map(incoming.map(row => [teamId(row), row as Record<string, unknown>]));
  const rows: unknown[] = previous.map((row: Record<string, unknown>) => {
    const id = teamId(row), update = updates.get(id);
    if (!update) return row;
    updates.delete(id);
    return { ...row, ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== null)) };
  });
  return [...rows, ...updates.values()];
}

function withoutLineupObservation(rows: readonly unknown[]) {
  return rows.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row) || !Object.hasOwn(row, forecastLineupObservationKey)) return row;
    const copy = { ...row } as Record<string, unknown>;
    delete copy[forecastLineupObservationKey];
    return copy;
  });
}

type FixtureFactTarget = Readonly<{ fixtureId: string; externalId: number; status?: string; kickoffAt?: number | Date | null }>
  & RegulationEventScope & Partial<Pick<ForecastLineupScope, "cycleId">>;

function withLineupObservation(previous: unknown, incoming: readonly unknown[] | null, target: FixtureFactTarget,
  retrievedAt: number, now: number, replaceExisting: boolean) {
  const observations = incoming && withoutLineupObservation(incoming);
  const merged = replaceExisting ? liveTeamFacts(previous, observations) : archiveTeamFacts(previous, observations, ["startXI", "substitutes"], target);
  if (!merged) return null;
  const unmarked = withoutLineupObservation(merged);
  const { kickoffAt, homeExternalId, awayExternalId, cycleId } = target;
  if (replaceExisting && target.status === "scheduled" && typeof kickoffAt === "number" && homeExternalId !== undefined && awayExternalId !== undefined &&
    cycleId !== undefined && forecastLineupWindow(kickoffAt, retrievedAt, now)) {
    const scope = { kickoffAt, homeExternalId, awayExternalId, cycleId }, hash = forecastLineupHash(observations, scope);
    const old = observedForecastLineup(previous, scope, now);
    if (old && !hash) return null;
    // A partial response may preserve display data, but carried-over material cannot attest this receipt.
    if (hash && hash === forecastLineupHash(unmarked, scope)) {
      const stamp = { kickoffAt, cycleId, retrievedAt: old?.hash === hash ? old.retrievedAt : retrievedAt };
      return unmarked.map((row) => ({ ...(row as Record<string, unknown>), [forecastLineupObservationKey]: stamp }));
    }
  }
  // A cosmetic replay or an unrelated supplement cannot refresh the lineup clock.
  return Array.isArray(previous) && evidenceFingerprint(withoutLineupObservation(previous)) === evidenceFingerprint(unmarked) ? null : unmarked;
}

/** The caller locks and verifies the canonical fixture before writing its observations. */
export async function saveFixtureFacts(tx: Prisma.TransactionClient, target: FixtureFactTarget,
  observation: FixtureFactObservation, now: Date, replaceExisting = true): Promise<boolean> {
  const { events, statistics, lineups, players, info } = observation.values;
  if ((!info && ![events, statistics, lineups, players].some((rows) => rows?.length)) ||
    observation.retrievedAt > now.getTime() || Buffer.byteLength(JSON.stringify(observation.values)) > FIXTURE_FACTS_MAX_BYTES) return false;
  const previous = await tx.fixtureFacts.findUnique({ where: { fixtureId: target.fixtureId }, select: {
    events: !replaceExisting, eventsHash: true, statistics: true, statisticsHash: true, lineups: true, playerStatistics: true,
    eventsRetrievedAt: true, statisticsRetrievedAt: true, detailsRetrievedAt: true, infoRetrievedAt: true,
    venueExternalId: true, venueName: true, venueCity: true, referee: true,
  } });
  const at = new Date(observation.retrievedAt);
  const eventsHash = events?.length ? evidenceFingerprint(events) : null;
  const retainedEvents = previous?.events;
  const canWriteEvents = replaceExisting || retainedEvents == null || Array.isArray(retainedEvents) &&
    (!retainedEvents.length || events !== null && reconcilesRegulationTimeline(retainedEvents, events, target));
  const teamStatistics = replaceExisting ? liveTeamFacts(previous?.statistics, statistics)
    : archiveTeamFacts(previous?.statistics, statistics, ["statistics"], target);
  const teamLineups = withLineupObservation(previous?.lineups, lineups, target, observation.retrievedAt, now.getTime(), replaceExisting);
  const teamPlayers = replaceExisting ? liveTeamFacts(previous?.playerStatistics, players)
    : archiveTeamFacts(previous?.playerStatistics, players, ["players"], target);
  const statisticsHash = teamStatistics?.length ? evidenceFingerprint(teamStatistics) : null;
  const canWrite = (old: Date | null | undefined) => old == null || at >= old;
  const venueId = info?.venueId == null ? null : BigInt(info.venueId);
  const compatibleVenue = venueId !== null && previous?.venueExternalId != null ? venueId === previous.venueExternalId :
    info?.venueName == null || previous?.venueName == null || info.venueName.toLowerCase() === previous.venueName.toLowerCase();
  const infoFields = info && canWrite(previous?.infoRetrievedAt) ? {
    ...(compatibleVenue && venueId !== null && previous?.venueExternalId == null ? { venueExternalId: venueId } : {}),
    ...(compatibleVenue && info.venueName !== null && previous?.venueName == null ? { venueName: info.venueName } : {}),
    ...(compatibleVenue && info.venueCity !== null && previous?.venueCity == null ? { venueCity: info.venueCity } : {}),
    ...(info.referee !== null && previous?.referee == null ? { referee: info.referee } : {}),
  } : {};
  const changes = {
    ...(eventsHash && eventsHash !== previous?.eventsHash && canWrite(previous?.eventsRetrievedAt) && canWriteEvents ?
      { events: events as Prisma.InputJsonArray, eventsHash, eventsRetrievedAt: at } : {}),
    ...(statisticsHash && statisticsHash !== previous?.statisticsHash && canWrite(previous?.statisticsRetrievedAt) ?
      { statistics: teamStatistics as Prisma.InputJsonArray, statisticsHash, statisticsRetrievedAt: at } : {}),
    ...(teamLineups?.length && canWrite(previous?.detailsRetrievedAt) &&
      evidenceFingerprint(teamLineups) !== evidenceFingerprint(previous?.lineups ?? null) ? { lineups: teamLineups as Prisma.InputJsonArray } : {}),
    ...(teamPlayers?.length && canWrite(previous?.detailsRetrievedAt) &&
      evidenceFingerprint(teamPlayers) !== evidenceFingerprint(previous?.playerStatistics ?? null) ? { playerStatistics: teamPlayers as Prisma.InputJsonArray } : {}),
    ...infoFields,
    ...(Object.keys(infoFields).length ? { infoRetrievedAt: at } : {}),
  };
  if (Object.keys(changes).length === 0) return false;
  const data = { ...changes, updatedAt: now, ...("lineups" in changes || "playerStatistics" in changes ? { detailsRetrievedAt: at } : {}) };
  await tx.fixtureFacts.upsert({ where: { fixtureId: target.fixtureId },
    create: { fixtureId: target.fixtureId, providerFixtureId: BigInt(target.externalId), ...data }, update: data });
  return true;
}
