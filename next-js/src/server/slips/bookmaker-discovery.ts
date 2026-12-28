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
const searchSchema = z.object({ results: z.array(z.unknown()).max(20), truncated: z.boolean().optional() });
export const normalizeDiscoveryName = (name: string) => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
export const normalizeProviderOutcome = (name: string) => name.toLowerCase().replace(/^x2(?=_|$)/u, "2x");
export type DiscoveryFixture = Readonly<{ fixtureId: string; kickoffAt: number; home: string; away: string; league: string;
  keys: readonly string[]; priority: ReadonlySet<string> }>;
export type Finding = { status: Availability; reason: string; price: string | null; eventKey: string | null; outcomeKey: string | null };
export const unknownFinding = (reason: string): Finding => ({ status: "unverified", reason, price: null, eventKey: null, outcomeKey: null });

// Only accept reviewed provider spellings within the source competition.
const names = new Map<string, Map<string, string>>();
function competition(name: string, providerName: string, teams: Record<string, string>) {
  names.set(normalizeDiscoveryName(name), new Map(Object.entries({ ...teams, "": providerName })
    .map(([key, value]) => [normalizeDiscoveryName(key), normalizeDiscoveryName(value)] as const)));
}
competition("Primera Divisi\u00f3n", "Primera Division, Apertura", {
  "LD Alajuelense": "Liga Deportiva Alajuelense"
});
competition("Serie B", "Serie B", {
  Modena: "Modena FC", Palermo: "Palermo FC", Catanzaro: "US Catanzaro", Empoli: "Empoli FC",
  Arezzo: "SS Arezzo", "Vicenza Virtus": "L.R. Vicenza", Sudtirol: "FC Sudtirol Bolzano",
  Carrarese: "Carrarese Calcio", Benevento: "Benevento Calcio", Mantova: "Mantova 1911",
  Padova: "Calcio Padova", Cremonese: "US Cremonese", Ascoli: "Ascoli Calcio 1898",
  Cesena: "Cesena FC", Pisa: "Pisa SC", Sampdoria: "Sampdoria Genoa",
});
competition("Thai League 1", "Thai League 1", {
  Ratchaburi: "Ratchaburi FC", "Rasi Salai United": "Rasisalai United", "Sisaket United": "Sisaket United FC",
  Pattani: "Pattani FC", "Lamphun Warrior": "Lamphun Warriors FC",
});
competition("Thai League 2", "Thai League 2", {
  "Khon Kaen United": "Khon Kaen United FC", Uttaradit: "Uttaradit Saksiam FC",
  Satun: "PT Satun FC", Songkhla: "Songkhla FC",
});
competition("Division 1", "Division 1", {
  "Dibba Al-Fujairah": "Dibba Al Fujairah", "Al Urooba": "Al Urooba (UAE)", "Dubai City": "Dubai City FC",
  Ittifaq: "AL Ittifaq", "Al Fujairah SC": "Fujairah FC", "Al Taee": "Al-Tai", "Al-Raed": "Al-Raed Club",
});
competition("Division 2", "Second Division", { "Al Najoom": "AL Nojoom FC" });
competition("Liga 1", "Liga 1", { "Bhayangkara FC": "Bhayangkara Presisi Lampung FC", Persita: "Persita Tangerang",
  "Pusamania Borneo": "Borneo Samarinda", "Persepam Madura Utd": "Madura United" });
competition("A-League Women", "A-League, Women", {
  "Melbourne City W": "Melbourne City FC Women",
  "Sydney FC W": "Sydney FC Women"
});
competition("A-League", "A-League", {
  "Melbourne City": "Melbourne City FC",
  "Auckland": "Auckland FC",
  "Adelaide United": "Adelaide United FC",
  "Sydney": "Sydney FC",
  "Macarthur": "Macarthur FC"
});
competition("Segunda Liga", "Liga Portugal 2", {
  "Chaves": "GD Chaves",
  "Torreense": "SCU Torreense",
  "Felgueiras 1932": "FC Felgueiras 1932",
  "Academica": "Academica de Coimbra",
  "Farense": "SC Farense",
  "Portimonense": "Portimonense SAD"
});
competition("C-League", "Cambodian Premier League", {
  "Phnom Penh Crown": "Phnom Penh Crown FC",
  "Angkor Tiger": "Angkor Tiger FC"
});
competition("Premiership", "Premiership", {
  "Heart Of Midlothian": "Heart of Midlothian FC",
  "Hibernian": "Hibernian FC"
});
competition("Premier League", "Premier League", {
  "Welayta Dicha": "Wolaita Dicha SC",
  "Fasil Ketema": "Fasil Kenema SC",
  "Coventry": "Coventry City",
  "Chelsea": "Chelsea FC",
  "Enppi": "Al Sharqiya Enppi",
  "National Bank of Egypt": "National Bank of Egypt SC",
  "Sidama Bunna": "Sidama Bunna SC",
  "Kedus Giorgis": "Saint George SC",
  "Muharraq": "Al-Muharraq SC",
  "Al-Hidd": "Al Hidd",
  "Khalidiya": "AL-Khaldiya SC",
  "Sitra": "Sitra Club",
  "Arsenal": "Arsenal FC",
  "NEC": "NEC FC", "Vipers": "Vipers SC",
  "El Mokawloon": "Al Mokawloon Al Arab", "Abu Qair Semad": "Abo Qair Semads",
  "Ghazl El Mehalla": "Ghazl El Mahallah", "Al Ahly": "AL Ahly SC (EGY)",
  "Al Ittihad": "Al Ittihad Alexandria Club", "Olympic El Qanah": "El Qanah FC", "Petrojet": "Suez Petrojet"
});
competition("Jupiler Pro League", "Pro League", {
  "Anderlecht": "RSC Anderlecht",
  "St. Truiden": "St. Truidense VV",
  "Genk": "KRC Genk",
  "Lommel United": "Lommel SK",
  "Gent": "KAA Gent",
  "Antwerp": "Royal Antwerp FC",
  "KV Mechelen": "Yellow-Red KV Mechelen",
  "Zulte Waregem": "SV Zulte Waregem"
});
competition("Ligue 1", "Ligue 1", {
  "Club Africain": "Africain",
  "CS Hammam-Lif": "Club S Hammam-Lif"
});
competition("Super League", "Super League", {
  "Melaka": "Melaka FC"
});
competition("FAW Championship", "Cymru Championship South", {
  "Caerphilly Athletic": "Caerphilly Athletic FC"
});
competition("Championship", "Championship", {
  "Dundela": "Dundela FC",
  "H&W Welders": "Harland And Wolff Welders"
});
competition("Primeira Liga", "Liga Portugal", {
  "Santa Clara": "Santa Clara Azores",
  "Estrela": "Estrela Amadora", "Maritimo": "Maritimo Madeira", "GIL Vicente": "Gil Vicente Barcelos",
  "Arouca": "FC Arouca", "Nacional": "Nacional da Madeira"
});
competition("Botola Pro", "Botola", {
  "Amal Tiznit": "Union Sportif Amal Tiznit",
  "Raja Casablanca": "Raja Casablanca Athletic",
  "Widad T\u00e9mara": "Wydad Temara",
  "Hassania Agadir": "Hassania Union Sport Agadir",
  "Difaa EL Jadida": "Difaa Hassani d'el-Jadida",
  "Renaissance Berkane": "Rs Berkane"
});

competition("Non League Premier - Isthmian", "Isthmian League, Pr. Div", {
  "Maldon & Tiptree": "Maldon and Tiptree FC", Whyteleafe: "AFC Whyteleafe", "St Albans City": "St. Albans City",
});
competition("National League", "National League", {
  "Sutton Utd": "Sutton United", Southend: "Southend United", Scunthorpe: "Scunthorpe United",
  Worthing: "Worthing FC", "Aldershot Town": "Aldershot Town FC", Carlisle: "Carlisle United",
  Hartlepool: "Hartlepool United", Altrincham: "Altrincham FC", Barrow: "Barrow AFC", Woking: "Woking FC",
  "AFC Hornchurch": "Hornchurch FC", "Boreham Wood": "Boreham Wood FC", Gateshead: "Gateshead FC",
  Tamworth: "Tamworth FC", "Kidderminster Harriers": "Kidderminster Harriers FC",
});
competition("National League - South", "National League South", {
  "Dagenham & Redbridge": "Dagenham and Redbridge FC", "Maidstone Utd": "Maidstone United FC",
  Maidenhead: "Maidenhead United FC", "Walton & Hersham": "Walton and Hersham FC", Horsham: "Horsham FC",
  Farnborough: "Farnborough FC", Braintree: "Braintree Town FC", Dover: "Dover Athletic FC",
  "Ebbsfleet United": "Ebbsfleet United FC", Torquay: "Torquay United", Salisbury: "Salisbury FC",
  "Hampton & Richmond": "Hampton & Richmond Borough",
});
competition("National League - North", "National League North", {
  "Bedford Town": "Bedford Town Football Club", "Spennymoor Town": "Spennymoor Town FC", Chorley: "Chorley FC",
  Southport: "Southport FC", Chester: "Chester FC", Hereford: "Hereford FC", Buxton: "Buxton FC",
  Radcliffe: "Radcliffe FC", "Harborough Town": "Harborough Town FC", Morecambe: "Morecambe FC", Marine: "Marine FC",
  Macclesfield: "Macclesfield FC", "Brackley Town": "Brackley Town FC",
});
competition("NPFL", "NPFL", {
  "Doma United": "Doma United FC", "Abia Warriors": "Abia Warriors FC", "Sporting Lagos": "Sporting Lagos FC",
  "Enugu Rangers": "Enugu Rangers International FC", "Inter Lagos": "Inter Lagos FC", "Niger Tornadoes": "Niger Tornadoes FC",
});
competition("Premi\u00e8re Division", "Ligue 1", { Djoliba: "Djoliba AC", Bakaridjan: "AS Bakaridjan" });

// The source combines two divisions. Bind the provider division to both
// ordered names so a generic competition alias cannot join the wrong side.
const ligaAlef = new Map([
  ["ironi nesher/hapoel beit shean", ["Israel Liga Alef North", "Ironi Nesher", "Hapoel Beit Shean Mesilot"]],
  ["tzeirey tira/maccabi kiryat malachi", ["Israel Liga Alef South", "Tzeirey Tira FC", "Maccabi Ironi Kiryat Malakhi"]],
  ["maccabi yavne/hapoel mahane yehuda", ["Israel Liga Alef South", "Maccabi Yavne", "Hapoel Mahane Yehuda"]],
  ["maccabi ashdod/hapoel azor", ["Israel Liga Alef South", "Maccabi Ironi Ashdod F.C.", "Hapoel Azur"]],
]);

export function sameEvent(fixture: Pick<DiscoveryFixture, "home" | "away" | "league" | "kickoffAt">,
  event: Pick<Event, "home" | "away" | "league" | "kickoff">, bookmaker: string) {
  const competition = normalizeDiscoveryName(fixture.league);
  const aliases = bookmaker === "betpawa" ? names.get(competition) : undefined;
  const division = bookmaker === "betpawa" && competition === "liga alef"
    ? ligaAlef.get(normalizeDiscoveryName(fixture.home) + "/" + normalizeDiscoveryName(fixture.away)) : undefined;
  const matches = (source: string, received: string, league = false) => {
    const name = normalizeDiscoveryName(source), actual = normalizeDiscoveryName(received);
    return !!name && (name === actual || aliases?.get(league ? "" : name) === actual);
  };
  const exact = matches(fixture.home, event.home) && matches(fixture.away, event.away) && matches(fixture.league, event.league, true);
  const divided = division?.every((name, i) => normalizeDiscoveryName(name) === normalizeDiscoveryName([event.league, event.home, event.away][i]!));
  return (exact || !!divided)
    && /(?:Z|[+-]\d\d:\d\d)$/u.test(event.kickoff) && Date.parse(event.kickoff) === fixture.kickoffAt;
}

export function matchedEvent(fixture: DiscoveryFixture, events: Event[], bookmaker = "") {
  const matches = events.filter(event => sameEvent(fixture, event, bookmaker));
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
    let result = unknownFinding(!event ? "ambiguous-or-missing-event" : !expected ? "no-mapping" : "incomplete-market");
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
      found.set(previous, unknownFinding("ambiguous-key"));
      found.set(key, unknownFinding("ambiguous-key"));
    } else seen.set(result.outcomeKey, key);
  }
  return found;
}

function filters(keys: readonly string[]) {
  return [...new Set(keys.flatMap(key => mapping.get(key)?.key ?? []))];
}

async function fillMarketGaps(call: ProviderCall, bookmaker: string, event: Event, keys: string[], found: Map<string, Finding>, priority: ReadonlySet<string>, resolve: boolean) {
  const params = new URLSearchParams({ bookmaker, sport: "football" });
  for (const name of filters(keys)) params.append("market", name);
  const data = await call("markets", "/events/" + encodeURIComponent(event.event_id) + "/markets?" + params, 1);
  const parsed = z.object({ event_id: z.literal(event.event_id), markets: z.array(z.unknown()),
    truncated: z.boolean().optional(), markets_complete: z.boolean().optional() }).safeParse(data);
  if (!parsed.success) return;
  const extra = matchMarkets({ ...event, ...parsed.data, markets_complete: parsed.data.markets_complete === true }, keys);
  for (const [key, value] of extra) if (value.status !== "unverified") found.set(key, value);
  if (!resolve) return;
  const gaps = keys.filter(key => priority.has(key) && found.get(key)?.status === "unverified" && mapping.has(key));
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
  // A two-team text query can miss a listed event when the bookmaker uses a
  // different spelling. Search by a team only. Verification still requires
  // the complete ordered pair, competition, kickoff and a unique result.
  const term = (name: string) => name.replace(/^(AFC|FC|SC) /u, "").replace(/ (AFC|United|Town|City|Utd|FC|SC)$/u, "").trim();
  const queryText = (f: DiscoveryFixture) => {
    if (bookmaker !== "betpawa") return f.home + " vs " + f.away;
    const home = term(f.home), away = term(f.away);
    return (home.length >= away.length ? home : away) || f.home;
  };
  const queries = fixtures.map(f => ({ q: queryText(f), ...(bookmaker !== "betpawa" && { league: f.league }),
    from: new Date(f.kickoffAt).toISOString().slice(0, 10), to: new Date(f.kickoffAt + 86_400_000).toISOString().slice(0, 10), limit: 10 }));
  const search = async (batch: typeof queries) => {
    const result = searchSchema.safeParse(await call("discovery", "/events/search", batch.length,
      { bookmaker, sport: "football", queries: batch, include_markets: true, include_unbookable: false, market_filter }));
    if (!result.success || result.data.truncated || result.data.results.length !== batch.length) throw new ProviderStop("inconclusive");
    const pages = result.data.results.map(value => pageSchema.safeParse(value).data);
    if (pages.reduce((n, page) => n + (page?.events.length ?? 0), 0) > 200) throw new ProviderStop("inconclusive");
    return pages;
  };
  if (!market_filter.length) throw new ProviderStop("inconclusive");
  const pages = await search(queries);
  const results = new Map<string, Map<string, Finding>>();
  let fallbackStop: ProviderStop | undefined;
  type Query = (typeof queries)[number];
  async function inspect(fixture: DiscoveryFixture, query: Query, initial: (typeof pages)[number]) {
    let page = initial, offset = 0;
    if (!page) {
      results.set(fixture.fixtureId, new Map(fixture.keys.map(key => [key, unknownFinding("invalid-page")])));
      return false;
    }
    const events = [...page.events], snapshot = page.snapshot, total = page.total;
    while (!fallbackStop && page.has_more && events.length < 200 && snapshot && page.next_offset && page.next_offset > offset && page.next_offset === events.length) {
      offset = page.next_offset;
      const nextQuery = { ...query, snapshot, offset };
      const [next] = await search([nextQuery]).catch(error => {
        if (!(error instanceof ProviderStop)) throw error;
        if (error.reason !== "inconclusive") fallbackStop = error;
        return [];
      });
      if (!next || next.snapshot !== snapshot || !next.events.length) break;
      page = next;
      events.push(...next.events);
    }
    const complete = events.length <= 200 && !page.has_more && (total === undefined || total === events.length);
    const event = complete ? matchedEvent(fixture, events, bookmaker) : undefined;
    const found = matchMarkets(event, fixture.keys);
    results.set(fixture.fixtureId, found);
    const gaps = fixture.keys.filter(key => found.get(key)?.status === "unverified");
    if (!fallbackStop && gaps.length && event?.bookable) {
      try { await fillMarketGaps(call, bookmaker, event, gaps, found, fixture.priority, resolve); }
      catch (error) {
        if (!(error instanceof ProviderStop)) throw error;
        if (error.reason !== "inconclusive") fallbackStop = error;
      }
      uniqueKeys(found);
    }
    // A second query cannot resolve an ambiguous, live or incomplete first result.
    return complete && !event && !events.some(candidate => sameEvent(fixture, candidate, bookmaker));
  }
  const retries: { fixture: DiscoveryFixture; query: Query }[] = [];
  for (const [index, fixture] of fixtures.entries()) {
    const query = queries[index]!;
    if (!await inspect(fixture, query, pages[index]) || bookmaker !== "betpawa" || !fixture.priority.size) continue;
    const aliases = names.get(normalizeDiscoveryName(fixture.league));
    const primary = normalizeDiscoveryName(query.q);
    const other = [aliases?.get(normalizeDiscoveryName(fixture.home)), aliases?.get(normalizeDiscoveryName(fixture.away)),
      term(fixture.home), term(fixture.away)].find(name => name && normalizeDiscoveryName(name) !== primary);
    if (other) retries.push({ fixture, query: { ...query, q: other } });
  }
  if (!fallbackStop && retries.length) {
    try {
      const alternatePages = await search(retries.map(({ query }) => query));
      for (const [index, { fixture, query }] of retries.entries()) await inspect(fixture, query, alternatePages[index]);
    } catch (error) {
      if (!(error instanceof ProviderStop)) throw error;
      fallbackStop = error;
    }
  }
  return { results, fallbackStop };
}

export const discoveryKey = (item: { marketKey: string; pickKey: string }) => outcomeKey(item.marketKey, item.pickKey);
