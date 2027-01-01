import "server-only";

import { z } from "zod";
import { bestSlipFixtureWindow } from "../../domain/best-slip-publication-hour.ts";
import type { ReportingDate } from "../../domain/calendar.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { ProviderStop, type ProviderCall } from "./automatic-provider.ts";
import { eventSchema, normalizeDiscoveryName, pageSchema, teamName } from "./bookmaker-discovery.ts";

export type NativeEvent = z.infer<typeof eventSchema>;
const listing = pageSchema.extend({ truncated: z.boolean().optional(), bookmaker: z.object({ key: z.string() }).optional() });
const instant = z.iso.datetime({ offset: true });

/** Offsets belong to one snapshot. Never splice pages across generations. */
export async function listUpcoming(call: ProviderCall, bookmaker: string, day: ReportingDate, at: number,
  checkpoint: (events: NativeEvent[], receipt: string, offset: number) => Promise<void>, maxPages = 50) {
  const window = bestSlipFixtureWindow(day);
  const hours = Math.ceil((window.endExclusive - at) / 3_600_000);
  const events = new Map<string, NativeEvent>(), conflicts = new Set<string>();
  let pages = 0, rejected = 0, snapshot: string | undefined, total: number | undefined, offset = 0, restarted = false;
  const result = (reason: string) => ({ reason, pages, rejected, conflicts: conflicts.size, restarted,
    complete: reason === "complete" && !conflicts.size && !rejected,
    events: [...events.values()].filter(event => !conflicts.has(event.event_id) && Date.parse(event.kickoff!) > at &&
      Date.parse(event.kickoff!) >= window.startInclusive && Date.parse(event.kickoff!) < window.endExclusive) });
  if (hours <= 0) return result("past-window");
  while (pages < maxPages) {
    const query = new URLSearchParams({ bookmaker, sport: "football", state: "upcoming", hours: String(hours),
      limit: "200", offset: String(offset), detail: "agent" });
    if (snapshot) query.set("snapshot", snapshot);
    let raw;
    try { raw = await call("discovery", "/events?" + query, 1); }
    catch (error) {
      if (!(error instanceof ProviderStop)) throw error;
      if (error.reason !== "page_expired" || restarted) return result(error.reason);
      restarted = true;
      events.clear(); conflicts.clear(); offset = 0; snapshot = undefined; total = undefined;
      continue;
    }
    const page = listing.safeParse(raw).data;
    if (!page || page.bookmaker && page.bookmaker.key !== bookmaker) return result("invalid-page");
    if (offset && (snapshot !== page.snapshot || total !== page.total)) return result("inconsistent-snapshot");
    snapshot = page.snapshot; total = page.total; pages++;
    const batch: NativeEvent[] = [];
    for (const event of page.events) {
      if (!instant.safeParse(event.kickoff).success || !event.league?.trim() || !event.home.trim() || !event.away.trim() ||
        !event.event_id.trim() || event.event_id !== event.event_id.trim()) { rejected++; continue; }
      const prior = events.get(event.event_id);
      if (prior && evidenceFingerprint(prior) !== evidenceFingerprint(event)) conflicts.add(event.event_id);
      if (prior) continue;
      events.set(event.event_id, event);
      const kickoff = Date.parse(event.kickoff!);
      if (kickoff >= Math.max(window.startInclusive, at + 1) && kickoff < window.endExclusive) batch.push(event);
    }
    await checkpoint(batch, evidenceFingerprint({ bookmaker, snapshot: snapshot ?? null, offset, page }), offset);
    offset += page.events.length;
    if (page.truncated || page.has_more && (!snapshot || !page.events.length || page.next_offset !== offset) ||
      !page.has_more && (page.next_offset != null || total !== undefined && offset !== total)) return result("partial");
    if (!page.has_more) {
      for (const [id, event] of events) {
        const kickoff = Date.parse(event.kickoff!);
        if (kickoff < Math.max(window.startInclusive, at + 1) || kickoff >= window.endExclusive) events.delete(id);
      }
      return result("complete");
    }
  }
  return result("page-limit");
}

export type UnionIdentity = { seasonId: string; homeTeamId: string; awayTeamId: string; kickoff: Date };
export type ReviewedSeason = { seasonId: string; league: string; teams: readonly { id: string; name: string }[] };
const pairKey = (o: UnionIdentity) => [o.seasonId, o.homeTeamId, o.awayTeamId].join("/");
const occurrenceKey = (o: UnionIdentity) => pairKey(o) + "/" + o.kickoff.getTime();
const append = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const group = map.get(key);
  if (group) group.push(value);
  else map.set(key, [value]);
};

/** League labels are usable only within a reviewed target/country/season mapping.
 * Roster entries are internal identities with proven membership of that season. */
export function joinOccurrences(source: readonly (UnionIdentity & { id: string })[], events: readonly NativeEvent[],
  seasons: readonly ReviewedSeason[]) {
  const pending = new Map<string, string>();
  const roster = new Map<string, { seasonId: string; teams: Map<string, Set<string>> }[]>();
  const pairs = new Map<string, typeof source[number][]>();
  const scheduled = new Map<string, Set<string>>();
  for (const row of source) {
    append(pairs, pairKey(row), row);
    for (const team of [row.homeTeamId, row.awayTeamId]) {
      const times = scheduled.get(team) ?? new Set<string>();
      times.add(row.kickoff.toISOString()); scheduled.set(team, times);
    }
  }
  for (const season of seasons) {
    const teams = new Map<string, Set<string>>();
    for (const team of season.teams) {
      const name = teamName(team.name), ids = teams.get(name) ?? new Set<string>();
      ids.add(team.id); teams.set(name, ids);
    }
    append(roster, normalizeDiscoveryName(season.league), { seasonId: season.seasonId, teams });
  }
  type Match = { event: NativeEvent; identity: UnionIdentity; fixtureId: string | null };
  const grouped = new Map<string, Match[]>(), seen = new Map<string, NativeEvent>();
  for (const event of events) {
    const id = event.event_id, league = roster.get(normalizeDiscoveryName(event.league ?? ""));
    const prior = seen.get(id);
    if (prior) { if (evidenceFingerprint(prior) !== evidenceFingerprint(event)) pending.set(id, "contradictory"); continue; }
    seen.set(id, event);
    if (!league || league.length !== 1) { pending.set(id, "unverified-competition"); continue; }
    const { seasonId, teams } = league[0]!;
    const home = teams.get(teamName(event.home)), away = teams.get(teamName(event.away));
    if (home?.size !== 1 || away?.size !== 1 || [...home][0] === [...away][0]) { pending.set(id, "unverified-team"); continue; }
    if (!instant.safeParse(event.kickoff).success || event.live || !event.bookable) { pending.set(id, "unavailable"); continue; }
    const identity = { seasonId, homeTeamId: [...home][0]!, awayTeamId: [...away][0]!, kickoff: new Date(event.kickoff!) };
    const same = pairs.get(pairKey(identity)) ?? [];
    if (same.length > 1 || same.length && +same[0]!.kickoff !== +identity.kickoff ||
      !same.length && [identity.homeTeamId, identity.awayTeamId].some(team => scheduled.get(team)?.has(identity.kickoff.toISOString()))) {
      pending.set(id, "occurrence-conflict"); continue;
    }
    append(grouped, occurrenceKey(identity), { event, identity, fixtureId: same[0]?.id ?? null });
  }
  const matches: Match[] = [];
  for (const group of grouped.values()) for (const row of group) {
    if (group.length > 1) pending.set(row.event.event_id, "ambiguous-event");
    else if (!pending.has(row.event.event_id)) matches.push(row);
  }
  return { matches, pending };
}
