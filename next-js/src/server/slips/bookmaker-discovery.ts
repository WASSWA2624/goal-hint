import "server-only";
import { z } from "zod";
import { outcomeByKey, outcomeKey, type Availability } from "../../domain/bookmaker-availability.ts";
import { displayMarketOddsPrice } from "../../domain/in-play-odds.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import { providerMarket } from "./manage-bet-codes.ts";
import { ProviderStop, type ProviderCall } from "./automatic-provider.ts";

const mapping = new Map([...outcomeByKey].map(([key, item]) => [key, providerMarket(item.marketFamily, item.outcome)]));
const outcome = z.object({ canonical_outcome: z.string(), available: z.boolean(), key: z.string().min(1).max(512).optional(),
  odds: z.union([z.string(), z.number()]).nullish() });
const market = z.object({ key: z.string(), sport: z.literal("football"), period: z.literal("full"), stat: z.literal("goals"),
  canonical: z.literal(true), subject: z.string(), kind: z.string(), line: z.union([z.string(), z.number()]).nullish(),
  outcomes: z.array(outcome), display: z.string().optional() });
const eventSchema = z.object({ event_id: z.string().min(1).max(160), home: z.string(), away: z.string(),
  league: z.string(), kickoff: z.string(), live: z.boolean(), bookable: z.boolean(), markets: z.array(z.unknown()).optional(),
  markets_complete: z.boolean().optional(), truncated: z.boolean().optional() });
type Event = z.infer<typeof eventSchema>;
const pageSchema = z.object({ events: z.array(eventSchema).max(200), has_more: z.boolean(),
  snapshot: z.string().optional(), next_offset: z.number().int().positive().nullish(), total: z.number().int().optional() });
const searchSchema = z.object({ results: z.array(pageSchema), truncated: z.boolean().optional() });
export const normalizeDiscoveryName = (name: string) => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
export const normalizeProviderOutcome = (name: string) => name.toLowerCase().replace(/^x2(?=_|$)/u, "2x");
export type DiscoveryFixture = Readonly<{ fixtureId: string; kickoffAt: number; home: string; away: string; league: string;
  keys: readonly string[]; priority: ReadonlySet<string> }>;
export type Finding = { status: Availability; reason: string; price: string | null; eventKey: string | null; outcomeKey: string | null };
const unknown = (reason: string): Finding => ({ status: "unverified", reason, price: null, eventKey: null, outcomeKey: null });

export function matchedEvent(fixture: DiscoveryFixture, events: Event[]) {
  const matches = events.filter(e => normalizeDiscoveryName(fixture.home) === normalizeDiscoveryName(e.home) && normalizeDiscoveryName(fixture.away) === normalizeDiscoveryName(e.away)
    && normalizeDiscoveryName(fixture.league) === normalizeDiscoveryName(e.league) && /(?:Z|[+-]\d\d:\d\d)$/u.test(e.kickoff)
    && Date.parse(e.kickoff) === fixture.kickoffAt);
  return matches.length === 1 && !matches[0]!.live ? matches[0] : undefined;
}

export function matchMarkets(event: Event | undefined, keys: readonly string[]) {
  const found = new Map<string, Finding>();
  const rows = (event?.markets ?? []).flatMap(row => {
    const parsed = market.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  const complete = event?.markets_complete === true && !event.truncated && rows.length === event.markets?.length;
  for (const key of keys) {
    const expected = mapping.get(key);
    let result = unknown(!event ? "ambiguous-or-missing-event" : !expected ? "no-mapping" : "incomplete-market");
    if (event && expected) {
      const line = "line" in expected ? expected.line : undefined;
      const matches = rows.filter(row => row.key === expected.key && row.subject === expected.key.split(":").at(-1)
        && row.kind === expected.key.split(":")[3] && (line === undefined ? !row.line : String(row.line) === line))
        .flatMap(row => row.outcomes.filter(choice => normalizeProviderOutcome(choice.canonical_outcome) === normalizeProviderOutcome(expected.outcome!)));
      const choice = matches.length === 1 ? matches[0] : undefined;
      const price = parseDecimalOdds(String(choice?.odds));
      if (!event.bookable || choice?.available === false || !matches.length && complete)
        result = { ...result, status: "unsupported", reason: "unavailable" };
      else if (choice?.key && price) result = { status: "supported", reason: "exact", price: displayMarketOddsPrice(price.text),
        eventKey: event.event_id, outcomeKey: choice.key };
    }
    found.set(key, result);
  }
  return uniqueKeys(found);
}

function uniqueKeys(found: Map<string, Finding>) {
  // One native key cannot prove two different canonical selections.
  const seen = new Map<string, string>();
  for (const [key, result] of found) {
    if (!result.outcomeKey) continue;
    const previous = seen.get(result.outcomeKey);
    if (previous) {
      found.set(previous, unknown("ambiguous-key"));
      found.set(key, unknown("ambiguous-key"));
    } else seen.set(result.outcomeKey, key);
  }
  return found;
}

function filters(keys: readonly string[]) {
  return [...new Set(keys.flatMap(key => mapping.get(key)?.key ?? []))];
}

async function fillPriorityGaps(call: ProviderCall, bookmaker: string, event: Event, keys: string[], found: Map<string, Finding>, resolve: boolean) {
  const params = new URLSearchParams({ bookmaker, sport: "football" });
  for (const name of filters(keys)) params.append("market", name);
  const data = await call("markets", "/events/" + encodeURIComponent(event.event_id) + "/markets?" + params, 1);
  const parsed = z.object({ event_id: z.literal(event.event_id), markets: z.array(z.unknown()),
    truncated: z.boolean().optional(), markets_complete: z.boolean().optional() }).safeParse(data);
  if (!parsed.success) return;
  const extra = matchMarkets({ ...event, ...parsed.data, markets_complete: parsed.data.markets_complete === true }, keys);
  for (const [key, value] of extra) if (value.status !== "unverified") found.set(key, value);
  if (!resolve) return;
  const gaps = keys.filter(key => found.get(key)?.status === "unverified" && mapping.has(key));
  for (let index = 0; index < gaps.length; index += 50) {
    const slice = gaps.slice(index, index + 50);
    const picks = slice.map(key => ({ event_id: event.event_id, ...mapping.get(key) }));
    const result = await call("resolve", "/resolve", picks.length, {
      bookmaker, picks, strict: true, accept_odds_change: false, detail: "agent",
    });
    const response = z.object({ bookmaker: z.object({ key: z.literal(bookmaker) }), picks: z.array(z.unknown()) }).safeParse(result);
    if (!response.success) continue;
    for (const raw of response.data.picks) {
      const resolved = z.object({ index: z.number().int().nonnegative(), status: z.literal("resolved"), bookable: z.literal(true),
        canonical: z.literal(true), event: z.object({ id: z.literal(event.event_id) }), market: z.record(z.string(), z.unknown()),
        outcome: z.object({ canonical: z.string(), key: z.string(), odds: z.string() }) }).safeParse(raw);
      if (!resolved.success) continue;
      const pick = resolved.data, key = slice[pick.index];
      if (!key) continue;
      const value = matchMarkets({ ...event, markets: [{ ...pick.market, canonical: true,
        outcomes: [{ ...pick.outcome, canonical_outcome: pick.outcome.canonical, available: true }] }] }, [key]).get(key);
      if (value?.status === "supported") found.set(key, value);
    }
  }
}

/** A search page is evidence only after the entire event set was examined.
 * A filtered search alone does not prove a missing line is unavailable. */
export async function discoverBatch(call: ProviderCall, bookmaker: string, fixtures: readonly DiscoveryFixture[], resolve = false) {
  if (!fixtures.length || fixtures.length > 20) throw new RangeError("Invalid discovery batch");
  const market_filter = filters(fixtures.flatMap(f => f.keys));
  const queries = fixtures.map(f => ({ q: f.home + " vs " + f.away, league: f.league,
    from: new Date(f.kickoffAt).toISOString().slice(0, 10), to: new Date(f.kickoffAt + 86_400_000).toISOString().slice(0, 10), limit: 10 }));
  const search = async (batch: typeof queries) => {
    const result = searchSchema.safeParse(await call("discovery", "/events/search", batch.length,
      { bookmaker, sport: "football", queries: batch, include_markets: true, include_unbookable: false, market_filter }));
    if (!result.success || result.data.truncated || result.data.results.length !== batch.length ||
      result.data.results.reduce((n, page) => n + page.events.length, 0) > 200) throw new ProviderStop("inconclusive");
    return result.data.results;
  };
  if (!market_filter.length) throw new ProviderStop("inconclusive");
  const pages = await search(queries);
  const results = new Map<string, Map<string, Finding>>();
  let fallbackStop: ProviderStop | undefined;
  // Spend fallback units selectively so a single batch cannot consume the discovery window.
  let fallbackFixtures = 1;
  for (const [index, fixture] of fixtures.entries()) {
    let page = pages[index]!, offset = 0;
    const events = [...page.events], snapshot = page.snapshot, total = page.total;
    while (page.has_more && snapshot && page.next_offset && page.next_offset > offset && page.next_offset === events.length) {
      offset = page.next_offset;
      const query = { ...queries[index]!, snapshot, offset };
      const [next] = await search([query]);
      if (!next || next.snapshot !== snapshot || !next.events.length) break;
      page = next;
      events.push(...next.events);
    }
    const event = page.has_more || total !== undefined && total !== events.length ? undefined : matchedEvent(fixture, events);
    const found = matchMarkets(event, fixture.keys);
    results.set(fixture.fixtureId, found);
    const gaps = fixture.keys.filter(key => fixture.priority.has(key) && found.get(key)?.status === "unverified");
    if (!fallbackStop && fallbackFixtures > 0 && gaps.length && event?.bookable) {
      fallbackFixtures--;
      try { await fillPriorityGaps(call, bookmaker, event, gaps, found, resolve); }
      catch (error) {
        if (!(error instanceof ProviderStop)) throw error;
        if (error.reason !== "inconclusive") fallbackStop = error;
      }
      uniqueKeys(found);
    }
  }
  return { results, fallbackStop };
}

export const discoveryKey = (item: { marketKey: string; pickKey: string }) => outcomeKey(item.marketKey, item.pickKey);
